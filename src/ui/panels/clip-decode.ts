/**
 * A load's clips, decoded before the load applies (project-export.md
 * REQ-a-load-lands-with-its-clips): a song loaded mid-play is applied only once
 * its audio is ready, and the buffers land in the same call as the apply, so
 * bar 1 never fires into a slot still decoding.
 *
 * Imported by the two lazy bodies that bring clips — the zip/project import
 * (`song-io-impl.ts`) and a saved song's stored clips (`song-clips-impl.ts`) —
 * so none of it costs the entry chunk. `SongSession` takes the type only.
 */

/** One decoded clip, ready for `SongSession.applyWithUndo`. */
export interface DecodedClip {
  slot: number;
  buf: AudioBuffer;
  /** The label to set when the song names no sample for this slot (a zip entry's name). */
  fallbackName?: string;
}

/** One clip's bytes, as a zip or the clip store hands them over. */
export interface ClipBytes {
  slot: number;
  data: Uint8Array;
  /** Reported when the clip will not decode. */
  label: string;
  fallbackName?: string;
}

export interface DecodedClips {
  clips: DecodedClip[];
  /** The labels of the clips that would not decode (REQ-an-undecodable-clip-is-skipped). */
  failed: string[];
}

/**
 * Decode `items` one at a time (project-export.md REQ-clip-codec-is-memory-aware).
 * `.slice()` is mandatory: a zip's clips are views of the whole archive, and
 * `decodeAudioData` detaches the buffer it is given. Resolves `null` as soon as
 * `live()` turns false — a newer load has the session, so the rest is not worth
 * decoding (session-autosave.md REQ-superseded-async-work-must-not-leak).
 */
export async function decodeClipsInOrder(
  ctx: BaseAudioContext,
  items: readonly ClipBytes[],
  live: () => boolean,
): Promise<DecodedClips | null> {
  const out: DecodedClips = { clips: [], failed: [] };
  for (const item of items) {
    if (!live()) return null;
    try {
      const buf = await ctx.decodeAudioData(item.data.slice().buffer);
      out.clips.push(item.fallbackName === undefined
        ? { slot: item.slot, buf }
        : { slot: item.slot, buf, fallbackName: item.fallbackName });
    } catch {
      out.failed.push(item.label);
    }
  }
  return live() ? out : null;
}
