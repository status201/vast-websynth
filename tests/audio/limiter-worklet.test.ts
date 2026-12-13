import { describe, it, expect, beforeAll, vi } from 'vitest';
import { loadWorklet } from '../worklet-harness';
// The BS.1770 4x meter the limiter's detector shares its taps with
// (master-limiter.md REQ-peaks-are-detected-between-samples).
import { truePeak } from '../../scripts/audio-metrics.mjs';

/**
 * Drives the real `public/worklets/limiter.js` under Node
 * (specs/features/master-limiter.md). Every render is folded to a handful of
 * numbers and asserted once — never an `expect` per sample.
 */

const SR = 48000;
const BLOCK = 128;
const L = Math.round(0.0015 * SR); // the lookahead (the attack ramp), as the worklet computes it
const TP_HALF = 6;
const H = L + 2 * TP_HALF - 1; // the delay and the hold (REQ-peaks-are-detected-between-samples)
/** The true-peak bound holds to within 0.01 dB (REQ-the-output-never-exceeds-the-ceiling). */
const TP_SLACK = Math.pow(10, 0.01 / 20);

interface ProcessorLike {
  port: { postMessage: ReturnType<typeof vi.fn> };
  fast: number;
  slow: number;
  boxSum: number;
  len: number;
  H: number;
  backstopHits: number;
  skipQuiet: boolean;
  skippedBlocks: number;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, Float32Array>,
  ): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('limiter', { sampleRate: SR });
});

const dbToLin = (db: number): number => Math.pow(10, db / 20);

function params(drive = 0, ceiling = 0): Record<string, Float32Array> {
  return { drive: new Float32Array([drive]), ceiling: new Float32Array([ceiling]) };
}

/** Run whole signals through in blocks; returns the two output channels. */
function render(
  proc: ProcessorLike,
  inL: Float32Array,
  inR: Float32Array,
  p: Record<string, Float32Array> = params(),
): { outL: Float32Array; outR: Float32Array } {
  const outL = new Float32Array(inL.length);
  const outR = new Float32Array(inL.length);
  for (let o = 0; o < inL.length; o += BLOCK) {
    const bl = new Float32Array(BLOCK);
    const br = new Float32Array(BLOCK);
    bl.set(inL.subarray(o, o + BLOCK));
    br.set(inR.subarray(o, o + BLOCK));
    const ol = new Float32Array(BLOCK);
    const or = new Float32Array(BLOCK);
    proc.process([[bl, br]], [[ol, or]], p);
    outL.set(ol.subarray(0, Math.min(BLOCK, inL.length - o)), o);
    outR.set(or.subarray(0, Math.min(BLOCK, inL.length - o)), o);
  }
  return { outL, outR };
}

/** Deterministic noise in [-amp, amp]. */
function noise(n: number, amp: number, seed = 1): Float32Array {
  const a = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    a[i] = ((s / 4294967296) * 2 - 1) * amp;
  }
  return a;
}

function fill(n: number, f: (i: number) => number): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = f(i);
  return a;
}

/**
 * A band-limited stereo pair (low partials, so its true peak is its sample peak
 * to a hair), scaled so its true peak is exactly `tpDb`.
 */
function tones(n: number, tpDb: number, seed = 0): [Float32Array, Float32Array] {
  const l = fill(n, (i) => Math.sin(i * 0.031 + seed) + 0.6 * Math.sin(i * 0.0467 + 1 + seed) + 0.3 * Math.sin(i * 0.113 + seed));
  const r = fill(n, (i) => Math.sin(i * 0.027 + 2 + seed) + 0.5 * Math.sin(i * 0.071 + seed));
  const k = dbToLin(tpDb) / truePeak([l, r]);
  for (let i = 0; i < n; i++) { l[i]! *= k; r[i]! *= k; }
  return [l, r];
}

/** Trailing silence, so an output is never cut off mid-waveform (a cut reads as an inter-sample over). */
function pad(a: Float32Array, extra = H + 2 * BLOCK): Float32Array {
  const out = new Float32Array(a.length + extra);
  out.set(a);
  return out;
}

/** Gain applied to output sample n: out[n] / in[n − H] (inputs must be non-zero there). */
function gains(out: Float32Array, input: Float32Array): Float64Array {
  const g = new Float64Array(out.length);
  for (let n = H; n < out.length; n++) g[n] = out[n]! / input[n - H]!;
  return g;
}

