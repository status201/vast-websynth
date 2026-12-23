import type { Engine } from '../audio/engine';
import { bindAutosaves } from '../state/autosave-control';
import { setClipStatsSource } from '../state/debug-sources';
import type { ParamBus } from '../state/params';
import type { PresetSession } from '../state/preset-session';
import { SessionAutosave } from '../state/session-autosave';
import { Song } from '../state/song';
import type { SessionBaseline } from '../state/unsaved-changes';
import type { XyPadStore } from '../state/xy-pad';
import { showToast } from '../ui/components/toast';
import type { RestoredClips, StoredSession } from './session-restore';

/** Write the session and its clips as they change (session-autosave.md, sample-persistence.md). */
export function startAutosaves(
  { engine, bus, xy, session, baseline }: {
    engine: Engine; bus: ParamBus; xy: XyPadStore; session: PresetSession; baseline: SessionBaseline;
  },
  { own: ownSession, unread }: StoredSession,
  { clips, restoredClips }: RestoredClips,
): void {
  // Continuous autosave — attached AFTER the restore so the restore itself
  // doesn't schedule a redundant rewrite. From here on, every param/pattern/
  // chain/xy edit re-arms a debounced full-session capture.
  // Not at all in a boot that could not read the stored session: it would be
  // written over by the first edit (REQ-the-validator-loads-only-with-a-stored-session).
  const autosave = unread ? null : new SessionAutosave(() =>
    Song.capture(bus, engine.patterns, engine.arrangement, session.label || 'My Song', xy),
  { base: () => baseline.fingerprint });
  if (autosave) {
    autosave.attach({ bus, patterns: engine.patterns, arr: engine.arrangement, xy });
    // A Save or Export changes nothing the autosave listens to, so the moved
    // baseline re-arms it itself — or a reload would forget the save (REQ-the-baseline-survives-a-reload).
    baseline.onChange(() => autosave.touch());
  } else {
    showToast({
      message: 'Your last session could not be read, so it was not restored. It is kept: reload to try again. Changes made now are not autosaved.',
      durationMs: 0,
      testId: 'session-unread-toast',
    });
  }

  // The audio sibling: one hook (SamplerMachine.onBufferChange) covers every
  // slot-filling path. Seeded with what the restore just handed back, so those
  // clips are not immediately re-encoded and re-written.
  // Written under this tab's own session, and only once that session is stored
  // (sample-persistence.md REQ-a-session-is-written-before-its-clips).
  let suspendClips = (): Promise<() => void> => Promise.resolve(() => {});
  if (clips && autosave) {
    const clipStore = new clips.SampleAutosave(engine.sampler, undefined, {
      session: ownSession,
      sessionExists: () => SessionAutosave.liveKeys().includes(ownSession),
    });
    if (restoredClips) clipStore.noteRestored(restoredClips, engine.sampler.buffers);
    autosave.onWritten((fresh) => clipStore.sessionWritten(fresh));
    clipStore.attach();
    setClipStatsSource(() => clipStore.stats());
    suspendClips = () => clipStore.suspend();
  }

  // For whoever copies, replaces or wipes a whole store: a workspace export and
  // import, and the factory reset (workspace.md, factory-reset.md). Unbound when the
  // stored session could not be read: the song in memory is then not the player's.
  if (autosave) {
    bindAutosaves({
      suspend: async () => {
        const resumeSession = autosave.suspend();
        const resumeClips = await suspendClips();
        return () => { resumeSession(); resumeClips(); };
      },
      openSong: {
        payload: () => autosave.payload(),
        get buffers() { return engine.sampler.buffers; },
        unsaved: () => baseline.isUnsaved(),
      },
    });
  }
}
