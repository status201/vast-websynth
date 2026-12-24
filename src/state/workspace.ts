/**
 * The workspace file: everything in this browser, in one zip (workspace.md, ADR-039).
 *
 * A raw copy of the two durable stores. `localStorage` goes in as the strings that
 * are stored and clips as their bytes; nothing here knows what a song or a setting
 * looks like inside, beyond which keys are the player's work. That is what lets a key
 * added later travel without a change here (REQ-a-workspace-is-a-raw-copy-of-the-stores).
 *
 * This module is the format alone, with no DOM and no stores: `workspace-store.ts`
 * reads and replaces those.
 */
import { zipBlob, openZip, ZipError, type ZipArchive, type ZipEntry, type ZipEntryInfo } from '../utils/zip';
import { safeFilename } from '../utils/download';
import {
  MAX_VERSION_CHARS, MAX_WORKSPACE_BYTES, MAX_WORKSPACE_ENTRIES, MAX_WORKSPACE_ENTRY_BYTES,
} from './limits';
import { SAMPLER_SLOT_COUNT } from './patterns';
import { DrumKits } from './drum-kit-store';
import { parsePlaylists, PLAYLISTS_KEY } from './playlists';
import { Presets } from './preset';
import type { StoredClip } from './sample-autosave';
import type { ClipExt } from './project';
import { isSessionKey, SESSION_KEY, type SongValidator } from './session-autosave';
import { STORAGE_PREFIX } from './slot-store';
import { Song } from './song';
import { isObject } from './validate-utils';

const FORMAT = 'websynth-workspace';
const VERSION = 1;

const MANIFEST = 'manifest.json';
const STORE = 'localStorage.json';

/** `localStorage` keys and the strings stored under them. */
export type StoredStrings = ReadonlyMap<string, string>;

/** A reason to show the player, in words they can act on. */
export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

// ---- which key is what ----

/** A saved song's slot, which is also the owner of its clips (sample-persistence.md REQ-a-saved-song-owns-its-clips). */
export const isSongKey = (key: string): boolean => Song.slotKeys.nameOf(key) !== null;

/** Whose clips a workspace carries: the saved songs', and the open song's under `SESSION_KEY`. */
const ownsClips = (key: string): boolean => key === SESSION_KEY || isSongKey(key);

/**
 * Something the player made, rather than a setting of this browser
 * (storage-keys.md REQ-a-key-is-work-or-a-setting).
 */
export const isWorkKey = (key: string): boolean =>
  Presets.slotKeys.owns(key) || Song.slotKeys.owns(key) || DrumKits.slotKeys.owns(key)
  || key === PLAYLISTS_KEY || isSessionKey(key);

export interface WorkCounts {
  songs: number;
  /** Sounds the player made or changed; the seeded factory sounds do not count. */
  sounds: number;
  /** Saved drum kits. */
  kits: number;
  playlists: number;
}

/** What a player would call their work, in one set of stored strings. */
export function countWork(store: StoredStrings): WorkCounts {
  let songs = 0;
  let sounds = 0;
  let kits = 0;
  for (const [key, value] of store) {
    if (isSongKey(key)) songs++;
    if (DrumKits.slotKeys.nameOf(key) !== null) kits++;
    const sound = Presets.slotKeys.nameOf(key);
    if (sound !== null && Presets.isOwnSound(sound, value)) sounds++;
  }
  return { songs, sounds, kits, playlists: parsePlaylists(store.get(PLAYLISTS_KEY) ?? null).length };
}

// ---- export ----

export interface WorkspaceSource {
  /** Every key to carry, the open song under `SESSION_KEY`. */
  store: StoredStrings;
  /** One owner's clips. May reject: the export then goes on without them. */
  clipsOf(owner: string): Promise<readonly { slot: number; data: Uint8Array }[]>;
}

export interface WorkspaceBuild {
  blob: Blob;
  samples: number;
  /** False when some owner's clips could not be read (REQ-an-export-says-what-it-holds). */
  complete: boolean;
}

interface SampleRow {
  owner: string;
  slot: number;
  file: string;
}

/** A stored clip is a WAV, or the MP3 a project import brought. */
function clipExt(data: Uint8Array): ClipExt {
  const riff = data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46;
  return riff ? 'wav' : 'mp3';
}

const tooLarge = (): WorkspaceError => new WorkspaceError(
  'This workspace is larger than a workspace file can be (1 GB). Export the biggest songs as projects, delete them here, and try again.');

/**
 * Write a workspace, one owner's clips in memory at a time. `onProgress` counts
 * owners. Held to the reader's own bounds
 * (REQ-an-export-never-writes-what-an-import-refuses).
 */
