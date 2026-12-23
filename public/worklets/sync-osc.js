/**
 * Oscillator-sync pair — oscillator-sync.md.
 *
 * Renders osc1 (the master, output 0) and osc2 (the slave, output 1) together, so
 * the phase relation between them is structural rather than two clocks that could
 * drift apart (REQ-the-pair-owns-both-phases). Runs only while sync is engaged, or
 * free-running in mode 0 for an FM'd pulse (REQ-the-pair-free-runs-for-a-pulse-carrier)
 * or a custom wave that moves (custom-waves.md REQ-a-custom-wave-moves-into-the-pair);
 * the native oscillators carry the sound otherwise.
 *
 * Every discontinuity — a waveform's own edge, a sync reset, a wave or width
 * change — is corrected with a band-limited residual: a step (BLEP) scaled by
 * the value jump, a ramp (BLAMP) scaled by the slope jump and, for a sine reset,
 * a third-order term scaled by the curvature jump — each placed at the event's
 * sub-sample time (REQ-every-discontinuity-is-band-limited). Soft sync replaces
 * the slave's value jumps, its wraps, pulse edges and resets, with a
 * raised-cosine glide instead (REQ-soft-sync-rounds-every-slave-edge); a wave or
 * width change stays a step, a one-off rather than part of the sound.
 * The residuals come from a windowed-sinc kernel integrated once and shared by
 * every instance. A linear-phase kernel needs lookahead, so both outputs are
 * delayed by its half-length — the same delay on both, so the pair stays aligned.
 *
 * A custom wave (custom-waves.md) is read from band-limited tables the main thread
 * posts. It has no edges of its own, so only a sync reset needs a residual.
 *
 * Musical, stable, cheap (ADR-010): cost follows events per second, not the
 * sample rate; every increment is clamped below Nyquist and every param is
 * guarded against NaN, so the output is bounded for any input.
 */

const TAU = 2 * Math.PI;

const SINE = 0;
const TRI = 1;
const SAW = 2;
const SQUARE = 3;
/** From here up a wave is a posted shape (custom-waves.md REQ-the-pair-reads-band-limited-tables). */
const TABLE = 4;

/** `mode`: 0 = free-running (no sync, and the sync offset ignored: the slave is
 *  plain OSC 2 — REQ-the-pair-free-runs-for-a-pulse-carrier), 1 = hard, 2 = soft. */
const MODE_HARD = 1;
const MODE_SOFT = 2;

/** No oscillator may step more than this much phase per sample: one event per
 *  breakpoint per sample at most, and nothing at or past Nyquist. */
const MAX_INC = 0.45;
/** Bounds on the slave's sync offset in semitones, before the increment clamp. */
const SYNC_MIN = -24;
const SYNC_MAX = 72;
/** Bound on the linear FM index, however many matrix routes sum into it
 *  (cross-modulation.md REQ-cross-mod-is-bounded). */
const FM_MAX = 16;
/** The slave's DC blocker corner. A synced wave's mean moves with the ratio, and
 *  a sweep would push that sub-audio wobble into the filter (REQ-the-slave-is-dc-free). */
const DC_HZ = 5;
/** The output bound (REQ-the-pair-is-bounded). The naive waves stay within ±1.9,
 *  but a narrow pulse's mean shifted by the DC blocker plus band-limiting ringing
 *  reach ~2.25 in any mode, and soft sync under extreme FM ~3.4. The clamp only
 *  guarantees the bound; nothing short of a pathological patch reaches it. */
const OUT_MAX = 4;
/** Free-running stands in for the native nodes, so it matches their level
 *  (REQ-free-running-matches-the-native-level). The browser peak-normalizes every
 *  PeriodicWave, and a band-limited edge overshoots by this much of a 2-unit jump:
 *  0.166-0.179 across the duty bank and the built-in square and saw on Blink. */
const FREE_OVERSHOOT = 0.175;

/** Correction ring: must hold a kernel's lookahead plus the longest soft glide
 *  and its closing kernel (`half + SOFT_W_MAX + half`). */
const RING = 256;
const RING_MASK = RING - 1;

/** Oversampling of the residual tables. */
const TABLE_OS = 64;

/** Kernel cutoff as a fraction of the sample rate. With the 4-term Blackman-Harris
 *  window the transition band is ~8/(2·half) wide, so the stop band starts near
 *  Nyquist rather than straddling it. */
const SINC_FC = 0.42;
/** The shipped half-length: 16 taps each side, 16 samples of shared latency. The
 *  alias test measured 8 the same below 10 kHz but 15-25 dB worse above it. */
