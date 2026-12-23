import type { Engine } from '../audio/engine';
import { initMIDI } from '../audio/midi';
import { setMidiStatsSource } from '../state/debug-sources';
import type { ParamBus } from '../state/params';
import { createBrand } from '../ui/components/brand';
import { Modal } from '../ui/components/modal';
import { showToast } from '../ui/components/toast';
import { pushModal, removeModal } from '../ui/modal-stack';
import type { Onboarding } from '../ui/onboarding';
import type { UiBridge } from '../ui/ui-bridge';
import { plural } from '../utils/format';

/**
 * Start the audio: at once where the browser allows it, else behind "Tap to start"
 * (audio-lifecycle.md REQ-the-gesture-is-required-only-when-required). Either way,
 * what had to wait for the start runs once after it.
 */
export async function openStartGate({ engine, bus, bridge, onboarding, restoredCount, syncWake, openLink }: {
  engine: Engine;
  bus: ParamBus;
  bridge: UiBridge;
  onboarding: Onboarding;
  /** Sampler clips that came back from storage, for the toast. */
  restoredCount: number;
  /** `followAudioState`'s sync: no `statechange` fires on the auto-start path. */
  syncWake: () => void;
  /** `openSharedLink`'s second half. */
  openLink: () => void;
}): Promise<void> {
  // Everything the start gesture used to carry beyond unlocking the audio
  // itself (audio-lifecycle.md REQ-post-gesture-work-is-deferred). `deferPlatform` is the auto-start path:
  // there is no gesture yet, so the two pieces that genuinely want one wait for
  // the next real touch instead of demanding a dedicated tap.
  const onStart = ({ deferPlatform }: { deferPlatform: boolean }): void => {
    // MIDI is never initialized at boot: Chrome ≥124 gates all Web MIDI behind a
    // permission prompt, and prompting on page load is hostile to MIDI-less
    // visitors. The resolved access handle feeds the Debug panel's port counts;
    // it stays "n/a" until here, which is exactly when MIDI first exists.
    const platform = (): void => {
      void initMIDI(engine, bus, (program) => bridge.midiProgram(program)).then((access) => {
        if (access) setMidiStatsSource(() => ({ inputs: access.inputs.size, outputs: access.outputs.size }));
      });
      // The Android keep-alive wants a gesture too, and an auto-start's own call
      // was made without one, so it may have been refused. `resume()` is the
      // door to both platform unlocks and is idempotent on a running context
      // (audio-lifecycle.md REQ-the-fade-never-dips-live-audio — no dip, no second ctx.resume), so re-running
      // it from inside a real gesture is all the retry needed.
      if (deferPlatform) void engine.resume();
    };
    if (deferPlatform) engine.onFirstGesture(platform);
    else platform();

    // Tell the user their sampler audio came back from storage rather than the
    // song file (sample-persistence.md REQ-a-clip-restore-raises-a-toast). Deferred off boot only because it
    // would otherwise have appeared *under* the start modal — with no modal it
    // has nothing to hide behind, so it runs here either way.
    if (restoredCount > 0) {
      showToast({
        message: `Restored ${plural(restoredCount, 'sampler clip')}`,
        testId: 'clips-restored-toast',
      });
    }
    openLink();
  };

  // The start modal exists to buy a user gesture, so it is shown only when the
  // browser actually demands one (audio-lifecycle.md REQ-the-gesture-is-required-only-when-required). A context created
  // `running` means the output stream is already open — audio is unblocked, and
  // resuming here takes audio-lifecycle.md REQ-a-start-is-click-free's fade, so the start is click-free without it.
  if (engine.autoplayAllowed) {
    await engine.resume();
    syncWake(); // no statechange fires on this path — see the wake lock above
    onStart({ deferPlatform: true });
    // First-visit only, and the same 350 ms beat the modal path uses so the
    // tour's interactive "press a key" step lands on unlocked audio.
    if (onboarding.shouldAutoLaunch()) setTimeout(() => onboarding.startTour(), 350);
  } else {
    showStartModal(engine, onboarding, () => onStart({ deferPlatform: false }));
  }
}

/** "Tap to start" shown as a modal layover the synth (same as About etc.). */
function showStartModal(engine: Engine, onboarding: Onboarding, onStart: () => void): void {
  const backdrop = document.createElement('div');
  backdrop.className = `${Modal.backdropClass} start-backdrop`;

  const card = document.createElement('div');
  card.className = `${Modal.cardClass} start-card`;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Start VAST G1-J8');

  // The first thing anyone sees, so it shows the real faceplate (brand.md).
  // `.start-card` centres it — the block itself has no alignment (REQ-brand-alignment-belongs-to-the-container).
  const brand = createBrand();

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'start-btn';
  startBtn.textContent = 'Tap to start';

  let started = false;
  const start = async () => {
    if (started) return;
    started = true;
    startBtn.removeEventListener('click', start);
    removeModal(backdrop);
    await engine.resume(); // invoked within the gesture → unlocks audio
    onStart(); // e.g. initMIDI — any permission prompt follows the gesture
    backdrop.classList.add('hidden');
    setTimeout(() => backdrop.remove(), 300);
    // First-visit only: launch the guided tour once the start modal is gone and
    // audio is unlocked (so the interactive "press a key" step makes sound).
    if (onboarding.shouldAutoLaunch()) {
      setTimeout(() => onboarding.startTour(), 350);
    }
  };
  startBtn.addEventListener('click', start);

  card.appendChild(brand);
  card.appendChild(startBtn);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  // On the modal stack, so no global shortcut acts on the instrument behind it.
  pushModal(backdrop);
  startBtn.focus();
}
