/**
 * Whether the scope row shows the widgets (widget-area.md
 * REQ-the-mode-is-remembered-per-device) — the one piece of the widgets' state the
 * boot path reads. A module of its own because a module shared between the entry
 * chunk and a lazy one lands whole in the entry: the catalogue in `widgets.ts`
 * stays with the widget area.
 */
import { readPref, writePref, removePref } from './prefs';

/** storage-keys.md. */
export const WIDGETS_MODE_KEY = 'websynth.ui.widgets';

export const readWidgetsMode = (): boolean => readPref(WIDGETS_MODE_KEY) === 'on';

export function writeWidgetsMode(on: boolean): void {
  if (on) writePref(WIDGETS_MODE_KEY, 'on');
  else removePref(WIDGETS_MODE_KEY);
}
