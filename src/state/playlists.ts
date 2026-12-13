/**
 * Playlists — the model, its validator and its one store (playlist.md). Pure of
 * DOM, so the validator runs under node; the store is the one every view reads
 * (REQ-one-store-every-view).
 *
 * A stored value is untrusted (untrusted-input.md
 * REQ-deserialized-state-is-validated-never-cast): everything read back is
 * rebuilt field by field, capped and clamped, never cast.
 */
import { readPref, writePref } from './prefs';
import {
  MAX_NAME_CHARS, MAX_PLAYLISTS, MAX_PLAYLIST_ENTRIES, MAX_PLAYLIST_PASSES, MAX_TRANSITION_BARS,
} from './limits';

export interface SongRef { kind: 'slot' | 'demo'; name: string }
export interface PlaylistEntry { ref: SongRef; passes: number }
export type RepeatMode = 'off' | 'all' | 'one';
export type TransitionKind = 'cut' | 'sweep' | 'fade';
export interface Transition { kind: TransitionKind; bars: number }

export interface Playlist {
  id: string;
  name: string;
  /** 0..PLAYLIST_COLORS-1 — the index of a `--playlist-N` token (REQ-a-playlist-colour-is-a-theme-token). */
  color: number;
  entries: PlaylistEntry[];
  shuffle: boolean;
  repeat: RepeatMode;
  transition: Transition;
}

export const PLAYLISTS_KEY = 'websynth.playlists';
export const PLAYLIST_COLORS = 8;
/** The bars a transition may take, as the window offers them. */
export const TRANSITION_BARS = [1, 2, 4, 8] as const;
export const REPEAT_MODES: readonly RepeatMode[] = ['off', 'all', 'one'];
export const TRANSITION_KINDS: readonly TransitionKind[] = ['cut', 'sweep', 'fade'];
const DEFAULT_NAME = 'Playlist';
const ID_RE = /^[a-z0-9]{1,16}$/;

/** The bed a playlist's colour paints, as a CSS value (REQ-a-playlist-colour-is-a-theme-token). */
export const playlistColorVar = (color: number): string => `var(--playlist-${color + 1})`;

/** A row's id, unique within a playlist (REQ-a-playlist-is-named-coloured-songs). */
export const entryKey = (ref: SongRef): string => `${ref.kind}:${ref.name}`;

const capName = (raw: string, fallback: string): string => {
  const name = [...raw.trim()].slice(0, MAX_NAME_CHARS).join('').trim();
  return name || fallback;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback;

/** The largest offered bar count not above `v` (a stored 3 plays as 2). */
const snapBars = (v: unknown): number => {
  const n = clampInt(v, 1, MAX_TRANSITION_BARS, 1);
  let out: number = TRANSITION_BARS[0];
  for (const b of TRANSITION_BARS) if (b <= n) out = b;
  return out;
};

function parseRef(v: unknown): SongRef | null {
  if (!isObj(v) || (v.kind !== 'slot' && v.kind !== 'demo') || typeof v.name !== 'string') return null;
  const name = [...v.name].slice(0, MAX_NAME_CHARS).join('');
  if (name.trim() === '') return null;
  return { kind: v.kind, name };
}

function parsePlaylist(v: unknown): Playlist | null {
  if (!isObj(v) || typeof v.id !== 'string' || !ID_RE.test(v.id)) return null;
  const entries: PlaylistEntry[] = [];
  const seen = new Set<string>();
  if (Array.isArray(v.entries)) {
    for (const e of v.entries) {
      if (entries.length >= MAX_PLAYLIST_ENTRIES) break;
      if (!isObj(e)) continue;
      const ref = parseRef(e.ref);
      if (!ref || seen.has(entryKey(ref))) continue;
      seen.add(entryKey(ref));
      entries.push({ ref, passes: clampInt(e.passes, 1, MAX_PLAYLIST_PASSES, 1) });
    }
  }
  const t = isObj(v.transition) ? v.transition : {};
  const color = typeof v.color === 'number' && Number.isInteger(v.color) && v.color >= 0 && v.color < PLAYLIST_COLORS
    ? v.color : 0;
  return {
    id: v.id,
    name: capName(typeof v.name === 'string' ? v.name : '', DEFAULT_NAME),
    color,
    entries,
    shuffle: v.shuffle === true,
    repeat: REPEAT_MODES.includes(v.repeat as RepeatMode) ? v.repeat as RepeatMode : 'all',
    transition: {
      kind: TRANSITION_KINDS.includes(t.kind as TransitionKind) ? t.kind as TransitionKind : 'cut',
      bars: snapBars(t.bars),
    },
  };
}

/** The validator (REQ-playlists-are-stored-per-device). Anything unreadable is no playlists. */
export function parsePlaylists(raw: string | null): Playlist[] {
  if (raw === null) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const out: Playlist[] = [];
  for (const v of data) {
    if (out.length >= MAX_PLAYLISTS) break;
    const p = parsePlaylist(v);
    if (p && !out.some((o) => o.id === p.id)) out.push(p);
  }
  return out;
}

/** A short id no playlist in `existing` has. */
function mintId(existing: readonly Playlist[]): string {
  for (;;) {
    const id = (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)).slice(-12);
    if (!existing.some((p) => p.id === id)) return id;
  }
}