/** Output samples that differ from the input delayed by H. */
function mismatches(outL: Float32Array, outR: Float32Array, inL: Float32Array, inR: Float32Array, from = 0): number {
  let m = 0;
  for (let i = from; i < outL.length; i++) {
    const eL = i < H ? 0 : inL[i - H]!;
    const eR = i < H ? 0 : inR[i - H]!;
    if (outL[i] !== eL || outR[i] !== eR) m++;
  }
  return m;
}

describe('master limiter worklet', () => {
  it('delays by L + 2·TP_HALF − 1 samples (REQ-in-range-audio-passes-unchanged)', () => {
    expect(new Processor().H).toBe(H);
    expect(H).toBe(83);
  });

  it('passes in-range audio bit-exact, H samples late (REQ-in-range-audio-passes-unchanged)', () => {
    const proc = new Processor();
    const [inL, inR] = tones(SR, -0.5);
    const { outL, outR } = render(proc, inL, inR);
    expect(mismatches(outL, outR, inL, inR)).toBe(0);
    expect(proc.fast).toBe(1);
  });

  it('keeps the output within the ceiling, true peak included, with no backstop hit (REQ-the-output-never-exceeds-the-ceiling)', () => {
    const n = SR / 2;
    const signals: Record<string, () => [Float32Array, Float32Array]> = {
      square: () => { const s = fill(n, (i) => ((i >> 6) & 1 ? 1 : -1)); return [s, s]; },
      impulse: () => [fill(n, (i) => (i === 10_000 ? 8 : 0)), new Float32Array(n)],
      burst40dB: () => {
        const s = fill(n, (i) => (i > 8000 && i < 12_000 ? 100 * Math.sin(i * 0.05) : 0.2 * Math.sin(i * 0.05)));
        return [s, s];
      },
      noise: () => [noise(n, 3, 3), noise(n, 3, 5)],
    };
    const worst: string[] = [];
    let hits = 0;
    for (const ceiling of [0, -6]) {
      for (const drive of [0, 12]) {
        for (const [name, make] of Object.entries(signals)) {
          const proc = new Processor();
          const [inL, inR] = make().map((c) => pad(c)) as [Float32Array, Float32Array];
          const { outL, outR } = render(proc, inL, inR, params(drive, ceiling));
          let peak = 0;
          let finite = true;
          for (let i = 0; i < outL.length; i++) {
            const a = Math.max(Math.abs(outL[i]!), Math.abs(outR[i]!));
            if (!Number.isFinite(a)) finite = false;
            if (a > peak) peak = a;
          }
          const tp = truePeak([outL, outR]);
          // Float32 storage can round the ceiling itself up by half an ULP.
          if (!finite || peak > dbToLin(ceiling) * (1 + 1e-7)) worst.push(`${name} d${drive} c${ceiling}: sample ${peak}`);
          if (tp > dbToLin(ceiling) * TP_SLACK) worst.push(`${name} d${drive} c${ceiling}: true peak ${tp}`);
          hits += proc.backstopHits;
        }
      }
    }
    expect(worst).toEqual([]);
    expect(hits).toBe(0);
  });

  it('catches the peaks between samples (REQ-peaks-are-detected-between-samples)', () => {
    const n = SR / 2;
    // A quarter-rate sine at 45°: its samples sit at 0.99 (-0.09 dBFS), its true peak at 1.4 (+2.9 dBTP).
    const quarter = fill(n, (i) => 1.4 * Math.sin((Math.PI / 2) * i + Math.PI / 4));
    const bursts = fill(n, (i) => ((i >> 9) & 1 ? (i & 1 ? 0.98 : -0.98) * (i % 3 ? 1 : 0.6) : 0));
    const square = (() => {
      const a = fill(n, (i) => { let s = 0; for (let k = 1; k < 24; k += 2) s += Math.sin((2 * Math.PI * 1000 * k * i) / SR) / k; return s; });
      let p = 0; for (const v of a) p = Math.max(p, Math.abs(v));
      for (let i = 0; i < n; i++) a[i]! /= p;
      return a;
    })();
    // Each one fits by sample peak, yet overshoots 0 dBTP: today's sample-peak limiter would pass it.
    for (const s of [quarter, bursts, square]) expect(truePeak([s])).toBeGreaterThan(dbToLin(0.3));
    const worst: string[] = [];
    let hits = 0;
    for (const ceiling of [0, -1]) {
      for (const [name, s] of Object.entries({ quarter, bursts, square })) {
        const proc = new Processor();
        const src = pad(s);
        const { outL, outR } = render(proc, src, src, params(0, ceiling));
        const tp = truePeak([outL, outR]);
        if (tp > dbToLin(ceiling) * TP_SLACK) worst.push(`${name} c${ceiling}: ${(20 * Math.log10(tp)).toFixed(3)} dBTP`);
        hits += proc.backstopHits;
      }
    }
    expect(worst).toEqual([]);
    expect(hits).toBe(0);
  });

  it('skips the interpolator on quiet blocks without changing a sample (REQ-quiet-blocks-skip-the-interpolator)', () => {
    // In and out of the skip's range (4.8 dB under the ceiling), and through limiting.
    const n = SR;
    const env = (i: number): number => [0.2, 0.7, 0.05, 1.6, 0.3, 0.55][Math.floor((i / n) * 6)]!;
    const inL = fill(n, (i) => env(i) * Math.sin(i * 0.9 + Math.sin(i * 0.013)));
    const inR = fill(n, (i) => env(i) * 0.8 * Math.sin(i * 1.7));
    const skipping = new Processor();
    const full = new Processor();
    full.skipQuiet = false;
    const a = render(skipping, inL, inR, params(0, -1));
    const b = render(full, inL, inR, params(0, -1));
    let diffs = 0;
    for (let i = 0; i < n; i++) if (a.outL[i] !== b.outL[i] || a.outR[i] !== b.outR[i]) diffs++;
    expect(diffs).toBe(0);
    expect(skipping.skippedBlocks).toBeGreaterThan(0);
    expect(full.skippedBlocks).toBe(0);
  });

  it('ramps the gain down across the lookahead (REQ-the-attack-is-a-ramp-not-a-step)', () => {
    const proc = new Processor();
    const n = 4096;
    const k = 2000; // the over, on a 0.5 carrier so the gain is readable everywhere
    const inL = fill(n, (i) => (i === k ? 4 : 0.5));
    const { outL } = render(proc, inL, inL);
    const g = gains(outL, inL);
    const target = 1 / 4;
    // The over leaves the delay line at k + H, with a gain at or under its target.
    // Gains are read off float32 output, so they carry ~1e-7 of rounding.
    expect(g[k + H]!).toBeLessThanOrEqual(target + 1e-6);
    let rising = 0;
    let maxStep = 0;
    for (let i = H + 1; i <= k + H; i++) {
      if (g[i]! > g[i - 1]! + 1e-6) rising++;
      maxStep = Math.max(maxStep, g[i - 1]! - g[i]!);
    }
    expect(rising).toBe(0);
    expect(maxStep).toBeLessThanOrEqual((1 - target) / (L + 1) + 1e-6);
    // Before the over entered, the carrier was untouched.
    expect(g[k - 1]!).toBe(1);
  });

  it('recovers from a transient faster than from a sustained overload (REQ-release-follows-the-program)', () => {
    const recovery = (burstLen: number): number => {
      const proc = new Processor();
      const start = 4800;
      const n = start + burstLen + SR * 4;
      const inL = fill(n, (i) => (i >= start && i < start + burstLen ? 4 : 0.5));
      const { outL } = render(proc, inL, inL);
      const g = gains(outL, inL);
      const within1dB = dbToLin(-1);
      const end = start + burstLen + H;
      for (let i = end; i < n; i++) if (g[i]! >= within1dB) return (i - end) / SR;
      return Infinity;
    };
    const transient = recovery(96); // 2 ms
    const sustained = recovery(SR); // 1 s
    expect(transient).toBeLessThan(0.15);
    expect(sustained).toBeGreaterThan(transient * 3);
    expect(Number.isFinite(sustained)).toBe(true);
  });

  it('applies one gain to both channels (REQ-stereo-is-linked)', () => {
    const proc = new Processor();
    const n = 8192;
    const inL = fill(n, (i) => (i % 1500 === 700 ? 3 : 0.5));
    const inR = fill(n, () => 0.3);
    const { outL, outR } = render(proc, inL, inR);
    const gL = gains(outL, inL);
    const gR = gains(outR, inR);
    let maxDiff = 0;
    let minGain = 1;
    for (let i = H; i < n; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(gL[i]! - gR[i]!));
      minGain = Math.min(minGain, gR[i]!);
    }
    expect(minGain).toBeLessThan(0.5); // the right channel was reduced by the left's peak
    expect(maxDiff).toBeLessThan(1e-6); // float32 output rounding, not two gains
  });

  it('turns silence into exact silence, and comes to rest at exactly 1 (REQ-silence-in-is-silence-out)', () => {
    const proc = new Processor();
    const loud = fill(SR / 2, () => 4);
    render(proc, loud, loud);
    expect(proc.slow).toBeLessThan(0.9);
    const quiet = new Float32Array(SR * 12);
    const { outL, outR } = render(proc, quiet, quiet);
    let nonZero = 0;
    for (let i = H; i < quiet.length; i++) if (outL[i] !== 0 || outR[i] !== 0) nonZero++;
    expect(nonZero).toBe(0);
    expect(proc.fast).toBe(1);
    expect(proc.slow).toBe(1);
    expect(proc.boxSum).toBe(proc.len);
  });

  it('never flat-tops a peak when the ceiling falls mid-limiting (REQ-the-output-never-exceeds-the-ceiling, regression)', () => {
    const proc = new Processor();
    const loud = fill(BLOCK, (i) => 3 * Math.sin(i * 0.2));
    // Hold it limiting at 0 dBTP, then step the ceiling down a little every
    // block, as a smoothed CEIL turn or a motion lane does, to -6 dBTP.
    for (let b = 0; b < 40; b++) render(proc, loud, loud, params(0, 0));
    let worst = 0;
    for (let b = 0; b <= 60; b++) {
      const ceiling = -6 * Math.min(1, b / 50);
      const { outL } = render(proc, loud, loud, params(0, ceiling));
      // The highest ceiling any sample in this block can have entered under: the
      // delay is under one block, so at most the previous block's.
      const allowed = dbToLin(-6 * Math.min(1, Math.max(0, b - 1) / 50));
      for (const v of outL) worst = Math.max(worst, Math.abs(v) / allowed);
    }
    expect(worst).toBeLessThanOrEqual(1 + 1e-7);
    expect(proc.backstopHits).toBe(0);
  });

  it('a reset puts every state back to rest (REQ-re-engaging-starts-at-rest, regression)', () => {
    const proc = new Processor();
    const over = fill(SR, () => 4);
    render(proc, over, over);
    expect(proc.slow).toBeLessThan(0.5);
    (proc.port as unknown as { onmessage: (e: { data: unknown }) => void }).onmessage({ data: 'reset' });
    expect(proc.fast).toBe(1);
    expect(proc.slow).toBe(1);
    expect(proc.boxSum).toBe(proc.len);
    // In-range audio right after passes at unity — not ducked and swelling back.
    const [l, r] = tones(BLOCK * 16, -1, 3);
    const { outL, outR } = render(proc, l, r);
    expect(mismatches(outL, outR, l, r)).toBe(0);
  });

  it('reads NaN and Infinity as silence and stays clean after (REQ-non-finite-input-never-reaches-state)', () => {
    const proc = new Processor();
    const bad = fill(BLOCK, (i) => [NaN, Infinity, -Infinity, 0.5][i % 4]!);
    const { outL: o1 } = render(proc, bad, bad);
    const [l, r] = tones(BLOCK * 8, -1, 5);
    const { outL: o2, outR: o2r } = render(proc, l, r);
    let nonFinite = 0;
    for (const v of [...o1, ...o2, ...o2r]) if (!Number.isFinite(v)) nonFinite++;
    expect(nonFinite).toBe(0);
    // Once the bad block has left the delay line, the good audio passes bit-exact.
    let m = 0;
    for (let i = H; i < l.length; i++) if (o2[i] !== l[i - H] || o2r[i] !== r[i - H]) m++;
    expect(m).toBe(0);
  });

  it('meters reduction while limiting and stays quiet at rest (REQ-the-limiter-posts-gain-reduction)', () => {
    const proc = new Processor();
    const tone = fill(SR, (i) => 0.5 * Math.sin(i * 0.03));
    render(proc, tone, tone);
    expect(proc.port.postMessage).not.toHaveBeenCalled();

    const over = fill(SR / 2, (i) => 3 * Math.sin(i * 0.03));
    render(proc, over, over);
    const during = proc.port.postMessage.mock.calls.map((c) => c[0] as number);
    expect(Math.max(...during)).toBeGreaterThan(6);

    const after = fill(SR * 15, (i) => 0.5 * Math.sin(i * 0.03));
    render(proc, after, after);
    const calls = proc.port.postMessage.mock.calls.map((c) => c[0] as number);
    expect(calls[calls.length - 1]!).toBeLessThanOrEqual(0.01);
    proc.port.postMessage.mockClear();
    render(proc, tone, tone);
    expect(proc.port.postMessage).not.toHaveBeenCalled();
  });
});
