import { describe, it, expect } from 'vitest';
import {
  builtInShape, pointsToHarmonics, synthesize, SHAPE_PEAK, SHAPE_RMS, type Harmonics,
} from '../../src/state/wave-shapes';
import {
  OSC_WAVE_LABELS, DRAW_WAVE, FIRST_CUSTOM_WAVE, SHAPE_POINTS, drawPointId, oscWaveIndex,
} from '../../src/state/osc-waves';
import { ParamBus, registerDefaults, WAVE_LABELS } from '../../src/state/params';
import { MOTION_LANE_COUNT, motionTargetAllowed } from '../../src/state/motion-lanes';
import { paramTable } from '../../src/state/authoring-guide';

/** specs/features/custom-waves.md — the shape maths and the stored indices. */

const [SMOOTH, LINE, STEP] = [0, 1, 2];
const BUILT_INS = OSC_WAVE_LABELS.map((_, i) => i).filter((i) => i > DRAW_WAVE);

const points = (f: (t: number) => number): number[] =>
  Array.from({ length: SHAPE_POINTS }, (_, i) => f((2 * Math.PI * (i + 0.5)) / SHAPE_POINTS));
const amp = (h: Harmonics, k: number): number => Math.hypot(h.re[k]!, h.im[k]!);
const measure = (h: Harmonics) => {
  const x = synthesize(h);
  const mean = x.reduce((a, v) => a + v, 0) / x.length;
  return {
    mean,
    rms: Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length),
    peak: x.reduce((a, v) => Math.max(a, Math.abs(v)), 0),
  };
};
const isSine = (h: Harmonics): boolean => amp(h, 1) > 0.1 && h.re.every((_, k) => k < 2 || amp(h, k) < 1e-6);

describe('a drawn shape (REQ-a-shape-is-points-and-an-edge)', () => {
  it('smooth points carry exactly the harmonics that drew them', () => {
    expect(isSine(pointsToHarmonics(points(Math.sin), SMOOTH))).toBe(true);
    const h = pointsToHarmonics(points((t) => Math.sin(t) + 0.5 * Math.sin(5 * t)), SMOOTH);
    expect(amp(h, 5) / amp(h, 1)).toBeCloseTo(0.5, 4);
    for (const k of [2, 3, 4, 6, 7, 20]) expect(amp(h, k)).toBeLessThan(1e-5);
  });

  it('line and step add harmonics above the points own, step the most', () => {
    const p = points((t) => (t < 3 ? 1 : -0.6));
    const top = (edge: number) => {
      const h = pointsToHarmonics(p, edge);
      return h.re.reduce((a, _, k) => (k > 16 ? a + amp(h, k) ** 2 : a), 0);
    };
    expect(top(SMOOTH)).toBe(0);
    expect(top(LINE)).toBeGreaterThan(0);
    expect(top(STEP)).toBeGreaterThan(top(LINE));
  });
});

describe('level (REQ-every-shape-is-levelled)', () => {
  it.each(BUILT_INS)('wave %i is DC-free, at the saw level or peak-limited', (w) => {
    const m = measure(builtInShape(w)!);
    expect(Math.abs(m.mean)).toBeLessThan(1e-4);
    expect(m.peak).toBeLessThanOrEqual(SHAPE_PEAK + 1e-3);
    expect(Math.max(m.rms / SHAPE_RMS, m.peak / SHAPE_PEAK)).toBeCloseTo(1, 2);
  });

  it('a faint drawing is the same wave as a bold one', () => {
    const bold = pointsToHarmonics(points((t) => Math.cos(t) + Math.sin(3 * t)), LINE);
    const faint = pointsToHarmonics(points((t) => 0.05 * (Math.cos(t) + Math.sin(3 * t)) + 0.4), LINE);
    for (let k = 1; k < 40; k++) expect(faint.im[k]).toBeCloseTo(bold.im[k]!, 4);
  });

  it('a flat or broken drawing plays a sine (REQ-a-drawing-is-never-silent)', () => {
    for (const p of [points(() => 0), points(() => 0.7), points(() => NaN), []]) {
      for (const edge of [SMOOTH, LINE, STEP]) expect(isSine(pointsToHarmonics(p, edge))).toBe(true);
    }
  });
});

describe('the stored values (REQ-osc-waves-are-append-only)', () => {
  const bus = new ParamBus();
  registerDefaults(bus);

  it('starts with the basic waves and draw, and has a recipe for every other', () => {
    expect(OSC_WAVE_LABELS.slice(0, 5)).toEqual(['sine', 'triangle', 'saw', 'square', 'draw']);
    expect(WAVE_LABELS).toEqual(OSC_WAVE_LABELS.slice(0, FIRST_CUSTOM_WAVE));
    expect(BUILT_INS.length).toBeGreaterThan(0);
    for (const w of BUILT_INS) expect(builtInShape(w), OSC_WAVE_LABELS[w]).not.toBeNull();
    expect(builtInShape(OSC_WAVE_LABELS.length)).toBeNull();
  });

  it('leaves the sub and the LFOs on the basic waves', () => {
    for (const id of ['sub.wave', 'lfo.wave', 'lfo2.wave']) expect(bus.def(id)!.labels).toEqual(WAVE_LABELS);
  });

  it('clamps any number to a wave', () => {
    expect([-3, NaN, 2.4, 999].map(oscWaveIndex)).toEqual([0, 0, 2, OSC_WAVE_LABELS.length - 1]);
  });

  it('refuses a draw point as an automation target (REQ-draw-points-are-not-targets)', () => {
    for (let lane = 0; lane < MOTION_LANE_COUNT; lane++) {
      expect(motionTargetAllowed(lane, drawPointId('osc1', 0))).toBe(false);
      expect(motionTargetAllowed(lane, drawPointId('osc2', 31))).toBe(false);
      expect(motionTargetAllowed(lane, 'osc1.drawEdge')).toBe(true);
    }
  });

  it('folds the points in the prose table (REQ-the-prose-table-folds-a-drawing)', () => {
    const rows = paramTable(bus).split('\n').filter((l) => l.includes('.draw.'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('"osc1.draw.0" to "osc1.draw.31": number  // range -1..1, default 0');
  });
});
