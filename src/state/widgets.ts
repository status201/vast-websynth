/**
 * The widget area's catalogue, stored layout and mode (widget-area.md). Pure: the
 * validator and the unit-grid arithmetic run under node.
 */
import { readPref, writePref } from './prefs';
export { WIDGETS_MODE_KEY, readWidgetsMode, writeWidgetsMode } from './widgets-mode';

export type WidgetId = 'play' | 'transport' | 'livefx' | 'xypad' | 'mod';

/** The widgets' order (storage-keys.md). */
export const WIDGETS_LAYOUT_KEY = 'websynth.ui.widgets.layout';

/** Every widget, in the Add dialog's order, with its size in grid units (REQ-the-widget-catalogue). */
export const WIDGET_SIZES: Record<WidgetId, { cols: number; rows: number }> = {
  play: { cols: 1, rows: 1 },
  transport: { cols: 5, rows: 1 },
  livefx: { cols: 7, rows: 1 },
  xypad: { cols: 3, rows: 2 },
  mod: { cols: 5, rows: 2 },
};

export const WIDGET_IDS: readonly WidgetId[] = ['play', 'transport', 'livefx', 'xypad', 'mod'];

export const WIDGET_TITLES: Record<WidgetId, string> = {
  play: 'Play',
  transport: 'Transport',
  livefx: 'Live FX',
  xypad: 'XY Pad',
  mod: 'Mod Matrix',
};

export const WIDGET_DEFAULTS: readonly WidgetId[] = ['play', 'transport', 'xypad'];

/**
 * A grid unit's least width and height, and the gap between units
 * (REQ-widgets-pack-on-a-unit-grid): a row holds one line of controls under a title.
 */
export const WIDGET_UNIT_W = 64;
export const WIDGET_UNIT_H = 96;
export const WIDGET_GAP = 8;

const isWidgetId = (v: unknown): v is WidgetId =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(WIDGET_SIZES, v);

/** Unknown and duplicate ids are dropped; bad JSON or a non-array reads as the defaults. */
export function parseWidgets(raw: string | null): WidgetId[] {
  if (raw === null) return [...WIDGET_DEFAULTS];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return [...WIDGET_DEFAULTS]; }
  if (!Array.isArray(data)) return [...WIDGET_DEFAULTS];
  const out: WidgetId[] = [];
  for (const id of data) if (isWidgetId(id) && !out.includes(id)) out.push(id);
  return out;
}

export const readWidgets = (): WidgetId[] => parseWidgets(readPref(WIDGETS_LAYOUT_KEY));
export const writeWidgets = (ids: readonly WidgetId[]): void => writePref(WIDGETS_LAYOUT_KEY, JSON.stringify(ids));


/** How many units fit along a side, never fewer than one. */
const fit = (size: number, unit: number): number =>
  Math.max(1, Math.floor((size + WIDGET_GAP) / (unit + WIDGET_GAP)));

/** The area's unit grid (REQ-widgets-pack-on-a-unit-grid). */
export function unitGrid(w: number, h: number): { cols: number; rows: number } {
  return { cols: fit(w, WIDGET_UNIT_W), rows: fit(h, WIDGET_UNIT_H) };
}
