import { capturedToAudioBuffer } from '../../audio/recorder/audio-buffer';
import { audioBufferToCaptured } from '../../dsp/captured-audio';
import { MIN_STRETCH_RATIO, MAX_STRETCH_RATIO } from '../../state/limits';
import { showToast } from '../components/toast';
import { NOT_DOWNLOADED_YET, PLAY_OFFLINE_HINT } from '../offline-wording';
import type { StudioApi } from '../studio-api';

/** What FIT would do to a clip: the new length, its name, and the stretch it takes. */
export interface FitPlan { frames: number; label: string; ratio: number }

/**
 * The nearest musical length for a clip, among quarter-bar to four bars
 * (time-stretch.md REQ-the-slot-fit-button-is-a-quick-fit), or `null` when none is reachable inside the stretch
 * limits.
 *
 * Nearest, deliberately, rather than "one bar": a 3.9-bar loop forced into one
 * bar is a 0.26x smear, and the one-click action has no dialog in which to warn
 * about that. Picking the closest length instead keeps the ratio near 1 wherever
 * the clip was already roughly musical, which is the case this button exists for.
 */
export function fitPlan(engine: StudioApi, buf: AudioBuffer | null): FitPlan | null {
  if (!buf || buf.length === 0) return null;
  const sixteenth = engine.clock.sixteenthDuration();
  const bar = Math.max(1, engine.barTicks);
  if (!Number.isFinite(sixteenth) || sixteenth <= 0) return null;

  const options: { bars: number; label: string }[] = [
    { bars: 0.25, label: '¼ bar' },
    { bars: 0.5, label: '½ bar' },
    { bars: 1, label: '1 bar' },
    { bars: 2, label: '2 bars' },
    { bars: 4, label: '4 bars' },
  ];
  let best: FitPlan | null = null;
  for (const o of options) {
    const frames = Math.round(o.bars * bar * sixteenth * buf.sampleRate);
    if (frames <= 0) continue;
    const ratio = frames / buf.length;
    if (ratio < MIN_STRETCH_RATIO || ratio > MAX_STRETCH_RATIO) continue;
    if (!best || Math.abs(Math.log(ratio)) < Math.abs(Math.log(best.ratio))) {
      best = { frames, label: o.label, ratio };
    }
  }
  return best;
}

/**
 * Retime a slot to its nearest musical length, and offer the previous audio back
 * (time-stretch.md REQ-the-quick-fit-is-reversible). No confirm: a confirm would defeat a one-click
 * action, and the toast makes it reversible instead. The clip keeps its name —
 * same sound, new timing — which also avoids sampler.md REQ-a-slots-audio-matches-its-label evicting the audio
 * this just wrote.
 *
 * The DSP is loaded on the click that needs it, like the studio
 * (runtime-performance.md REQ-boot-cost-matches-the-request): most players never press this.
 */
export async function quickFit(engine: StudioApi, slot: number, refreshLabel: () => void): Promise<void> {
  const prev = engine.sampler.buffers[slot] ?? null;
  const plan = fitPlan(engine, prev);
  if (!prev || !plan) return;

  let m: typeof import('../../dsp/time-stretch');
  try {
    m = await import('../../dsp/time-stretch');
  } catch {
    // Deliberately NOT `showLazyLoadFailure`: this import sits inside an
    // *operation*, not behind a surface that opens, and
    // lazy-load-failure.md REQ-lazy-scope-is-surfaces-not-operations keeps those with their own feature and their
    // own sentence — "Couldn't open the time-stretcher" describes nothing the
    // user asked for. Same shape as the `lamejs` and `jsqr` deferrals.
    showToast({
      message: navigator.onLine
        ? "Couldn't fit the clip — the download failed."
        : `Couldn't fit the clip — ${NOT_DOWNLOADED_YET}. ${PLAY_OFFLINE_HINT}`,
      actionLabel: 'Retry',
      testId: 'fit-load-failed-toast',
      onAction: () => void quickFit(engine, slot, refreshLabel),
    });
    return;
  }
  // The slot may have been reloaded or cleared while the chunk was in flight.
  if (engine.sampler.buffers[slot] !== prev) return;

  const out = m.fitToFrames(audioBufferToCaptured(prev), plan.frames, 'rhythmic');
  const fitted = capturedToAudioBuffer(engine.ctx, out);
  engine.sampler.setBuffer(slot, fitted);
  refreshLabel();
  showToast({
    message: `Fitted to ${plan.label} · ${plan.ratio.toFixed(2)}x`,
    actionLabel: 'Undo',
    testId: 'fit-toast',
    onAction: () => {
      // Only the fit this toast offers (time-stretch.md REQ-the-quick-fit-is-reversible): a file loaded,
      // recorded or cleared here since would otherwise be overwritten by the
      // old clip, under the new file's name.
      if (engine.sampler.buffers[slot] !== fitted) return;
      engine.sampler.setBuffer(slot, prev);
      refreshLabel();
    },
  });
}
