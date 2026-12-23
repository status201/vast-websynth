/**
 * Making an `AudioBuffer`, for sampler playback, a preview or an offline render.
 * It takes a context, so it is not in `src/dsp/`; reading one back is
 * `src/dsp/captured-audio.ts`.
 */
import type { CapturedAudio } from '../../dsp/captured-audio';

export function capturedToAudioBuffer(ctx: BaseAudioContext, a: CapturedAudio): AudioBuffer {
  const len = Math.max(1, Math.min(a.left.length, a.right.length));
  const buf = ctx.createBuffer(2, len, a.sampleRate);
  // `.set` (vs copyToChannel) sidesteps the Float32Array<ArrayBuffer> vs
  // <ArrayBufferLike> generic mismatch in the current TS DOM lib.
  buf.getChannelData(0).set(a.left.subarray(0, len));
  buf.getChannelData(1).set(a.right.subarray(0, len));
  return buf;
}

/**
 * A reversed copy of an `AudioBuffer`, **channel count preserved**
 * (sampler.md REQ-a-hit-plays-a-window-of-the-buffer).
 *
 * Deliberately not `buffer-dsp.ts`'s `reverse()`: that one works on
 * `CapturedAudio`, which is always stereo, so routing a slot's playback through it
 * would widen every mono clip and double its memory just to play it backwards.
 * The sampler plays whatever `decodeAudioData` handed back.
 */
export function reverseBuffer(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const src = buf.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0, n = src.length; i < n; i++) dst[i] = src[n - 1 - i]!;
  }
  return out;
}
