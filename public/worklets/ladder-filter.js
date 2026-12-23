// The voice filter's selectable models, sharing one processor (ADR-016, ADR-030):
//   model 0 = GROWL  — Moog-style, per-stage saturation (ladder-filter.md)
//   model 1 = SCREAM — bass-preserving multimode      (filter-models.md)
//   model 2 = SVF    — 12 dB state-variable, LP/notch/HP (svf-filter.md)
//   model 3 = RASP  — Sallen-Key LP, clipping feedback, serial HP (rasp-filter.md)
//   model 4 = ACID  — coupled 4-pole diode ladder, 303-style (acid-filter.md)
//   model 5 = FORMANT — four vowel band-passes (formant-filter.md)
//   model 6 = COMB   — tuned feedback comb, Karplus-Strong style (comb-filter.md)
//   model 7 = DUAL — two SVFs, routed and mixed by SHAPE, with feedback (svf-filter.md)
// The model table and its categories are filter-models.md. The model branch sits
// OUTSIDE the sample loop, once per render quantum, so each model's recurrence is
// its own loop: GROWL's stays bit-identical to the frozen naive reference, and
// GROWL and SCREAM both stay bit-identical to the two-model worklet
// (filter-models.md REQ-the-first-two-models-are-frozen).
//
// Cutoff is expressed as a MIDI note number (linear-in-pitch), so envelope/LFO
// modulators can sum in semitones via Web Audio's AudioParam input summation.
//
// Saturation (GROWL): a cheap, bounded, odd-symmetric rational nonlinearity is
// applied at the input *and* at every pole — the transistor-ladder character
// that gives smooth overdrive and self-limiting self-oscillation. `sat'(0) === 1`,
// so at low level / low resonance the response matches the linear ladder
// (existing presets are preserved). The feedback is taken from saturated states
// so the loop is bounded — it cannot run away to NaN regardless of resonance.

// Bounded to ±1, slope 1 at the origin. Cheaper than tanh (no transcendental).
function sat(x) {
  return x / (1 + Math.abs(x));
}

// Make-up gain to offset the passband level lost as resonance rises (GROWL).
const RES_MAKEUP = 0.25;

/**
 * A pole state below −400 dB is 0. A gated or silent voice's poles decay
 * geometrically, and the last stretch to zero runs through the subnormal range,
 * where every multiply is slow; flushing at block end is inaudible either way.
 */
function flush(x) {
  return x > -1e-20 && x < 1e-20 ? 0 : x;
}

// SCREAM's input rail. The GROWL's stages feed back sat(s_n), so at DC
// sat(s_n) === v and the state settles at sat^-1(v) — the cascade *undoes* the
// input saturation, which is why GROWL measures near-unity at low
// frequency despite saturating every stage. SCREAM's stages are linear, so
// nothing undoes it: sat() at the input would show up directly as level-
// dependent compression, the exact growl SCREAM exists not to have. So SCREAM
// saturates against a wider rail — slope 1 at the origin, bounded to ±3, which
// is transparent at instrument levels (~1.5 dB at a 0.5 peak) while `drive`
// still bites hard when pushed (~6 dB at drive 6).
const SCREAM_HEADROOM = 3;
function satWide(x) {
  return SCREAM_HEADROOM * sat(x / SCREAM_HEADROOM);
}

// SCREAM (filter-models.md REQ-scream-preserves-the-low-end): resonance compensation as a *pre*-gain on the
// loop input rather than a post-gain on the output. GROWL's closed-loop DC
// gain is 1/(1+res), so a (1 + res*BASS_COMP) pre-gain pins it at 1 — the body
// stays put as the peak rises, instead of sagging under it. 1 is exact unity.
const BASS_COMP = 1;
// Level match against GROWL at the *default* resonance (0.5), so flipping the
// switch is an A/B of character, not of loudness (filter-models.md REQ-scream-trim-matches-the-levels). Above that SCREAM is
// louder — that is filter-models.md REQ-scream-preserves-the-low-end working. Dialled by ear, like RES_MAKEUP (ADR-010).
const SCREAM_TRIM = 0.85;

// SCREAM pole-mix anchors (filter-models.md REQ-shape-morphs-the-pole-mix), as coefficients over [v, s0, s1, s2, s3].
// Binomial — HP_n is (1 - LP)^n applied to the loop input — so the four stage
// outputs the cascade already computed yield LP24/LP12/BP12/HP24 for ~5 mul.
// Feedback always stays on s3, so the resonant peak tracks cutoff in every mode.
const SHAPE_ANCHORS = [
  [0, 0, 0, 0, 1],    // 0.00  LP24  dark
  [0, 0, 1, 0, 0],    // 0.33  LP12  open
  [0, 2, -2, 0, 0],   // 0.67  BP12  hollow
  [1, -4, 6, -4, 1],  // 1.00  HP24  thin
];

// Resolve the five mix coefficients for a shape position into `out`.
function mixCoeffs(shape, out) {
  const t = (shape < 0 ? 0 : shape > 1 ? 1 : shape) * 3;
  let seg = t | 0;
  if (seg > 2) seg = 2;
  const f = t - seg;
  const a = SHAPE_ANCHORS[seg];
  const b = SHAPE_ANCHORS[seg + 1];
  for (let k = 0; k < 5; k++) out[k] = a[k] + (b[k] - a[k]) * f;
}

// ---- Cutoff tables (ladder-filter.md REQ-the-cutoff-coefficient-is-a-table)

// Table cells per semitone. Each cell is a 4th-degree Taylor polynomial around
// its centre note, so a read is one lookup and four multiply-adds.
const CUT_CELLS = 8;
// The highest note read: the `cutoffNote` param's 135 plus DUAL's 24-semitone spread.
const CUT_NOTES = 160;
/** d(ln f)/d(note), and its powers over j! for the Taylor terms. */
const CUT_LN = Math.LN2 / 12;
const CUT_LN2 = (CUT_LN * CUT_LN) / 2, CUT_LN3 = (CUT_LN2 * CUT_LN) / 3, CUT_LN4 = (CUT_LN3 * CUT_LN) / 4;

/**
 * Tabulate a function of frequency over the note range. `taylor(w, out)` gives it
 * and its first four derivatives by ln(f) at `w` = radians per sample.
 * `maxNorm` is the highest f / sampleRate it may be read at; the clamps are kept
 * as notes, so a clamped read is the limit itself.
 */
function cutoffTable(taylor, maxNorm) {
  const toNote = (norm) => 69 + 12 * Math.log2((norm * sampleRate) / 440);
  const cells = CUT_NOTES * CUT_CELLS + 1;
  const c = new Float64Array(cells * 5);
  const d = new Float64Array(5);
  for (let i = 0; i < cells; i++) {
    taylor((2 * Math.PI * 440 * Math.pow(2, (i / CUT_CELLS - 69) / 12)) / sampleRate, d);
    const p = i * 5;
    c[p] = d[0];
    c[p + 1] = d[1] * CUT_LN;
    c[p + 2] = d[2] * CUT_LN2;
    c[p + 3] = d[3] * CUT_LN3;
    c[p + 4] = d[4] * CUT_LN4;
  }
  return { c, lo: Math.max(0, toNote(0.0001)), hi: Math.min(CUT_NOTES, toNote(maxNorm)) };
}

/** 1 - e^-w. */
const POLE = cutoffTable((w, d) => {
  const g = Math.exp(-w);
  d[0] = 1 - g;
  d[1] = w * g;
  d[2] = (w - w * w) * g;
  d[3] = (w - 3 * w * w + w * w * w) * g;
  d[4] = (w - 7 * w * w + 6 * w * w * w - w * w * w * w) * g;
}, 0.49);
/** tan(w / 2). */
const TAN = cutoffTable((w, d) => {
  const v = w / 2;
  const t = Math.tan(v), s = 1 + t * t;
  const a = v * s, b = v * v * t * s, e = v * v * v * s * (1 + 3 * t * t);
  d[0] = t;
  d[1] = a;
  d[2] = a + 2 * b;
  d[3] = a + 6 * b + 2 * e;
  d[4] = a + 14 * b + 12 * e + 8 * v * v * v * v * t * s * (2 + 3 * t * t);
}, 0.45);
/** The period in samples, for COMB. */
const PERIOD = cutoffTable((w, d) => {
  const p = (2 * Math.PI) / w;
  d[0] = p; d[1] = -p; d[2] = p; d[3] = -p; d[4] = p;
}, 1);

/** Read a cutoff table at a note. */
function cutoffAt(t, note) {
  const n = note < t.lo ? t.lo : note > t.hi ? t.hi : note;
  const i = (n * CUT_CELLS + 0.5) | 0;
  const r = n - i / CUT_CELLS;
  const c = t.c;
  const p = i * 5;
  return c[p] + r * (c[p + 1] + r * (c[p + 2] + r * (c[p + 3] + r * c[p + 4])));
}

// MIDI note → Hz (clamped just under Nyquist) → one-pole coefficient. Every path
// calls this one expression, so a hoisted constant block is bit-exact with the
// per-sample path (REQ-filter-coefficients-hoist-per-block).
function poleCoef(note) {
  return cutoffAt(POLE, note);
}

