import { Engine } from './audio/engine';
import { startAutosaves } from './boot/autosaves';
import { followAudioState } from './boot/audio-state';
import { registerServiceWorker } from './boot/service-worker';
import { restoreClips, restoreSession, startSessionReads } from './boot/session-restore';
import { acceptLaunchedFiles, openSharedLink } from './boot/shared-links';
import { openStartGate } from './boot/start-gate';
import { installErrorLog } from './state/error-log';
import { primeDetection } from './state/keyboard-layout';
import { ParamBus } from './state/params';
import { PatternUndo } from './state/pattern-undo';
import { profileFor, resolveTier } from './state/perf-mode';
import { Presets } from './state/preset';
import { BASIC_PRESET } from './state/preset-basic';
import { PresetSession, isPatchParam } from './state/preset-session';
import { XyPadStore } from './state/xy-pad';
import { mountApp } from './ui/app';
import { installShortcuts } from './ui/shortcuts';
import { startTheme } from './ui/theme';
import { UiBridge } from './ui/ui-bridge';
import { initUiScale } from './ui/ui-scale';
import { whenIdle } from './utils/idle';

/**
 * The start, in order. Each phase with a body of its own lives in `src/boot/`; what
 * stays here is the order, and the objects every phase shares.
 */
async function boot() {
  // public/theme-boot.js put the stored theme on the page before first paint;
  // this takes over from it and follows the system under Auto (ui-themes.md).
  startTheme();
  // ...and the stored UI scale; at 100% this touches nothing (ui-scale.md
  // REQ-a-hundred-percent-is-a-no-op), and it runs before any panel measures.
  initUiScale();
  // Build the synth and mount the full UI immediately. Whether the AudioContext
  // comes back suspended is the *browser's* call, not ours — an autoplay-permitted
  // one is rendering from the moment it exists — so the boot does not assume it:
  // the master bus is seeded silent and only `Engine.resume()` raises it
  // (audio-lifecycle.md REQ-nothing-is-audible-before-the-first-start). Which of the two start paths runs is decided at
  // the end of boot from `engine.autoplayAllowed` (audio-lifecycle.md REQ-the-gesture-is-required-only-when-required).
  const bus = new ParamBus();
  // The stored session and its clips: read while the engine starts, applied after it.
  const reads = startSessionReads();
  // Performance mode (device-aware, persisted outside the bus) trades a little
  // latency/polyphony/FX cost for a glitch-resistant graph on weak hardware.
  // The audio fields are read once here because they are fixed when the
  // AudioContext/graph are built (scope fps is applied live; see perf-mode.ts).
  const { latencyHint, voiceCount, scheduleAheadS, reverbIrMaxS, fxOversample, analyserFftSize, fps } =
    profileFor(resolveTier());

  // XY Pad axis assignment — pure state, persisted in songs (SongFile v3). Lives
  // outside the Engine (assignment survives while the pad window is closed) and
  // is shared by the UI *and* the motion sequencer (Engine reads it via opts.xy).
  const xy = new XyPadStore();

  const engine = new Engine(bus, {
    latencyHint, voiceCount, scheduleAheadS, reverbIrMaxS, fxOversample, analyserFftSize,
    xy, motionFps: fps,
  });
  await engine.init();
  const stored = await reads.session();

  // The selector reflects the active sound; a patch edit flips it to dirty.
  const session = new PresetSession();
  bus.onChange((id) => { if (isPatchParam(id)) session.markDirty(); });

  // Apply the boot patch before the UI mounts so controls construct reading the
  // applied values and the selector starts on a clean `basic`. The rest of the
  // factory bank loads after boot and seeds the store when it lands; boot never
  // waits for it (presets.md REQ-the-factory-bank-loads-after-boot).
  void Presets.ensureFactoryPresets();
  Presets.apply(bus, BASIC_PRESET);
  session.setActive('basic');
  // The stored session over the boot patch, then its clips — all BEFORE the UI mounts,
  // so every control constructs already reading the restored values.
  const baseline = restoreSession(stored, { bus, engine, xy, session });
  const clips = await restoreClips(reads, stored, engine);

  // Per-machine step-grid undo — pure state like session/xy, so it lives here
  // (not on StudioApi) and threads into the machine panels via mountApp.
  const patternUndo = new PatternUndo(engine.patterns);

  // Which characters this keyboard prints, before anything renders the note
  // mapping or binds to it (keyboard-layout.md REQ-layout-detection-is-a-hint-not-a-verdict). Feature-detected and
  // failure-tolerant, so a browser without the API just costs one resolved
  // promise and leaves 'auto' reading as QWERTY.
  await primeDetection();

  const bridge = new UiBridge();
  const onboarding = mountApp(document.getElementById('app')!, { engine, bus, bridge, session, xy, patternUndo, baseline });
  installShortcuts(engine, bus, bridge);

  // Attached AFTER the restore, so the restore itself schedules no rewrite.
  startAutosaves({ engine, bus, xy, session, baseline }, stored, clips);
  const syncWake = followAudioState(engine);

  // Dev-only debug bridge for E2E tests (Playwright drives the dev server, so
  // import.meta.env.DEV is true there). Lets specs read/drive state directly —
  // e.g. window.__synth.bus.get('filter.cutoff'). Absent in production builds.
  if (import.meta.env.DEV) {
    (window as unknown as { __synth?: unknown }).__synth = {
      engine,
      bus,
      patterns: engine.patterns,
      session,
      xy,
      patternUndo,
    };
  }

  acceptLaunchedFiles(bridge);
  const openLink = openSharedLink(bus, bridge);
  await openStartGate({
    engine, bus, bridge, onboarding, syncWake, openLink,
    restoredCount: clips.restoredClips?.clips.length ?? 0,
  });

  registerServiceWorker();
  // Not a gesture, so a failed load is silent; what it would have fetched still loads
  // on the click that needs it.
  whenIdle(() => void import('./boot/warm').then((m) => m.warmDeferredChunks()).catch(() => {}));
}

// Before boot, so an error during boot is kept for the Debug panel too
// (debug-panel.md REQ-the-panel-keeps-the-last-errors).
installErrorLog();

boot().catch((err) => {
  console.error(err);
  // Still there unless the UI mounted (start-placeholder.md REQ-a-failed-start-stops-saying-loading).
  const status = document.querySelector('.boot-status');
  if (status) status.textContent = 'Could not start. Reload the page to try again.';
  // Deliberately the native alert(): this is the failure path for boot ITSELF,
  // so the app's own dialog component may be exactly what did not come up.
  alert('WebSynth failed to start: ' + (err as Error).message);
});
