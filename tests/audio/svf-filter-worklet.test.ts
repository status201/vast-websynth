import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * SVF, filter model 2 (`specs/features/svf-filter.md`), through the real
 * `public/worklets/ladder-filter.js` under Node. Physics, not golden samples:
 * boundedness, the resonance that rings but never self-oscillates, the MODE
 * morph's three anchors, the coefficient hoist, and click-free switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SCREAM = 1;
const SVF = 2;

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 90, resonance: 0, drive: 1, model: SVF, shape: 0, active: 1, ...over };
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v instanceof Float32Array ? v : new Float32Array([v])]));
}

function run(proc: ProcessorLike, p: Record<string, Float32Array>, gen: (n: number) => number, blocks: number, start = 0): Float32Array {
  const out = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const inCh = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) inCh[i] = gen(start + b * BLOCK + i);
    const o = new Float32Array(BLOCK);
    proc.process([[inCh]], [[o]], p);
    out.set(o, b * BLOCK);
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
const sine = (f: number, amp = 0.3) => (n: number) => amp * Math.sin((2 * Math.PI * f * n) / SR);
const mtof = (note: number) => 440 * 2 ** ((note - 69) / 12);

let seed = 3;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('SVF is bounded (svf-filter.md REQ-svf-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and resonance, any MODE, both clamps', () => {
    for (const shape of [0, 0.25, 0.5, 0.75, 1]) {
      for (const cutoffNote of [0, 60, 135]) {
        const out = run(new Processor(), params({ shape, cutoffNote, resonance: 4.2, drive: 8 }), noise, 80);
        expect(allFinite(out), `finite at shape ${shape}, note ${cutoffNote}`).toBe(true);
        expect(peak(out), `peak at shape ${shape}, note ${cutoffNote}`).toBeLessThan(40);
      }
    }
  });
});

describe('SVF resonance (svf-filter.md REQ-svf-reso-is-geometric-q)', () => {
  it('rings far longer at max resonance, but decays to exactly 0 with no input', () => {
    const impulse = (n: number) => (n === 0 ? 1 : 0);
    const ringAt = (resonance: number) => {
      const out = run(new Processor(), params({ resonance, cutoffNote: 72 }), impulse, 40);
      return tailRms(out.subarray(BLOCK * 4, BLOCK * 12), 1);
    };
    expect(ringAt(4.2)).toBeGreaterThan(ringAt(0) * 100);

    // No self-oscillation: silence after the ring is exactly 0 (the flush).
    const proc = new Processor();
    const out = run(proc, params({ resonance: 4.2, cutoffNote: 72 }), impulse, 3000);
    expect(peak(out.subarray(out.length - BLOCK))).toBe(0);
  });
});

describe('SVF MODE (svf-filter.md REQ-svf-shape-is-a-mode-morph)', () => {
  const note = 72; // ~523 Hz
  const level = (shape: number, f: number) =>
    tailRms(run(new Processor(), params({ shape, cutoffNote: note }), sine(f), 60));
  const fc = mtof(note);

  it('low-passes at 0', () => {
    expect(level(0, fc / 8)).toBeGreaterThan(level(0, fc * 8) * 20);
  });
  it('high-passes at 1', () => {
    expect(level(1, fc * 8)).toBeGreaterThan(level(1, fc / 8) * 20);
  });
  it('notches at 0.5', () => {
    const at = level(0.5, fc);
    expect(level(0.5, fc / 4)).toBeGreaterThan(at * 5);
    expect(level(0.5, fc * 4)).toBeGreaterThan(at * 5);
  });
});

describe('SVF coefficient hoist (svf-filter.md REQ-svf-coefficients-hoist-per-block)', () => {
  it('a full constant array renders identically to a length-1 one', () => {
    const full = (v: number) => new Float32Array(BLOCK).fill(v);
    const gen = sine(220);
    const a = run(new Processor(), params({ cutoffNote: 80, resonance: 2 }), gen, 20);
    const b = run(new Processor(), params({ cutoffNote: full(80), resonance: full(2) }), gen, 20);
    expect(b).toEqual(a);
  });

  it('a modulated cutoff block is honoured per sample', () => {
    const varying = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) varying[i] = i < BLOCK / 2 ? 36 : 120;
    const tone = sine(6000, 0.5);
    expect(peak(run(new Processor(), params({ cutoffNote: varying }), tone, 8)))
      .toBeGreaterThan(peak(run(new Processor(), params({ cutoffNote: 36 }), tone, 8)) * 3);
  });
});

describe('switching into and out of SVF (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  /** Max |second difference| ratio across each switch, against the settled segments. */
  function switchRatios(seq: number[], over: P, f: number): number[] {
    const proc = new Processor();
    const seg = 30 * BLOCK;
    const all = new Float32Array(seq.length * seg);
    seq.forEach((model, k) => all.set(run(proc, params({ model, ...over }), sine(f, 0.4), 30, k * seg), k * seg));
    expect(allFinite(all)).toBe(true);
    const d2 = (from: number, to: number) => {
      let m = 0;
      for (let i = Math.max(2, from); i < to; i++) m = Math.max(m, Math.abs(all[i]! - 2 * all[i - 1]! + all[i - 2]!));
      return m;
    };
    let steady = 0;
    for (let k = 0; k < seq.length; k++) steady = Math.max(steady, d2(k * seg + 15 * BLOCK, (k + 1) * seg));
    return seq.slice(1).map((_, k) => d2((k + 1) * seg - BLOCK, (k + 1) * seg + 3 * BLOCK) / steady);
  }

  it('does not click on a held note at the default resonance', () => {
    for (const r of switchRatios([GROWL, SVF, SCREAM, SVF, GROWL], { resonance: 0.5 }, 220)) expect(r).toBeLessThan(1.5);
  });

  it('stays smooth where resonance rings, starting the incoming model from rest under an S-curve', () => {
    // At resonance 2 a linear fade's corner (the GROWL <-> SCREAM path) reads 7-12x;
    // the S-curve into a model at rest keeps every SVF switch under 2x.
    for (const r of switchRatios([GROWL, SVF, SCREAM, SVF, GROWL], { resonance: 2, cutoffNote: 70 }, 110)) expect(r).toBeLessThan(2);
  });
});