// The model switch's crossfade (filter-models.md REQ-a-model-switch-crossfades).
const MODEL_XF_S = 0.005;
// The fade into a model starting from rest (REQ-a-switch-into-a-model-starts-it-clean):
// longer, and an S-curve rather than a line, because the line's corner at its
// start multiplies (incoming - outgoing), which from rest is the whole signal.
const MODEL_XF_FRESH_S = 0.01;

// Every index the model table reserves (filter-models.md "The model table"): the
// `model` param spans them all, whether or not a loop exists yet.
const MODEL_INDEX_MAX = 7;

// One channel's filter state, cut into per-model slot ranges
// (filter-models.md REQ-models-own-their-state). GROWL and SCREAM share 0..7:
// 4 pole states + GROWL's 4 carried saturations (REQ-the-sat-carry-is-per-sample).
// SCREAM uses slots 0..3 and 7 (the half-sample feedback tap); slots 4..6 are the
// GROWL-only carries, re-primed whenever the model changes (REQ-the-filter-worklet-is-mono).
// A later model appends its own range; STATE_SLOTS is the end of the last one.
// SVF's two integrators (svf-filter.md): band, low.
const SVF_AT = 8;
// RASP's five one-poles (rasp-filter.md): LPF1, LPF2, the feedback HPF, two serial HPs.
const RASP_AT = 10;
// ACID's four integrator states (acid-filter.md).
const ACID_AT = 15;
// FORMANT's four band-passes, two integrators each (formant-filter.md).
const FORMANT_AT = 19;
// COMB's write index, smoothed delay and damping state (comb-filter.md); its delay
// line lives beside the state array.
const COMB_AT = 27;
// DUAL's two filters' integrators and its last output (svf-filter.md "DUAL").
const DUAL_AT = 30;
const STATE_SLOTS = 35;
// [first slot, end) per model, by index. Its length is the number of models
// that have a loop.
const MODEL_SLOTS = [
  [0, 8], // 0 GROWL
  [0, 8], // 1 SCREAM — shared with GROWL
  [SVF_AT, SVF_AT + 2], // 2 SVF
  [RASP_AT, RASP_AT + 5], // 3 RASP
  [ACID_AT, ACID_AT + 4], // 4 ACID
  [FORMANT_AT, FORMANT_AT + 8], // 5 FORMANT
  [COMB_AT, COMB_AT + 3], // 6 COMB
  [DUAL_AT, DUAL_AT + 5], // 7 DUAL
];

function newChannelState() {
  return new Float64Array(STATE_SLOTS);
}

/** Whether two models run on the same slots (only GROWL and SCREAM do). */
function sharesState(a, b) {
  return a <= 1 && b <= 1;
}

/** The model a raw `model` param value runs (REQ-an-unknown-model-index-runs-growl). */
function modelIndex(v) {
  const m = Math.round(v);
  return m >= 0 && m < MODEL_SLOTS.length ? m : 0;
}

/** Zero model `m`'s own slots in channel state `s`. */
function clearModel(s, m) {
  const r = MODEL_SLOTS[m];
  s.fill(0, r[0], r[1]);
}

class LadderFilterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'cutoffNote',
        defaultValue: 110,
        minValue: 0,
        maxValue: 135,
        automationRate: 'a-rate',
      },
      {
        name: 'resonance',
        defaultValue: 0,
        minValue: 0,
        maxValue: 4.2,
        automationRate: 'a-rate',
      },
      {
        name: 'drive',
        defaultValue: 1,
        minValue: 0.5,
        maxValue: 8,
        automationRate: 'k-rate',
      },
      // Which model runs (filter-models.md REQ-filter-model-is-a-discrete-param). k-rate: the branch is per
      // block, never per sample. Defaults to 0 = GROWL, so a node nobody has
      // told about models behaves exactly as it always did (ADR-006).
      {
        name: 'model',
        defaultValue: 0,
        minValue: 0,
        maxValue: MODEL_INDEX_MAX,
        automationRate: 'k-rate',
      },
      // SCREAM pole-mix morph (filter-models.md REQ-shape-morphs-the-pole-mix). a-rate so the LFO can sum into it and
      // sweep the filter's *type*; ignored entirely by the GROWL path (filter-models.md REQ-shape-is-scream-only).
      {
        name: 'shape',
        defaultValue: 0,
        minValue: 0,
        maxValue: 1,
        automationRate: 'a-rate',
      },
      // The idle gate (ladder-filter.md REQ-the-filter-idles-when-gated). An
      // AudioParam, not a port message, so it is set on the same clock as the
      // envelope that opens the VCA (REQ-the-gate-is-scheduled-not-messaged).
      // Defaults to 1, so a missed idle write can only cost CPU, never a note.
      {
        name: 'active',
        defaultValue: 1,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor() {
    super();
    // Per-channel state, 8 slots (REQ-the-sat-carry-is-per-sample):
    //   0..3  the four pole states s0..s3
    //   4..6  sat(s0), sat(s1), sat(s2) carried from the previous sample
    //   7     sat(s3) from the previous sample — the feedback's half-sample tap
    // The carried saturations are not extra state: each is exactly the value the
    // previous sample already computed, so caching them is a pure speed change.
    // sat(0) === 0, so zeroing the whole array leaves it self-consistent.
    this.state = [newChannelState(), newChannelState()];
    // Idle gating: the voice's oscillators feed us forever and the amp VCA is
    // downstream, so silence detection can never fire — the host drives the
    // `active` param instead. Whether the last block ran, so the active-to-idle
    // edge can zero the state exactly once.
    this.wasActive = true;
    // Block-constant cutoff cache (REQ-filter-coefficients-hoist-per-block): the pole coefficient `g` only
    // depends on the cutoff value, so when a block is all-equal we compute it
    // once and reuse it across blocks until the value changes. NaN forces the
    // first compute.
    this.lastCutoff = NaN;
    this.lastG = 0;
    // Block-constant shape cache (filter-models.md REQ-mix-coefficients-resolve-once-per-block), the same trick as the cutoff hoist.
    this.lastShape = NaN;
    this.coef = new Float64Array(5);
    // Scratch for the per-sample fallback when shape is genuinely modulated.
    this.coefScratch = new Float64Array(5);
    // The model crossfade (filter-models.md REQ-a-model-switch-crossfades): the
    // model the last block ran (-1 = none yet, so the first block has nothing to
    // fade from), the outgoing model and a copy of the state it runs on, and how
    // far into the fade we are (`xfPos === xfLen` = not fading).
    this.model = -1;
    this.xfFrom = 0;
    this.xfState = [newChannelState(), newChannelState()];
    this.xfLenShared = Math.max(1, Math.round(sampleRate * MODEL_XF_S));
    this.xfLenFresh = Math.max(1, Math.round(sampleRate * MODEL_XF_FRESH_S));
    this.xfLen = this.xfLenShared;
    this.xfPos = this.xfLen;
    this.xfOut = new Float32Array(128);
    // The incoming model's input during a fresh fade, ramped in on the same curve
    // (filter-models.md REQ-a-switch-into-a-model-starts-it-clean).
    this.xfIn = new Float32Array(128);
    // A block holding a bad sample, cleaned (REQ-a-bad-sample-never-reaches-the-filter).
    this.clean = new Float32Array(128);
    // Whether the outgoing model of the current fade runs on the copy in
    // `xfState` (GROWL <-> SCREAM, which share slots) or on its own live slots
    // (every other pair, REQ-a-switch-into-a-model-starts-it-clean).
    this.xfShared = true;
    // Bit m set = model m has run since its slots were last cleared, so the idle
    // gate clears only what is dirty (REQ-models-own-their-state).
    this.ran = 0;
    // The previous block's drive (ladder-filter.md REQ-drive-moves-without-a-step);
    // NaN until a block has run, so the first block never ramps.
    this.lastDrive = NaN;
    // The per-block values both model runners read — filled once per process()
    // so a crossfade's second run sees exactly what the first one did.
    this.blk = {
      sr: sampleRate, cutoffConst: true, gBlock: 0, cutoffArr: null, resArr: null,
      resStatic: true, drive0: 1, dStep: 0, shapeConst: true, shapeArr: null,
      coef: this.coef, scratch: this.coefScratch,
      svfConst: true, svfResConst: true, svfCoef: new Float64Array(4), svfTmp: new Float64Array(4),
      raspConst: true, raspCoef: new Float64Array(6), raspTmp: new Float64Array(6),
      acidCutConst: true, acidCoef: new Float64Array(12), acidTmp: new Float64Array(12),
      acidResConst: true, acidK: 0,
      formNodes: new Float64Array(12 * 9), formFlat: true,
      formState: new Float64Array(8), formCoef: new Float64Array(24),
      combResConst: true, combBuf: /** @type {Float32Array | null} */ (null),
      dualConst: true, dualMixConst: true, dualCoef: new Float64Array(18), dualTmp: new Float64Array(18),
    };
    // DUAL's block-constant coefficient cache (svf-filter.md REQ-dual-coefficients-hoist-per-block).
    this.dualCut = NaN;
    this.dualRes = NaN;
    this.dualShape = NaN;
    // COMB's delay lines, one per channel (comb-filter.md REQ-comb-delay-covers-every-note):
    // the first allocated here, with the processor, so selecting COMB never
    // allocates on the audio thread for the mono voice.
    this.combBufs = [new Float32Array(combBufferLength(sampleRate))];
    // FORMANT's coefficient nodes (formant-filter.md REQ-formant-is-click-free-under-modulation):
    // where the last block ended, whether FORMANT ran then, and the held target's cache.
    this.formLast = new Float64Array(12);
    this.formLive = false;
    this.formTarget = new Float64Array(12);
    this.formCut = NaN;
    this.formRes = NaN;
    this.formShape = NaN;
    // ACID's caches (acid-filter.md REQ-acid-coefficients-hoist-per-block): the
    // ladder's factors on the cutoff, k on the resonance.
    this.acidCut = NaN;
    this.acidRes = NaN;
    // RASP's block-constant coefficient cache (rasp-filter.md REQ-rasp-coefficients-hoist-per-block).
    this.raspCut = NaN;
    this.raspRes = NaN;
    this.raspShape = NaN;
    // SVF's block-constant coefficient cache (svf-filter.md REQ-svf-coefficients-hoist-per-block),
    // keyed on the cutoff and resonance it was solved for; NaN forces the first solve.
    this.svfCut = NaN;
    this.svfRes = NaN;
  }

  /** Channel `ch`'s comb delay line, allocated on first use past the first (comb-filter.md). */
  combBufFor(ch) {
    let b = this.combBufs[ch];
    if (!b) {
      b = new Float32Array(combBufferLength(sampleRate));
      this.combBufs[ch] = b;
    }
    return b;
  }

  /**
   * `x` itself when every sample is finite, else a copy with the bad ones at 0
   * (ladder-filter.md REQ-a-bad-sample-never-reaches-the-filter). x · 0 is NaN for
   * NaN and ±Infinity, so one sum tests the whole block without a branch.
   */
  finite(x) {
    const n = x.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += x[i] * 0;
    if (sum === 0) return x;
    if (this.clean.length !== n) this.clean = new Float32Array(n);
    const out = this.clean;
    for (let i = 0; i < n; i++) out[i] = x[i] - x[i] === 0 ? x[i] : 0;
    return out;
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    // The idle gate (REQ-the-filter-idles-when-gated). `< 0.5` rather than
    // `>= 0.5` for "idle", so anything odd reads as active: CPU, never a note.
    const gate = params.active;
    if (gate && gate[0] < 0.5) {
      if (this.wasActive) {
        // Zero state so reactivation starts from a clean filter — and forget
        // the model and drive, so it also starts with no fade and no ramp,
        // exactly like a freshly constructed processor.
        this.wasActive = false;
        for (const s of this.state) {
          if (!s) continue;
          for (let m = 0; m < MODEL_SLOTS.length; m++) if (this.ran & (1 << m)) clearModel(s, m);
        }
        if (this.ran & (1 << 6)) for (const b of this.combBufs) if (b) b.fill(0);
        this.ran = 0;
        this.formLive = false;
        this.model = -1;
        this.xfPos = this.xfLen;
        this.lastDrive = NaN;
      }
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    this.wasActive = true;

    const channels = output.length;
    const len = output[0].length;
    const k = this.blk;
    const cutoffArr = params.cutoffNote;
    const resArr = params.resonance;
    k.cutoffArr = cutoffArr;
    k.resArr = resArr;
    k.resStatic = resArr.length === 1;

    // Drive (ladder-filter.md REQ-drive-moves-without-a-step): k-rate, so a new
    // value arrives once per block. A changed one ramps across this block from
    // the last block's value instead of stepping; a held one takes the plain
    // path, so a constant drive is bit-identical to the frozen reference.
    const drive = params.drive[0];
    const dPrev = this.lastDrive;
    this.lastDrive = drive;
    if (dPrev === dPrev && dPrev !== drive) {
      k.drive0 = dPrev;
      k.dStep = (drive - dPrev) / len;
    } else {
      k.drive0 = drive;
      k.dStep = 0;
    }

    // Block-constant cutoff hoist (REQ-filter-coefficients-hoist-per-block): the env is always wired to
    // cutoffNote, so the host hands us a full 128-length array — but it is
    // all-equal whenever the cutoff is held/unmodulated (the common case). Then
    // the pole coefficient `g` is read once per
    // block and cached across blocks, instead of per sample × channel. Full
    // scan with early exit, so a genuinely modulated block pays ~1 compare and
    // falls back to the per-sample path below.
    const c0 = cutoffArr[0];
    let cutoffConst = true;
    for (let i = 1; i < cutoffArr.length; i++) {
      if (cutoffArr[i] !== c0) { cutoffConst = false; break; }
    }
    let gBlock = 0;
    if (cutoffConst) {
      if (c0 !== this.lastCutoff) {
        this.lastCutoff = c0;
        this.lastG = poleCoef(c0);
      }
      gBlock = this.lastG;
    }
    k.cutoffConst = cutoffConst;
    k.gBlock = gBlock;

    // Which model runs this block (filter-models.md REQ-both-models-live-in-one-worklet). One lookup per
    // render quantum, never per sample.
    let model = modelIndex(params.model[0]);
    // A switch that arrives mid-fade waits for the fade to finish (at most
    // MODEL_XF_FRESH_S), unless both ends share GROWL and SCREAM's slots, which
    // restart their fade as they always have (frozen): cutting a fade would drop
    // the outgoing model and jump the half-faded one, and X -> Y -> X would clear
    // X's slots while X still sounds (filter-models.md REQ-a-switch-into-a-model-starts-it-clean).
    if (model !== this.model && this.model >= 0 && this.xfPos < this.xfLen &&
        !(this.xfShared && sharesState(this.model, model))) {
      model = this.model;
    }

    // A switch (filter-models.md REQ-a-model-switch-crossfades): the outgoing
    // model goes on running for MODEL_XF_S, faded out under the incoming one.
    // GROWL <-> SCREAM share slots, so the outgoing one runs on a copy and the
    // incoming one carries on from the shared state. Any other pair: the
    // incoming model starts from rest on its own slots, and the outgoing one
    // runs on its own live slots (REQ-a-switch-into-a-model-starts-it-clean).
    if (model !== this.model) {
      if (this.model >= 0) {
        const shared = sharesState(this.model, model);
        for (let ch = 0; ch < channels; ch++) {
          let s = this.state[ch];
          if (!s) { s = newChannelState(); this.state[ch] = s; }
          if (shared) {
            let o = this.xfState[ch];
            if (!o) { o = newChannelState(); this.xfState[ch] = o; }
            o.set(s);
          } else {
            clearModel(s, model);
            if (model === 6) this.combBufFor(ch).fill(0);
          }
        }
        this.xfFrom = this.model;
        this.xfShared = shared;
        this.xfLen = shared ? this.xfLenShared : this.xfLenFresh;
        this.xfPos = 0;
      }
      this.model = model;
    }
    this.ran |= 1 << model;
    const fading = this.xfPos < this.xfLen;

    // Block-constant shape hoist (filter-models.md REQ-mix-coefficients-resolve-once-per-block), the cutoff hoist's twin: the
    // array is one value while nothing is connected to `shape`, and all-equal
    // while nothing is sweeping it, the common case.
    // Resolved once per block and cached across blocks; a modulated block falls
    // back to the per-sample lerp inside the SCREAM loop.
    const shapeArr = params.shape;
    const sh0 = shapeArr[0];
    let shapeConst = true;
    for (let i = 1; i < shapeArr.length; i++) {
      if (shapeArr[i] !== sh0) { shapeConst = false; break; }
    }
    const polyRuns = model === 1 || (fading && this.xfFrom === 1);
    if (polyRuns && shapeConst && sh0 !== this.lastShape) {
      this.lastShape = sh0;
      mixCoeffs(sh0, this.coef);
    }
    k.shapeConst = shapeConst;
    k.shapeArr = shapeArr;

    // The later models solve their coefficients once per block while what they
    // depend on holds, cached across blocks; GROWL and SCREAM never pay the scan.
    const r0 = resArr[0];
    let resConst = true;
    if (model >= 2 || (fading && this.xfFrom >= 2)) {
      for (let i = 1; i < resArr.length; i++) {
        if (resArr[i] !== r0) { resConst = false; break; }
      }
    }

    // SVF (svf-filter.md REQ-svf-coefficients-hoist-per-block): cutoff + resonance.
    if (model === 2 || (fading && this.xfFrom === 2)) {
      k.svfConst = cutoffConst && resConst;
      k.svfResConst = resConst;
      if (k.svfConst && (c0 !== this.svfCut || r0 !== this.svfRes)) {
        this.svfCut = c0;
        this.svfRes = r0;
        svfSolve(svfG(c0), svfK(r0), k.svfCoef);
      }
    }

    // ACID (acid-filter.md REQ-acid-coefficients-hoist-per-block): the
    // ladder's factors on the cutoff, k on the resonance, each on its own.
    if (model === 4 || (fading && this.xfFrom === 4)) {
      k.acidCutConst = cutoffConst;
      if (cutoffConst && c0 !== this.acidCut) {
        this.acidCut = c0;
        acidSolve(c0, k.acidCoef);
      }
      k.acidResConst = resConst;
      if (resConst && r0 !== this.acidRes) {
        this.acidRes = r0;
        k.acidK = acidK(r0);
      }
    }

    // FORMANT (formant-filter.md REQ-formant-is-click-free-under-modulation):
    // coefficient nodes every FORMANT_NODE samples, solved once for every
    // channel; node 0 is where the last block ended.
    if (model === 5 || (fading && this.xfFrom === 5)) {
      const nodes = Math.ceil(len / FORMANT_NODE);
      if (k.formNodes.length < (nodes + 1) * 12) k.formNodes = new Float64Array((nodes + 1) * 12);
      const N = k.formNodes;
      if (!this.formLive) formantSolve(c0, r0, sh0, sampleRate, this.formLast, 0);
      for (let q = 0; q < 12; q++) N[q] = this.formLast[q];
      if (cutoffConst && resConst && shapeConst) {
        if (c0 !== this.formCut || r0 !== this.formRes || sh0 !== this.formShape) {
          this.formCut = c0;
          this.formRes = r0;
          this.formShape = sh0;
          formantSolve(c0, r0, sh0, sampleRate, this.formTarget, 0);
        }
        let same = true;
        for (let q = 0; q < 12; q++) if (this.formTarget[q] !== N[q]) { same = false; break; }
        k.formFlat = same;
        if (!same) {
          for (let j = 1; j <= nodes; j++) for (let q = 0; q < 12; q++) N[j * 12 + q] = this.formTarget[q];
        }
      } else {
        k.formFlat = false;
        for (let j = 1; j <= nodes; j++) {
          const at = Math.min(j * FORMANT_NODE, len) - 1;
          formantSolve(
            cutoffArr.length === 1 ? c0 : cutoffArr[at],
            resArr.length === 1 ? r0 : resArr[at],
            shapeArr.length === 1 ? sh0 : shapeArr[at],
            sampleRate, N, j * 12);
        }
      }
      // A flat block ends where it began; only a ramped one moves the end node.
      if (!k.formFlat) for (let q = 0; q < 12; q++) this.formLast[q] = N[nodes * 12 + q];
      this.formLive = true;
    } else {
      this.formLive = false;
    }

    // DUAL (svf-filter.md REQ-dual-coefficients-hoist-per-block): cutoff + resonance + SHAPE.
    if (model === 7 || (fading && this.xfFrom === 7)) {
      k.dualConst = cutoffConst && resConst && shapeConst;
      k.dualMixConst = resConst && shapeConst;
      if (k.dualConst && (c0 !== this.dualCut || r0 !== this.dualRes || sh0 !== this.dualShape)) {
        this.dualCut = c0;
        this.dualRes = r0;
        this.dualShape = sh0;
        dualSolve(c0, r0, sh0, k.dualCoef);
      }
    }

    // COMB reads resonance per sample only while it moves (comb-filter.md).
    k.combResConst = resConst;

    // RASP (rasp-filter.md REQ-rasp-coefficients-hoist-per-block): cutoff + resonance + SHAPE.
    if (model === 3 || (fading && this.xfFrom === 3)) {
      k.raspConst = cutoffConst && resConst && shapeConst;
      if (k.raspConst && (c0 !== this.raspCut || r0 !== this.raspRes || sh0 !== this.raspShape)) {
        this.raspCut = c0;
        this.raspRes = r0;
        this.raspShape = sh0;
        raspSolve(c0, r0, sh0, k.raspCoef);
      }
    }

    if (fading && this.xfOut.length !== len) this.xfOut = new Float32Array(len);
    if (fading && this.xfIn.length !== len) this.xfIn = new Float32Array(len);

    for (let ch = 0; ch < channels; ch++) {
      const inCh = input && input[ch] ? this.finite(input[ch]) : null;
      const outCh = output[ch];
      let s = this.state[ch];
      if (!s) {
        s = newChannelState();
        this.state[ch] = s;
      }
      if (model === 6 || (fading && this.xfFrom === 6)) k.combBuf = this.combBufFor(ch);
      // A model starting from rest is fed its input on the fade's S-curve, so its
      // filters never see a step: a band-pass hit by one rings at its centre
      // (REQ-a-switch-into-a-model-starts-it-clean).
      let feed = inCh;
      if (fading && !this.xfShared && inCh) {
        const n = this.xfLen;
        const ramp = this.xfIn;
        let p = this.xfPos;
        for (let i = 0; i < len; i++, p++) {
          const t = p + 1 >= n ? 1 : (p + 1) / n;
          ramp[i] = inCh[i] * (t * t * (3 - 2 * t));
        }
        feed = ramp;
      }
      runModel(model, s, feed, outCh, k);

      if (fading) {
        let o = s;
        if (this.xfShared) {
          o = this.xfState[ch];
          if (!o) { o = newChannelState(); this.xfState[ch] = o; }
        }
        const old = this.xfOut;
        runModel(this.xfFrom, o, inCh, old, k);
        // Equal-gain: the two models filter the same input, so their outputs
        // are correlated and an equal-gain fade holds the level. Linear between
        // GROWL and SCREAM (frozen), smoothstep into a model starting from rest.
        const n = this.xfLen;
        let p = this.xfPos;
        if (this.xfShared) {
          for (let i = 0; i < len && p < n; i++, p++) {
            outCh[i] = old[i] + (outCh[i] - old[i]) * ((p + 1) / n);
          }
        } else {
          for (let i = 0; i < len && p < n; i++, p++) {
            const t = (p + 1) / n;
            outCh[i] = old[i] + (outCh[i] - old[i]) * (t * t * (3 - 2 * t));
          }
        }
      }
    }
    if (fading) this.xfPos = Math.min(this.xfLen, this.xfPos + len);
    return true;
  }
}

// ---- SVF core (svf-filter.md) — shared by SVF, FORMANT and DUAL

// The SVF's Q at the bottom and top of RESO (svf-filter.md REQ-svf-reso-is-geometric-q).
const SVF_Q_MIN = 0.5;
const SVF_Q_MAX = 30;
const SVF_Q_LN = Math.log(SVF_Q_MAX / SVF_Q_MIN) / 4.2;
// The integrator rail (svf-filter.md REQ-svf-is-bounded): far above any instrument level.
const SVF_STATE_RAIL = 16;
// SVF's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_SVF = 0.955;

/**
 * Note -> the TPT SVF's `g` (svf-filter.md REQ-the-svf-core-is-tpt), read from its
 * table. Clamped to 0.45 of the rate so tan() stays finite and the cutoff below Nyquist.
 */
function svfG(note) {
  return cutoffAt(TAN, note);
}

/** SVF's damping k = 1/Q for a resonance value (REQ-svf-reso-is-geometric-q). */
function svfK(res) {
  return 1 / (SVF_Q_MIN * Math.exp(res * SVF_Q_LN));
}

/** The three solve coefficients for (g, k) into out[0..3] = [k, a1, a2, a3]. */
function svfSolve(g, k, out) {
  const a1 = 1 / (1 + g * (g + k));
  out[0] = k;
  out[1] = a1;
  out[2] = g * a1;
  out[3] = g * out[2];
}

/**
 * One block of SVF (svf-filter.md) on channel state `s`, slots SVF_AT..SVF_AT+1
 * = the band and low integrators. Coefficients come from `k.svfCoef` when cutoff and
 * resonance are block-constant (REQ-svf-coefficients-hoist-per-block), else per
 * sample through the same svfG/svfK/svfSolve.
 */
function svfBlock(s, inCh, outCh, k) {
  const cutoffArr = k.cutoffArr, resArr = k.resArr;
  const drive0 = k.drive0, dStep = k.dStep;
  const shapeArr = k.shapeArr, shapeConst = k.shapeConst;
  const c = k.svfCoef;
  const perSample = !k.svfConst;
  const kPerSample = !k.svfResConst;
  const tmp = k.svfTmp;
  let damp = svfK(resArr[0]);
  let kk = c[0], a1 = c[1], a2 = c[2], a3 = c[3];
  let ic1 = s[SVF_AT], ic2 = s[SVF_AT + 1];
  let sh = shapeArr[0];
  sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
  let wl = Math.min(1, 2 * (1 - sh)), wh = Math.min(1, 2 * sh);

  for (let i = 0; i < outCh.length; i++) {
    if (perSample) {
      if (kPerSample) damp = svfK(resArr[i]);
      svfSolve(svfG(cutoffArr.length === 1 ? cutoffArr[0] : cutoffArr[i]), damp, tmp);
      kk = tmp[0]; a1 = tmp[1]; a2 = tmp[2]; a3 = tmp[3];
    }
    if (!shapeConst) {
      sh = shapeArr[i];
      sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
      wl = Math.min(1, 2 * (1 - sh)); wh = Math.min(1, 2 * sh);
    }
    const x = satWide((inCh ? inCh[i] : 0) * (dStep === 0 ? drive0 : drive0 + dStep * (i + 1)));

    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    if (ic1 > SVF_STATE_RAIL) ic1 = SVF_STATE_RAIL; else if (ic1 < -SVF_STATE_RAIL) ic1 = -SVF_STATE_RAIL;
    if (ic2 > SVF_STATE_RAIL) ic2 = SVF_STATE_RAIL; else if (ic2 < -SVF_STATE_RAIL) ic2 = -SVF_STATE_RAIL;

    const hp = x - kk * v1 - v2;
    outCh[i] = (wl * v2 + wh * hp) * TRIM_SVF;
  }
  s[SVF_AT] = flush(ic1);
  s[SVF_AT + 1] = flush(ic2);
}

// ---- RASP (rasp-filter.md)

// RESO's top: the linear Korg35 loop oscillates at K = 2, so the knob's last
// stretch self-oscillates (REQ-rasp-reso-reaches-self-oscillation).
const RASP_K_MAX = 2.2;
// The feedback clip's rail and the input clip's (REQ-rasp-feedback-clips,
// REQ-rasp-drive-is-input-drive). Placed by measurement, settled by ear (ADR-010).
const RASP_FB_RAIL = 0.8;
const RASP_IN_RAIL = 1;

/**
 * A hard-kneed bounded clip: slope 1 at the origin, within 0.2 dB of linear up
 * to 0.5, bounded to ±1. `sat()` bends from the first millivolt, which held
 * RASP's self-oscillation to a whisper (a loop 5 % over unity settles where the
 * clip has taken 5 %); this one lets it ring at a playing level before it bites.
 */
function satKnee(x) {
  const q = x * x;
  return x / Math.sqrt(Math.sqrt(1 + q * q));
}
// The serial high-pass's floor, as a note: ~10 Hz (REQ-rasp-shape-is-a-serial-highpass).
const RASP_HP_FLOOR = 3.5;
// RASP's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_RASP = 0.852;

/**
 * RASP's coefficients for (note, res, shape) into
 * out = [G, K, alpha0, beta2, betaH, Gh] (rasp-filter.md REQ-rasp-is-a-korg35-zdf):
 * the three loop one-poles' shared G, the loop gain, the pre-solved loop scale,
 * the two feedback taps, and the serial high-pass's G.
 */
function raspSolve(note, res, shape, out) {
  const g = svfG(note);
  const inv = 1 / (1 + g);
  const G = g * inv;
  const K = RASP_K_MAX * (res <= 0 ? 0 : res >= 4.2 ? 1 : res / 4.2);
  out[0] = G;
  out[1] = K;
  out[2] = 1 / (1 - K * G + K * G * G);
  out[3] = (K - K * G) * inv;
  out[4] = -inv;
  // At HPF 0 the high-pass sits on its fixed floor.
  const sh = shape < 0 ? 0 : shape > 1 ? 1 : shape;
  const gh = svfG(RASP_HP_FLOOR + sh * (note - RASP_HP_FLOOR));
  out[5] = gh / (1 + gh);
}

/**
 * One block of RASP (rasp-filter.md) on channel state `s`, slots
 * RASP_AT..RASP_AT+4. The Korg35 loop is solved linearly and its feedback sum
 * clipped outside the solve (REQ-rasp-feedback-clips); the output is LPF2 (the
 * textbook y/K) through the serial high-pass pair.
 */
function raspBlock(s, inCh, outCh, k) {
  const cutoffArr = k.cutoffArr, resArr = k.resArr, shapeArr = k.shapeArr;
  const drive0 = k.drive0, dStep = k.dStep;
  const perSample = !k.raspConst;
  const c = perSample ? k.raspTmp : k.raspCoef;
  let G = c[0], K = c[1], a0 = c[2], b2 = c[3], bH = c[4], Gh = c[5];
  let s1 = s[RASP_AT], s2 = s[RASP_AT + 1], s3 = s[RASP_AT + 2];
  let h1 = s[RASP_AT + 3], h2 = s[RASP_AT + 4];

  for (let i = 0; i < outCh.length; i++) {
    if (perSample) {
      raspSolve(
        cutoffArr.length === 1 ? cutoffArr[0] : cutoffArr[i],
        resArr.length === 1 ? resArr[0] : resArr[i],
        shapeArr.length === 1 ? shapeArr[0] : shapeArr[i],
        c);
      G = c[0]; K = c[1]; a0 = c[2]; b2 = c[3]; bH = c[4]; Gh = c[5];
    }
    const x = RASP_IN_RAIL * satKnee((inCh ? inCh[i] : 0) * (dStep === 0 ? drive0 : drive0 + dStep * (i + 1)) / RASP_IN_RAIL);

    const v1 = (x - s1) * G;
    const lp1 = v1 + s1;
    s1 = lp1 + v1;
    // The feedback sum, clipped before it re-enters (REQ-rasp-feedback-clips).
    const u = a0 * (lp1 + RASP_FB_RAIL * satKnee((b2 * s2 + bH * s3) / RASP_FB_RAIL));
    const v2 = (u - s2) * G;
    const lp2 = v2 + s2;
    s2 = lp2 + v2;
    // The feedback high-pass: only its state matters, through bH above.
    const v3 = (K * lp2 - s3) * G;
    s3 = 2 * v3 + s3;

    // The serial high-pass pair (REQ-rasp-shape-is-a-serial-highpass).
    const w1 = (lp2 - h1) * Gh;
    const l1 = w1 + h1;
    h1 = l1 + w1;
    const hp1 = lp2 - l1;
    const w2 = (hp1 - h2) * Gh;
    const l2 = w2 + h2;
    h2 = l2 + w2;
    outCh[i] = (hp1 - l2) * TRIM_RASP;
  }
  s[RASP_AT] = flush(s1); s[RASP_AT + 1] = flush(s2); s[RASP_AT + 2] = flush(s3);
  s[RASP_AT + 3] = flush(h1); s[RASP_AT + 4] = flush(h2);
}

// ---- ACID (acid-filter.md)

// The coupled ladder's resonant peak and critical loop gain, for M = the
// tridiagonal coupling with its first row at half rate (REQ-acid-is-a-coupled-ladder):
// where the open loop's phase is -180 degrees, as a multiple of wc, and 1/|H| there.
// Derived numerically from M; the self-oscillation test pins them.
const ACID_W180 = 0.9574271077566925;
const ACID_K_CRIT = 16.569444444456206;
// RESO's top: just past critical, so the last few percent self-oscillate (REQ-acid-reso-curve).
const ACID_K_MAX = 1.04 * ACID_K_CRIT;
// The loop-input clip's rail (REQ-acid-input-clips).
const ACID_RAIL = 1;
// Lifts the output as k rises so a resonant patch does not vanish, without giving
// the bass back (REQ-acid-loses-bass-with-resonance). Placed by measurement.
const ACID_MAKEUP = 0.25;
// ACID's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_ACID = 1.417;

/**
 * ACID's per-cutoff coefficients into out[0..11] (acid-filter.md
 * REQ-acid-is-solved-zdf, REQ-acid-resonance-sits-on-the-cutoff):
 * [g, cp0, cp1, cp2, 1/m0, 1/m1, 1/m2, 1/m3, w0, w1, w2, w3] — the Thomas factors
 * of T = I - g*M and w = T^-1 (g*m), m = [0.5, 0, 0, 0]. Every sub-diagonal of
 * T is -g, which the solves below use directly.
 */
function acidSolve(note, out) {
  const g = svfG(note) / ACID_W180;
  const m0 = 1 + g;
  const cp0 = (-0.5 * g) / m0;
  const m1 = 1 + 2 * g + g * cp0;
  const cp1 = -g / m1;
  const m2 = 1 + 2 * g + g * cp1;
  const cp2 = -g / m2;
  const m3 = 1 + g + g * cp2;
  const i0 = 1 / m0, i1 = 1 / m1, i2 = 1 / m2, i3 = 1 / m3;
  out[0] = g; out[1] = cp0; out[2] = cp1; out[3] = cp2;
  out[4] = i0; out[5] = i1; out[6] = i2; out[7] = i3;
  const d0 = 0.5 * g * i0;
  const d1 = g * d0 * i1;
  const d2 = g * d1 * i2;
  const w3 = g * d2 * i3;
  const w2 = d2 - cp2 * w3;
  const w1 = d1 - cp1 * w2;
  out[8] = d0 - cp0 * w1; out[9] = w1; out[10] = w2; out[11] = w3;
}

/** RESO -> loop gain (acid-filter.md REQ-acid-reso-curve). */
function acidK(res) {
  const r = res <= 0 ? 0 : res >= 4.2 ? 1 : res / 4.2;
  return ACID_K_MAX * Math.pow(r, 0.6);
}

/**
 * One block of ACID (acid-filter.md) on channel state `s`, slots
 * ACID_AT..ACID_AT+3: per sample, the open-loop ladder's response to its
 * states (one Thomas solve), the scalar ZDF feedback solve, the clip, and the
 * trapezoidal state update.
 */
function acidBlock(s, inCh, outCh, k) {
  const cutoffArr = k.cutoffArr, resArr = k.resArr;
  const drive0 = k.drive0, dStep = k.dStep;
  const cutPerSample = !k.acidCutConst;
  const resPerSample = !k.acidResConst;
  const c = cutPerSample ? k.acidTmp : k.acidCoef;
  let g = c[0], cp0 = c[1], cp1 = c[2], cp2 = c[3];
  let i0 = c[4], i1 = c[5], i2 = c[6], i3 = c[7];
  let w0 = c[8], w1 = c[9], w2 = c[10], w3 = c[11];
  let kk = k.acidK;
  let s0 = s[ACID_AT], s1 = s[ACID_AT + 1], s2 = s[ACID_AT + 2], s3 = s[ACID_AT + 3];

  for (let i = 0; i < outCh.length; i++) {
    if (cutPerSample) {
      acidSolve(cutoffArr[i], c);
      g = c[0]; cp0 = c[1]; cp1 = c[2]; cp2 = c[3];
      i0 = c[4]; i1 = c[5]; i2 = c[6]; i3 = c[7];
      w0 = c[8]; w1 = c[9]; w2 = c[10]; w3 = c[11];
    }
    if (resPerSample) kk = acidK(resArr[i]);
    const x = (inCh ? inCh[i] : 0) * (dStep === 0 ? drive0 : drive0 + dStep * (i + 1));

    // z = T^-1 s: the ladder's open-loop response to its own states.
    const p0 = s0 * i0;
    const p1 = (s1 + g * p0) * i1;
    const p2 = (s2 + g * p1) * i2;
    const z3 = (s3 + g * p2) * i3;
    const z2 = p2 - cp2 * z3;
    const z1 = p1 - cp1 * z2;
    const z0 = p0 - cp0 * z1;

    // The feedback, solved with zero delay, then clipped (REQ-acid-input-clips).
    const u = ACID_RAIL * satKnee((x - kk * z3) / (1 + kk * w3) / ACID_RAIL);

    const y0 = z0 + w0 * u, y1 = z1 + w1 * u, y2 = z2 + w2 * u, y3 = z3 + w3 * u;
    s0 = 2 * y0 - s0; s1 = 2 * y1 - s1; s2 = 2 * y2 - s2; s3 = 2 * y3 - s3;
    outCh[i] = y3 * (1 + ACID_MAKEUP * kk) * TRIM_ACID;
  }
  s[ACID_AT] = flush(s0); s[ACID_AT + 1] = flush(s1);
  s[ACID_AT + 2] = flush(s2); s[ACID_AT + 3] = flush(s3);
}

// ---- FORMANT (formant-filter.md)

// Vowel formants, A E I O U, four each: [Hz, bandwidth Hz, level dB]. The tenor
// set of the Csound manual's formant table (REQ-formant-uses-a-vowel-table).
const FORMANT_TABLE = [
  [[650, 80, 0], [1080, 90, -6], [2650, 120, -7], [2900, 130, -8]],     // A
  [[400, 70, 0], [1700, 80, -14], [2600, 100, -12], [3200, 120, -14]],  // E
  [[290, 40, 0], [1870, 90, -15], [2800, 100, -18], [3250, 120, -20]],  // I
  [[400, 40, 0], [800, 80, -10], [2600, 100, -12], [2800, 120, -12]],   // O
  [[350, 40, 0], [600, 60, -20], [2700, 100, -17], [2900, 120, -14]],   // U
];
// The same table in the domains it is interpolated in (REQ-formant-vowel-morph):
// log frequency, log bandwidth, linear level from dB.
const FORMANT_LOG = FORMANT_TABLE.map((v) => v.map(([f, bw, db]) => [Math.log(f), Math.log(bw), db]));
// The CUTOFF note at which the formants sit at the table's own frequencies: the
// registered default, so a default patch switched to FORMANT speaks plain vowels
// (REQ-formant-cutoff-shifts).
const FORMANT_SHIFT_ZERO = 90;
// The lowest a formant may be pushed (REQ-formant-cutoff-shifts); the top is 0.45 * sr.
const FORMANT_MIN_HZ = 60;
// Samples between coefficient nodes while modulated (REQ-formant-is-click-free-under-modulation).
const FORMANT_NODE = 16;
// A guard rail on the band states: far above any level the filter reaches, a
// bound against arithmetic going wrong rather than a sound (REQ-formant-is-bounded).
const FORMANT_STATE_RAIL = 1024;
// FORMANT's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_FORMANT = 4.65;

/**
 * The four band-passes' coefficients for (note, res, shape) into
 * out[off .. off+11] = [g, k, amp] per formant (formant-filter.md).
 */
function formantSolve(note, res, shape, sr, out, off) {
  const t = (shape < 0 ? 0 : shape > 1 ? 1 : shape) * 4;
  let seg = t | 0;
  if (seg > 3) seg = 3;
  const f = t - seg;
  const a = FORMANT_LOG[seg], b = FORMANT_LOG[seg + 1];
  const shift = (note - FORMANT_SHIFT_ZERO) * (Math.LN2 / 12);
  // RESO narrows the bands: 2x the table's bandwidth at 0, a quarter at the top.
  const r = res < 0 ? 0 : res > 4.2 ? 4.2 : res;
  const bwScale = Math.exp(Math.LN2 * (1 - (3 * r) / 4.2));
  const top = 0.45 * sr;
  for (let j = 0; j < 4; j++) {
    const aj = a[j], bj = b[j];
    let hz = Math.exp(aj[0] + (bj[0] - aj[0]) * f + shift);
    hz = hz < FORMANT_MIN_HZ ? FORMANT_MIN_HZ : hz > top ? top : hz;
    const bw = Math.exp(aj[1] + (bj[1] - aj[1]) * f) * bwScale;
    const db = aj[2] + (bj[2] - aj[2]) * f;
    out[off + j * 3] = Math.tan((Math.PI * hz) / sr);
    out[off + j * 3 + 1] = bw / hz;                       // k = 1/Q
    out[off + j * 3 + 2] = Math.exp(db * (Math.LN10 / 20));
  }
}

/**
 * One block of FORMANT (formant-filter.md) on channel state `s`, slots
 * FORMANT_AT..FORMANT_AT+7 (two integrators per band-pass). Coefficients come
 * from `k.formNodes`, solved once per block for every channel: node 0 is where
 * the last block ended, node j the target at sample 16j. While modulated each
 * sample interpolates g, k and the level between its two nodes
 * (REQ-formant-is-click-free-under-modulation); held, they are constant.
 */
function formantBlock(s, inCh, outCh, k) {
  const N = k.formNodes;
  const flat = k.formFlat;
  const drive0 = k.drive0, dStep = k.dStep;
  const st = k.formState;
  const c = k.formCoef; // per band: g, k, amp, a1, a2, a3
  for (let q = 0; q < 8; q++) st[q] = s[FORMANT_AT + q];
  if (flat) {
    for (let j = 0; j < 4; j++) formantPrep(c, j, N[j * 3], N[j * 3 + 1], N[j * 3 + 2]);
  }

  for (let i = 0; i < outCh.length; i++) {
    if (!flat) {
      const node = (i / FORMANT_NODE) | 0;
      const t = ((i % FORMANT_NODE) + 1) / FORMANT_NODE;
      const o0 = node * 12, o1 = o0 + 12;
      for (let j = 0; j < 4; j++) {
        const p = j * 3;
        formantPrep(c, j,
          N[o0 + p] + (N[o1 + p] - N[o0 + p]) * t,
          N[o0 + p + 1] + (N[o1 + p + 1] - N[o0 + p + 1]) * t,
          N[o0 + p + 2] + (N[o1 + p + 2] - N[o0 + p + 2]) * t);
      }
    }
    const x = satWide((inCh ? inCh[i] : 0) * (dStep === 0 ? drive0 : drive0 + dStep * (i + 1)));
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const p = j * 6;
      let ic1 = st[j * 2], ic2 = st[j * 2 + 1];
      const a1 = c[p + 3], a2 = c[p + 4], a3 = c[p + 5];
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      if (ic1 > FORMANT_STATE_RAIL) ic1 = FORMANT_STATE_RAIL; else if (ic1 < -FORMANT_STATE_RAIL) ic1 = -FORMANT_STATE_RAIL;
      if (ic2 > FORMANT_STATE_RAIL) ic2 = FORMANT_STATE_RAIL; else if (ic2 < -FORMANT_STATE_RAIL) ic2 = -FORMANT_STATE_RAIL;
      st[j * 2] = ic1; st[j * 2 + 1] = ic2;
      // k * band = a band-pass with unity gain at its centre, weighted by its level.
      sum += c[p + 2] * c[p + 1] * v1;
    }
    outCh[i] = sum * TRIM_FORMANT;
  }
  for (let q = 0; q < 8; q++) s[FORMANT_AT + q] = flush(st[q]);
}