const DEFAULT_HALF = 16;
/** Soft sync: each slave value jump glides over this fraction of the slave's
 *  own period, so the rounding keeps one character up the keyboard and the SYNC
 *  sweep still brightens as the slave speeds up (REQ-soft-sync-rounds-every-slave-edge).
 *  Chosen by ear over rounding only the resets (too close to hard) and 0.4 (dull). */
const SOFT_ROUND = 0.2;
/** A glide shorter than this many samples cannot be band-limited by its two
 *  curvature corrections, so it hands its jump to the ordinary band-limited step,
 *  crossfading over [`SOFT_W_STEP`, `SOFT_W_GLIDE`]: from a slave of ~800 Hz
 *  (at 48 kHz), all band-limited step by ~2.4 kHz, where the glide would only have
 *  shaped harmonics above ~10 kHz. */
const SOFT_W_STEP = 4;
const SOFT_W_GLIDE = 12;
/** The longest glide, in samples: bounded by the ring. Reached only below ~50 Hz. */
const SOFT_W_MAX = 200;
/** The longest kernel half-length a test may ask for: what the ring leaves
 *  beside the longest glide (see `RING`). */
const MAX_HALF = Math.floor((RING - SOFT_W_MAX - 2) / 2);

const kernels = new Map();

/**
 * The integrated kernel B(x) (a band-limited step, 0 → 1) and its integral A(x)
 * (a band-limited ramp), on x ∈ [-half, half] at `TABLE_OS` points per sample.
 * The residuals are B - H(x) and A - max(0, x), with the ideal step and ramp
 * subtracted analytically at lookup time: subtracting them into the table would
 * put a jump at x = 0 that linear interpolation then smears.
 */
function buildKernel(kind, half) {
  const key = kind + ':' + half;
  const hit = kernels.get(key);
  if (hit) return hit;
  const n = 2 * half * TABLE_OS + 1;
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = -half + i / TABLE_OS;
    if (kind === 'poly') {
      // Linear-interpolation (triangle) kernel: integrating it gives the
      // classic 2-point polyBLEP. Kept so the alias test can rank against it.
      h[i] = Math.max(0, 1 - Math.abs(x));
    } else {
      const y = 2 * SINC_FC * x;
      const sinc = y === 0 ? 1 : Math.sin(Math.PI * y) / (Math.PI * y);
      const w = (x + half) / (2 * half);
      const win = 0.35875 - 0.48829 * Math.cos(TAU * w) + 0.14128 * Math.cos(2 * TAU * w)
        - 0.01168 * Math.cos(3 * TAU * w);
      h[i] = sinc * win;
    }
  }
  const B = new Float64Array(n);
  for (let i = 1; i < n; i++) B[i] = B[i - 1] + (h[i - 1] + h[i]) / (2 * TABLE_OS);
  const total = B[n - 1];
  for (let i = 0; i < n; i++) B[i] /= total;
  const A = new Float64Array(n);
  for (let i = 1; i < n; i++) A[i] = A[i - 1] + (B[i - 1] + B[i]) / (2 * TABLE_OS);
  // Third order: the band-limited onset of a curvature jump. Its ideal tail
  // settles to x²/2 plus a constant `c` (the kernel's second moment), so `c·B` is
  // subtracted to end the residual at zero — that leaves the correction a
  // band-limited step of -c·dc, a DC nudge the slave's blocker removes.
  const C = new Float64Array(n);
  for (let i = 1; i < n; i++) C[i] = C[i - 1] + (A[i - 1] + A[i]) / (2 * TABLE_OS);
  const c = C[n - 1] - (half * half) / 2;
  const k = { half, B, A, C, c };
  kernels.set(key, k);
  return k;
}

function value(wave, p, width) {
  switch (wave) {
    case SINE: return Math.sin(TAU * p);
    case TRI: return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    case SAW: return 2 * p - 1;
    default: return (p < width ? 1 : -1) - (2 * width - 1);
  }
}

/** d value / d phase. */
function slope(wave, p) {
  switch (wave) {
    case SINE: return TAU * Math.cos(TAU * p);
    case TRI: return p < 0.5 ? 4 : -4;
    case SAW: return 2;
    default: return 0;
  }
}

/** d² value / d phase² — only the sine curves; the others are piecewise linear. */
function curve(wave, p) {
  return wave === SINE ? -TAU * TAU * Math.sin(TAU * p) : 0;
}

/** The one interior breakpoint of a wave (its wrap at 1 is handled apart), or -1. */
function innerBreak(wave, width) {
  if (wave === TRI) return 0.5;
  if (wave === SQUARE) return width;
  return -1;
}

