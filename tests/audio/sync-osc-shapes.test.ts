import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';
import { builtInShape, pointsToHarmonics, shapeTables, synthesize, SHAPE_RMS, type Harmonics } from '../../src/state/wave-shapes';

/**
 * Custom waves inside the sync pair — specs/features/custom-waves.md. The alias
 * measure is `sync-osc-worklet.test.ts`'s: a master period of a half-integer number
 * of samples puts every folded partial between two harmonics.
 */

const SR = 48000;
const BLOCK = 128;
const [FREE, HARD, SOFT] = [0, 1, 2];
const SINE = 0, SAW = 2, DRAW = 4;

interface ProcessorLike {
  port: { onmessage: (e: { data: unknown }) => void };
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
}
let Processor: (new (opts?: unknown) => ProcessorLike) & { parameterDescriptors: Array<{ name: string; defaultValue: number }> };
beforeAll(async () => { Processor = await loadWorklet<typeof Processor>('sync-osc', { sampleRate: SR }); });

type Params = Record<string, number | ((n: number) => number)>;

function run(proc: ProcessorLike, over: Params, samples: number): { master: Float32Array; slave: Float32Array } {
  const master = new Float32Array(Math.ceil(samples / BLOCK) * BLOCK);
  const slave = new Float32Array(master.length);
  for (let off = 0; off < master.length; off += BLOCK) {
    const p: Record<string, Float32Array> = {};
    for (const d of Processor.parameterDescriptors) {
      const v = over[d.name] ?? d.defaultValue;
      p[d.name] = typeof v === 'number' ? new Float32Array([v]) : Float32Array.from({ length: BLOCK }, (_, i) => v(off + i));
    }
    proc.process([], [[master.subarray(off, off + BLOCK)], [slave.subarray(off, off + BLOCK)]], p);
  }
  return { master, slave };
}
/** A pair whose slave (and master, if asked) has `h` posted as wave `wave`. */
function withShape(h: Harmonics, wave = DRAW, oscs = [1]): ProcessorLike {
  const proc = new Processor({});
  for (const osc of oscs) proc.port.onmessage({ data: { osc, wave, ...shapeTables(h) } });
  return proc;
}
const semis = (ratio: number) => 12 * Math.log2(ratio);
const rmsOf = (x: Float32Array, from: number) => {
  let e = 0;
  for (let n = from; n < x.length; n++) e += x[n]! ** 2;
  return Math.sqrt(e / (x.length - from));
};
const db = (v: number) => 20 * Math.log10(v);

const POINTS = Array.from({ length: 32 }, (_, i) => Math.sin(i * 1.7) * 0.6 + (i < 13 ? 0.4 : -0.3));

/** Alias energy below 10 kHz over harmonic energy, dB; `G` is twice the period, odd. */
function aliasDb(x: Float32Array, G: number, skip: number): number {
  let harm = 0, alias = 0;
  const N = G * Math.floor((x.length - skip) / G);
  for (let j = 1; (j * SR) / G <= 10000 && j < G / 2; j++) {
    let re = 0, im = 0;
    const w = (2 * Math.PI * j) / G;
    for (let n = 0; n < N; n++) { re += x[skip + n]! * Math.cos(w * n); im -= x[skip + n]! * Math.sin(w * n); }
    if (j % 2 === 0) harm += re * re + im * im; else alias += re * re + im * im;
  }
  return 10 * Math.log10(alias / harm + 1e-30);
}

