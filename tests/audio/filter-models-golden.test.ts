import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * Golden hashes for GROWL (0) and SCREAM (1) — filter-models.md
 * REQ-the-first-two-models-are-frozen. The hashes were taken from the worklet as
 * it stood **before** the filter took a third model, so every later change to
 * `public/worklets/ladder-filter.js` must reproduce models 0 and 1 bit for bit:
 * the same Float32 samples, not "close". Every stored preset, song and share
 * link that names model 0 or 1 sounds exactly as it did.
 *
 * Each case drives one fresh processor through a sequence of segments and folds
 * the output bits into one FNV-1a hash, so a case is a single assertion
 * (a per-sample expect loop starves under the full run).
 *
 * A hash mismatch is a sound change to an existing model. Never refresh these
 * values to make a change pass: find what moved.
 */

const SR = 48000;
const BLOCK = 128;

interface ProcessorLike {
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

/** A param value: a constant (length-1 array, as the host sends an unconnected k/a-rate param) or a per-sample function of the global sample index. */
type Val = number | ((n: number) => number);

interface Segment {
  blocks: number;
  params: Record<string, Val>;
  /** The input signal by global sample index; `null` = no input connected. */
  input: ((n: number) => number) | null;
  /** Output channel count (default 1: the shipped node is mono). */
  channels?: number;
}

const BASE: Record<string, Val> = { cutoffNote: 90, resonance: 0.5, drive: 1.2, model: 0, shape: 0, active: 1 };

/** A band-limited-enough saw (additive, 20 partials) — what the voice feeds the filter. */
const saw = (f: number, amp: number) => (n: number): number => {
  let s = 0;
  for (let k = 1; k <= 20; k++) s += Math.sin((2 * Math.PI * f * k * n) / SR) / k;
  return amp * s * (2 / Math.PI);
};

/** Deterministic full-scale noise, indexable by sample. */
function noiseTable(len: number, seed: number): (n: number) => number {
  const t = new Float32Array(len);
  let s = seed;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    t[i] = s / 0x3fffffff - 1;
  }
  return (n) => t[n % len]!;
}
const NOISE = noiseTable(1 << 15, 7);

function fnv(h: number, bits: Uint32Array): number {
  for (let i = 0; i < bits.length; i++) {
    let w = bits[i]!;
    for (let b = 0; b < 4; b++) {
      h ^= w & 0xff;
      h = Math.imul(h, 0x01000193) >>> 0;
      w >>>= 8;
    }
  }
  return h;
}

/** Run the segments through one fresh processor; the hash of every output sample. */
function render(segments: Segment[]): string {
  const proc = new Processor();
  let h = 0x811c9dc5;
  let n = 0;
  for (const seg of segments) {
    const channels = seg.channels ?? 1;
    const p = { ...BASE, ...seg.params };
    for (let b = 0; b < seg.blocks; b++) {
      const params: Record<string, Float32Array> = {};
      for (const [k, v] of Object.entries(p)) {
        if (typeof v === 'number') params[k] = new Float32Array([v]);
        else {
          const a = new Float32Array(BLOCK);
          for (let i = 0; i < BLOCK; i++) a[i] = v(n + i);
          params[k] = a;
        }
      }
      const inputs: Float32Array[][] = [[]];
      if (seg.input) {
        for (let ch = 0; ch < channels; ch++) {
          const a = new Float32Array(BLOCK);
          // A second channel hears a slightly different signal, so a state mix-up shows.
          for (let i = 0; i < BLOCK; i++) a[i] = seg.input(n + i) * (ch === 0 ? 1 : 0.7);
          inputs[0]!.push(a);
        }
      }
      const outputs = [Array.from({ length: channels }, () => new Float32Array(BLOCK))];
      proc.process(inputs, outputs, params);
      for (const o of outputs[0]!) h = fnv(h, new Uint32Array(o.buffer));
      n += BLOCK;
    }
  }
  return h.toString(16).padStart(8, '0');
}

const SAW = saw(110, 0.6);
const lfo = (rate: number, centre: number, depth: number) => (n: number) => centre + depth * Math.sin((2 * Math.PI * rate * n) / SR);
const envelope = (n: number) => 60 + 40 * Math.exp(-n / 6000); // a decaying filter-env sweep, in notes

