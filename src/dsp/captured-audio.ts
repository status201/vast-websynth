/**
 * A take as plain numbers: the shape the recorder, the sample studio, the encoders
 * and the clip store hand each other. Editing takes in this shape is what keeps
 * `src/dsp/` free of Web Audio (architecture.md REQ-imports-point-down).
 *
 * The two readers below only look at an `AudioBuffer`; making one needs a context,
 * and lives in `src/audio/recorder/audio-buffer.ts`.
 */
export interface CapturedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

/** An AudioBuffer (sampler slot / decoded file) → `CapturedAudio`, so a loaded
 * sample can be re-edited. Mono buffers duplicate channel 0 to the right (matches the recorder). */
export function audioBufferToCaptured(buf: AudioBuffer): CapturedAudio {
  const left = buf.getChannelData(0).slice();
  const right = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
  return { left, right, sampleRate: buf.sampleRate };
}

/**
 * The same shape, **uncopied and read-only**: the buffer's own channel data, with
 * a mono buffer's `right` being its `left` (the same array). For a caller that
 * only *encodes* — the clip store and the project export — where the two copies
 * `audioBufferToCaptured` makes were pure cost, and the shared array lets
 * `clipChannels` recognise a mono clip without comparing a sample. Never hand it
 * to an editor: writing to it writes to the slot.
 */
export function audioBufferView(buf: AudioBuffer): CapturedAudio {
  const left = buf.getChannelData(0);
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1) : left;
  return { left, right, sampleRate: buf.sampleRate };
}
