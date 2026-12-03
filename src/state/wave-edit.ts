import { SHAPE_POINTS } from './osc-waves';
import { builtInShape } from './wave-shapes';

/** What the wave editor's tools do to a drawing's 32 points (wave-editor.md). Pure. */

/** Harmonics a drawing can hold exactly (custom-waves.md REQ-a-shape-is-points-and-an-edge). */
export const BARS = SHAPE_POINTS / 2 - 1;

/** Each harmonic's amplitude and phase, harmonic 1 first. */
export interface Bars {
  amps: number[];
  phases: number[];
}

/** The angle at the centre of column `i`, which is where a point sits. */
const angle = (i: number): number => (2 * Math.PI * (i + 0.5)) / SHAPE_POINTS;

const fill = (f: (x: number) => number): number[] => Array.from({ length: SHAPE_POINTS }, (_, i) => f(angle(i)));

/** Scaled so the loudest point is at the edge. A silent drawing stays silent. */
function fitted(points: number[]): number[] {
  const peak = Math.max(...points.map(Math.abs));
  return peak > 1e-9 ? points.map((p) => p / peak) : points.map(() => 0);
}

/** The drawing as it is shown and edited: an empty one is the sine it plays. */
export function displayPoints(points: readonly number[]): number[] {
  return points.every((p) => p === points[0]) ? fill(Math.sin) : [...points];
}

/** The drawing's harmonics, the loudest at 1. */
export function barsOf(points: readonly number[]): Bars {
  const amps: number[] = [];
  const phases: number[] = [];
  for (let k = 1; k <= BARS; k++) {
    let c = 0;
    let s = 0;
    points.forEach((p, i) => { c += p * Math.cos(k * angle(i)); s += p * Math.sin(k * angle(i)); });
    const a = (2 / SHAPE_POINTS) * Math.hypot(c, s);
    amps.push(a);
    // A harmonic that is not there has no phase of its own: it enters as a sine.
    phases.push(a > 1e-4 ? Math.atan2(c, s) : 0);
  }
  const top = Math.max(...amps, 1e-9);
  return { amps: amps.map((a) => a / top), phases };
}

export function pointsOfBars({ amps, phases }: Bars): number[] {
  return fitted(fill((x) => amps.reduce((sum, a, i) => sum + a * Math.sin((i + 1) * x + phases[i]!), 0)));
}

/** A little rounder: each point moves halfway to its neighbours. */
export function smoothPoints(points: readonly number[]): number[] {
  const at = (i: number): number => points[(i + SHAPE_POINTS) % SHAPE_POINTS]!;
  return points.map((p, i) => p / 2 + (at(i - 1) + at(i + 1)) / 4);
}

/** The formula's points, or null where it gives no usable number. */
export function formulaPoints(fn: (x: number) => number): number[] | null {
  const points = fill(fn);
  return points.every(Number.isFinite) ? fitted(points) : null;
}

const BASIC: ReadonlyArray<(x: number) => number> = [
  Math.sin,
  (x) => (2 / Math.PI) * Math.asin(Math.sin(x)),
  (x) => x / Math.PI - 1,
  (x) => (x < Math.PI ? 1 : -1),
];

/** Any other wave as a drawing: a built-in shape keeps the harmonics a drawing can hold. */
export function startPoints(wave: number): number[] {
  const basic = BASIC[wave];
  if (basic) return fitted(fill(basic));
  const h = builtInShape(wave);
  if (!h) return fill(Math.sin);
  return fitted(fill((x) => {
    let v = 0;
    for (let k = 1; k <= BARS; k++) v += h.re[k]! * Math.cos(k * x) + h.im[k]! * Math.sin(k * x);
    return v;
  }));
}
