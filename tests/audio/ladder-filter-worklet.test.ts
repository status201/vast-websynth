import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * Drives the real `public/worklets/ladder-filter.js` processor under Node by
 * stubbing the AudioWorklet globals before importing it. Asserts physics
 * (boundedness, self-oscillation, low-level linearity), not golden samples.
 */

const SR = 48000;
const BLOCK = 128;

interface ProcessorLike {
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, Float32Array>,
  ): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

/** Defaults mirror the parameterDescriptors — `model: 0` is the GROWL path. */
function makeParams(over: Record<string, number> = {}): Record<string, Float32Array> {
  const d: Record<string, number> = {
    cutoffNote: 90, resonance: 0, drive: 1, model: 0, shape: 0, active: 1, ...over,
  };
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, new Float32Array([v])]));
}

/** The same params with the idle gate closed (ladder-filter.md REQ-the-filter-idles-when-gated). */
const idle = (p: Record<string, Float32Array>): Record<string, Float32Array> => ({ ...p, active: new Float32Array([0]) });

/** Run `blocks` mono blocks through the processor; returns one flat Float32Array. */
function run(
  proc: ProcessorLike,
  params: Record<string, Float32Array>,
  gen: (n: number) => number,
  blocks: number,
): Float32Array {
  const out = new Float32Array(blocks * BLOCK);
  let n = 0;
  for (let b = 0; b < blocks; b++) {
    const inCh = new Float32Array(BLOCK);
    const outCh = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++, n++) inCh[i] = gen(n);
    proc.process([[inCh]], [[outCh]], params);
    out.set(outCh, b * BLOCK);
  }
  return out;
}

const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const allFinite = (a: Float32Array) => a.every((v) => Number.isFinite(v));
function tailRms(a: Float32Array, frac = 0.25): number {
  const start = Math.floor(a.length * (1 - frac));
  let s = 0;
  for (let i = start; i < a.length; i++) s += a[i]! * a[i]!;
  return Math.sqrt(s / (a.length - start));
}

