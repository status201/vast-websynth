import type { Engine } from '../audio/engine';
import type { ParamBus } from '../state/params';
import { type PresetSession, pinAppliedSong } from '../state/preset-session';
import type { ClipRestore, StoredClip } from '../state/sample-autosave';
import { SessionAutosave } from '../state/session-autosave';
import { Song, loadSongValidator } from '../state/song';
import { SessionBaseline } from '../state/unsaved-changes';
import type { XyPadStore } from '../state/xy-pad';

export type ClipModule = typeof import('../state/sample-autosave');

/** The session this tab starts from. */
export interface StoredSession {
  /** The session to restore, or null: nothing stored, or `unread`. */
  restored: Awaited<ReturnType<typeof SessionAutosave.loadSession>>;
  /** This tab's own session key. */
  own: string;
  /** A stored session this boot could not read: restore nothing, remove nothing,
   *  write nothing over it (REQ-the-validator-loads-only-with-a-stored-session). */
  unread: boolean;
}

/** The storage reads under way while the engine starts. */
export interface SessionReads {
  clipModule: Promise<ClipModule | null>;
  clips: Promise<ClipRestore | null>;
  session(): Promise<StoredSession>;
}

/** What a boot got back of the sampler's audio. `clips` is null when the store would not load. */
export interface RestoredClips {
  clips: ClipModule | null;
  restoredClips: ClipRestore | null;
}

/**
 * Start every storage read the restore needs. Called before the engine is built, so
 * the I/O overlaps the worklets loading.
 */
export function startSessionReads(): SessionReads {
  // The clip store is a lazy chunk (runtime-performance.md REQ-boot-cost-matches-the-request):
  // requested here, so its fetch and the IndexedDB read both overlap the worklet
  // loading in engine.init(). A chunk that will not load (offline, or a
  // deploy outran this tab) means no clip persistence this session, never a
  // failed boot (sample-persistence.md REQ-every-clip-storage-failure-is-survivable).
  const clipModule: Promise<ClipModule | null> = import('../state/sample-autosave').catch(() => null);
  // A removed session takes its sampler clips with it (sample-persistence.md
  // REQ-clips-go-with-their-session). First, before anything can remove one:
  // picking the session to restore below drops an invalid one.
  SessionAutosave.onRemoved((key) => { void clipModule.then((m) => m?.SampleAutosave.dropSession(key)); });
  // The song validator is a lazy chunk, requested only when a session is stored
  // (session-autosave.md REQ-the-validator-loads-only-with-a-stored-session), so a
  // first visit never fetches it and a returning one fetches it alongside the
  // worklets. `undefined`: nothing stored. `null`: stored, but the validator would
  // not load — then the session is left exactly as it is.
  const validator = SessionAutosave.hasStored()
    ? loadSongValidator().then((m) => m.validateSongFile, () => null)
    : Promise.resolve(undefined);
  // Which session restores is pure localStorage once the validator is in, so it is
  // decided before the engine: the clips to read are that session's
  // (REQ-clips-belong-to-a-session). `restoreSession` applies it, once the engine exists.
  // First this tab makes sure its id is its own: a duplicated tab starts with the
  // original's (session-autosave.md REQ-a-copied-tab-takes-its-own-id).
  const claimed = SessionAutosave.claimTab();
  const restoredPromise = claimed.then(() => validator).then((v) => v ? SessionAutosave.loadSession(v) : null);
  // Persisted sampler clips (sample-persistence.md REQ-boot-restores-clips-before-the-ui): kick the IndexedDB
  // read off as soon as the session is known — it needs no AudioContext, so its I/O
  // overlaps the worklet loading in engine.init() and costs the boot ~nothing.
  const clipsPromise: Promise<ClipRestore | null> = restoredPromise.then((restored) => restored
    ? clipModule.then((m) => m ? m.SampleAutosave.loadFor(restored.key) : { from: restored.key, clips: [] })
    : null);

  return {
    clipModule,
    clips: clipsPromise,
    session: async () => {
      const restored = await restoredPromise;
      return {
        restored,
        own: SessionAutosave.ownKey(), // settled: the claim precedes the restore
        unread: (await validator) === null,
      };
    },
  };
}