/** One band's per-sample coefficients into c[j*6 ..]: g, k, amp, then the TPT solve's a1..a3. */
function formantPrep(c, j, g, kk, amp) {
  const p = j * 6;
  const a1 = 1 / (1 + g * (g + kk));
  c[p] = g; c[p + 1] = kk; c[p + 2] = amp;
  c[p + 3] = a1; c[p + 4] = g * a1; c[p + 5] = g * g * a1;
}

// ---- COMB (comb-filter.md)

// FDBK at the top of RESO: under 1, so with the loop clip the comb rings long and
// never runs away (REQ-comb-is-bounded).
const COMB_FB_MAX = 0.98;
// The loop's damping at SHAPE 1, as the one-pole coefficient it leaves (REQ-comb-shape-damps).
const COMB_DAMP_MAX = 0.92;
// The loop clip's rail (REQ-comb-drive-saturates-the-loop).
const COMB_RAIL = 1;
// The delay length's glide time (REQ-comb-pitch-glides).
const COMB_GLIDE_S = 0.005;
// The shortest delay the 4-point read allows, in samples.
const COMB_MIN_D = 3;
// COMB's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_COMB = 0.91;

/** The delay line's length: a power of two covering cutoff note 0 (8.18 Hz) at `sr` (REQ-comb-delay-covers-every-note). */
function combBufferLength(sr) {
  const need = Math.ceil(sr / (440 * Math.pow(2, -69 / 12))) + 8;
  let n = 1;
  while (n < need) n <<= 1;
  return n;
}

