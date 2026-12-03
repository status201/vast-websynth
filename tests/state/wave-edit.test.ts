import { describe, it, expect } from 'vitest';
import {
  BARS, barsOf, displayPoints, formulaPoints, pointsOfBars, smoothPoints, startPoints,
} from '../../src/state/wave-edit';
import { DRAW_WAVE, OSC_WAVE_LABELS, SHAPE_POINTS } from '../../src/state/osc-waves';

/** specs/features/wave-editor.md — what the tools do to a drawing. */

const empty = new Array<number>(SHAPE_POINTS).fill(0);

describe('bars and points (REQ-bars-are-the-first-fifteen-harmonics)', () => {
  it('are two views of one drawing', () => {
    const drawing = pointsOfBars({
      amps: Array.from({ length: BARS }, (_, i) => 1 / (i + 1)), phases: Array.from({ length: BARS }, (_, i) => i * 0.7 - 3),
    });
    const back = pointsOfBars(barsOf(drawing));
    back.forEach((p, i) => expect(p).toBeCloseTo(drawing[i]!, 9));
  });

  it('raising one bar leaves the others in proportion', () => {
    const bars = barsOf(startPoints(2));
    const amps = [...bars.amps];
    amps[4] = 0.9;
    const after = barsOf(pointsOfBars({ amps, phases: bars.phases }));
    for (const k of [1, 2, 7]) expect(after.amps[k]! / after.amps[0]!).toBeCloseTo(bars.amps[k]! / bars.amps[0]!, 6);
    expect(after.amps[4]! / after.amps[0]!).toBeCloseTo(0.9, 6);
  });
});

describe('the tools (REQ-tools-edit-the-points)', () => {
  it('start from every other wave, filling the height', () => {
    OSC_WAVE_LABELS.forEach((name, w) => {
      if (w === DRAW_WAVE) return;
      const p = startPoints(w);
      expect(p, name).toHaveLength(SHAPE_POINTS);
      expect(Math.max(...p.map(Math.abs)), name).toBeCloseTo(1, 9);
    });
  });

  it('smooth lowers the top harmonics and keeps the first', () => {
    const before = barsOf(startPoints(3));
    const after = barsOf(smoothPoints(startPoints(3)));
    expect(after.amps[14]!).toBeLessThan(before.amps[14]! * 0.1);
    expect(after.amps[0]).toBe(1);
  });

  it('a formula is scaled to fit, and refused where it has no value', () => {
    expect(Math.max(...formulaPoints((x) => 9 * Math.sin(x))!)).toBeCloseTo(1, 9);
    expect(formulaPoints((x) => Math.log(x - 3))).toBeNull();
    expect(formulaPoints(() => 0)).toEqual(empty);
  });
});

describe('an empty drawing (REQ-an-empty-drawing-starts-as-its-sine)', () => {
  it('is shown as a sine, and any other as itself', () => {
    expect(displayPoints(empty)[0]).toBeCloseTo(Math.sin(Math.PI / SHAPE_POINTS), 9);
    const saw = startPoints(2);
    expect(displayPoints(saw)).toEqual(saw);
  });
});