/** The gain that brings a naive wave to the native node's peak-normalized level
 *  (REQ-free-running-matches-the-native-level): a DC-free pulse peaks at 2w plus
 *  the overshoot, a saw at 1 plus it, and sine and triangle at 1. */
function nativeLevel(wave, width) {
  if (wave === SQUARE) return 1 / (2 * width + FREE_OVERSHOOT);
  if (wave === SAW || wave >= TABLE) return 1 / (1 + FREE_OVERSHOOT);
  return 1;
}

const EPS = 1e-9;
/** Any stored wave index fits: a custom one past it would read as another wave. */
const WAVE_MAX = 255;

/** `shape`, where in its tables it reads (`lv` and the next one, mixed by `mix`), and its morph. */
function makeOsc() {
  return { p: 0, wave: SAW, width: 0.5, shape: /** @type {any} */ (null), lv: 0, mix: 0, morph: 1 };
}

/** The highest partial a table may play, as a fraction of the sample rate. */
const TABLE_CEIL = 0.45;

/** What osc1 and osc2 may play, shared by every pair of the context
 *  (custom-waves.md REQ-one-table-serves-every-pair). */
/** @type {any[]} */
const shapes = [null, null];

function takeShape({ osc, wave, tops, data, sine, lift }) {
  shapes[osc] = {
    wave, data, sine, lift,
    n: data.length / tops.length - 1,
    // Table i is free of aliases up to this increment.
    limit: Float64Array.from(tops, (top) => TABLE_CEIL / top),
  };
}

/** Choose the two tables for `inc`. Both are safe there, and the mix is continuous in `inc`. */
function pickTables(o, inc) {
  const limit = o.shape.limit;
  const top = limit.length - 2;
  let l = o.lv < top ? o.lv : top;
  while (l < top && inc > limit[l]) l++;
  while (l > 0 && inc <= limit[l - 1]) l--;
  const lo = l > 0 ? limit[l - 1] : 0;
  const mix = (inc - lo) / (limit[l] - lo);
  o.lv = l;
  o.mix = mix < 1 ? mix : 1;
}

/** A posted shape is levelled like a native wave; scaled as the naive saw is, so
 *  `nativeLevel` brings both back. */
const TABLE_GAIN = 1 + FREE_OVERSHOOT;

function tableAt(o, p) {
  const { data, n } = o.shape;
  const x = (p - Math.floor(p)) * n;
  const i = x | 0;
  const f = x - i;
  const a = o.lv * (n + 1) + i;
  const b = a + n + 1;
  const va = data[a] + (data[a + 1] - data[a]) * f;
  const vb = data[b] + (data[b + 1] - data[b]) * f;
  const v = (va + (vb - va) * o.mix) * TABLE_GAIN;
  return o.morph < 1 ? morphed(o, p, v) : v;
}

/** The shape's value `v` faded towards a sine (custom-waves.md REQ-morph-fades-from-a-sine). */
function morphed(o, p, v) {
  const { sine, lift } = o.shape;
  const w = o.morph;
  const s = (sine[0] * Math.cos(TAU * p) + sine[1] * Math.sin(TAU * p)) * TABLE_GAIN;
  return (s + (v - s) * w) * (1 + lift * 4 * w * (1 - w));
}

/** A morph param (an offset from the full shape) as 0..1; NaN reads as the full shape. */
function morphOf(x) {
  return x < 0 ? (x > -1 ? 1 + x : 0) : 1;
}

function valueAt(o, p) {
  return o.wave < TABLE ? value(o.wave, p, o.width) : tableAt(o, p);
}

class SyncOscProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 440, minValue: 0, maxValue: 24000, automationRate: 'a-rate' },
      // The voice's shared pitch modulation (bend, LFO, drift, matrix), cents. Wider
      // than all of them summed (±18000), so the native detunes, which have no
      // clamp, are never followed short (REQ-every-pitch-source-reaches-the-pair).
      { name: 'detune', defaultValue: 0, minValue: -24000, maxValue: 24000, automationRate: 'a-rate' },
      // Each oscillator's own octave + fine tune, cents.
      { name: 'masterCents', defaultValue: 0, minValue: -4800, maxValue: 4800, automationRate: 'k-rate' },
      { name: 'slaveCents', defaultValue: 0, minValue: -4800, maxValue: 4800, automationRate: 'k-rate' },
      // The sync sweep, semitones above the slave's own pitch.
      { name: 'syncPitch', defaultValue: 0, minValue: -48, maxValue: 96, automationRate: 'a-rate' },
      // Linear FM of the slave by the master, as an index relative to the master's
      // frequency — the same β the native path uses (cross-modulation.md REQ-fm-reaches-the-sync-pair).
      { name: 'fm', defaultValue: 0, minValue: -FM_MAX, maxValue: FM_MAX, automationRate: 'a-rate' },
      { name: 'wave1', defaultValue: SAW, minValue: 0, maxValue: WAVE_MAX, automationRate: 'k-rate' },
      { name: 'wave2', defaultValue: SAW, minValue: 0, maxValue: WAVE_MAX, automationRate: 'k-rate' },
      { name: 'width1', defaultValue: 0.5, minValue: 0.5, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'width2', defaultValue: 0.5, minValue: 0.5, maxValue: 0.95, automationRate: 'k-rate' },
      // Custom waves only: 0 = the full shape, -1 = a sine (REQ-morph-fades-from-a-sine).
      { name: 'morph1', defaultValue: 0, minValue: -4, maxValue: 4, automationRate: 'a-rate' },
      { name: 'morph2', defaultValue: 0, minValue: -4, maxValue: 4, automationRate: 'a-rate' },
      { name: 'mode', defaultValue: MODE_HARD, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      // The idle gate, the ladder filter's (ladder-filter.md REQ-the-gate-is-scheduled-not-messaged):
      // an AudioParam so it wakes on the clock the note's attack opens on. Default 1,
      // so a missed idle write can only cost CPU, never a note.
      { name: 'active', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    // `kernel` / `half` exist so the alias test can rank the shipped kernel
    // against polyBLEP and a naive reset; the node never passes them.
    const kind = o.kernel === 'poly' || o.kernel === 'naive' ? o.kernel : 'sinc';
    const half = kind === 'poly' ? 1 : kind === 'naive' ? 0
      : Math.max(1, Math.min(MAX_HALF, Math.round(o.half || DEFAULT_HALF)));
    this.half = half;
    this.kernel = half > 0 ? buildKernel(kind, half) : null;
    this.m = makeOsc();
    this.s = makeOsc();
    this.acc0 = new Float64Array(RING);
    this.acc1 = new Float64Array(RING);
    this.n = 0;
    this.dcX = 0;
    this.dcY = 0;
    this.dcR = 1 - (TAU * DC_HZ) / sampleRate;
    // The master's naive value at the previous sample: FM's modulator, one sample
    // late, which no ear resolves and which costs nothing to keep.
    this.mPrev = 0;
    // Each output's level gain (REQ-free-running-matches-the-native-level): 1 when
    // synced, ramped per block toward its target, snapped after a reset.
    this.g0 = 1;
    this.g1 = 1;
    this.gSnap = true;
    // Whether this block's slave edges glide (`mode` is k-rate), and the
    // increment their width follows (see `edge`).
    this.soft = false;
    this.wInc = 0;
    // Per-sample exp2 is the hot spot under vibrato, so each a-rate factor is
    // recomputed only when its input actually moved.
    this.lastD = NaN; this.lastDE = 1;
    this.lastSp = NaN; this.lastSpE = 1;
    // Same idle gate as the ladder filter (ladder-filter.md REQ-the-filter-idles-when-gated),
    // read from the `active` param each block; this is what the last block saw,
    // so waking resets the correction rings exactly once.
    this.active = true;
    this.port.onmessage = (e) => takeShape(e.data);
  }

  reset() {
    this.acc0.fill(0);
    this.acc1.fill(0);
    this.dcX = 0;
    this.dcY = 0;
    this.mPrev = 0;
    this.gSnap = true;
  }

  /**
   * Add the band-limited residuals of a value jump `dv`, a slope jump `ds` (per
   * sample) and a curvature jump `dc` (per sample²) at time `u` ∈ [0,1] of
   * the interval of sample n + `k0`. A zero term costs nothing.
   */
  emit(acc, u, dv, ds, dc = 0, k0 = 0) {
    const k = this.kernel;
    if (!k) return;
    const half = k.half;
    // x_j = (j - half) + (1 - u): one fractional offset for every tap.
    let pos = (1 - u) * TABLE_OS;
    let base = pos | 0;
    let f = pos - base;
    if (base >= TABLE_OS) { base = TABLE_OS - 1; f = 1; }
    const start = this.n + k0 - half;
    const B = k.B, A = k.A, C = k.C, cc = k.c;
    for (let j = 0; j < 2 * half; j++) {
      const i = j * TABLE_OS + base;
      const x = j - half + 1 - u;
      let r = 0;
      if (dv !== 0) {
        const b = B[i] + (B[i + 1] - B[i]) * f;
        r += dv * (b - (x >= 0 ? 1 : 0));
      }
      if (ds !== 0) {
        const a = A[i] + (A[i + 1] - A[i]) * f;
        r += ds * (a - (x > 0 ? x : 0));
      }
      if (dc !== 0) {
        const cv = C[i] + (C[i + 1] - C[i]) * f;
        const b = B[i] + (B[i + 1] - B[i]) * f;
        r += dc * (cv - (x > 0 ? 0.5 * x * x : 0) - cc * b);
      }
      acc[(start + j) & RING_MASK] += r;
    }
  }

  /**
   * Move `o` through the time span [u0, u1) of the current sample at `inc` phase
   * per sample, emitting each breakpoint it crosses into `acc`, rounded if `soft`
   * (only ever the slave's). Returns the time of a wrap past 1 (the master's
   * reset instant), or -1.
   */
  advance(o, acc, u0, u1, inc, soft) {
    // Fast path — no breakpoint inside this span, which is nearly every sample:
    // one multiply and one compare, no division.
    const ib = innerBreak(o.wave, o.width);
    const next = ib > o.p ? ib : 1;
    const q = o.p + inc * (u1 - u0);
    if (q < next) { o.p = q; return -1; }
    let wrapAt = -1;
    let t = u0;
    let guard = 4;
    while (t < u1 && guard-- > 0) {
      let dist; let bp;
      if (ib > o.p) { dist = ib - o.p; bp = ib; } else { dist = 1 - o.p; bp = 1; }
      const tHit = inc > 0 ? t + dist / inc : Infinity;
      // Strict: a breakpoint landing exactly on the span's end is still crossed
      // here. Treating it as "next span" let the phase normalise past 1 below with
      // no event at all — a master wrap that never reset the slave, on any period
      // that is a whole number of samples.
      if (tHit > u1) {
        o.p += inc * (u1 - t);
        break;
      }
      // Crossing: the wrap at 1, or the interior breakpoint.
      const wrap = bp === 1;
      if (o.wave < TABLE) {
        const before = wrap ? 1 - EPS : bp - EPS;
        const after = wrap ? EPS : bp + EPS;
        const dv = value(o.wave, after, o.width) - value(o.wave, before, o.width);
        const ds = (slope(o.wave, after) - slope(o.wave, before)) * inc;
        // A sine's wrap is smooth: nothing to correct, so skip the taps.
        if (dv > 1e-7 || dv < -1e-7 || ds > 1e-9 || ds < -1e-9) {
          this.edge(acc, tHit, dv, ds, 0, soft);
        }
      }
      if (wrap) {
        o.p = 0;
        wrapAt = tHit;
      } else {
        // Step off the breakpoint so the next search starts beyond it.
        o.p = bp + 1e-12;
      }
      t = tHit;
    }
    if (o.p >= 1) o.p -= 1;
    return wrapAt;
  }

  /** `advance` for a whole sample of a free-running basic wave run backwards by FM (`inc` < 0). */
  retreat(o, acc, inc) {
    const ib = innerBreak(o.wave, o.width);
    let t = 0;
    let guard = 4;
    while (guard-- > 0) {
      const bp = ib > 0 && o.p > ib ? ib : 0;
      const hit = t + (bp - o.p) / inc;
      if (hit > 1) {
        o.p += inc * (1 - t);
        return;
      }
      const below = bp > 0 ? bp : 1;
      const dv = value(o.wave, below - EPS, o.width) - value(o.wave, bp + EPS, o.width);
      const ds = (slope(o.wave, below - EPS) - slope(o.wave, bp + EPS)) * inc;
      if (dv > 1e-7 || dv < -1e-7 || ds > 1e-9 || ds < -1e-9) this.edge(acc, hit, dv, ds, 0, false);
      o.p = below - 1e-12;
      t = hit;
    }
  }

  /**
   * A wave or width change between blocks is a jump at the current phase like any
   * other. Only the value is corrected — the slope change of a wave switch is a
   * one-off, far smaller than the step itself. A custom wave whose tables have not
   * arrived leaves the old one playing (custom-waves.md REQ-one-table-serves-every-pair).
   */
  retarget(o, acc, wave, width, posted) {
    let shape = null;
    if (wave >= TABLE) {
      if (posted !== null && posted.wave === wave) shape = posted;
      else { wave = o.wave; shape = o.shape; }
    }
    if (wave === o.wave && width === o.width && shape === o.shape) return;
    const was = valueAt(o, o.p);
    o.wave = wave;
    o.width = width;
    o.shape = shape;
    const dv = valueAt(o, o.p) - was;
    // Just before this block's first sample, so that sample carries the new shape.
    if (dv !== 0) this.emit(acc, 1 - 1e-9, dv, 0);
  }

  /**
   * The sync event itself, at time `u` in the current sample: the slave jumps
   * to the start of its cycle, so its value, slope and (for a sine) curvature
   * all jump. `advance` resumes from phase 0 over the rest of the sample, which
   * is what keeps the master's overshoot (REQ-the-reset-keeps-the-overshoot).
   */
  syncSlave(u, inc) {
    const s = this.s;
    if (s.wave >= TABLE) { this.syncTable(u, inc); return; }
    const dv = value(s.wave, EPS, s.width) - value(s.wave, s.p, s.width);
    const ds = (slope(s.wave, EPS) - slope(s.wave, s.p)) * inc;
    const dc = (curve(s.wave, EPS) - curve(s.wave, s.p)) * inc * inc;
    this.edge(this.acc1, u, dv, ds, dc, this.soft);
    s.p = 0;
  }

  /** `syncSlave` for a posted shape: its slope and curvature are read off the table, one entry apart. */
  syncTable(u, inc) {
    const s = this.s;
    const h = 1 / s.shape.n;
    const a0 = tableAt(s, -h), a1 = tableAt(s, 0), a2 = tableAt(s, h);
    const b0 = tableAt(s, s.p - h), b1 = tableAt(s, s.p), b2 = tableAt(s, s.p + h);
    const k = inc / h;
    const ds = ((a2 - a0) - (b2 - b0)) * 0.5 * k;
    const dc = ((a2 - 2 * a1 + a0) - (b2 - 2 * b1 + b0)) * k * k;
    this.edge(this.acc1, u, a1 - b1, ds, dc, this.soft);
    s.p = 0;
  }

  /**
   * One discontinuity at time `u`. Not `soft`: band-limited residuals for all
   * three jumps. `soft` (the slave's, in soft mode): the value jump `dv` glides
   * instead, over `SOFT_ROUND` of the slave's period, handing back to the
   * band-limited step where that glide would be too short to band-limit
   * (REQ-soft-sync-rounds-every-slave-edge). The width is read from `this.wInc`,
   * a per-sample field rather than an argument, to keep the hot path lean.
   *
   * The period is `wInc`'s, not the instantaneous `inc`: a glide longer than
   * the gap to the next edge lets the unsmoothed ramps outrun the lagging drops,
   * and they pile up. FM can stall the slave for a moment (`inc` near 0) while
   * the master keeps resetting it, so the width follows the pre-FM pitch and
   * never exceeds `SOFT_ROUND` of the master's period.
   */
  edge(acc, u, dv, ds, dc, soft) {
    if (!soft || dv === 0) { this.emit(acc, u, dv, ds, dc); return; }
    const wInc = this.wInc;
    const w = wInc > 0 ? SOFT_ROUND / wInc : SOFT_W_MAX;
    if (w <= SOFT_W_STEP) {
      this.emit(acc, u, dv, ds, dc);
      return;
    }
    const a = w >= SOFT_W_GLIDE ? 1 : (w - SOFT_W_STEP) / (SOFT_W_GLIDE - SOFT_W_STEP);
    this.emit(acc, u, dv * (1 - a), ds, dc);
    this.glide(acc, u, dv * a, w < SOFT_W_MAX ? w : SOFT_W_MAX);
  }

  /**
   * The jump `dv` at time `u` eases in along a raised cosine over `w` samples:
   * the naive wave already carries the jump, so the correction is the part not
   * yet reached, `-dv·(1 + cos(πx/w))/2` at time x after it.
   */
  glide(acc, u, dv, w) {
    for (let k = 0; ; k++) {
      const x = k + 1 - u;
      if (x >= w) break;
      acc[(this.n + k) & RING_MASK] -= dv * 0.5 * (1 + Math.cos((Math.PI * x) / w));
    }
    // The raised cosine's value and slope are continuous at both ends, but its
    // curvature jumps by dv·π²/(2w²) at each: band-limit those two corners.
    const dc = (dv * Math.PI * Math.PI) / (2 * w * w);
    this.emit(acc, u, 0, 0, dc);
    const end = u + w;
    const kEnd = Math.floor(end);
    this.emit(acc, end - kEnd, 0, 0, dc, kEnd);
  }

  process(_inputs, outputs, params) {
    const out0 = outputs[0] && outputs[0][0];
    const out1 = outputs[1] && outputs[1][0];
    if (!out0 || !out1) return true;
    const len = out0.length;
    // `< 0.5` for idle, so anything odd reads as active: CPU, never a note.
    const gate = params.active;
    const on = !(gate && gate[0] < 0.5);
    if (on && !this.active) this.reset();
    this.active = on;
    if (!on) {
      out0.fill(0);
      out1.fill(0);
      return true;
    }

    const freq = params.frequency;
    const det = params.detune;
    const sync = params.syncPitch;
    const fm = params.fm;
    const mCents = finiteOr(params.masterCents[0], 0);
    const sCents = finiteOr(params.slaveCents[0], 0);
    const mode = Math.round(finiteOr(params.mode[0], MODE_HARD));
    const w1 = waveIndex(params.wave1[0]);
    const w2 = waveIndex(params.wave2[0]);
    const pw1 = widthOf(params.width1[0]);
    const pw2 = widthOf(params.width2[0]);
    const mo1 = params.morph1, mo2 = params.morph2;
    const half = this.half;
    const soft = (this.soft = mode === MODE_SOFT);
    const synced = mode === MODE_HARD || soft;

    this.retarget(this.m, this.acc0, w1, pw1, shapes[0]);
    this.retarget(this.s, this.acc1, w2, pw2, shapes[1]);
    const mTable = this.m.wave >= TABLE, sTable = this.s.wave >= TABLE;
    // FM may run this slave backwards (custom-waves.md REQ-a-custom-carrier-is-through-zero).
    const through = sTable || (!synced && this.s.wave !== SQUARE);

    // Level gains, ramped linearly across the block from where the last one ended.
    const t0 = synced ? 1 : nativeLevel(this.m.wave, this.m.width);
    const t1 = synced ? 1 : nativeLevel(this.s.wave, this.s.width);
    if (this.gSnap) { this.g0 = t0; this.g1 = t1; this.gSnap = false; }
    let g0 = this.g0, g1 = this.g1;
    const dg0 = (t0 - g0) / len, dg1 = (t1 - g1) / len;
    this.g0 = t0;
    this.g1 = t1;
    // FM's modulator is the master at the level it is heard at, as the native path's
    // is (it reads osc1.signal), so freeing the pair does not change the FM depth.
    const mGain = t0;

    // The two per-block pitch constants; the a-rate parts are folded in per sample.
    const mK = exp2(mCents / 1200) / sampleRate;
    const sK = exp2(sCents / 1200) / sampleRate;
    const fFull = freq.length > 1, dFull = det.length > 1, spFull = sync.length > 1;
    const fmFull = fm !== undefined && fm.length > 1;
    const fm0 = fm !== undefined ? fm[0] : 0;
    const maxInc = MAX_INC;

    for (let i = 0; i < len; i++) {
      // NaN-safe by construction: every comparison below maps NaN to the safe
      // branch, so no per-sample isFinite is needed (the block-end guard backs it up).
      const f = fFull ? freq[i] : freq[0];
      const d = dFull ? det[i] : det[0];
      let sp = synced ? (spFull ? sync[i] : sync[0]) : 0;
      sp = sp > SYNC_MIN ? (sp < SYNC_MAX ? sp : SYNC_MAX) : SYNC_MIN;

      if (d !== this.lastD) { this.lastD = d; this.lastDE = exp2(d / 1200); }
      if (sp !== this.lastSp) { this.lastSp = sp; this.lastSpE = exp2(sp / 12); }
      const base = f * this.lastDE;
      let mInc = base * mK;
      let sInc = base * this.lastSpE * sK;
      // Before FM: what a soft glide's width follows (see `edge`).
      const sNom = sInc < maxInc ? sInc : maxInc;
      // Linear FM: the slave's frequency moves by β master-frequencies per unit of
      // master signal. Unless `through`, the clamp below stops it at 0 Hz. NaN
      // fails both comparisons and lands on 0, so a bad β is simply no FM.
      let b = fmFull ? fm[i] : fm0;
      b = b > -FM_MAX ? (b < FM_MAX ? b : FM_MAX) : (b <= -FM_MAX ? -FM_MAX : 0);
      if (b !== 0) sInc += b * mInc * this.mPrev;
      mInc = mInc > 0 ? (mInc < maxInc ? mInc : maxInc) : 0;
      sInc = sInc > 0 ? (sInc < maxInc ? sInc : maxInc)
        // NaN is still 0.
        : through && sInc < 0 ? (sInc > -maxInc ? sInc : -maxInc) : 0;
      if (mTable) {
        this.m.morph = morphOf(mo1.length > 1 ? mo1[i] : mo1[0]);
        pickTables(this.m, mInc);
      }
      if (sTable) {
        this.s.morph = morphOf(mo2.length > 1 ? mo2[i] : mo2[0]);
        pickTables(this.s, sInc < 0 ? -sInc : sInc);
      }
      this.wInc = sNom > mInc ? sNom : mInc;

      const reset = this.advance(this.m, this.acc0, 0, 1, mInc, false);
      if (reset >= 0 && synced) {
        // The slave runs up to the master's wrap, is synced there, then runs on.
        this.advance(this.s, this.acc1, 0, reset, sInc, soft);
        this.syncSlave(reset, sInc);
        this.advance(this.s, this.acc1, reset, 1, sInc, soft);
      } else if (sInc < 0 && !sTable) {
        this.retreat(this.s, this.acc1, sInc);
      } else {
        this.advance(this.s, this.acc1, 0, 1, sInc, soft);
      }

      if (sTable && this.s.p < 0) this.s.p += 1;

      const slot = this.n & RING_MASK;
      const mv = mTable ? tableAt(this.m, this.m.p) : value(this.m.wave, this.m.p, this.m.width);
      this.mPrev = mv * mGain;
      this.acc0[slot] += mv;
      this.acc1[slot] += sTable ? tableAt(this.s, this.s.p) : value(this.s.wave, this.s.p, this.s.width);
      const outSlot = (this.n - half) & RING_MASK;
      const y0 = this.acc0[outSlot];
      const x1 = this.acc1[outSlot];
      this.acc0[outSlot] = 0;
      this.acc1[outSlot] = 0;
      const y1 = x1 - this.dcX + this.dcR * this.dcY;
      this.dcX = x1;
      this.dcY = y1;
      g0 += dg0;
      g1 += dg1;
      const z0 = y0 * g0, z1 = y1 * g1;
      // NaN passes both compares untouched, for the block-end guard below.
      out0[i] = z0 > OUT_MAX ? OUT_MAX : z0 < -OUT_MAX ? -OUT_MAX : z0;
      out1[i] = z1 > OUT_MAX ? OUT_MAX : z1 < -OUT_MAX ? -OUT_MAX : z1;
      this.n++;
    }

    // The DC blocker decays geometrically toward 0 once the pair goes quiet; flush
    // it before it crawls through the subnormal range (−400 dB: inaudible either way).
    if (this.dcY > -1e-20 && this.dcY < 1e-20) this.dcY = 0;

    // Stable (ADR-010): anything non-finite that slipped through resets the pair
    // rather than latching NaN into the filter downstream.
    if (!Number.isFinite(out0[len - 1]) || !Number.isFinite(out1[len - 1])) {
      this.reset();
      this.m = makeOsc();
      this.s = makeOsc();
      out0.fill(0);
      out1.fill(0);
    }
    return true;
  }
}