/** RESO -> feedback (comb-filter.md REQ-comb-reso-is-feedback); the UI's FDBK readout uses the same curve. */
function combFb(res) {
  const r = res <= 0 ? 0 : res >= 4.2 ? 1 : res / 4.2;
  return COMB_FB_MAX * Math.sqrt(r);
}

/**
 * One block of COMB (comb-filter.md) on channel state `s` and delay line
 * `k.combBuf`. Slots COMB_AT.. = [write index, smoothed delay, damping state].
 */
function combBlock(s, inCh, outCh, k) {
  const sr = k.sr;
  const buf = k.combBuf;
  const mask = buf.length - 1;
  const maxD = buf.length - 4;
  const cutoffArr = k.cutoffArr, resArr = k.resArr, shapeArr = k.shapeArr;
  const cutConst = k.cutoffConst, resConst = k.combResConst, shapeConst = k.shapeConst;
  const drive0 = k.drive0, dStep = k.dStep;
  const glide = 1 - Math.exp(-1 / (COMB_GLIDE_S * sr));

  let w = s[COMB_AT] | 0;
  let dS = s[COMB_AT + 1];
  let lp = s[COMB_AT + 2];
  let fb = combFb(resArr[0]);
  let sh = shapeArr[0];
  let a = 1 - COMB_DAMP_MAX * (sh < 0 ? 0 : sh > 1 ? 1 : sh);
  let dT = combTarget(cutoffArr[0], a, maxD);
  // A comb starting from rest jumps straight to its length (no glide from 0).
  if (dS < COMB_MIN_D) dS = dT;

  for (let i = 0; i < outCh.length; i++) {
    if (!shapeConst) {
      sh = shapeArr[i];
      a = 1 - COMB_DAMP_MAX * (sh < 0 ? 0 : sh > 1 ? 1 : sh);
    }
    if (!cutConst || !shapeConst) dT = combTarget(cutConst ? cutoffArr[0] : cutoffArr[i], a, maxD);
    if (!resConst) fb = combFb(resArr[i]);
    dS += (dT - dS) * glide;

    // The 4-point Hermite read at w - dS (REQ-comb-reads-between-samples).
    const pos = w - dS;
    const ip = Math.floor(pos);
    const f = pos - ip;
    const y0 = buf[(ip - 1) & mask], y1 = buf[ip & mask], y2 = buf[(ip + 1) & mask], y3 = buf[(ip + 2) & mask];
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    const tap = ((c3 * f + c2) * f + c1) * f + y1;

    // Damping in the loop, then the drive's clip (REQ-comb-shape-damps, REQ-comb-drive-saturates-the-loop).
    lp += a * (tap - lp);
    const drive = dStep === 0 ? drive0 : drive0 + dStep * (i + 1);
    const back = (COMB_RAIL * satKnee((lp * drive) / COMB_RAIL)) / drive;

    const y = (inCh ? inCh[i] : 0) + fb * back;
    // Written as 0 below -400 dB, so a silent tail settles to exactly 0 (REQ-comb-is-bounded).
    buf[w & mask] = y > -1e-20 && y < 1e-20 ? 0 : y;
    w = (w + 1) & mask;
    outCh[i] = y * TRIM_COMB;
  }
  s[COMB_AT] = w;
  s[COMB_AT + 1] = dS;
  s[COMB_AT + 2] = flush(lp);
}

