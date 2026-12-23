import type { Engine } from '../audio/engine';
import { setWakeLockSource } from '../state/debug-sources';
import { showToast, type ToastHandle } from '../ui/components/toast';
import { WakeLockManager } from '../utils/wake-lock';

/**
 * What follows the AudioContext's state outside the engine: the wake lock and the
 * "audio is suspended" toast. Returns the wake lock's sync, for the start that no
 * `statechange` announces.
 */
export function followAudioState(engine: Engine): () => void {
  // Keep the display awake exactly while the synth can make sound: the wake
  // lock follows the AudioContext state. Platform concern, so it lives here and
  // not in Engine (pwa-install.md REQ-wake-lock-follows-the-context).
  //
  // `statechange` alone is not enough, and that is the auto-start path's doing: a
  // context the browser created `running` never changes state, and resuming an
  // already-running one does not either — so the listener would never fire and
  // the lock would never be taken on exactly the devices that skip the modal.
  // Hence the returned sync, which the start gate calls.
  const wake = new WakeLockManager();
  const syncWake = (): void => {
    if (engine.ctx.state === 'running') wake.enable();
    else wake.disable();
  };
  engine.ctx.addEventListener('statechange', syncWake);
  setWakeLockSource(() => ({ supported: wake.supported, held: wake.held }));

  // A resume the platform refused leaves the app silent with nothing to look at,
  // which is the worst thing an instrument can do (audio-lifecycle.md REQ-a-stuck-context-is-visible).
  // The Engine has already armed a one-shot listener so *any* tap fixes it —
  // this only says so out loud, and gets out of the way the moment audio is back.
  // Engine → UI through a subscription, never the reverse (ADR-001).
  let suspendedToast: ToastHandle | null = null;
  engine.onAudioBlocked((blocked) => {
    if (!blocked) { suspendedToast?.dismiss(); suspendedToast = null; return; }
    if (suspendedToast) return;
    const toast = showToast({
      message: 'Audio is suspended — tap to resume.',
      actionLabel: 'Resume',
      onAction: () => { void engine.resume(); },
      durationMs: 0,   // sticky: it is true until the audio is actually back
      testId: 'audio-suspended-toast',
    });
    // Single-slot: another toast can evict this one. Harmless — the toast is
    // not what performs the recovery, so let the reference go with it.
    toast.onDismiss(() => { if (suspendedToast === toast) suspendedToast = null; });
    suspendedToast = toast;
  });

  return syncWake;
}
