import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * DIODE, filter model 4 (`specs/features/diode-filter.md`), through the real
 * `public/worklets/ladder-filter.js` under Node: boundedness, self-oscillation on
 * the cutoff note, the bass loss that is its character, SHAPE inert, the
 * coefficient hoist, and click-free switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SCREAM = 1;
const MS20 = 3;
const DIODE = 4;

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 90, resonance: 0, drive: 1, model: DIODE, shape: 0, active: 1, ...over };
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
function rms(a: Float32Array): number {
  let s = 0;
  for (const v of a) s += v * v;
  return Math.sqrt(s / a.length);
}
const tailRms = (a: Float32Array, frac = 0.25) => rms(a.subarray(Math.floor(a.length * (1 - frac))));
const sine = (f: number, amp = 0.3) => (n: number) => amp * Math.sin((2 * Math.PI * f * n) / SR);
const mtof = (note: number) => 440 * 2 ** ((note - 69) / 12);

let seed = 9;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('DIODE is bounded (diode-filter.md REQ-diode-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and resonance, both clamps', () => {
    for (const cutoffNote of [0, 60, 135]) {
      const out = run(new Processor(), params({ cutoffNote, resonance: 4.2, drive: 8 }), noise, 80);
      expect(allFinite(out), `finite at note ${cutoffNote}`).toBe(true);
      expect(peak(out), `peak at note ${cutoffNote}`).toBeLessThan(40);
    }
  });
});

describe('DIODE resonance (diode-filter.md REQ-diode-resonance-sits-on-the-cutoff, REQ-diode-reso-curve)', () => {
  const impulse = (n: number) => (n === 0 ? 0.5 : 0);

  it('self-oscillates at the top of RESO, at a held level, on the cutoff note', () => {
    for (const note of [60, 72, 84]) {
      const out = run(new Processor(), params({ resonance: 4.2, cutoffNote: note }), impulse, 1200);
      const early = rms(out.subarray(400 * BLOCK, 600 * BLOCK));
      const tail = out.subarray(800 * BLOCK);
      expect(rms(tail), `rings at note ${note}`).toBeGreaterThan(0.02);
      expect(rms(tail), `held at note ${note}`).toBeLessThan(early * 1.25);
      let crossings = 0;
      for (let i = 1; i < tail.length; i++) if (tail[i - 1]! < 0 && tail[i]! >= 0) crossings++;
      const cents = 1200 * Math.log2(crossings / (tail.length / SR) / mtof(note));
      expect(Math.abs(cents), `pitch at note ${note}`).toBeLessThan(100);
    }
  });

  it('does not self-oscillate below the top of RESO', () => {
    const out = run(new Processor(), params({ resonance: 3.8, cutoffNote: 72 }), impulse, 1200);
    expect(peak(out.subarray(out.length - BLOCK))).toBe(0); // rang down and flushed
  });
});

describe('DIODE bass loss (diode-filter.md REQ-diode-loses-bass-with-resonance)', () => {
  it('loses more of a sub-cutoff sine than GROWL as resonance rises', () => {
    const low = sine(65, 0.2);
    const lossDb = (model: number) => {
      const at = (resonance: number) => tailRms(run(new Processor(), params({ model, resonance, cutoffNote: 84 }), low, 300));
      return 20 * Math.log10(at(2) / at(0));
    };
    const diode = lossDb(DIODE);
    expect(diode).toBeLessThan(-6);
    expect(diode).toBeLessThan(lossDb(GROWL));
  });
});

describe('DIODE SHAPE (diode-filter.md REQ-diode-shape-is-unused)', () => {
  it('ignores SHAPE sample for sample', () => {
    const gen = sine(220, 0.4);
    const base = run(new Processor(), params({ resonance: 2, shape: 0 }), gen, 20);
    for (const shape of [0.3, 1]) expect(run(new Processor(), params({ resonance: 2, shape }), gen, 20)).toEqual(base);
  });
});

describe('DIODE coefficient hoist (diode-filter.md REQ-diode-coefficients-hoist-per-block)', () => {
  it('a full constant array renders identically to a length-1 one', () => {
    const full = (v: number) => new Float32Array(BLOCK).fill(v);
    const gen = sine(220);
    const a = run(new Processor(), params({ cutoffNote: 80, resonance: 2 }), gen, 20);
    const b = run(new Processor(), params({ cutoffNote: full(80), resonance: full(2) }), gen, 20);
    expect(b).toEqual(a);
  });

  it('a modulated cutoff block is honoured per sample', () => {
    const varying = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) varying[i] = i < BLOCK / 2 ? 36 : 130;
    const tone = sine(6000, 0.5);
    expect(peak(run(new Processor(), params({ cutoffNote: varying }), tone, 8)))
      .toBeGreaterThan(peak(run(new Processor(), params({ cutoffNote: 36 }), tone, 8)) * 3);
  });
});

describe('switching into and out of DIODE (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('does not click on a held note', () => {
    const proc = new Processor();
    const seq = [GROWL, DIODE, SCREAM, DIODE, MS20];
    const seg = 30 * BLOCK;
    const all = new Float32Array(seq.length * seg);
    seq.forEach((model, k) => all.set(run(proc, params({ model, resonance: 0.5 }), sine(220, 0.4), 30, k * seg), k * seg));
    expect(allFinite(all)).toBe(true);
    const d2 = (from: number, to: number) => {
      let m = 0;
      for (let i = Math.max(2, from); i < to; i++) m = Math.max(m, Math.abs(all[i]! - 2 * all[i - 1]! + all[i - 2]!));
      return m;
    };
    let steady = 0;
    for (let k = 0; k < seq.length; k++) steady = Math.max(steady, d2(k * seg + 15 * BLOCK, (k + 1) * seg));
    for (let k = 1; k < seq.length; k++) {
      expect(d2(k * seg - BLOCK, k * seg + 3 * BLOCK) / steady, `switch ${seq[k - 1]} -> ${seq[k]}`).toBeLessThan(1.5);
    }
  });
});
