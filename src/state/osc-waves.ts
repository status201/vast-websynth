/**
 * What `osc1.wave` / `osc2.wave` index (custom-waves.md). On the boot path, so only
 * names and ids live here; the shapes themselves are `wave-shapes.ts`, loaded on
 * first use (REQ-shapes-load-on-first-use).
 */

/**
 * APPEND-ONLY (REQ-osc-waves-are-append-only): an index here is a stored value in
 * every preset, song and share link. The first four are the basic waves the
 * sub-oscillator and the LFOs also use (`WAVE_LABELS`).
 */
export const OSC_WAVE_LABELS = [
  'sine', 'triangle', 'saw', 'square', 'draw',
  'organ', 'octaves', 'quint', 'reed',
  'vowel', 'bell', 'grit', 'buzz',
];

/** The first index that is not a native oscillator type. */
export const FIRST_CUSTOM_WAVE = 4;
/** The player's own drawing. */
export const DRAW_WAVE = 4;

/** A `osc{1,2}.wave` param value made a safe index into `OSC_WAVE_LABELS`. */
export function oscWaveIndex(v: number): number {
  const i = Math.round(v);
  return i > 0 ? Math.min(i, OSC_WAVE_LABELS.length - 1) : 0;
}

/** Values in one drawn cycle (REQ-a-shape-is-points-and-an-edge). */
export const SHAPE_POINTS = 32;

/** How a drawing's points join. Append-only, like every stored index. */
export const DRAW_EDGE_LABELS = ['smooth', 'line', 'step'];

/** The two oscillators that can draw, by param prefix. */
export const DRAW_OSCS = ['osc1', 'osc2'] as const;
export type DrawOsc = (typeof DRAW_OSCS)[number];

export const drawPointId = (osc: DrawOsc, i: number): string => `${osc}.draw.${i}`;

/** Whether `id` is a point of a drawing: data, never an automation target (REQ-draw-points-are-not-targets). */
export function isDrawPoint(id: string): boolean {
  return /^osc[12]\.draw\./.test(id);
}
