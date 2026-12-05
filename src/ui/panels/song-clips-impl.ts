/**
 * The body of `song-clips.ts`, loaded on first use beside the clip store
 * (specs/features/sample-persistence.md, "Saved songs"), so none of it costs
 * the entry chunk (runtime-performance.md REQ-boot-cost-matches-the-request).
 */
import { SampleAutosave, type ClipInput } from '../../state/sample-autosave';
import { SAMPLER_SLOT_COUNT } from '../../state/patterns';
import { Song } from '../../state/song';
import { alertSongClipsFailed, type SongClips, type SongClipsDeps } from './song-clips';

export function createSongClipsImpl(deps: SongClipsDeps): SongClips {
  const { engine, song } = deps;

  /**
   * Make the song's stored clips exactly `slots` (REQ-a-song-save-stores-its-clips),
   * and say so when audio it held could not be kept (REQ-a-song-clip-failure-says-so).
   */
  const write = async (name: string, slots: readonly ClipInput[]): Promise<void> => {
    const failure = await SampleAutosave.storeOwner(Song.clipOwner(name), slots);
    if (failure === null || !slots.some((s) => s !== null)) return;
    await alertSongClipsFailed(name, failure);
  };

  /**
   * The latest restore, so a Save straight after a Load stores the whole song
   * rather than the clips decoded so far (REQ-a-song-save-stores-its-clips). It
   * ends early on any newer apply, so waiting on it is bounded.
   */
  let restoring: Promise<void> = Promise.resolve();

  const restore = async (name: string): Promise<void> => {
    // Any newer apply (Load, Import, New, Undo, a demo) bumps the token: then
    // no clip of this song may land (REQ-loading-a-saved-song-restores-its-clips).
    const token = song.applyToken;
    const clips = await SampleAutosave.readOwner(Song.clipOwner(name));
    // One at a time, like every other clip restore (project-export.md REQ-clip-codec-is-memory-aware).
    for (const clip of clips) {
      if (token !== song.applyToken) return;
      const label = engine.patterns.sampleNames[clip.slot];
      if (label == null) continue; // the loaded song does not name this slot
      try {
        // .slice(): decodeAudioData detaches the buffer it is given.
        const buf = await engine.ctx.decodeAudioData(clip.data.slice().buffer);
        if (token !== song.applyToken) return;
        // The song's own audio wins over a buffer kept for its name.
        engine.sampler.setBuffer(clip.slot, buf);
        // Re-set the name: its meta event is what drops the slot's .needs-reload hint.
        engine.patterns.setSampleName(clip.slot, label);
      } catch {
        // Undecodable: the slot keeps its hint (REQ-an-undecodable-clip-is-skipped).
      }
    }
  };

  return {
    async store(name) {
      await restoring;
      return write(name, [...engine.sampler.buffers]);
    },

    storeBytes(name, clips) {
      const slots: ClipInput[] = Array<ClipInput>(SAMPLER_SLOT_COUNT).fill(null);
      for (const clip of clips) {
        // Sliced: a clip is a view into the whole archive, and storing the view
        // would store the archive with it.
        if (clip.slot >= 0 && clip.slot < SAMPLER_SLOT_COUNT) slots[clip.slot] = clip.data.slice();
      }
      return write(name, slots);
    },

    restore(name) {
      restoring = restore(name);
      return restoring;
    },

    drop(name) {
      return SampleAutosave.dropSession(Song.clipOwner(name));
    },
  };
}