export async function buildWorkspace(
  src: WorkspaceSource,
  onProgress: (done: number, total: number) => void = () => {},
  at: Date = new Date(),
): Promise<WorkspaceBuild> {
  const encoder = new TextEncoder();
  const samples: SampleRow[] = [];
  let complete = true;
  let entries = 0;
  let bytes = 0;

  const counted = (entry: ZipEntry): ZipEntry => {
    entries++;
    bytes += entry.data.length;
    if (entries > MAX_WORKSPACE_ENTRIES || bytes > MAX_WORKSPACE_BYTES || entry.data.length > MAX_WORKSPACE_ENTRY_BYTES) {
      throw tooLarge();
    }
    return entry;
  };

  async function* contents(): AsyncGenerator<ZipEntry> {
    yield counted({ name: STORE, data: encoder.encode(JSON.stringify(Object.fromEntries(src.store))) });

    const owners = [...src.store.keys()].filter(ownsClips);
    for (const [i, owner] of owners.entries()) {
      onProgress(i, owners.length);
      let clips: readonly { slot: number; data: Uint8Array }[] = [];
      try {
        clips = await src.clipsOf(owner);
      } catch {
        complete = false;
      }
      // The folder is for a person who unzips the file; the manifest says whose it is.
      const song = Song.slotKeys.nameOf(owner);
      const label = song === null ? 'open-song' : safeFilename(song, 'song');
      for (const { slot, data } of clips) {
        const file = `samples/${i + 1}-${label}/${slot}.${clipExt(data)}`;
        samples.push({ owner, slot, file });
        yield counted({ name: file, data });
      }
    }
    onProgress(owners.length, owners.length);

    // Last, because it lists the samples. A zip is read by its directory, so order is free.
    const manifest = {
      format: FORMAT, version: VERSION, savedAt: at.toISOString(), appVersion: __APP_VERSION__, samples,
    };
    yield counted({ name: MANIFEST, data: encoder.encode(JSON.stringify(manifest, null, 2)) });
  }

  const blob = await zipBlob(contents());
  if (blob.size > MAX_WORKSPACE_BYTES) throw tooLarge();
  return { blob, samples: samples.length, complete };
}

/** `vast-workspace_20270101-000420.websynth.zip`, in local time. */
export function workspaceFilename(at: Date = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `vast-workspace_${day}-${time}.websynth.zip`;
}

// ---- import ----

export interface WorkspaceFile {
  /** When it was exported, or null if the file does not say. */
  savedAt: Date | null;
  appVersion: string;
  /** Checked: only `websynth.` keys, the open song under `SESSION_KEY` if there is one. */
  store: StoredStrings;
  /** How many samples it brings. */
  samples: number;
  /** Songs this version cannot read. They are copied all the same: an update may. */
  unreadableSongs: number;
  /** The open song could not be read, so it is not in `store`. */
  openSongUnreadable: boolean;
  /** Every clip, checked, under the owner it has in the file. Rejects on the first bad one. */
  readClips(): Promise<StoredClip[]>;
}

const LIMITS = {
  entries: MAX_WORKSPACE_ENTRIES,
  entryBytes: MAX_WORKSPACE_ENTRY_BYTES,
  totalBytes: MAX_WORKSPACE_BYTES,
};

const damaged = (what: string): WorkspaceError => new WorkspaceError(`This workspace file is damaged: ${what}.`);

/** Read an entry, a codec error reworded: from here on the file is known to be a workspace. */
async function readPart(zip: ZipArchive, entry: ZipEntryInfo | undefined, name: string): Promise<Uint8Array> {
  if (!entry) throw damaged(`${name} is missing`);
  try {
    return await zip.read(entry);
  } catch (e) {
    if (e instanceof ZipError) throw damaged(`${name} cannot be read`);
    throw e;
  }
}

function parseJson(data: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(data)) as unknown;
  } catch {
    return undefined;
  }
}

/** Does this stored string hold a song `validate` accepts? `pick` finds the song in it. */
function readable(raw: string, validate: SongValidator, pick: (v: unknown) => unknown): boolean {
  try {
    return validate(pick(JSON.parse(raw))).ok;
  } catch {
    return false;
  }
}

function checkStore(parsed: unknown): Map<string, string> {
  if (!isObject(parsed)) throw damaged(`${STORE} is not a list of keys`);
  const store = new Map<string, string>();
  for (const [key, value] of Object.entries(parsed)) {
    if (!key.startsWith(STORAGE_PREFIX) || (isSessionKey(key) && key !== SESSION_KEY)) {
      throw damaged(`${STORE} holds a key that is not VAST's`);
    }
    if (typeof value !== 'string') throw damaged(`${STORE} holds a value that is not text`);
    store.set(key, value);
  }
  return store;
}