describe('table playback (REQ-the-pair-reads-band-limited-tables)', () => {
  for (const edge of [0, 1, 2]) {
    for (const G of [367, 129]) {
      for (const ratio of [1.5, 3.3, 7.9]) {
        it(`edge ${edge}, ${((2 * SR) / G).toFixed(0)} Hz × ${ratio}: synced aliasing stays at the floor`, () => {
          const proc = withShape(pointsToHarmonics(POINTS, edge));
          for (const mode of [HARD, SOFT]) {
            const { slave } = run(proc, { frequency: (2 * SR) / G, syncPitch: semis(ratio), mode, wave2: DRAW }, 24000);
            expect(aliasDb(slave, G, 8000)).toBeLessThan(-50);
          }
        });
      }
    }
  }

  it('sits at the native level free-running, and as far above it synced as a saw does', () => {
    for (const w of [5, 8, 11]) {
      const proc = withShape(builtInShape(w)!, w, [0, 1]);
      const free = run(proc, { frequency: 200, mode: FREE, wave1: w, wave2: w }, 24000);
      const native = Math.sqrt(builtInShape(w)!.re.reduce((a, r, k) => a + r * r + builtInShape(w)!.im[k]! ** 2, 0) / 2);
      expect(native).toBeLessThan(SHAPE_RMS + 1e-3);
      expect(db(rmsOf(free.slave, 4800) / native)).toBeCloseTo(0, 0);
      expect(db(rmsOf(free.master, 4800) / native)).toBeCloseTo(0, 0);
      const saw = (mode: number) => rmsOf(run(new Processor({}), { frequency: 200, mode, wave1: SAW }, 24000).master, 4800);
      const synced = run(proc, { frequency: 200, mode: HARD, wave1: w }, 24000);
      expect(db(rmsOf(synced.master, 4800) / rmsOf(free.master, 4800))).toBeCloseTo(db(saw(HARD) / saw(FREE)), 1);
    }
  });

  it('glides through its tables without a step', () => {
    const h = pointsToHarmonics(POINTS, 0);
    const proc = withShape(h);
    const cycle = synthesize(h);
    const steepest = cycle.reduce((a, v, i) => Math.max(a, Math.abs(v - cycle[(i + 1) % cycle.length]!)), 0) * cycle.length;
    const { slave } = run(proc, { frequency: (n) => 60 * 2 ** (n / 8000), mode: FREE, wave2: DRAW }, 48000);
    // A sample moves by at most the shape's steepest slope; a table switch that stepped would exceed it.
    let worst = 0;
    for (let n = 2000; n < slave.length; n++) {
      const inc = (60 * 2 ** (n / 8000)) / SR;
      worst = Math.max(worst, Math.abs(slave[n]! - slave[n - 1]!) / inc);
    }
    expect(worst).toBeLessThan(steepest * 1.02);
  });
});

describe('MORPH (REQ-morph-fades-from-a-sine)', () => {
  /** Energy of one harmonic of a 200 Hz tone, as a share of the whole. */
  const share = (x: Float32Array, k: number) => {
    let re = 0, im = 0, e = 0;
    const from = 4800, N = 240 * 80;
    for (let n = 0; n < N; n++) {
      const v = x[from + n]!;
      re += v * Math.cos((2 * Math.PI * k * n) / 240); im += v * Math.sin((2 * Math.PI * k * n) / 240); e += v * v;
    }
    return (2 * (re * re + im * im)) / N / e;
  };

  for (const w of [5, 6, 7, 8, 9, 10, 11, 12]) {
    it(`wave ${w} fades level from a sine to the whole shape`, () => {
      const proc = withShape(builtInShape(w)!, w);
      const at = (m: number) => run(proc, { frequency: 200, mode: FREE, wave2: w, morph2: m - 1 }, 24576).slave;
      expect(share(at(0), 1)).toBeGreaterThan(0.999);
      expect(share(at(1), 1)).toBeLessThan(0.99);
      const full = rmsOf(at(1), 4800);
      let worst = 0;
      for (const m of [0, 0.15, 0.35, 0.5, 0.65, 0.85]) worst = Math.max(worst, Math.abs(db(rmsOf(at(m), 4800) / full)));
      expect(worst).toBeLessThan(1.5);
    });
  }

  it('clamps past its ends and leaves the basic waves alone', () => {
    const proc = withShape(builtInShape(5)!, 5);
    const at = (wave: number, morph2: number) => {
      const p = new Processor({});
      return run(wave < 4 ? p : proc, { frequency: 200, mode: FREE, wave2: wave, morph2 }, 4800).slave;
    };
    expect(at(SAW, -0.7)).toEqual(at(SAW, 0));
    expect(share(run(proc, { frequency: 200, mode: FREE, wave2: 5, morph2: -3 }, 24576).slave, 1)).toBeGreaterThan(0.999);
    expect(Math.max(...run(proc, { frequency: 200, mode: FREE, wave2: 5, morph2: 3 }, 4800).slave)).toBeLessThan(1.5);
  });
});

