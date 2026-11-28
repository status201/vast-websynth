import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * FORMANT, filter model 5 (`specs/features/formant-filter.md`), through the real
 * `public/worklets/ladder-filter.js` under Node: boundedness, the vowel peaks,
 * SHIFT, a smooth fast vowel sweep, and click-free switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SEM = 2;
const DIODE = 4;
const FORMANT = 5;

// A's and I's first two formants (the tenor table, formant-filter.md REQ-formant-uses-a-vowel-table).
const A_F1 = 650, A_F2 = 1080;
const VOWEL = { A: 0, E: 0.25, I: 0.5, O: 0.75, U: 1 };

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 90, resonance: 1.4, drive: 1, model: FORMANT, shape: 0, active: 1, ...over };
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v instanceof Float32Array ? v : new Float32Array([v])]));
}

function run(proc: ProcessorLike, p: Record<string, Float32Array> | ((b: number) => Record<string, Float32Array>), gen: (n: number) => number, blocks: number, start = 0): Float32Array {
  const out = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const inCh = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) inCh[i] = gen(start + b * BLOCK + i);
    const o = new Float32Array(BLOCK);
    proc.process([[inCh]], [[o]], typeof p === 'function' ? p(b) : p);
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
const level = (f: number, over: P) => tailRms(run(new Processor(), params(over), sine(f), 120));

let seed = 13;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('FORMANT is bounded (formant-filter.md REQ-formant-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and Q, every vowel, SHIFT at both clamps', () => {
    for (const shape of Object.values(VOWEL)) {
      for (const cutoffNote of [0, 90, 135]) {
        const out = run(new Processor(), params({ shape, cutoffNote, resonance: 4.2, drive: 8 }), noise, 60);
        expect(allFinite(out), `finite at shape ${shape}, note ${cutoffNote}`).toBe(true);
        expect(peak(out), `peak at shape ${shape}, note ${cutoffNote}`).toBeLessThan(40);
      }
    }
  });
});

describe('FORMANT vowels (formant-filter.md REQ-formant-uses-a-vowel-table, REQ-formant-vowel-morph)', () => {
  it('peaks at A\'s first formant, with a trough between its first two', () => {
    const between = Math.sqrt(A_F1 * A_F2) * 1.0;
    expect(level(A_F1, { shape: VOWEL.A })).toBeGreaterThan(level(between, { shape: VOWEL.A }) * 1.5);
  });

  it('moves the first formant down from A to I (650 Hz -> 290 Hz)', () => {
    expect(level(290, { shape: VOWEL.I })).toBeGreaterThan(level(290, { shape: VOWEL.A }) * 3);
    expect(level(A_F1, { shape: VOWEL.A })).toBeGreaterThan(level(A_F1, { shape: VOWEL.I }) * 3);
  });
});

describe('FORMANT SHIFT (formant-filter.md REQ-formant-cutoff-shifts)', () => {
  it('+12 semitones puts A\'s first formant an octave up', () => {
    const home = level(A_F1, { shape: VOWEL.A });
    const shifted = level(A_F1 * 2, { shape: VOWEL.A, cutoffNote: 102 });
    expect(Math.abs(20 * Math.log10(shifted / home))).toBeLessThan(1.5);
    expect(level(A_F1, { shape: VOWEL.A, cutoffNote: 102 })).toBeLessThan(home / 2);
  });
});

describe('FORMANT Q (formant-filter.md REQ-formant-reso-sets-sharpness)', () => {
  it('narrows the bands as RESO rises: off-centre energy falls', () => {
    const off = A_F1 * 1.25;
    expect(level(off, { shape: VOWEL.A, resonance: 4.2 })).toBeLessThan(level(off, { shape: VOWEL.A, resonance: 0 }) / 2);
  });
});

describe('FORMANT under modulation (formant-filter.md REQ-formant-is-click-free-under-modulation)', () => {
  it('a fast vowel sweep stays smooth and finite', () => {
    const lfo = (n: number) => 0.5 + 0.5 * Math.sin((2 * Math.PI * 8 * n) / SR);
    const blocks = 200;
    const shapeAt = (b: number) => {
      const a = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) a[i] = lfo(b * BLOCK + i);
      return params({ shape: a });
    };
    const out = run(new Processor(), shapeAt, sine(220, 0.4), blocks);
    expect(allFinite(out)).toBe(true);
    // Against the same sweep stepped once per block (no nodes): the stepped one
    // jumps at every block edge; the interpolated one does not.
    let maxD2 = 0;
    let sumD2 = 0;
    for (let i = 2; i < out.length; i++) {
      const d2 = Math.abs(out[i]! - 2 * out[i - 1]! + out[i - 2]!);
      maxD2 = Math.max(maxD2, d2);
      sumD2 += d2;
    }
    expect(maxD2).toBeLessThan((sumD2 / (out.length - 2)) * 8);
  });

  it('a held setting renders the same from a length-1 or a full constant array', () => {
    const full = (v: number) => new Float32Array(BLOCK).fill(v);
    const gen = sine(220);
    const a = run(new Processor(), params({ cutoffNote: 85, resonance: 2, shape: 0.4 }), gen, 20);
    const b = run(new Processor(), params({ cutoffNote: full(85), resonance: full(2), shape: full(0.4) }), gen, 20);
    expect(b).toEqual(a);
  });
});

describe('switching into and out of FORMANT (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('does not click on a held note', () => {
    const proc = new Processor();
    const seq = [GROWL, FORMANT, SEM, FORMANT, DIODE];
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