describe('ladder-filter worklet DSP', () => {
  it('stays finite and bounded under full-scale noise at max resonance', () => {
    const proc = new Processor();
    let seed = 1;
    const noise = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed / 0x3fffffff) - 1; // ~[-1, 1]
    };
    const out = run(proc, makeParams({ resonance: 4.2, drive: 2, cutoffNote: 84 }), noise, 200);
    expect(allFinite(out)).toBe(true);
    expect(peak(out)).toBeLessThan(24); // bounded — no runaway
  });

  it('self-oscillates: an impulse rings far longer at high resonance', () => {
    const impulse = (n: number) => (n === 0 ? 1 : 0);
    const params = (res: number) => makeParams({ resonance: res, cutoffNote: 72 });

    const hi = run(new Processor(), params(4.2), impulse, 120);
    const lo = run(new Processor(), params(0), impulse, 120);

    expect(allFinite(hi)).toBe(true);
    expect(peak(hi)).toBeLessThan(24); // bounded, self-limiting
    // Resonance keeps energy alive long after the low-res impulse has decayed.
    expect(tailRms(hi)).toBeGreaterThan(tailRms(lo) * 10);
  });

  it('matches a linear ladder reference at low level / zero resonance', () => {
    // sat'(0) === 1, so small signals through the saturated filter track a
    // plain linear one-pole cascade — existing presets are preserved.
    const cutoffNote = 100;
    const drive = 1;
    const amp = 0.01;
    const sine = (n: number) => amp * Math.sin((2 * Math.PI * 300 * n) / SR);

    const got = run(new Processor(), makeParams({ resonance: 0, drive, cutoffNote }), sine, 80);

    // Reference: same g, linear stages, no saturation.
    const freq = 440 * Math.pow(2, (cutoffNote - 69) / 12);
    const fNorm = Math.min(Math.max(freq / SR, 0.0001), 0.49);
    const g = 1 - Math.exp(-2 * Math.PI * fNorm);
    const ref = new Float32Array(got.length);
    const s = [0, 0, 0, 0];
    for (let n = 0; n < ref.length; n++) {
      const v = sine(n) * drive;
      s[0]! += g * (v - s[0]!);
      s[1]! += g * (s[0]! - s[1]!);
      s[2]! += g * (s[1]! - s[2]!);
      s[3]! += g * (s[2]! - s[3]!);
      ref[n] = s[3]!;
    }

    // Compare the settled tail (skip the startup transient).
    const start = ref.length - BLOCK;
    let maxDiff = 0;
    let peakRef = 0;
    for (let i = start; i < ref.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(got[i]! - ref[i]!));
      peakRef = Math.max(peakRef, Math.abs(ref[i]!));
    }
    expect(maxDiff / peakRef).toBeLessThan(0.05);
  });

  it('low-passes: attenuates content well above the cutoff', () => {
    const proc = new Processor();
    // Cutoff note 48 ≈ 130 Hz; a 6 kHz tone should be heavily attenuated.
    const tone = (n: number) => 0.5 * Math.sin((2 * Math.PI * 6000 * n) / SR);
    const out = run(proc, makeParams({ resonance: 0, cutoffNote: 48 }), tone, 60);
    expect(peak(out)).toBeLessThan(0.1); // << 0.5 input peak
  });

  it('idle gating: silence while inactive, clean (fresh-equal) restart (REQ-the-filter-idles-when-gated)', () => {
    const gen = (n: number) => 0.5 * Math.sin((2 * Math.PI * 220 * n) / SR);
    const params = makeParams({ resonance: 1, cutoffNote: 80 });

    const proc = new Processor();
    const before = run(proc, params, gen, 10);
    expect(peak(before)).toBeGreaterThan(0); // active by default

    const silent = run(proc, idle(params), gen, 10);
    expect(peak(silent)).toBe(0); // hot input, zero output — DSP skipped

    // The gate opens again: the very first block runs.
    const after = run(proc, params, gen, 10);
    // Deactivation zeroed the state, so reactivation matches a fresh filter
    // bit-for-bit on the same input.
    const fresh = run(new Processor(), params, gen, 10);
    expect(after).toEqual(fresh);
    expect(allFinite(after)).toBe(true);
  });

  // REQ-filter-coefficients-hoist-per-block: env + LFO are always connected to cutoffNote, so the host hands a
  // full 128-length array. When it is all-equal, the coefficient is hoisted
  // once per block (cached across blocks) — must be bit-identical to feeding a
  // length-1 array, and the cache must invalidate when the value changes.
  const mkParams = (cutoff: Float32Array, res: number): Record<string, Float32Array> => ({
    cutoffNote: cutoff,
    resonance: new Float32Array([res]),
    drive: new Float32Array([1]),
    model: new Float32Array([0]),
    shape: new Float32Array([0]),
  });

  it('hoists a block-constant cutoff bit-identically to a length-1 array (REQ-filter-coefficients-hoist-per-block)', () => {
    const gen = (n: number) => 0.3 * Math.sin((2 * Math.PI * 300 * n) / SR);
    const procFull = new Processor();
    const procOne = new Processor();

    const full = run(procFull, mkParams(new Float32Array(BLOCK).fill(90), 1), gen, 10);
    const one = run(procOne, mkParams(new Float32Array([90]), 1), gen, 10);
    expect(full).toEqual(one);

    // Change the constant cutoff → the per-block cache must recompute; the two
    // array shapes must still agree sample-for-sample on the following blocks.
    const full60 = run(procFull, mkParams(new Float32Array(BLOCK).fill(60), 1), gen, 10);
    const one60 = run(procOne, mkParams(new Float32Array([60]), 1), gen, 10);
    expect(full60).toEqual(one60);
  });

  // REQ-the-sat-carry-is-per-sample: the per-sample `sat()` carry. The processor caches each stage's
  // saturated state instead of recomputing it, which must be a pure speed change
  // — so this pins the FULL nonlinear recurrence (drive + resonance + feedback,
  // where every sat() call actually matters) against a fixed reference written
  // out the naive way. Any drift here is a sound change, not an optimisation.
  const satRef = (x: number): number => x / (1 + Math.abs(x));
  const RES_MAKEUP = 0.25;

  /** The naive recurrence, sat() recomputed everywhere. The contract, frozen. */
  function referenceLadder(
    gen: (n: number) => number,
    n: number,
    cutoffNoteIn: number | ((n: number) => number),
    resIn: number,
    driveIn: number,
  ): Float32Array {
    // The processor reads its params out of Float32Arrays, so single-precision
    // rounding is part of the values it computes with (4.2 is not 4.2 there).
    const noteAt = typeof cutoffNoteIn === 'number' ? () => cutoffNoteIn : cutoffNoteIn;
    const res = Math.fround(resIn);
    const drive = Math.fround(driveIn);
    const out = new Float32Array(n);
    const s = [0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const freq = 440 * Math.pow(2, (Math.fround(noteAt(i)) - 69) / 12);
      const fNorm = Math.min(Math.max(freq / SR, 0.0001), 0.49);
      const g = 1 - Math.exp(-2 * Math.PI * fNorm);
      const fb = (satRef(s[3]!) + satRef(s[4]!)) * 0.5;
      let v = satRef((gen(i) - res * fb) * drive);
      s[0]! += g * (v - satRef(s[0]!));
      v = satRef(s[0]!);
      s[1]! += g * (v - satRef(s[1]!));
      v = satRef(s[1]!);
      s[2]! += g * (v - satRef(s[2]!));
      v = satRef(s[2]!);
      s[4] = s[3]!;
      s[3]! += g * (v - satRef(s[3]!));
      out[i] = s[3]! * (1 + res * RES_MAKEUP);
    }
    return out;
  }

  it('is bit-identical to the naive sat() recurrence under drive + resonance (REQ-the-sat-carry-is-per-sample)', () => {
    let seed = 7;
    const noise = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x3fffffff - 1;
    };
    // Regenerate the same sequence for both runs (the processor consumes it
    // block-wise, the reference sample-wise).
    const blocks = 40;
    const total = blocks * BLOCK;
    const samples = new Float32Array(total);
    for (let i = 0; i < total; i++) samples[i] = noise();
    const gen = (i: number): number => samples[i]!;

    for (const [cutoffNote, res, drive] of [
      [84, 4.2, 2],   // hard: feedback + saturation dominate
      [72, 1.5, 1],   // mid
      [110, 0, 1],    // no resonance — the feedback path still runs
    ] as const) {
      const got = run(new Processor(), makeParams({ cutoffNote, resonance: res, drive }), gen, blocks);
      expect(got).toEqual(referenceLadder(gen, total, cutoffNote, res, drive));
    }
  });

  it('reads a moving cutoff from its table exactly as the formula gives it (REQ-the-cutoff-coefficient-is-a-table)', () => {
    const gen = (n: number): number => 0.6 * Math.sin((2 * Math.PI * 110 * n) / SR) + 0.3 * Math.sin((2 * Math.PI * 713 * n) / SR);
    // The whole param range and back, so both clamps and every table cell are read.
    const cutoff = (n: number): number => 67.5 * (1 - Math.cos((2 * Math.PI * n) / (200 * BLOCK)));
    const blocks = 200;
    const proc = new Processor();
    const got = new Float32Array(blocks * BLOCK);
    for (let b = 0; b < blocks; b++) {
      const at = b * BLOCK;
      const params = { ...makeParams({ resonance: 2, drive: 1.5 }), cutoffNote: Float32Array.from({ length: BLOCK }, (_, i) => cutoff(at + i)) };
      const outCh = new Float32Array(BLOCK);
      proc.process([[Float32Array.from({ length: BLOCK }, (_, i) => gen(at + i))]], [[outCh]], params);
      got.set(outCh, at);
    }
    expect(got).toEqual(referenceLadder((i) => Math.fround(gen(i)), blocks * BLOCK, cutoff, 2, 1.5));
  });

  it('carries no stale sat() state across a deactivate (REQ-the-sat-carry-is-per-sample)', () => {
    const gen = (n: number) => 0.6 * Math.sin((2 * Math.PI * 210 * n) / SR);
    const params = makeParams({ resonance: 3, drive: 2, cutoffNote: 78 });

    const proc = new Processor();
    run(proc, params, gen, 12);          // build up non-zero stage + carry state
    run(proc, idle(params), gen, 4);     // idle: zeroes the state — and the carries — and skips the DSP

    // A stale carry would make the restart diverge from a fresh processor.
    expect(run(proc, params, gen, 12)).toEqual(run(new Processor(), params, gen, 12));
  });

  // REQ-growl-is-filter-model-zero: the worklet now hosts a second model (filter-models.md), branched
  // per block. That branch must be invisible from here — GROWL is model 0,
  // and `shape` belongs to SCREAM.
  it('is unchanged by the second model living in the same worklet (REQ-growl-is-filter-model-zero)', () => {
    let seed = 11;
    const noise = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x3fffffff - 1;
    };
    const blocks = 20;
    const total = blocks * BLOCK;
    const samples = new Float32Array(total);
    for (let i = 0; i < total; i++) samples[i] = noise();
    const gen = (i: number): number => samples[i]!;

    // The default model still resolves to the frozen naive ladder.
    const got = run(new Processor(), makeParams({ cutoffNote: 84, resonance: 4.2, drive: 2 }), gen, blocks);
    expect(got).toEqual(referenceLadder(gen, total, 84, 4.2, 2));

    // And SHAPE is inert here — sweeping it end to end changes nothing.
    for (const shape of [0.25, 0.5, 0.75, 1]) {
      const swept = run(
        new Processor(),
        makeParams({ cutoffNote: 84, resonance: 4.2, drive: 2, shape }),
        gen,
        blocks,
      );
      expect(swept).toEqual(got);
    }
  });

  it('keeps a varying cutoff block per-sample accurate — the hoist does not fire (REQ-filter-coefficients-hoist-per-block)', () => {
    const tone = (n: number) => 0.5 * Math.sin((2 * Math.PI * 6000 * n) / SR);
    // Low cutoff for the first half of each block, high for the second half.
    const varying = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) varying[i] = i < BLOCK / 2 ? 36 : 120;

    const out = run(new Processor(), mkParams(varying, 0), tone, 8);
    const low = run(new Processor(), mkParams(new Float32Array([36]), 0), tone, 8);

    // Opening to note 120 for half of every block passes 6 kHz energy the
    // all-note-36 (heavily low-passed) run cannot. If the hoist wrongly fired it
    // would use cutoffArr[0]=36 for the whole block and the peaks would match.
    expect(peak(out)).toBeGreaterThan(peak(low) * 3);
  });

  it('ramps a drive change across the block instead of stepping (REQ-drive-moves-without-a-step)', () => {
    // Low level and an open filter, so drive acts as plain gain and nothing
    // downstream smooths the step: at cutoff 90 the four poles hide it. Verified
    // to discriminate: with the ramp removed the transition reads ~53x the
    // steady-state second difference; with it, the same as the settled tone.
    const proc = new Processor();
    const tone = (n: number) => 0.05 * Math.sin((2 * Math.PI * 220 * n) / SR);
    let n = 0;
    const gen = () => tone(n++);
    const before = run(proc, makeParams({ drive: 1.2, cutoffNote: 130 }), gen, 40);
    const after = run(proc, makeParams({ drive: 2, cutoffNote: 130 }), gen, 40);
    const all = new Float32Array(before.length + after.length);
    all.set(before);
    all.set(after, before.length);
    const d2 = (from: number, to: number): number => {
      let m = 0;
      for (let i = Math.max(2, from); i < to; i++) m = Math.max(m, Math.abs(all[i]! - 2 * all[i - 1]! + all[i - 2]!));
      return m;
    };
    const t = before.length;
    const steady = Math.max(d2(20 * BLOCK, t - BLOCK), d2(t + 20 * BLOCK, all.length));
    expect(d2(t - BLOCK / 2, t + 3 * BLOCK)).toBeLessThan(steady * 1.5);
  });
});

