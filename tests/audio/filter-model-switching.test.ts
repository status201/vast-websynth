import { describe, it, expect, beforeAll } from 'vitest';
import { loadWorklet } from '../worklet-harness';

/**
 * Switches that arrive while a fade is running (filter-models.md
 * REQ-a-switch-into-a-model-starts-it-clean): they wait for the fade, so a
 * motion lane or automation stepping through models on consecutive render
 * quanta never cuts the outgoing model off or jumps the half-faded one.
 */

const SR = 48000;
const BLOCK = 128;

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: new () => ProcessorLike;

beforeAll(async () => {
  Processor = await loadWorklet<typeof Processor>('ladder-filter', { sampleRate: SR });
});

const params = (model: number): Record<string, Float32Array> =>
  Object.fromEntries(Object.entries({ cutoffNote: 90, resonance: 0.5, drive: 1, model, shape: 0, active: 1 })
    .map(([k, v]) => [k, new Float32Array([v])]));

/** Render `models` one block each after 30 settled blocks of the first, then 30 of the last. */
function render(models: number[]): { out: Float32Array; at: number } {
  const proc = new Processor();
  const seq = [...Array<number>(30).fill(models[0]!), ...models.slice(1), ...Array<number>(30).fill(models[models.length - 1]!)];
  const out = new Float32Array(seq.length * BLOCK);
  seq.forEach((m, b) => {
    const inCh = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) inCh[i] = 0.4 * Math.sin((2 * Math.PI * 220 * (b * BLOCK + i)) / SR);
    const o = new Float32Array(BLOCK);
    proc.process([[inCh]], [[o]], params(m));
    out.set(o, b * BLOCK);
  });
  return { out, at: 30 * BLOCK };
}

/** The switches' worst second difference against the settled signal's, before and after. */
function spike({ out, at }: { out: Float32Array; at: number }): number {
  const d2 = (from: number, to: number) => {
    let m = 0;
    for (let i = Math.max(2, from); i < to; i++) m = Math.max(m, Math.abs(out[i]! - 2 * out[i - 1]! + out[i - 2]!));
    return m;
  };
  const steady = Math.max(d2(10 * BLOCK, at - BLOCK), d2(out.length - 20 * BLOCK, out.length));
  return d2(at - BLOCK, out.length - 20 * BLOCK) / steady;
}

describe('a switch mid-fade waits for the fade (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)', () => {
  it('stepping through models on consecutive blocks does not click', () => {
    for (const models of [[4, 2, 6], [2, 4, 2], [5, 6, 7, 3], [0, 4, 0], [0, 1, 4]]) {
      expect(spike(render(models)), `models ${models.join(' -> ')}`).toBeLessThan(1.5);
    }
  });

  it('ends on the last model asked for', () => {
    // DIODE -> SEM -> COMB on consecutive blocks settles on COMB, as COMB alone would.
    const { out } = render([4, 2, 6]);
    const alone = render([6]).out;
    const tail = (a: Float32Array) => a.subarray(a.length - 5 * BLOCK);
    let rmsA = 0, rmsB = 0;
    for (const v of tail(out)) rmsA += v * v;
    for (const v of tail(alone)) rmsB += v * v;
    expect(Math.abs(10 * Math.log10(rmsA / rmsB))).toBeLessThan(0.5);
  });
});