/**
 * The delay for a note, in samples, less the damping one-pole's low-frequency
 * delay ((1 - a)/a samples) so a damped comb still rings in tune
 * (REQ-comb-rings-in-tune), clamped to the line.
 */
function combTarget(note, a, maxD) {
  let d = cutoffAt(PERIOD, note) - (1 - a) / a;
  if (d < COMB_MIN_D) d = COMB_MIN_D;
  else if (d > maxD) d = maxD;
  return d;
}

// ---- DUAL (svf-filter.md "DUAL")

// The routing anchors SHAPE morphs through (REQ-dual-shape-morphs-the-routing):
// [serial blend, f1 lp/bp/hp out, f2 lp/bp/hp out, f2 spread in semitones].
// Serial blend 1 feeds filter 2 from filter 1's low-pass, 0 from the input; in
// series only filter 2 is heard (filter 1's out weights are 0). The band-pass
// anchors' weights carry their make-up: an octave-up band after a low-pass, or two
// narrow bands, pass far less of a bright source than a low-pass does, so a ROUTE
// sweep would dip ~13 dB through them at low RESO (measured on a saw).
const DUAL_ANCHORS = [
  [1, 0, 0, 0, 1, 0, 0, 0],       // 0.00  LP-LP   serial, same cutoff
  [1, 0, 0, 0, 0, 3, 0, 12],      // 0.33  LP-BP   serial, an octave up
  [0, 0, 1.4, 0, 0, 1.4, 0, 19],  // 0.67  BP+BP   parallel, a twelfth apart: two peaks
  [0, 1, 0, 0, 0, 0, 1, 24],      // 1.00  LP+HP   parallel, two octaves apart: a gap
];
// Each filter's Q at the top of RESO: lower than SVF's, because two in series multiply.
const DUAL_Q_MAX = 12;
const DUAL_Q_LN = Math.log(DUAL_Q_MAX / SVF_Q_MIN) / 4.2;
// The output -> input feedback at the top of RESO; it comes in over the knob's
// top half (REQ-dual-reso-adds-feedback).
const DUAL_FB_MAX = 0.6;
// The output clip's rail (REQ-dual-drive-before-and-after).
const DUAL_POST_RAIL = 1;
// DUAL's level match to GROWL (filter-models.md REQ-new-models-match-growl), set by `npm run calibrate:filters`.
const TRIM_DUAL = 1;