describe('ladder-filter worklet state flush (filter-models.md REQ-scream-output-is-finite-and-bounded, regression)', () => {
  for (const model of [0, 1]) {
    it(`a silent tail settles its pole states to exactly 0 (model ${model})`, () => {
      const proc = new Processor() as unknown as ProcessorLike & { state: Float64Array[] };
      const params = makeParams({ model, cutoffNote: 40, resonance: 0 });
      run(proc, params, (n) => (n < 256 ? Math.sin(n / 5) : 0), 8);
      // ~0.27 s of silence: the poles decay by (1 - g) a sample (g ~ 0.011 at
      // note 40), to ~1e-60 — far below the flush, far above an underflow to 0,
      // so only the flush makes them exactly 0.
      run(proc, params, () => 0, 100);
      for (const v of proc.state[0]!) expect(v).toBe(0);
    });
  }
});

describe('a bad sample never reaches the filter (REQ-a-bad-sample-never-reaches-the-filter, regression)', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('model %i stays finite through NaN and Infinity', (model) => {
    const bad: Record<number, number> = { 300: NaN, 700: Infinity, 900: -Infinity };
    const out = run(new Processor(), makeParams({ model, resonance: 2 }), (n) => bad[n] ?? 0.3 * Math.sin(n * 0.05), 40);
    expect(allFinite(out)).toBe(true);
    expect(peak(out.subarray(30 * BLOCK))).toBeGreaterThan(0.001); // still sounding
  });
});
