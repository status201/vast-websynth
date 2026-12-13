/**
 * The shortcut dock's catalogue and stored layout (shortcut-dock.md). Pure: no
 * DOM, so the validator runs under node and the component stays a view.
 *
 * A shortcut is an id — `<kind>:<what>` — and the dock's whole stored state is the
 * ordered list of them. The closed part of the catalogue is `DOCK_FIXED`; songs and
 * sounds are named, so their ids carry the name, which is why a validated name
 * cap applies (untrusted-input.md REQ-deserialized-state-is-validated-never-cast).
 */
import { readPref, writePref } from './prefs';
import { DOCK_MAX_TILES, MAX_NAME_CHARS } from './limits';

export type DockKind = 'win' | 'act' | 'mute' | 'song' | 'sound' | 'list';
export type DockId = string;

import { DOCK_KEY, DOCK_DEFAULTS } from './dock-boot';
export { DOCK_KEY, DOCK_DEFAULTS, storedDockCount } from './dock-boot';

/** The closed part of the catalogue, in the Add dialog's order (REQ-the-catalogue). */
export const DOCK_FIXED = [
  'win:transport', 'win:mod', 'win:livefx', 'win:xypad',
  'act:record', 'act:play',
  'mute:seq', 'mute:drum', 'mute:sampler', 'mute:motion',
] as const satisfies readonly DockId[];


const FIXED = new Set<string>(DOCK_FIXED);

export function dockKind(id: DockId): DockKind {
  return id.slice(0, id.indexOf(':')) as DockKind;
}

/** The part after the colon: a window, an action, a lane, or a song/sound name. */
export function dockName(id: DockId): string {
  return id.slice(id.indexOf(':') + 1);
}

export const songShortcut = (name: string): DockId => `song:${name}`;
export const soundShortcut = (name: string): DockId => `sound:${name}`;
/** A playlist's shortcut, by its id (playlist.md REQ-a-playlist-shortcut-and-widget). */
export const playlistShortcut = (id: string): DockId => `list:${id}`;
const PLAYLIST_ID = /^[a-z0-9]{1,16}$/;

/** Is `id` one the catalogue can hold? Named ids need a non-blank, capped name. */
export function isDockId(id: unknown): id is DockId {
  if (typeof id !== 'string') return false;
  if (FIXED.has(id)) return true;
  const kind = id.slice(0, id.indexOf(':'));
  if (kind === 'list') return PLAYLIST_ID.test(dockName(id));
  if (kind !== 'song' && kind !== 'sound') return false;
  const name = dockName(id);
  return name.trim() !== '' && [...name].length <= MAX_NAME_CHARS;
}

/**
 * The validator (REQ-the-layout-is-stored-per-device). Nothing stored, bad JSON or
 * a non-array reads as the defaults; an empty array is a real (empty) layout.
 * Unknown ids and duplicates are dropped, and the list is cut at DOCK_MAX_TILES.
 */
export function parseDock(raw: string | null): DockId[] {
  if (raw === null) return [...DOCK_DEFAULTS];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return [...DOCK_DEFAULTS]; }
  if (!Array.isArray(data)) return [...DOCK_DEFAULTS];
  const out: DockId[] = [];
  for (const id of data) {
    if (out.length >= DOCK_MAX_TILES) break;
    if (isDockId(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export const readDock = (): DockId[] => parseDock(readPref(DOCK_KEY));


export function writeDock(ids: readonly DockId[]): void {
  writePref(DOCK_KEY, JSON.stringify(ids.slice(0, DOCK_MAX_TILES)));
}