/** A fresh, empty playlist on the first colour no other playlist wears. */
export function newPlaylist(name: string, existing: readonly Playlist[]): Playlist {
  const unused = [...Array(PLAYLIST_COLORS).keys()].find((c) => !existing.some((p) => p.color === c));
  const color = unused ?? existing.length % PLAYLIST_COLORS;
  return {
    id: mintId(existing),
    name: capName(name, DEFAULT_NAME),
    color,
    entries: [],
    shuffle: false,
    repeat: 'all',
    transition: { kind: 'cut', bars: 1 },
  };
}

/** The one store every view reads (REQ-one-store-every-view). */
export interface PlaylistStore {
  all(): readonly Playlist[];
  get(id: string): Playlist | undefined;
  /** `fn` gets the current playlist and returns the next one; the result is validated, stored and told. */
  update(id: string, fn: (p: Playlist) => Playlist): void;
  /** False when MAX_PLAYLISTS are already stored. */
  add(p: Playlist): boolean;
  remove(id: string): void;
  /** Put a removed playlist back where it was (Delete's Undo). */
  restore(p: Playlist, at: number): void;
  onChange(cb: () => void): () => void;
}

export function createPlaylistStore(
  read: () => string | null = () => readPref(PLAYLISTS_KEY),
  write: (raw: string) => void = (raw) => writePref(PLAYLISTS_KEY, raw),
): PlaylistStore {
  let lists = parsePlaylists(read());
  const listeners = new Set<() => void>();
  const commit = (next: Playlist[]): void => {
    // Round-trip through the validator: an edit cannot store what a read would refuse.
    lists = parsePlaylists(JSON.stringify(next));
    write(JSON.stringify(lists));
    for (const l of [...listeners]) l();
  };
  return {
    all: () => lists,
    get: (id) => lists.find((p) => p.id === id),
    update(id, fn) {
      const at = lists.findIndex((p) => p.id === id);
      if (at < 0) return;
      const next = [...lists];
      next[at] = { ...fn(lists[at]!), id };
      commit(next);
    },
    add(p) {
      if (lists.length >= MAX_PLAYLISTS) return false;
      commit([...lists, p]);
      return true;
    },
    remove(id) {
      if (!lists.some((p) => p.id === id)) return;
      commit(lists.filter((p) => p.id !== id));
    },
    restore(p, at) {
      if (lists.some((o) => o.id === p.id) || lists.length >= MAX_PLAYLISTS) return;
      const next = [...lists];
      next.splice(Math.min(at, next.length), 0, p);
      commit(next);
    },
    onChange(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}
