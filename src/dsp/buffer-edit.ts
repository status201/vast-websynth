/**
 * The sample edits the recorder and the bank renderer use at boot — the rest of
 * the editing kit is `buffer-dsp.ts`, which re-exports these and is loaded with the
 * sample studio. Apart so the studio's helpers are not boot payload
 * (runtime-performance.md REQ-a-deferred-surface-keeps-its-edges).
 *
 * Pure, like everything in `buffer-dsp.ts`: no AudioContext, no DOM.
 */
import type { CapturedAudio } from './captured-audio';

/** Build a NEW Float32Array by mapping each sample of `src`. */
export function mapChannel(src: Float32Array, fn: (v: number, i: number) => number): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = fn(src[i]!, i);
  return out;
}

/** Deep copy — mutating the result never touches the source. */
export function cloneCaptured(a: CapturedAudio): CapturedAudio {
  return { left: a.left.slice(), right: a.right.slice(), sampleRate: a.sampleRate };
}

/** Frames both channels hold — a take's length. */
export function capturedFrames(a: CapturedAudio): number {
  return Math.min(a.left.length, a.right.length);
}

/**
 * Keep samples `[startSample, endSample)`. Indices are clamped to the buffer;
 * an invalid (empty/reversed) range is a no-op (returns a clone) so callers
 * never get a zero-length buffer that would break playback/encoding.
 */
export function crop(a: CapturedAudio, startSample: number, endSample: number): CapturedAudio {
  const len = capturedFrames(a);
  const s = Math.max(0, Math.min(Math.floor(startSample), len));
  const e = Math.max(0, Math.min(Math.floor(endSample), len));
  if (e <= s) return cloneCaptured(a);
  return { left: a.left.slice(s, e), right: a.right.slice(s, e), sampleRate: a.sampleRate };
}

/**
 * Largest absolute sample across any number of channels — a plain loop, since the
 * recorder runs it per batch on the main thread. A NaN sample is skipped (it fails
 * the comparison), so one bad sample cannot poison a gain computed from this.
 */
export function peakOf(...channels: Float32Array[]): number {
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i]!;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
    }
  }
  return peak;
}

function rampLen(ms: number, sampleRate: number, channelLen: number): number {
  return Math.max(0, Math.min(Math.round((ms / 1000) * sampleRate), channelLen));
}

/** Linear 0→1 ramp over the first `ms` (clamped to the buffer length). */
export function fadeIn(a: CapturedAudio, ms: number): CapturedAudio {
  const apply = (src: Float32Array): Float32Array => {
    const n = rampLen(ms, a.sampleRate, src.length);
    return mapChannel(src, (v, i) => (i < n ? v * (i / n) : v));
  };
  return { left: apply(a.left), right: apply(a.right), sampleRate: a.sampleRate };
}

/** Linear 1→0 ramp over the last `ms` (clamped to the buffer length). */
export function fadeOut(a: CapturedAudio, ms: number): CapturedAudio {
  const apply = (src: Float32Array): Float32Array => {
    const n = rampLen(ms, a.sampleRate, src.length);
    const last = src.length - 1;
    return mapChannel(src, (v, i) => {
      const fromEnd = last - i;
      return fromEnd < n ? v * (fromEnd / n) : v;
    });
  };
  return { left: apply(a.left), right: apply(a.right), sampleRate: a.sampleRate };
}
