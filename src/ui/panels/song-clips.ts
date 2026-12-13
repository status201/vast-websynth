/**
 * A saved song's sampler clips — the Song panel's one door to them
 * (specs/features/sample-persistence.md, "Saved songs"). A saved song owns
 * clips the way a session does, filed under its slot's storage key
 * (REQ-a-saved-song-owns-its-clips): Save and a persisting import store them,
 * Load brings them back, Delete removes them.
 *
 * Only this shell is in the entry chunk; the body (`song-clips-impl.ts`) loads
 * on first use beside the clip store (runtime-performance.md
 * REQ-boot-cost-matches-the-request). A body that will not load is a storage
 * failure like any other: a Save says so, a Load leaves the slots on their hints.
 */
import type { StudioApi } from '../studio-api';
import type { SongSession } from './song-session';
import type { ProjectClipIn } from '../../state/project';
import type { SongFile } from '../../state/song';
import type { DecodedClip } from './clip-decode';
import { alertStorageFailure } from '../storage-failure';

export interface SongClipsDeps {
  engine: Pick<StudioApi, 'ctx' | 'sampler' | 'patterns'>;
  song: Pick<SongSession, 'applyToken'>;
}

export interface SongClips {
  /** Store what the sampler holds as song `name`'s clips. Call once its slot has landed. */
  store(name: string): Promise<void>;
  /** Store a project zip's own clip bytes as song `name`'s clips. */
  storeBytes(name: string, clips: readonly ProjectClipIn[]): Promise<void>;
  /**
   * Song `name`'s stored clips, decoded for the slots `file` names — read BEFORE
   * the song is applied, so they land with it (REQ-loading-a-saved-song-restores-its-clips,
   * project-export.md REQ-a-load-lands-with-its-clips). `[]` when there are none or
   * the store will not open: the slots keep their hints.
   */
  decode(name: string, file: SongFile): Promise<DecodedClip[]>;
  /** Decode song `name`'s clips into the slots the session names. Call right after its apply. */
  restore(name: string): Promise<void>;
  /** Drop song `name`'s clips — the song was deleted. */
  drop(name: string): Promise<void>;
}

/** The song is saved; its samples are not (REQ-a-song-clip-failure-says-so). */
export function alertSongClipsFailed(name: string, error: unknown): Promise<void> {
  return alertStorageFailure({
    title: 'Samples not saved in this browser',
    message: `"${name}" was saved without its samples (a Project .zip export keeps them)`,
    error,
  });
}

export function createSongClips(deps: SongClipsDeps): SongClips {
  let body: Promise<SongClips> | undefined;
  const load = (): Promise<SongClips> => {
    if (!body) {
      body = import('./song-clips-impl').then((m) => m.createSongClipsImpl(deps));
      body.catch(() => { body = undefined; }); // a chunk that failed once may load next time
    }
    return body;
  };

  return {
    async store(name) {
      let clips: SongClips;
      try {
        clips = await load();
      } catch (e) {
        if (deps.engine.sampler.buffers.some((b) => b !== null)) await alertSongClipsFailed(name, e);
        return;
      }
      return clips.store(name);
    },

    async storeBytes(name, zipClips) {
      let clips: SongClips;
      try {
        clips = await load();
      } catch (e) {
        if (zipClips.length > 0) await alertSongClipsFailed(name, e);
        return;
      }
      return clips.storeBytes(name, zipClips);
    },

    async decode(name, file) {
      try {
        return await (await load()).decode(name, file);
      } catch {
        return []; // the slots keep their hints
      }
    },

    async restore(name) {
      // Read before the load: an apply while the body is fetched stops it too
      // (REQ-loading-a-saved-song-restores-its-clips).
      const token = deps.song.applyToken;
      let clips: SongClips;
      try {
        clips = await load();
      } catch {
        return; // the slots keep their hints
      }
      if (token !== deps.song.applyToken) return;
      return clips.restore(name);
    },

    async drop(name) {
      try {
        await (await load()).drop(name);
      } catch {
        // no clip store this session — nothing to drop
      }
    },
  };
}
