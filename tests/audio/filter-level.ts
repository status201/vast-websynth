import { loadWorklet } from '../worklet-harness';

/**
 * The filter models' level-calibration point (filter-models.md
 * REQ-new-models-match-growl), shared by the harness that prints the trims
 * (`npm run calibrate:filters`) and the test that pins them, so the two can never
 * measure different things.
 *
 * Runs the real `public/worklets/ladder-filter.js` under Node: deterministic,
 * unlike a browser take.
 */

export const CAL_SR = 48000;
const BLOCK = 128;

/** One operating point: the worklet's own param names. */
export interface CalPoint {
  cutoffNote: number;
  resonance: number;
  drive: number;
  shape: number;
}

/** The point every trim is set at. */
export const CAL_POINT: CalPoint = { cutoffNote: 80, resonance: 0, drive: 1.2, shape: 0 };

/**
 * A model whose CUTOFF is not a cutoff is matched where that knob is neutral
 * (filter-models.md REQ-new-models-match-growl): FORMANT's SHIFT is 0 at 90.
 */
const CAL_CUTOFF_FOR: Record<number, number> = { 5: 90 };

/** The calibration point for `model`. */
export function calPointFor(model: number): CalPoint {
  const c = CAL_CUTOFF_FOR[model];
  return c === undefined ? CAL_POINT : { ...CAL_POINT, cutoffNote: c };
}

/** The other points the harness prints, so the spread around the match is on record. */
export const CAL_SIDE_POINTS: Record<string, CalPoint> = {
  'cutoff 90': { ...CAL_POINT, cutoffNote: 90 },
  'reso 0.5': { ...CAL_POINT, resonance: 0.5 },
};

interface ProcessorLike {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
}

let Processor: (new () => ProcessorLike) | null = null;

/** Load the worklet once (call from `beforeAll` / at the top of a harness test). */
export async function loadFilter(): Promise<void> {
  Processor ??= await loadWorklet<new () => ProcessorLike>('ladder-filter', { sampleRate: CAL_SR });
}

/** A band-limited 110 Hz saw at a 0.6 peak — the default patch's level at the filter. */
let SAW: Float32Array | null = null;
function saw(): Float32Array {
  if (SAW) return SAW;
  const f = 110;
  const len = CAL_SR; // one second
  const out = new Float32Array(len);
  const partials = Math.floor(CAL_SR / 2 / f);
  for (let n = 0; n < len; n++) {
    let s = 0;
    for (let k = 1; k <= partials; k++) s += Math.sin((2 * Math.PI * f * k * n) / CAL_SR) / k;
    out[n] = s;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let n = 0; n < len; n++) out[n] = (out[n]! / peak) * 0.6;
  SAW = out;
  return out;
}

/** RMS (dBFS) of `model` at `point`, over the second half of one second of saw. */
export function modelRmsDb(model: number, point: CalPoint = CAL_POINT): number {
  if (!Processor) throw new Error('filter-level: call loadFilter() first');
  const input = saw();
  const proc = new Processor();
  const params: Record<string, Float32Array> = {
    cutoffNote: new Float32Array([point.cutoffNote]),
    resonance: new Float32Array([point.resonance]),
    drive: new Float32Array([point.drive]),
    model: new Float32Array([model]),
    shape: new Float32Array([point.shape]),
    active: new Float32Array([1]),
  };
  const blocks = Math.floor(input.length / BLOCK);
  const from = Math.floor(blocks / 2);
  let sum = 0;
  let count = 0;
  for (let b = 0; b < blocks; b++) {
    const inCh = input.subarray(b * BLOCK, (b + 1) * BLOCK);
    const outCh = new Float32Array(BLOCK);
    proc.process([[inCh]], [[outCh]], params);
    if (b < from) continue;
    for (const v of outCh) sum += v * v;
    count += BLOCK;
  }
  return 10 * Math.log10(sum / count);
}

/** How far `model` sits from GROWL at `point`, in dB (positive = hotter). */
export function gapToGrowlDb(model: number, point: CalPoint = CAL_POINT): number {
  return modelRmsDb(model, point) - modelRmsDb(0, point);
}

/** How far `model` sits from GROWL at its own calibration point: the gap its trim closes. */
export function calGapDb(model: number): number {
  return gapToGrowlDb(model, calPointFor(model));
}
