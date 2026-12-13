// Master limiter — a lookahead, stereo-linked TRUE-PEAK limiter, the last stage
// before the destination and the recorder (specs/features/master-limiter.md,
// ADR-036).
//
// The gain computer, per sample:
//
//   x      = in · drive                     (a non-finite sample is read as 0)
//   xi     = the three 4x points between x[t−D] and x[t−D+1]   (12-tap polyphase FIR per channel)
//   p      = max over L and R of |x[t−D]| and |xi|              stereo-linked true-peak detector
//   target = p > ceil ? ceil / p : 1         the gain this position needs
//   hold   = min(target) over H+1 samples    sliding-window minimum (monotonic deque)
//   slow   = one-pole toward hold            300 ms down / 600 ms up
//   fast   = min(hold, fast + (slow − fast)·kFast)   instant down, ~50 ms back up to slow
//   g      = mean(fast) over L+1 samples     the attack: a ramp across the lookahead
//   y      = delay_H(x) · g, clamped to the ceiling it entered under (a backstop that never engages)
//
// D = TP_HALF (6): the interpolator needs 6 samples past a point, so position t−D
// is judged at time t. H = L + 2D − 1 is both the audio delay and the hold, so
// every sample the interpolator draws on for an over (t−D−5 … t−D+6) leaves under
// a gain at or under that over's target (REQ-peaks-are-detected-between-samples).
// Each such sample s+m leaves at s+m+H, under the mean of `fast` over
// [s+m+H−L, s+m+H]; every k there is ≥ s+D (detected) and its hold window
// [k−H, k] still holds s+D. At rest every term is exactly 1 and g is set to
// exactly 1, so audio whose true peak is in range comes out bit-exact, H samples
// late (REQ-in-range-audio-passes-unchanged).
//
// Only detection is oversampled; the gain is applied at the base rate. The taps
// are the ones scripts/audio-metrics.mjs truePeak() uses, so the limiter and the
// meter agree on what a true peak is.
//
// The release is the program-dependent part (REQ-release-follows-the-program):
// a lone transient barely moves `slow`, so `fast` recovers to ~1 in ~50 ms; a
// sustained overload drags `slow` down, and `fast` can then only come back as
// quickly as `slow` releases. Constants tuned by ear (ADR-010).
//
// Gain reduction (dB, deepest in the window) is posted on the port every 12
// blocks (~31 Hz), and nothing is posted while idle — the compressor's contract.

const LOOKAHEAD_S = 0.0015;
const FAST_RELEASE_S = 0.05;
const SLOW_ATTACK_S = 0.3;
const SLOW_RELEASE_S = 0.6;
const METER_INTERVAL_BLOCKS = 12;
const REST_EPS = 1e-7; // an envelope this close to 1 at block end snaps to exactly 1
// The target sits this far under the exact ceiling, so the rounding of the
// running mean (~1e-14 relative) can never carry a peak over it and the
// backstop clamp truly never engages. Far below audibility (-9e-12 dB).
const TARGET_MARGIN = 1 - 1e-12;
const LN10_20 = Math.LN10 / 20; // dB → linear as exp(dB · LN10_20)
const DB_PER_LN = 20 / Math.LN10; // linear → dB as ln(g) · DB_PER_LN

// The 4x interpolator (BS.1770-4 Annex 2): a Blackman-windowed sinc, 12 taps
// for each of the phases 1/4, 2/4 and 3/4 — the same taps as truePeak().
const TP_PHASES = 4;
const TP_HALF = 6;
const TP_TAPS = 2 * TP_HALF;
const PHASES = (() => {
  const rows = [];
  for (let k = 1; k < TP_PHASES; k++) {
    const frac = k / TP_PHASES;
    const row = new Float64Array(TP_TAPS);
    for (let j = -TP_HALF + 1, m = 0; j <= TP_HALF; j++, m++) {
      const t = frac - j; // distance from input sample j to the interpolated point
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const u = (t + TP_HALF) / (2 * TP_HALF); // 0..1 across the window
      const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
      row[m] = sinc * w;
    }
    rows.push(row);
  }
  return rows;
})();
const H1 = PHASES[0];
const H2 = PHASES[1];
const H3 = PHASES[2];
// No interpolated point exceeds TP_BOUND times the largest sample it is built
// from (≈1.74), so a block under ceil / TP_BOUND needs no interpolation at all
// (REQ-quiet-blocks-skip-the-interpolator).
const TP_BOUND = Math.max(1, ...PHASES.map((r) => r.reduce((s, h) => s + Math.abs(h), 0)));

