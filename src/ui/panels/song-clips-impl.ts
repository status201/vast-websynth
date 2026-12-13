/**
 * The body of `song-clips.ts`, loaded on first use beside the clip store
 * (specs/features/sample-persistence.md, "Saved songs"), so none of it costs
 * the entry chunk (runtime-performance.md REQ-boot-cost-matches-the-request).
 */
import { SampleAutosave, type ClipInput } from '../../state/sample-autosave';
import { SAMPLER_SLOT_COUNT } from '../../state/patterns';
import { Song } from '../../state/song';
import { alertSongClipsFailed, type SongClips, type SongClipsDeps } from './song-clips';
import { decodeClipsInOrder, type DecodedClip } from './clip-decode';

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

  /**
   * Song `name`'s stored clips for the slots `names` labels, decoded one at a time
   * (project-export.md REQ-clip-codec-is-memory-aware). An undecodable clip is left
   * out, so its slot keeps its hint (REQ-an-undecodable-clip-is-skipped). `null`
   * once `live()` turns false.
   */
  const decodeFor = async (
    name: string, names: readonly (string | null)[], live: () => boolean,
  ): Promise<DecodedClip[] | null> => {
    const stored = await SampleAutosave.readOwner(Song.clipOwner(name));
    // Only the slots the song names: a clip for an unnamed slot is not this song's.
    const items = stored
      .filter((clip) => names[clip.slot] != null)
      .map((clip) => ({ slot: clip.slot, data: clip.data, label: names[clip.slot]! }));
    return (await decodeClipsInOrder(engine.ctx, items, live))?.clips ?? null;
  };

  const restore = async (name: string): Promise<void> => {
    // Any newer apply (Load, Import, New, Undo, a demo) bumps the token: then
    // no clip of this song may land (REQ-loading-a-saved-song-restores-its-clips).
    const token = song.applyToken;
    const live = (): boolean => token === song.applyToken;
    const clips = await decodeFor(name, engine.patterns.sampleNames, live);
    if (!clips || !live()) return;
    // The song's own audio wins over a buffer kept for its name; re-setting the
    // name is what drops the slot's .needs-reload hint.
    for (const clip of clips) {
      engine.sampler.setBuffer(clip.slot, clip.buf);
      const label = engine.patterns.sampleNames[clip.slot];
      if (label != null) engine.patterns.setSampleName(clip.slot, label);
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

    async decode(name, file) {
      // No session to lose yet: the caller checks its own token before applying.
      return (await decodeFor(name, file.sampleNames ?? [], () => true)) ?? [];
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