describe('FM on a custom carrier', () => {
  it('runs through zero (REQ-a-custom-carrier-is-through-zero)', () => {
    const sine = pointsToHarmonics(Array.from({ length: 32 }, (_, i) => Math.sin((2 * Math.PI * (i + 0.5)) / 32)), 0);
    const f = 220, beta = 3, N = 12000;
    const { slave } = run(withShape(sine), { frequency: f, mode: FREE, wave1: SINE, wave2: DRAW, fm: beta }, N);
    // The textbook sum, phase integrated sample by sample.
    const want = new Float32Array(N);
    let pm = 0, pc = 0;
    for (let n = 0; n < N; n++) {
      pc += (f / SR) * (1 + beta * Math.sin(2 * Math.PI * pm));
      pm += f / SR;
      want[n] = Math.sin(2 * Math.PI * pc);
    }
    let best = 0;
    for (let lag = 12; lag <= 20; lag++) {
      let xy = 0, xx = 0, yy = 0, my = 0;
      for (let n = 6000; n < N; n++) my += want[n - lag]! / (N - 6000); // the slave is DC-free
      for (let n = 6000; n < N; n++) {
        const y = want[n - lag]! - my;
        xy += slave[n]! * y; xx += slave[n]! ** 2; yy += y * y;
      }
      best = Math.max(best, xy / Math.sqrt(xx * yy));
    }
    expect(best).toBeGreaterThan(0.99);
  });

  // A basic OSC 2 free-runs here only because OSC 1 morphs, so it must sound as it does natively.
  for (const [name, wave, f] of [['sine', SINE, (p: number) => Math.sin(2 * Math.PI * p)],
    ['triangle', 1, (p: number) => (p < 0.5 ? 4 * p - 1 : 3 - 4 * p)], ['saw', SAW, (p: number) => 2 * p - 1]] as const) {
    it(`a free-running ${name} runs through zero too, its edges band-limited (regression)`, () => {
      const hz = 220, beta = 3, N = 12000, OS = 16;
      const { slave } = run(new Processor({}), { frequency: hz, mode: FREE, wave1: SINE, wave2: wave, fm: beta }, N);
      // The naive wave 16 times oversampled and averaged back: the reference the residuals aim at.
      const want = new Float32Array(N);
      let pm = 0, pc = 0;
      for (let n = 0; n < N; n++) {
        for (let k = 0; k < OS; k++) {
          pc += (hz / SR / OS) * (1 + beta * Math.sin(2 * Math.PI * pm));
          pm += hz / SR / OS;
          want[n]! += f(pc - Math.floor(pc)) / OS;
        }
      }
      let best = 0;
      for (let lag = 8; lag <= 24; lag++) {
        let my = 0, xy = 0, xx = 0, yy = 0;
        for (let n = 6000; n < N; n++) my += want[n - lag]! / (N - 6000);
        for (let n = 6000; n < N; n++) {
          const y = want[n - lag]! - my;
          xy += slave[n]! * y; xx += slave[n]! ** 2; yy += y * y;
        }
        best = Math.max(best, xy / Math.sqrt(xx * yy));
      }
      expect(best).toBeGreaterThan(0.98);
    });
  }

  it('stays bounded whatever the params say', () => {
    const proc = withShape(pointsToHarmonics(POINTS, 2), DRAW, [0, 1]);
    let worst = 0;
    for (const fm of [0, 16, -16, NaN, Infinity]) for (const frequency of [0, 30, 12000, NaN]) for (const mode of [FREE, HARD, SOFT]) {
      const { slave, master } = run(proc, { frequency, fm, mode, wave1: DRAW, wave2: DRAW, syncPitch: 60 }, 2048);
      for (const x of [master, slave]) worst = x.reduce((a, v) => Math.max(a, Number.isFinite(v) ? Math.abs(v) : Infinity), worst);
    }
    expect(worst).toBeLessThanOrEqual(4);
  });
});

describe('a wave whose tables have not landed (REQ-one-table-serves-every-pair)', () => {
  it('keeps the old wave until they do, from any pair\'s port', () => {
    const [a, b] = [new Processor({}), new Processor({})];
    const saw = run(new Processor({}), { mode: FREE, wave2: SAW }, 4096).slave;
    const waiting = run(a, { mode: FREE, wave2: 77 }, 4096).slave;
    expect(waiting).toEqual(saw);
    b.port.onmessage({ data: { osc: 1, wave: 77, ...shapeTables(builtInShape(7)!) } });
    expect(run(a, { mode: FREE, wave2: 77 }, 4096).slave).not.toEqual(run(new Processor({}), { mode: FREE, wave2: SAW }, 8192).slave.slice(4096));
  });
});
