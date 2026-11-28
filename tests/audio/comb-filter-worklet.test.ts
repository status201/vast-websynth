import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadWorklet } from '../worklet-harness';
import { combFeedback } from '../../src/ui/filter-model-faces';

/**
 * COMB, filter model 6 (`specs/features/comb-filter.md`), through the real
 * `public/worklets/ladder-filter.js` under Node: boundedness, ringing in tune
 * (damped or not), feedback and a silent tail, a gliding pitch, and click-free
 * switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SEM = 2;
const FORMANT = 5;
const COMB = 6;

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 60, resonance: 0, drive: 1, model: COMB, shape: 0, active: 1, ...over };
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
const sine = (f: number, amp = 0.3) => (n: number) => amp * Math.sin((2 * Math.PI * f * n) / SR);
const mtof = (note: number) => 440 * 2 ** ((note - 69) / 12);
const impulse = (n: number) => (n === 0 ? 1 : 0);

/** The fundamental of a ring, from its autocorrelation peak with parabolic interpolation. */
function pitchOf(a: Float32Array, fMin: number, fMax: number): number {
  const lagMin = Math.floor(SR / fMax), lagMax = Math.ceil(SR / fMin);
  const ac = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < a.length; i++) s += a[i]! * a[i + lag]!;
    return s;
  };
  let best = lagMin, bestV = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const v = ac(lag);
    if (v > bestV) { bestV = v; best = lag; }
  }
  const y0 = ac(best - 1), y1 = bestV, y2 = ac(best + 1);
  const shift = (y0 - y2) / (2 * (y0 - 2 * y1 + y2));
  return SR / (best + shift);
}

let seed = 17;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('COMB is bounded (comb-filter.md REQ-comb-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and feedback, any DAMP, both clamps', () => {
    for (const shape of [0, 0.5, 1]) {
      for (const cutoffNote of [0, 60, 135]) {
        const out = run(new Processor(), params({ shape, cutoffNote, resonance: 4.2, drive: 8 }), noise, 120);
        expect(allFinite(out), `finite at shape ${shape}, note ${cutoffNote}`).toBe(true);
        expect(peak(out), `peak at shape ${shape}, note ${cutoffNote}`).toBeLessThan(40);
      }
    }
  });
});

describe('COMB pitch (comb-filter.md REQ-comb-reads-between-samples, REQ-comb-rings-in-tune)', () => {
  it('rings within 10 cents of a pitch whose period is fractional, bright and damped', () => {
    const note = 61; // C#4, 277.18 Hz: 173.2 samples
    for (const shape of [0, 0.8]) {
      const out = run(new Processor(), params({ cutoffNote: note, resonance: 4.2, shape }), impulse, 40);
      const f = pitchOf(out.subarray(BLOCK * 4), 150, 600);
      expect(Math.abs(1200 * Math.log2(f / mtof(note))), `cents off at DAMP ${shape}`).toBeLessThan(10);
    }
  });
});

describe('COMB feedback (comb-filter.md REQ-comb-reso-is-feedback, REQ-comb-is-bounded)', () => {
  it('passes the input alone at FDBK 0', () => {
    const out = run(new Processor(), params({ resonance: 0 }), impulse, 10);
    expect(peak(out.subarray(1))).toBe(0);
  });

  it('still rings a second later at the top of FDBK', () => {
    // fb 0.98 at 131 Hz loses ~23 dB a second: well within reach of the ear.
    const out = run(new Processor(), params({ resonance: 4.2, cutoffNote: 48 }), impulse, 400);
    const opening = rms(out.subarray(0, 25 * BLOCK));
    expect(rms(out.subarray(375 * BLOCK, 400 * BLOCK))).toBeGreaterThan(opening * 0.03);
  });

  it('settles a silent tail to exactly 0', () => {
    const out = run(new Processor(), params({ resonance: 0.5, cutoffNote: 60 }), impulse, 3000);
    expect(peak(out.subarray(out.length - BLOCK))).toBe(0);
  });
});

describe('COMB glide (comb-filter.md REQ-comb-pitch-glides)', () => {
  it('an octave jump on a block edge does not step the output', () => {
    const proc = new Processor();
    const gen = sine(110, 0.3);
    const a = run(proc, params({ resonance: 3, cutoffNote: 57 }), gen, 40);
    const b = run(proc, params({ resonance: 3, cutoffNote: 69 }), gen, 40, 40 * BLOCK);
    const all = new Float32Array(a.length + b.length);
    all.set(a);
    all.set(b, a.length);
    const d1 = (from: number, to: number) => {
      let m = 0;
      for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(all[i]! - all[i - 1]!));
      return m;
    };
    const t = a.length;
    const steady = Math.max(d1(20 * BLOCK, t), d1(t + 20 * BLOCK, all.length));
    expect(d1(t - BLOCK, t + 4 * BLOCK)).toBeLessThan(steady * 1.5);
  });
});

describe('switching into and out of COMB (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('does not click on a held note', () => {
    const proc = new Processor();
    const seq = [GROWL, COMB, FORMANT, COMB, SEM];
    const seg = 30 * BLOCK;
    const all = new Float32Array(seq.length * seg);
    seq.forEach((model, k) => all.set(run(proc, params({ model, resonance: 0.5, cutoffNote: 90 }), sine(220, 0.4), 30, k * seg), k * seg));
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

describe('the FDBK readout reads the worklet curve (comb-filter.md REQ-comb-reso-is-feedback)', () => {
  it('combFeedback in the UI equals combFb in the worklet', () => {
    // The worklet cannot be imported, so evaluate its source and take the function out.
    const src = readFileSync('public/worklets/ladder-filter.js', 'utf8');
    const combFb = new Function('sampleRate', 'AudioWorkletProcessor', 'registerProcessor', `${src}\nreturn combFb;`)(
      SR, class {}, () => {},
    ) as (res: number) => number;
    for (const res of [0, 0.5, 1.05, 2.1, 3.5, 4.2]) expect(combFeedback(res)).toBe(combFb(res));
    expect(combFb(4.2)).toBe(0.98);
  });
});
