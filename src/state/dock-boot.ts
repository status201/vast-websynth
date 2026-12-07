/**
 * The part of the shortcut dock's state the boot path reads (shortcut-dock.md
 * REQ-the-dock-sits-at-the-scope-rows-right-end): the key, the defaults and a
 * guess at the tile count, so the scope row can reserve the dock's column before
 * the dock loads. A module of its own because a module shared between the entry
 * chunk and a lazy one lands whole in the entry; the validator in `dock.ts` stays
 * with the dock.
 */
import { readPref } from './prefs';
import { DOCK_MAX_TILES } from './limits';

/** The stored layout (storage-keys.md). */
export const DOCK_KEY = 'websynth.ui.dock';

/** REQ-the-defaults-are-three-windows. */
export const DOCK_DEFAULTS: readonly string[] = ['win:transport', 'win:mod', 'win:livefx'];

/**
 * About how many tiles the stored layout holds, without validating it. A wrong
 * guess costs one shift of the scope when the dock lands, never a wrong dock.
 */
export function storedDockCount(): number {
  const raw = readPref(DOCK_KEY);
  if (raw === null) return DOCK_DEFAULTS.length;
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? Math.min(data.length, DOCK_MAX_TILES) : DOCK_DEFAULTS.length;
  } catch { return DOCK_DEFAULTS.length; }
}