let SILENCE = new Float32Array(128);

class MasterLimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'drive', defaultValue: 0, minValue: 0, maxValue: 12, automationRate: 'k-rate' },
      // dBTP; the registry's default (REQ-the-default-ceiling-is-minus-one-dbtp).
      { name: 'ceiling', defaultValue: -1, minValue: -6, maxValue: 0, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    const sr = sampleRate;
    const L = Math.max(1, Math.round(LOOKAHEAD_S * sr));
    const H = L + TP_TAPS - 1;
    this.L = L;
    this.H = H;
    this.len = L + 1; // the attack ramp
    this.invLen = 1 / this.len;
    this.qLen = H + 1; // the hold window

    // The audio delay line: H samples per channel, written then read in turn,
    // and beside each the ceiling it was gained for. A sample leaves under the
    // ceiling it entered under, so a CEIL turned down mid-limiting never clamps
    // (flat-tops) a peak that was gained for the old one
    // (REQ-the-output-never-exceeds-the-ceiling).
    this.dL = new Float64Array(H);
    this.dR = new Float64Array(H);
    this.dC = new Float64Array(H).fill(1);
    this.dPos = 0;

    // The interpolator's history: the last TP_TAPS samples per channel, written
    // twice (at p and p + TP_TAPS) so a window is always one contiguous run.
    this.hL = new Float64Array(2 * TP_TAPS);
    this.hR = new Float64Array(2 * TP_TAPS);
    this.hPos = 0;
    // The previous block's input peak: its tail is still in the history.
    this.prevPeak = 0;
    // REQ-quiet-blocks-skip-the-interpolator. A field so a test can turn it off
    // and show the skip changes no sample.
    this.skipQuiet = true;
    this.skippedBlocks = 0;

    // Sliding-window minimum of `target`: a deque of (time, value) in two
    // rings. It never holds more than `qLen` entries, since each is evicted
    // once it is older than the window.
    this.qT = new Float64Array(this.qLen);
    this.qV = new Float64Array(this.qLen);
    this.qHead = 0;
    this.qSize = 0;
    this.t = 0;

    // The box filter: the last `len` values of `fast`, and their running sum.
    this.box = new Float64Array(this.len).fill(1);
    this.boxPos = 0;
    this.boxSum = this.len;

    this.fast = 1;
    this.slow = 1;
    this.kFast = 1 - Math.exp(-1 / (FAST_RELEASE_S * sr));
    this.kSlowA = 1 - Math.exp(-1 / (SLOW_ATTACK_S * sr));
    this.kSlowR = 1 - Math.exp(-1 / (SLOW_RELEASE_S * sr));

    this.driveDb = 0;
    this.driveLin = 1;
    this.ceilDb = 0;
    this.ceilLin = 1;

    this.blockCount = 0;
    this.minG = 1;
    this.lastPosted = 0;
    this.backstopHits = 0;

    // 'reset' is the effect's quiesce: a bypass drains and then disconnects
    // the node (ADR-012), which would freeze it mid-release, so the next
    // switch-on would start ducked (REQ-re-engaging-starts-at-rest).
    this.port.onmessage = (e) => {
      if (e.data === 'reset') this.reset();
    };
  }

  /** Every state back to rest: unity gain, empty delay line and history, an idle meter. */
  reset() {
    this.dL.fill(0);
    this.dR.fill(0);
    this.dC.fill(this.ceilLin);
    this.dPos = 0;
    this.hL.fill(0);
    this.hR.fill(0);
    this.hPos = 0;
    this.prevPeak = 0;
    this.qHead = 0;
    this.qSize = 0;
    this.box.fill(1);
    this.boxPos = 0;
    this.boxSum = this.len;
    this.fast = 1;
    this.slow = 1;
    this.minG = 1;
    this.blockCount = 0;
    this.lastPosted = 0;
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    // k-rate params → linear, only when they move. 0 dB is exactly 1.
    const driveDb = params.drive[0];
    const drive0 = this.driveLin;
    if (driveDb !== this.driveDb) {
      this.driveDb = driveDb;
      this.driveLin = driveDb === 0 ? 1 : Math.exp(driveDb * LN10_20);
    }
    const drive1 = this.driveLin;
    const ceilDb = params.ceiling[0];
    if (ceilDb !== this.ceilDb) {
      this.ceilDb = ceilDb;
      this.ceilLin = ceilDb === 0 ? 1 : Math.exp(ceilDb * LN10_20);
    }
    const ceil = this.ceilLin;

    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const n = outL.length;
    if (SILENCE.length < n) SILENCE = new Float32Array(n);
    const srcL = inL || SILENCE;
    const srcR = inR || SILENCE;

    // Drive is interpolated across a block in which it moved (REQ-drive-and-ceiling-are-continuous).
    const ramp = drive0 !== drive1;
    const dStep = ramp ? (drive1 - drive0) / n : 0;

    // A quiet block, and a quiet tail of the last one, cannot reach the ceiling
    // between samples either: every target is 1 and the interpolator is skipped.
    // A NaN fails every compare, so a block holding one (and the next) takes the
    // full path, where it is read as 0.
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = srcL[i] < 0 ? -srcL[i] : srcL[i];
      const b = srcR[i] < 0 ? -srcR[i] : srcR[i];
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    peak *= drive0 > drive1 ? drive0 : drive1;
    const reach = peak > this.prevPeak ? peak : this.prevPeak;
    const quiet = this.skipQuiet && reach * TP_BOUND < ceil;
    this.prevPeak = peak === peak ? peak : Infinity;
    if (quiet) this.skippedBlocks++;

    const len = this.len;
    const invLen = this.invLen;
    const H = this.H;
    const qLen = this.qLen;
    const dL = this.dL;
    const dR = this.dR;
    const dC = this.dC;
    const hL = this.hL;
    const hR = this.hR;
    const qT = this.qT;
    const qV = this.qV;
    const box = this.box;
    const kFast = this.kFast;
    const kSlowA = this.kSlowA;
    const kSlowR = this.kSlowR;
    let dPos = this.dPos;
    let hPos = this.hPos;
    let qHead = this.qHead;
    let qSize = this.qSize;
    let t = this.t;
    let boxPos = this.boxPos;
    let boxSum = this.boxSum;
    let fast = this.fast;
    let slow = this.slow;
    let minG = this.minG;

    for (let i = 0; i < n; i++) {
      const drive = ramp ? drive0 + dStep * (i + 1) : drive1;
      let xl = srcL[i] * drive;
      let xr = srcR[i] * drive;
      // REQ-non-finite-input-never-reaches-state: x − x is NaN for NaN and ±Inf.
      if (xl - xl !== 0) xl = 0;
      if (xr - xr !== 0) xr = 0;

      // The interpolator's history; after the step, the window x[t−11 … t]
      // starts at hPos.
      hL[hPos] = xl;
      hL[hPos + TP_TAPS] = xl;
      hR[hPos] = xr;
      hR[hPos + TP_TAPS] = xr;
      hPos = hPos + 1 === TP_TAPS ? 0 : hPos + 1;

      let target = 1;
      if (!quiet) {
        const w = hPos;
        const c = w + TP_HALF - 1; // x[t − D], the sample the points follow
        let pl = hL[c] < 0 ? -hL[c] : hL[c];
        let pr = hR[c] < 0 ? -hR[c] : hR[c];
        let a1 = 0, a2 = 0, a3 = 0, b1 = 0, b2 = 0, b3 = 0;
        for (let m = 0; m < TP_TAPS; m++) {
          const vl = hL[w + m];
          const vr = hR[w + m];
          a1 += vl * H1[m];
          a2 += vl * H2[m];
          a3 += vl * H3[m];
          b1 += vr * H1[m];
          b2 += vr * H2[m];
          b3 += vr * H3[m];
        }
        if (a1 < 0) a1 = -a1;
        if (a2 < 0) a2 = -a2;
        if (a3 < 0) a3 = -a3;
        if (b1 < 0) b1 = -b1;
        if (b2 < 0) b2 = -b2;
        if (b3 < 0) b3 = -b3;
        if (a1 > pl) pl = a1;
        if (a2 > pl) pl = a2;
        if (a3 > pl) pl = a3;
        if (b1 > pr) pr = b1;
        if (b2 > pr) pr = b2;
        if (b3 > pr) pr = b3;
        const p = pl > pr ? pl : pr;
        if (p > ceil) target = (ceil / p) * TARGET_MARGIN;
      }

      // Sliding-window minimum over [t − H, t]. Evict the expired front first,
      // so the deque holds at most H entries before the push and `qLen` after.
      while (qSize > 0 && qT[qHead] < t - H) {
        qHead = qHead + 1 === qLen ? 0 : qHead + 1;
        qSize--;
      }
      while (qSize > 0) {
        const back = (qHead + qSize - 1) % qLen;
        if (qV[back] >= target) qSize--;
        else break;
      }
      const slot = (qHead + qSize) % qLen;
      qT[slot] = t;
      qV[slot] = target;
      qSize++;
      const hold = qV[qHead];

      // Program-dependent release.
      slow += (hold - slow) * (hold < slow ? kSlowA : kSlowR);
      const rel = fast + (slow - fast) * kFast;
      fast = hold < rel ? hold : rel;

      // Attack: the mean of `fast` across the lookahead.
      boxSum += fast - box[boxPos];
      box[boxPos] = fast;
      boxPos = boxPos + 1 === len ? 0 : boxPos + 1;
      const g = boxSum >= len ? 1 : boxSum * invLen;
      if (g < minG) minG = g;

      // Delay line: read the sample from H ago, write this one in its place.
      const yl = dL[dPos] * g;
      const yr = dR[dPos] * g;
      const cOut = dC[dPos];
      dL[dPos] = xl;
      dR[dPos] = xr;
      dC[dPos] = ceil;
      dPos = dPos + 1 === H ? 0 : dPos + 1;

      // Backstop (REQ-the-output-never-exceeds-the-ceiling): the gain computer
      // already keeps |y| ≤ ceil; this catches a rounding hair and counts it,
      // so a test can pin that it never engages. The count is off the hot path.
      const ml = yl < 0 ? -yl : yl;
      const mr = yr < 0 ? -yr : yr;
      if (ml > cOut || mr > cOut) {
        this.backstopHits++;
        outL[i] = ml > cOut ? (yl < 0 ? -cOut : cOut) : yl;
        if (outR) outR[i] = mr > cOut ? (yr < 0 ? -cOut : cOut) : yr;
      } else {
        outL[i] = yl;
        if (outR) outR[i] = yr;
      }
      t++;
    }

    // Settle the envelopes to exactly 1 once nothing in the window needs a
    // reduction (REQ-silence-in-is-silence-out) — only then, so a snap can
    // never lift the gain above what a held peak needs. Within one window the
    // box holds nothing but those exact 1s and the sum is exactly `len`.
    // Resyncing the running sum here also keeps it from drifting.
    if (qSize > 0 && qV[qHead] === 1) {
      if (1 - fast < REST_EPS) fast = 1;
      if (1 - slow < REST_EPS) slow = 1;
    }
    let sum = 0;
    for (let j = 0; j < len; j++) sum += box[j];
    boxSum = sum;

    this.dPos = dPos;
    this.hPos = hPos;
    this.qHead = qHead;
    this.qSize = qSize;
    this.t = t;
    this.boxPos = boxPos;
    this.boxSum = boxSum;
    this.fast = fast;
    this.slow = slow;

    if (++this.blockCount >= METER_INTERVAL_BLOCKS) {
      const gr = minG < 1 ? -Math.log(minG) * DB_PER_LN : 0;
      if (gr > 0.01 || this.lastPosted > 0.01) {
        this.port.postMessage(gr);
        this.lastPosted = gr;
      }
      minG = 1;
      this.blockCount = 0;
    }
    this.minG = minG;

    return true;
  }
}

registerProcessor('master-limiter', MasterLimiterProcessor);