function checkSamples(
  rows: unknown, store: StoredStrings, find: (name: string) => ZipEntryInfo | undefined,
): (SampleRow & { entry: ZipEntryInfo })[] {
  if (!Array.isArray(rows)) throw damaged('it does not list its samples');
  const seen = new Set<string>();
  return rows.map((row: unknown) => {
    if (!isObject(row)) throw damaged('its list of samples cannot be read');
    const { owner, slot, file } = row;
    if (typeof owner !== 'string' || typeof file !== 'string'
      || !store.has(owner) || !ownsClips(owner)) {
      throw damaged('it holds a sample of no song');
    }
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= SAMPLER_SLOT_COUNT) {
      throw damaged('it holds a sample for no slot');
    }
    const entry = find(file);
    if (!entry) throw damaged('a sample is missing');
    // Listed once each, so a small manifest cannot ask for one file a million times.
    if (seen.has(file)) throw damaged('it lists a sample twice');
    seen.add(file);
    return { owner, slot, file, entry };
  });
}

interface OpenedZip {
  zip: ZipArchive;
  manifest: Record<string, unknown>;
  find(name: string): ZipEntryInfo | undefined;
}

/** The file as far as its manifest, or `null` when that is not a workspace's. */
async function openManifest(file: Blob): Promise<OpenedZip | null> {
  if (file.size > MAX_WORKSPACE_BYTES) throw new WorkspaceError('The file is larger than the 1 GB limit.');
  const zip = await openZip(file, LIMITS);

  // A zip packed again by hand sits one folder deeper, or has backslashes.
  const byName = new Map(zip.entries.map((e) => [e.name.replace(/\\/g, '/'), e]));
  const manifestName = [...byName.keys()].find((n) => /^(?:[^/]+\/)?manifest\.json$/.test(n));
  if (manifestName === undefined) return null;
  const root = manifestName.slice(0, -MANIFEST.length);
  const find = (name: string): ZipEntryInfo | undefined => byName.get(root + name);

  // Other kinds of zip carry a manifest.json too: only the format makes it ours.
  const manifest = parseJson(await readPart(zip, find(MANIFEST), MANIFEST));
  return isObject(manifest) && manifest.format === FORMAT ? { zip, manifest, find } : null;
}

/** Is this a workspace, whether or not it may be imported? Reads the manifest alone. */
export async function isWorkspace(file: Blob): Promise<boolean> {
  try {
    return await openManifest(file) !== null;
  } catch {
    return false;
  }
}

/**
 * Read a workspace up to its samples, or `null` when `file` is a zip of something
 * else (REQ-every-file-door-takes-a-workspace). Throws a `ZipError` for a file that is
 * no zip at all, and a `WorkspaceError` for a workspace that must not be imported
 * (REQ-a-workspace-is-bounded-and-checked).
 */
export async function openWorkspace(file: Blob, validate: SongValidator): Promise<WorkspaceFile | null> {
  const opened = await openManifest(file);
  if (!opened) return null;
  const { zip, manifest, find } = opened;
  const { version } = manifest;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw damaged('it has no version');
  if (version > VERSION) {
    throw new WorkspaceError('This workspace was made by a newer VAST. Reload to update this one, then import it again.');
  }

  const store = checkStore(parseJson(await readPart(zip, find(STORE), STORE)));
  let samples = checkSamples(manifest.samples, store, find);

  const session = store.get(SESSION_KEY);
  const openSongUnreadable = session !== undefined
    && !readable(session, validate, (v) => (isObject(v) ? v.file : undefined));
  if (openSongUnreadable) {
    // The boot would skip it anyway, so it is left out here, where the review can say so.
    store.delete(SESSION_KEY);
    samples = samples.filter((s) => s.owner !== SESSION_KEY);
  }
  let unreadableSongs = 0;
  for (const [key, value] of store) {
    if (isSongKey(key) && !readable(value, validate, (v) => v)) unreadableSongs++;
  }

  const savedAt = new Date(typeof manifest.savedAt === 'string' ? manifest.savedAt : NaN);
  return {
    savedAt: Number.isNaN(savedAt.getTime()) ? null : savedAt,
    appVersion: typeof manifest.appVersion === 'string' ? manifest.appVersion.slice(0, MAX_VERSION_CHARS) : '',
    store,
    samples: samples.length,
    unreadableSongs,
    openSongUnreadable,
    async readClips() {
      const out: StoredClip[] = [];
      for (const s of samples) {
        out.push({ session: s.owner, slot: s.slot, data: await readPart(zip, s.entry, s.file) });
      }
      return out;
    },
  };
}