const CASES: Record<string, Segment[]> = {
  'growl default saw': [{ blocks: 60, params: {}, input: SAW }],
  'growl max res + drive on noise': [{ blocks: 60, params: { resonance: 4.2, drive: 8, cutoffNote: 84 }, input: NOISE }],
  'growl swept cutoff + a-rate res': [{ blocks: 80, params: { cutoffNote: envelope, resonance: lfo(3, 2, 1.5) }, input: SAW }],
  'growl drive steps (ramp)': [
    { blocks: 20, params: { drive: 1.2 }, input: SAW },
    { blocks: 20, params: { drive: 4 }, input: SAW },
    { blocks: 20, params: { drive: 0.5 }, input: SAW },
  ],
  'growl self-oscillation, input cut': [
    { blocks: 10, params: { resonance: 4.2 }, input: NOISE },
    { blocks: 60, params: { resonance: 4.2 }, input: null },
  ],
  'growl shape is inert': [{ blocks: 40, params: { shape: lfo(5, 0.5, 0.5), resonance: 2 }, input: NOISE }],
  'scream shapes 0..1': [0, 0.2, 1 / 3, 0.5, 2 / 3, 0.9, 1].map((shape) => ({
    blocks: 15, params: { model: 1, shape, resonance: 2, drive: 2 }, input: NOISE,
  })),
  'scream default saw': [{ blocks: 60, params: { model: 1 }, input: SAW }],
  'scream modulated shape': [{ blocks: 80, params: { model: 1, shape: lfo(4, 0.5, 0.5), resonance: 3 }, input: SAW }],
  'scream modulated cutoff + shape': [{ blocks: 80, params: { model: 1, cutoffNote: lfo(2, 80, 30), shape: lfo(7, 0.6, 0.4) }, input: NOISE }],
  'scream max everything': [{ blocks: 60, params: { model: 1, resonance: 4.2, drive: 8, shape: 1 }, input: NOISE }],
  'switch growl <-> scream mid-note': [
    { blocks: 10, params: { model: 0, resonance: 1.5 }, input: SAW },
    { blocks: 10, params: { model: 1, resonance: 1.5 }, input: SAW },
    { blocks: 10, params: { model: 0, resonance: 1.5 }, input: SAW },
    { blocks: 10, params: { model: 1, resonance: 1.5, shape: 0.8 }, input: SAW },
    { blocks: 1, params: { model: 0 }, input: SAW },
    { blocks: 1, params: { model: 1 }, input: SAW },
    { blocks: 10, params: { model: 0 }, input: SAW },
  ],
  'idle gate cycles': [
    { blocks: 10, params: { model: 1, resonance: 2 }, input: SAW },
    { blocks: 3, params: { model: 1, active: 0 }, input: SAW },
    { blocks: 10, params: { model: 1, resonance: 2 }, input: SAW },
    { blocks: 2, params: { active: 0 }, input: SAW },
    { blocks: 10, params: { model: 0, resonance: 2 }, input: SAW },
  ],
  'silent tails flush (both models)': [
    { blocks: 10, params: { model: 0, resonance: 3 }, input: NOISE },
    { blocks: 300, params: { model: 0, resonance: 3 }, input: () => 0 },
    { blocks: 10, params: { model: 1, resonance: 3 }, input: NOISE },
    { blocks: 300, params: { model: 1, resonance: 3 }, input: () => 0 },
  ],
  'stereo state is per channel': [
    { blocks: 20, params: { model: 0, resonance: 2 }, input: SAW, channels: 2 },
    { blocks: 20, params: { model: 1, resonance: 2, shape: 0.5 }, input: SAW, channels: 2 },
  ],
  'cutoff at the clamps': [
    { blocks: 20, params: { cutoffNote: 135, resonance: 4.2 }, input: NOISE },
    { blocks: 20, params: { cutoffNote: 0, resonance: 4.2 }, input: NOISE },
    { blocks: 20, params: { model: 1, cutoffNote: 135, resonance: 4.2 }, input: NOISE },
    { blocks: 20, params: { model: 1, cutoffNote: 0, resonance: 4.2 }, input: NOISE },
  ],
};

/** Taken from the two-model worklet (commit e422e5c1). Never refresh to make a change pass. */
const GOLDEN: Record<string, string> = {
  'cutoff at the clamps': '7bee9091',
  'growl default saw': '4b042177',
  'growl drive steps (ramp)': '18651e50',
  'growl max res + drive on noise': '9ded090a',
  'growl self-oscillation, input cut': '88368b13',
  'growl shape is inert': 'f6fa6cb3',
  'growl swept cutoff + a-rate res': 'ebf10b38',
  'idle gate cycles': '481af577',
  'scream default saw': '4db2650c',
  'scream max everything': '3ec61e02',
  'scream modulated cutoff + shape': '8a41a2f5',
  'scream modulated shape': 'ddabe474',
  'scream shapes 0..1': 'c971129c',
  'silent tails flush (both models)': 'b0728be0',
  'stereo state is per channel': '583817c6',
  'switch growl <-> scream mid-note': 'a1b6a721',
};

describe('GROWL and SCREAM are frozen (filter-models.md REQ-the-first-two-models-are-frozen)', () => {
  it('renders every case to its golden hash', () => {
    const got = Object.fromEntries(Object.entries(CASES).map(([name, segs]) => [name, render(segs)]));
    expect(got).toEqual(GOLDEN);
  });

  it('runs GROWL for an index with no loop (filter-models.md REQ-an-unknown-model-index-runs-growl)', () => {
    const growl = render([{ blocks: 20, params: { model: 0, resonance: 2 }, input: SAW }]);
    // Every reserved index has shipped, so only a value outside the table has no
    // loop (the AudioParam clamps to 0..7; the harness passes it raw).
    expect(render([{ blocks: 20, params: { model: 9, resonance: 2 }, input: SAW }])).toBe(growl);
  });
});