/**
 * DUAL's coefficients for (note, res, shape) into out[0..17]: filter 1's
 * [k, a1, a2, a3], filter 2's [k, a1, a2, a3], then the serial blend, the six
 * out weights, the feedback amount, the band-pass scale and filter 2's
 * spread in semitones.
 */
function dualSolve(note, res, shape, out) {
  const t = (shape < 0 ? 0 : shape > 1 ? 1 : shape) * 3;
  let seg = t | 0;
  if (seg > 2) seg = 2;
  // A smoothstep inside each segment: the morph's rate is 0 at every anchor, so a
  // sweep turns through an anchor without a corner in the level, and dwells a
  // little on each named routing (REQ-dual-shape-morphs-the-routing).
  const u0 = t - seg;
  const f = u0 * u0 * (3 - 2 * u0);
  const a = DUAL_ANCHORS[seg], b = DUAL_ANCHORS[seg + 1];
  const r = res < 0 ? 0 : res > 4.2 ? 4.2 : res;
  const kk = 1 / (SVF_Q_MIN * Math.exp(r * DUAL_Q_LN));
  out[0] = kk;
  out[4] = kk;
  out[17] = a[7] + (b[7] - a[7]) * f;
  dualRetune(note, out);
  for (let q = 0; q < 7; q++) out[8 + q] = a[q] + (b[q] - a[q]) * f;
  const u = r / 4.2;
  out[15] = DUAL_FB_MAX * (u <= 0.5 ? 0 : (u - 0.5) * 2) ** 2;
  // The band-pass outputs' scale: peak gain sqrt(Q), so a band passes about the
  // same energy at any Q (REQ-dual-shape-morphs-the-routing).
  out[16] = Math.sqrt(kk);
}

/**
 * Tune a DUAL set to a cutoff note, keeping its morph and Q (out[0] is k,
 * out[17] filter 2's spread): the whole of what a modulated cutoff
 * alone needs (REQ-dual-coefficients-hoist-per-block).
 */
function dualRetune(note, out) {
  const kk = out[0];
  const g1 = svfG(note);
  const g2 = svfG(note + out[17]);
  let a1 = 1 / (1 + g1 * (g1 + kk));
  out[1] = a1; out[2] = g1 * a1; out[3] = g1 * out[2];
  a1 = 1 / (1 + g2 * (g2 + kk));
  out[5] = a1; out[6] = g2 * a1; out[7] = g2 * out[6];
}

/**
 * One block of DUAL on channel state `s`, slots DUAL_AT..DUAL_AT+4: two
 * TPT SVFs (the SVF core), routed and mixed by the SHAPE morph, with the
 * output fed back through sat() and clipped after.
 */
