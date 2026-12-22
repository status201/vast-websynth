/**
 * This browser's side of a workspace (workspace.md): what is in its two stores, and
 * the swap that replaces them. The file itself is `workspace.ts`.
 */
import { openSong, suspendAutosaves } from './autosave-control';
import { LEGACY_CLIP_SESSION, type IdbClipKv } from './idb-clip-kv';
import { encodeClip, sharedClipKv, type StoredClip } from './sample-autosave';
import { isSessionKey, SESSION_KEY, SessionAutosave } from './session-autosave';
import { storedEntries } from './slot-store';
import {
  countWork, isSongKey, isWorkKey, WorkspaceError,
  type StoredStrings, type WorkCounts, type WorkspaceFile, type WorkspaceSource,
} from './workspace';

/** The clip store as a workspace needs it. Tests pass their own. */
export type WorkspaceKv = Pick<IdbClipKv, 'keys' | 'readSession' | 'swap'>;

/** Every `websynth.` key this browser holds that `take` accepts. */
const readStore = (take: (key: string) => boolean): Map<string, string> =>
  new Map([...storedEntries()].filter(([key]) => take(key)));

/**
 * Everything to export: the stores as they are, and the open song as it is in memory
 * (REQ-the-open-song-is-exported-as-it-is-now). Writes nothing.
 */
export function workspaceSource(kv: WorkspaceKv = sharedClipKv()): WorkspaceSource {
  const open = openSong();
  if (!open) {
    throw new WorkspaceError('Your last session could not be read, so it would be missing. Reload the page first, then export.');
  }
  // Taken together, so the song and its samples are from the same moment.
  const buffers = [...open.buffers];
  const store = readStore((key) => !isSessionKey(key));
  store.set(SESSION_KEY, open.payload());
  return {
    store,
    async clipsOf(owner) {
      if (owner !== SESSION_KEY) return kv.readSession(owner);
      const clips: { slot: number; data: Uint8Array }[] = [];
      for (const [slot, buf] of buffers.entries()) {
        if (buf) clips.push({ slot, data: await encodeClip(buf) });
      }
      return clips;
    },
  };
}

export interface WorkspaceHere extends WorkCounts {
  samples: number;
  /** The open song has changes that are in no saved song or file. */
  unsaved: boolean;
}

/** What an import would replace, for the review (REQ-an-import-replaces-after-a-review). */
export async function workspaceHere(kv: WorkspaceKv = sharedClipKv()): Promise<WorkspaceHere> {
  const store = readStore((key) => !isSessionKey(key));
  const open = openSong();
  let samples = open ? open.buffers.filter((b) => b !== null).length : 0;
  try {
    samples += (await kv.keys()).filter((k) => store.has(k.owner) && isSongKey(k.owner)).length;
  } catch {
    // no clip store: no saved song has samples here
  }
  return { ...countWork(store), samples, unsaved: open?.unsaved() ?? false };
}

/** The open song's stored string, stamped as the newest session (REQ-other-tabs-keep-their-sessions). */
function stampSession(raw: string): string {
  // Spread keeps `savedAt` where it was, ahead of `file` (session-autosave.md REQ-stats-never-parses-the-payload).
  return JSON.stringify({ ...(JSON.parse(raw) as object), savedAt: Date.now() });
}

/**
 * Replace the keys `goes` accepts with `next`, or change nothing and throw. Returns
 * the undo, for a caller whose own half fails later.
 */
function swapStrings(goes: (key: string) => boolean, next: StoredStrings): () => void {
  const before = readStore((key) => goes(key) || next.has(key));
  const undo = (): void => {
    for (const key of next.keys()) localStorage.removeItem(key);
    for (const [key, value] of before) localStorage.setItem(key, value);
  };
  try {
    for (const key of before.keys()) localStorage.removeItem(key);
    for (const [key, value] of next) localStorage.setItem(key, value);
  } catch (e) {
    undo();
    throw e;
  }
  return undo;
}

/**
 * Put `file` in place of this browser's work, and its settings if asked
 * (REQ-an-import-lands-whole-or-not-at-all). Resolves with the autosaves still
 * stopped: the caller reloads at once. Rejects with both stores as they were and the
 * autosaves running again.
 */
export async function replaceWorkspace(
  file: WorkspaceFile,
  opts: { settings: boolean },
  kv: WorkspaceKv = sharedClipKv(),
): Promise<void> {
  const resume = await suspendAutosaves();
  try {
    const own = SessionAutosave.ownKey();
    // All of it before the first write: a transaction cannot wait for a file.
    const clips: StoredClip[] = (await file.readClips())
      .map((c) => (c.session === SESSION_KEY ? { ...c, session: own } : c));

    const next = new Map<string, string>();
    for (const [key, value] of file.store) {
      if (key === SESSION_KEY) next.set(own, stampSession(value));
      else if (opts.settings || isWorkKey(key)) next.set(key, value);
    }
    // Other tabs' sessions stay (REQ-other-tabs-keep-their-sessions).
    const isMine = (key: string): boolean => key === own || key === SESSION_KEY;
    const goes = (key: string): boolean =>
      (isSessionKey(key) ? isMine(key) : opts.settings || isWorkKey(key));
    const commit = (): (() => void) => swapStrings(goes, next);

    const canStoreClips = await kv.keys().then(() => true, () => false);
    if (canStoreClips) {
      await kv.swap((owner) => isMine(owner) || isSongKey(owner) || owner === LEGACY_CLIP_SESSION, clips, commit);
    } else if (clips.length > 0) {
      throw new WorkspaceError('This browser has no storage for samples (a private window may not), and this workspace has some.');
    } else {
      commit();
    }
  } catch (e) {
    resume();
    throw e;
  }
}