/** Apply the stored session, if any, and take the baseline "unsaved" is measured from. */
export function restoreSession(
  { restored }: StoredSession,
  { bus, engine, xy, session }: { bus: ParamBus; engine: Engine; xy: XyPadStore; session: PresetSession },
): SessionBaseline {
  // Silent session recovery (session-autosave.md REQ-boot-restores-an-autosave-silently): restore the autosaved
  // working session over the boot patch, BEFORE the UI mounts so every control
  // constructs already reading the restored values.
  if (restored) {
    Song.apply(restored.file, bus, engine.patterns, engine.arrangement, xy, engine.sampler);
    // Same pin SongSession.apply makes (presets.md REQ-a-songs-sound-is-a-selectable-entry) — which is
    // why the pinned sound needs no persistence of its own: restoring the song
    // restores it.
    pinAppliedSong(session, restored.file.name, bus);
  }

  // Whether the session is in a saved song or file (unsaved-changes.md). The
  // capture's name is irrelevant: a fingerprint ignores it.
  const baseline = new SessionBaseline(() =>
    Song.capture(bus, engine.patterns, engine.arrangement, 'session', xy));
  // A restored session brings back whether it was saved; a fresh boot holds
  // nothing to lose (REQ-the-baseline-survives-a-reload).
  if (restored) baseline.set(restored.base);
  else baseline.mark();
  return baseline;
}

/** Fill the sampler from the stored clips, and drop the ones no session names. */
export async function restoreClips(
  reads: SessionReads, { own: ownSession, unread }: StoredSession, engine: Engine,
): Promise<RestoredClips> {
  // The session's sampler audio (sample-persistence.md). Awaited before
  // mountApp, so the sampler panel constructs already seeing loaded slots — no
  // .needs-reload flash, and no race with the share-link / launchQueue
  // importers wired later. A clip is restored only for a slot the
  // session names (sample-persistence.md REQ-clips-restore-only-with-a-session); orphans are dropped, undecodable ones skipped
  // (sample-persistence.md REQ-an-undecodable-clip-is-skipped) so the slot simply keeps its hint.
  const clips = await reads.clipModule;
  const restoredClips = clips ? await restoreSamplerClips(clips, engine, reads.clips, ownSession) : null;
  // The boot's catch-all (REQ-clips-go-with-their-session): clips of a session
  // that is neither stored nor this tab's go. The v2 store's records stay only
  // while this boot is holding them (REQ-legacy-clips-are-adopted-once), and a
  // saved song's stay as long as the song does (REQ-a-deleted-song-takes-its-clips).
  // With no session restored, this tab's own clips are orphans too: they named
  // a session that is gone, and kept they could come back under another
  // sample's name. That leaves the saved songs' and any session another tab
  // stores meanwhile.
  if (clips && !unread) {
    const adopted = restoredClips && restoredClips.clips.length > 0 ? [restoredClips.from] : [];
    const own = restoredClips ? [ownSession] : [];
    void clips.SampleAutosave.sweep(() => [
      ...SessionAutosave.liveKeys(), ...own, ...adopted, ...Song.clipOwners(),
    ]);
  }
  return { clips, restoredClips };
}

/**
 * Repopulate the sampler slots from the persisted clip store
 * (sample-persistence.md REQ-boot-restores-clips-before-the-ui,
 * sample-persistence.md REQ-clips-restore-only-with-a-session/REQ-an-undecodable-clip-is-skipped).
 * Returns the clips that actually landed and whose session they came from, so
 * the autosaver can seed its identity table with them — or null with no session.
 *
 * Clips only make sense next to the session that named them: with no restored
 * session there is nothing to restore (the boot sweep drops the orphans and
 * keeps the saved songs' clips), and within one, a clip whose
 * slot the session does not name is dropped too — keeping the invariant that a
 * named slot is either loaded or shows `.needs-reload`.
 */
async function restoreSamplerClips(
  { SampleAutosave, LEGACY_CLIP_SESSION }: ClipModule,
  engine: Engine,
  clipsPromise: Promise<ClipRestore | null>,
  ownSession: string,
): Promise<ClipRestore | null> {
  // No session: nothing to restore. Its orphans go in the boot sweep, which
  // keeps the saved songs' clips (REQ-a-deleted-song-takes-its-clips).
  const stored = await clipsPromise;
  if (!stored) return null;
  const { from, clips } = stored;
  const restored: StoredClip[] = [];
  // Sequentially, like the project-zip import: 8 × multi-MB decodes at once
  // is a needless memory spike (project-export.md REQ-clip-codec-is-memory-aware).
  for (const clip of clips) {
    if (engine.patterns.sampleNames[clip.slot] == null) {
      // Only this tab's own (or the legacy store's) orphans are ours to delete: another
      // open tab may have written a clip its session has not caught up with yet
      // (sample-persistence.md REQ-clips-belong-to-a-session).
      if (from === ownSession || from === LEGACY_CLIP_SESSION) void SampleAutosave.drop(from, clip.slot);
      continue;
    }
    try {
      // .slice() is mandatory: decodeAudioData detaches the buffer it is given
      // (the same gotcha as the zip import).
      engine.sampler.setBuffer(clip.slot, await engine.ctx.decodeAudioData(clip.data.slice().buffer));
      restored.push(clip);
    } catch {
      // Undecodable clip: skip it — the slot keeps its .needs-reload hint.
    }
  }
  return { from, clips: restored };
}
