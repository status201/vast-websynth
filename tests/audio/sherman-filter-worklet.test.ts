import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * SHERMAN, filter model 7 (`specs/features/svf-filter.md`, its SHERMAN part),
 * through the real `public/worklets/ladder-filter.js` under Node: boundedness,
 * the routing anchors, a continuous ROUTE sweep, the screaming top of RESO held
 * under its clip, and click-free switching.
 */

const SR = 48000;
const BLOCK = 128;
const GROWL = 0;
const SEM = 2;
const COMB = 6;
const SHERMAN = 7;
const ROUTE = { LPLP: 0, LPBP: 1 / 3, BPBP: 2 / 3, LPHP: 1 };

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

type P = Record<string, number | Float32Array>;

function params(over: P = {}): Record<string, Float32Array> {
  const d: P = { cutoffNote: 72, resonance: 1, drive: 1, model: SHERMAN, shape: 0, active: 1, ...over };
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
const sine = (f: number, amp = 0.1) => (n: number) => amp * Math.sin((2 * Math.PI * f * n) / SR);
const mtof = (note: number) => 440 * 2 ** ((note - 69) / 12);
const level = (f: number, over: P) => tailRms(run(new Processor(), params(over), sine(f), 100));

let seed = 21;
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x3fffffff - 1;
};

describe('SHERMAN is bounded (svf-filter.md REQ-sherman-is-bounded)', () => {
  it('stays finite and sane under full-scale noise at max drive and resonance, every anchor, both clamps', () => {
    for (const shape of Object.values(ROUTE)) {
      for (const cutoffNote of [0, 72, 135]) {
        const out = run(new Processor(), params({ shape, cutoffNote, resonance: 4.2, drive: 8 }), noise, 60);
        expect(allFinite(out), `finite at shape ${shape}, note ${cutoffNote}`).toBe(true);
        expect(peak(out), `peak at shape ${shape}, note ${cutoffNote}`).toBeLessThan(40);
      }
    }
  });
});

describe('SHERMAN routing (svf-filter.md REQ-sherman-shape-morphs-the-routing)', () => {
  const fc = mtof(72);

  it('LP-LP is a steep low-pass', () => {
    expect(level(fc / 4, { shape: ROUTE.LPLP })).toBeGreaterThan(level(fc * 4, { shape: ROUTE.LPLP }) * 30);
  });

  it('BP+BP passes the cutoff and drops what is far below it', () => {
    expect(level(fc, { shape: ROUTE.BPBP })).toBeGreaterThan(level(fc / 4, { shape: ROUTE.BPBP }) * 3);
  });

  it('LP+HP leaves a gap between its two cutoffs', () => {
    const gap = level(fc * 2, { shape: ROUTE.LPHP });
    expect(level(fc / 4, { shape: ROUTE.LPHP })).toBeGreaterThan(gap * 2);
    expect(level(fc * 8, { shape: ROUTE.LPHP })).toBeGreaterThan(gap * 2);
  });

  /** The worst ratio of a sample's second difference to the largest in its neighbourhood (+-256, less +-4): a click is local. */
  function worstLocalSpike(out: Float32Array): number {
    const d2 = new Float32Array(out.length);
    for (let i = 2; i < out.length; i++) d2[i] = Math.abs(out[i]! - 2 * out[i - 1]! + out[i - 2]!);
    let worst = 0;
    for (let i = 300; i < out.length - 300; i += 2) {
      let around = 0;
      for (let j = i - 256; j <= i + 256; j++) if (j < i - 4 || j > i + 4) around = Math.max(around, d2[j]!);
      if (around > 0) worst = Math.max(worst, d2[i]! / around);
    }
    return worst;
  }
  const sweep = (b: number, i: number) => 0.5 + 0.5 * Math.sin((2 * Math.PI * 4 * (b * BLOCK + i)) / SR);

  it('a ROUTE sweep is continuous', () => {
    const perSample = (b: number) => {
      const a = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) a[i] = sweep(b, i);
      return params({ shape: a });
    };
    const out = run(new Processor(), perSample, sine(220, 0.3), 200);
    expect(allFinite(out)).toBe(true);
    // 1.0 with the smoothstep morph; a plain linear morph turns corners at the
    // anchors and read 2.1 here (the measure's discriminating case).
    expect(worstLocalSpike(out)).toBeLessThan(1.2);
  });
});

describe('SHERMAN resonance (svf-filter.md REQ-sherman-reso-adds-feedback, REQ-sherman-drive-before-and-after)', () => {
  it('grows louder at the top of RESO, held under the clip', () => {
    const saw = (n: number) => 0.6 * (((110 * n) / SR) % 1) * 2 - 0.6;
    const at = (resonance: number) => run(new Processor(), params({ resonance, shape: ROUTE.LPBP }), saw, 200);
    const low = at(0), top = at(4.2);
    expect(tailRms(top)).toBeGreaterThan(tailRms(low) * 1.5);
    // The knee clip's rail (1) times the trim, with a little slack for the trim.
    expect(peak(top)).toBeLessThan(3);
  });
});

describe('SHERMAN coefficient hoist (svf-filter.md REQ-sherman-coefficients-hoist-per-block)', () => {
  it('a full constant array renders identically to a length-1 one', () => {
    const full = (v: number) => new Float32Array(BLOCK).fill(v);
    const gen = sine(220);
    const a = run(new Processor(), params({ cutoffNote: 80, resonance: 2, shape: 0.4 }), gen, 20);
    const b = run(new Processor(), params({ cutoffNote: full(80), resonance: full(2), shape: full(0.4) }), gen, 20);
    expect(b).toEqual(a);
  });
});

describe('switching into and out of SHERMAN (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('does not click on a held note', () => {
    const proc = new Processor();
    const seq = [GROWL, SHERMAN, COMB, SHERMAN, SEM];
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