function dualBlock(s, inCh, outCh, k) {
  const cutoffArr = k.cutoffArr, resArr = k.resArr, shapeArr = k.shapeArr;
  const drive0 = k.drive0, dStep = k.dStep;
  const perSample = !k.dualConst;
  // Only the cutoff moving (a filter envelope, the common case): the morph and Q
  // are solved once, and each sample only re-tunes the two filters.
  const retuneOnly = perSample && k.dualMixConst;
  const c = perSample ? k.dualTmp : k.dualCoef;
  if (retuneOnly) dualSolve(cutoffArr[0], resArr[0], shapeArr[0], c);
  let p1 = s[DUAL_AT], q1 = s[DUAL_AT + 1], p2 = s[DUAL_AT + 2], q2 = s[DUAL_AT + 3];
  let prev = s[DUAL_AT + 4];

  for (let i = 0; i < outCh.length; i++) {
    if (retuneOnly) {
      dualRetune(cutoffArr.length === 1 ? cutoffArr[0] : cutoffArr[i], c);
    } else if (perSample) {
      dualSolve(
        cutoffArr.length === 1 ? cutoffArr[0] : cutoffArr[i],
        resArr.length === 1 ? resArr[0] : resArr[i],
        shapeArr.length === 1 ? shapeArr[0] : shapeArr[i],
        c);
    }
    const drive = dStep === 0 ? drive0 : drive0 + dStep * (i + 1);
    // Drive before, and the feedback from the last output (REQ-dual-reso-adds-feedback).
    const x = satWide((inCh ? inCh[i] : 0) * drive) + c[15] * sat(prev);

    // Filter 1.
    let k1 = c[0];
    let v3 = x - q1;
    let v1 = c[1] * p1 + c[2] * v3;
    let v2 = q1 + c[2] * p1 + c[3] * v3;
    p1 = 2 * v1 - p1; q1 = 2 * v2 - q1;
    if (p1 > SVF_STATE_RAIL) p1 = SVF_STATE_RAIL; else if (p1 < -SVF_STATE_RAIL) p1 = -SVF_STATE_RAIL;
    if (q1 > SVF_STATE_RAIL) q1 = SVF_STATE_RAIL; else if (q1 < -SVF_STATE_RAIL) q1 = -SVF_STATE_RAIL;
    const lp1 = v2, bp1 = c[16] * v1, hp1 = x - k1 * v1 - v2;

    // Filter 2, fed from filter 1's low-pass in series, the input in parallel.
    const blend = c[8];
    const x2 = blend * lp1 + (1 - blend) * x;
    const k2 = c[4];
    v3 = x2 - q2;
    v1 = c[5] * p2 + c[6] * v3;
    v2 = q2 + c[6] * p2 + c[7] * v3;
    p2 = 2 * v1 - p2; q2 = 2 * v2 - q2;
    if (p2 > SVF_STATE_RAIL) p2 = SVF_STATE_RAIL; else if (p2 < -SVF_STATE_RAIL) p2 = -SVF_STATE_RAIL;
    if (q2 > SVF_STATE_RAIL) q2 = SVF_STATE_RAIL; else if (q2 < -SVF_STATE_RAIL) q2 = -SVF_STATE_RAIL;
    const lp2 = v2, bp2 = c[16] * v1, hp2 = x2 - k2 * v1 - v2;

    const y = c[9] * lp1 + c[10] * bp1 + c[11] * hp1 + c[12] * lp2 + c[13] * bp2 + c[14] * hp2;
    // Drive after: the peaks clip on a hard knee (REQ-dual-drive-before-and-after).
    prev = DUAL_POST_RAIL * satKnee(y / DUAL_POST_RAIL);
    outCh[i] = prev * TRIM_DUAL;
  }
  s[DUAL_AT] = flush(p1); s[DUAL_AT + 1] = flush(q1);
  s[DUAL_AT + 2] = flush(p2); s[DUAL_AT + 3] = flush(q2);
  s[DUAL_AT + 4] = flush(prev);
}

/**
 * One block of model `m` on channel state `s` (filter-models.md
 * REQ-both-models-live-in-one-worklet): the per-block branch. `m` is always an
 * index `modelIndex` returned, so every case has a loop.
 */
function runModel(m, s, inCh, outCh, k) {
  switch (m) {
    case 1: screamBlock(s, inCh, outCh, k); break;
    case 2: svfBlock(s, inCh, outCh, k); break;
    case 3: raspBlock(s, inCh, outCh, k); break;
    case 4: acidBlock(s, inCh, outCh, k); break;
    case 5: formantBlock(s, inCh, outCh, k); break;
    case 6: combBlock(s, inCh, outCh, k); break;
    case 7: dualBlock(s, inCh, outCh, k); break;
    default: growlBlock(s, inCh, outCh, k);
  }
}

/**
 * One block of SCREAM — bass-preserving multimode (filter-models.md) — on channel
 * state `s`. Saturation only at the input and on the feedback tap; the four
 * stages stay linear (REQ-filter-modulation-is-additive-semitones). Two sat()
 * calls per sample against GROWL's five — the glassier model is also the
 * cheaper one.
 */
function screamBlock(s, inCh, outCh, k) {
  const cutoffConst = k.cutoffConst, gBlock = k.gBlock, cutoffArr = k.cutoffArr;
  const resArr = k.resArr, resStatic = k.resStatic;
  const drive0 = k.drive0, dStep = k.dStep;
  const shapeConst = k.shapeConst, shapeArr = k.shapeArr;
  const coef = k.coef;
  const scratch = k.scratch;

  // Hoist the state into locals for the sample loop.
  let s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3];
  let q3prev = s[7];
  let mv = coef[0], m0 = coef[1], m1 = coef[2], m2 = coef[3], m3 = coef[4];

  for (let i = 0; i < outCh.length; i++) {
    const res = resStatic ? resArr[0] : resArr[i];

    const g = cutoffConst ? gBlock : poleCoef(cutoffArr[i]);

    // Only when the shape is genuinely being swept (filter-models.md REQ-mix-coefficients-resolve-once-per-block).
    if (!shapeConst) {
      mixCoeffs(shapeArr[i], scratch);
      mv = scratch[0]; m0 = scratch[1]; m1 = scratch[2];
      m2 = scratch[3]; m3 = scratch[4];
    }

    const x = inCh ? inCh[i] : 0;
    const drive = dStep === 0 ? drive0 : drive0 + dStep * (i + 1);

    const q3 = sat(s3);
    const fb = (q3 + q3prev) * 0.5;

    // Drive saturates the input alone (against the wide rail), so
    // resonance behaviour stays independent of it. The (1 + res*BASS_COMP)
    // pre-gain is the bass-preservation trick: it cancels the 1/(1+res)
    // the feedback subtraction would otherwise cost the low end (filter-models.md REQ-scream-preserves-the-low-end).
    const v = satWide(x * drive) * (1 + res * BASS_COMP) - res * fb;

    s0 += g * (v - s0);
    s1 += g * (s0 - s1);
    s2 += g * (s1 - s2);
    s3 += g * (s2 - s3);
    q3prev = q3;

    // Pole mix (filter-models.md REQ-shape-morphs-the-pole-mix). |v| is bounded by (1 + res) + res and the four
    // linear one-poles cannot exceed it, so this stays finite (filter-models.md REQ-scream-output-is-finite-and-bounded).
    outCh[i] = (mv * v + m0 * s0 + m1 * s1 + m2 * s2 + m3 * s3) * SCREAM_TRIM;
  }

  // SCREAM never reads the GROWL-only carries, so they would go stale
  // across a SCREAM episode. Re-prime them from the pole states once per
  // block, so a switch back to GROWL resumes a self-consistent
  // recurrence (filter-models.md REQ-switching-model-mid-note-is-safe). The pole states themselves carry
  // over untouched — they mean the same thing in both models.
  s0 = flush(s0); s1 = flush(s1); s2 = flush(s2); s3 = flush(s3);
  s[0] = s0; s[1] = s1; s[2] = s2; s[3] = s3;
  s[4] = sat(s0); s[5] = sat(s1); s[6] = sat(s2); s[7] = flush(q3prev);
}

/** One block of GROWL — the original recurrence, untouched (ladder-filter.md) — on channel state `s`. */
function growlBlock(s, inCh, outCh, k) {
  const cutoffConst = k.cutoffConst, gBlock = k.gBlock, cutoffArr = k.cutoffArr;
  const resArr = k.resArr, resStatic = k.resStatic;
  const drive0 = k.drive0, dStep = k.dStep;

  // Hoist the state into locals for the sample loop — the carried
  // saturations (q0..q3prev) turn 10 sat() calls per sample into 5 (REQ-the-sat-carry-is-per-sample).
  let s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3];
  let q0 = s[4], q1 = s[5], q2 = s[6], q3prev = s[7];

  for (let i = 0; i < outCh.length; i++) {
    const res = resStatic ? resArr[0] : resArr[i];

    // One-pole coefficient: hoisted (constant block) or per-sample.
    const g = cutoffConst ? gBlock : poleCoef(cutoffArr[i]);

    const x = inCh ? inCh[i] : 0;
    const drive = dStep === 0 ? drive0 : drive0 + dStep * (i + 1);

    // sat(s3) is needed twice — by the feedback tap and by stage 4's own
    // update — so compute it once. The other half of the half-sample tap is
    // last sample's sat(s3) (which is what `s4 = s3` used to hold).
    const q3 = sat(s3);

    // Half-sample feedback delay smooths self-oscillation; taking it from
    // saturated states bounds the loop (|fb| < 1, so it can't run away).
    const fb = (q3 + q3prev) * 0.5;

    // Input drive + saturation, then a saturated one-pole per stage.
    // `v` carries each stage's saturated output into the next stage's input
    // — and that same value is next sample's sat() of this stage's state.
    let v = sat((x - res * fb) * drive);
    s0 += g * (v - q0);
    v = q0 = sat(s0);
    s1 += g * (v - q1);
    v = q1 = sat(s1);
    s2 += g * (v - q2);
    v = q2 = sat(s2);
    s3 += g * (v - q3);
    q3prev = q3;

    // Level compensation as resonance rises (filter loses passband gain)
    outCh[i] = s3 * (1 + res * RES_MAKEUP);
  }

  s[0] = flush(s0); s[1] = flush(s1); s[2] = flush(s2); s[3] = flush(s3);
  s[4] = flush(q0); s[5] = flush(q1); s[6] = flush(q2); s[7] = flush(q3prev);
}

registerProcessor('ladder-filter', LadderFilterProcessor);
