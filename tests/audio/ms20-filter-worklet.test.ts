import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * MS-20, filter model 3 (`specs/features/ms20-filter.md`), through the real
 * `public/worklets/ladder-filter.js` under Node: boundedness, self-oscillation
 * held at a level, a clean low-resonance passband, the HPF band-pass, the
 * coefficient hoist, and click-free switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SCREAM = 1;
const SEM = 2;
const MS20 = 3;

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 90, resonance: 0, drive: 1, model: MS20, shape: 0, active: 1, ...over };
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

let seed = 5;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('MS-20 is bounded (ms20-filter.md REQ-ms20-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and resonance, any HPF, both clamps', () => {
    for (const shape of [0, 0.5, 1]) {
      for (const cutoffNote of [0, 60, 135]) {
        const out = run(new Processor(), params({ shape, cutoffNote, resonance: 4.2, drive: 8 }), noise, 80);
        expect(allFinite(out), `finite at shape ${shape}, note ${cutoffNote}`).toBe(true);
        expect(peak(out), `peak at shape ${shape}, note ${cutoffNote}`).toBeLessThan(40);
      }
    }
  });
});

describe('MS-20 resonance (ms20-filter.md REQ-ms20-reso-reaches-self-oscillation)', () => {
  it('self-oscillates at the top of RESO at a held, bounded level', () => {
    const impulse = (n: number) => (n === 0 ? 0.5 : 0);
    const out = run(new Processor(), params({ resonance: 4.2, cutoffNote: 72 }), impulse, 1200);
    const early = rms(out.subarray(400 * BLOCK, 600 * BLOCK));
    const late = rms(out.subarray(1000 * BLOCK, 1200 * BLOCK));
    expect(late).toBeGreaterThan(0.01); // still ringing ~3 s later
    expect(late).toBeLessThan(early * 1.25); // held, not growing
    expect(peak(out)).toBeLessThan(20);

    // At resonance 0 the same impulse dies to exactly 0 (the flush).
    const dead = run(new Processor(), params({ resonance: 0, cutoffNote: 72 }), impulse, 1200);
    expect(peak(dead.subarray(dead.length - BLOCK))).toBe(0);
  });
});

describe('MS-20 feedback clip (ms20-filter.md REQ-ms20-feedback-clips)', () => {
  it('leaves a low-resonance passband linear at quiet levels', () => {
    // Clean = no level-dependent gain: the same passband tone at 0.05 and at 0.2
    // comes out at the same gain (the trim is a fixed offset either way).
    const f = mtof(90) / 8;
    const gain = (amp: number) => tailRms(run(new Processor(), params({ resonance: 0, cutoffNote: 90 }), sine(f, amp), 80)) / amp;
    expect(Math.abs(20 * Math.log10(gain(0.2) / gain(0.05)))).toBeLessThan(0.5);
  });
});

describe('MS-20 HPF (ms20-filter.md REQ-ms20-shape-is-a-serial-highpass)', () => {
  const note = 84;
  const fc = mtof(note);
  const level = (shape: number, f: number) => tailRms(run(new Processor(), params({ shape, cutoffNote: note }), sine(f), 80));

  it('is a low-pass at 0', () => {
    expect(level(0, fc / 4)).toBeGreaterThan(level(0, fc * 4) * 8);
  });
  it('becomes a band-pass at 1: the low tone goes too', () => {
    expect(level(1, fc / 4)).toBeLessThan(level(0, fc / 4) / 8);
    expect(level(1, fc)).toBeGreaterThan(level(1, fc / 4) * 4);
  });
});

describe('MS-20 coefficient hoist (ms20-filter.md REQ-ms20-coefficients-hoist-per-block)', () => {
  it('a full constant array renders identically to a length-1 one', () => {
    const full = (v: number) => new Float32Array(BLOCK).fill(v);
    const gen = sine(220);
    const a = run(new Processor(), params({ cutoffNote: 80, resonance: 2, shape: 0.4 }), gen, 20);
    const b = run(new Processor(), params({ cutoffNote: full(80), resonance: full(2), shape: full(0.4) }), gen, 20);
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

describe('switching into and out of MS-20 (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('does not click on a held note', () => {
    const proc = new Processor();
    const seq = [GROWL, MS20, SEM, MS20, SCREAM];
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