/** 2^n for `exp2`'s rounded integer part, n ∈ [-64, 64]. */
const POW2 = new Float64Array(129);
for (let i = 0; i < 129; i++) POW2[i] = Math.pow(2, i - 64);

/**
 * 2^x by a degree-6 Taylor polynomial on the rounded fraction, |f| <= 0.5:
 * relative error ~1e-7, i.e. under 0.0002 cents — far cheaper than Math.pow,
 * which dominated the loop under vibrato. Out-of-table exponents clamp.
 */
function exp2(x) {
  let n = Math.round(x);
  const f = x - n;
  n = n < -64 ? -64 : n > 64 ? 64 : n;
  const p = 1 + f * (0.6931471805599453 + f * (0.2402265069591007 + f * (0.05550410866482158
    + f * (0.009618129107628477 + f * (0.0013333558146428443 + f * 0.00015403530393381606)))));
  return p * POW2[n + 64];
}

function finiteOr(v, d) {
  return Number.isFinite(v) ? v : d;
}

function waveIndex(v) {
  const i = Math.round(finiteOr(v, SAW));
  return i < 0 ? 0 : i > WAVE_MAX ? WAVE_MAX : i;
}

// 0.5..0.95 mirrors PWM_MIN_WIDTH / PWM_MAX_WIDTH in src/audio/oscillator.ts, which a
// worklet cannot import — change both together.
function widthOf(v) {
  const w = finiteOr(v, 0.5);
  return w < 0.5 ? 0.5 : w > 0.95 ? 0.95 : w;
}

registerProcessor('sync-osc', SyncOscProcessor);
