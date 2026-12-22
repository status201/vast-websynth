import { Engine } from './audio/engine';
import { whenIdle } from './utils/idle';
import { ParamBus } from './state/params';
import { profileFor, resolveTier } from './state/perf-mode';
import { mountApp } from './ui/app';
import { startTheme } from './ui/theme';
import { initUiScale } from './ui/ui-scale';
import { installShortcuts } from './ui/shortcuts';
import { primeDetection } from './state/keyboard-layout';
import { initMIDI } from './audio/midi';
import { Presets } from './state/preset';
import { BASIC_PRESET } from './state/preset-basic';
import { PresetSession, isPatchParam, pinAppliedSong } from './state/preset-session';
import { SessionAutosave } from './state/session-autosave';
import { bindAutosaves } from './state/autosave-control';
import { SessionBaseline } from './state/unsaved-changes';
import type { ClipRestore, StoredClip } from './state/sample-autosave';
type ClipModule = typeof import('./state/sample-autosave');
import { PatternUndo } from './state/pattern-undo';
import { Song, loadSongValidator } from './state/song';
import { XyPadStore } from './state/xy-pad';
import { UiBridge } from './ui/ui-bridge';
import { parseSongLink } from './state/song-link-hash';
import { parsePresetLink } from './state/preset-link-hash';
import { MAX_SONG_JSON_BYTES } from './state/limits';
import { Modal } from './ui/components/modal';
import { createBrand } from './ui/components/brand';
import { alertDialog, confirmDialog } from './ui/components/dialog';
import { buildFailureReportFor, thrownMessage } from './ui/failure-report';
import { WakeLockManager } from './utils/wake-lock';
import { showToast, type ToastHandle } from './ui/components/toast';
import { warmKnobSlide } from './ui/components/knob-pager';
import { onTakeover } from './ui/components/version-skew-toast';
import { watchForTakeover } from './utils/live-version';
import { setClipStatsSource, setMidiStatsSource, setWakeLockSource } from './state/debug-sources';
import { installErrorLog } from './state/error-log';
import { offlineRedownloadPending } from './state/offline-redownload';
import { plural } from './utils/format';
import type { Onboarding } from './ui/onboarding';
import { pushModal, removeModal } from './ui/modal-stack';
import { loadFloatingWindow } from './ui/components/floating-window-load';

/** Bounded wait for a `#songUrl=` download, so a dead host can't hang boot. */
const SONG_FETCH_TIMEOUT_MS = 15_000;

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
  // The clip store is a lazy chunk (runtime-performance.md REQ-boot-cost-matches-the-request):
  // requested here, so its fetch and the IndexedDB read both overlap the worklet
  // loading in engine.init() below. A chunk that will not load (offline, or a
  // deploy outran this tab) means no clip persistence this session, never a
  // failed boot (sample-persistence.md REQ-every-clip-storage-failure-is-survivable).
  const clipModule: Promise<ClipModule | null> = import('./state/sample-autosave').catch(() => null);
  // A removed session takes its sampler clips with it (sample-persistence.md
  // REQ-clips-go-with-their-session). First, before anything can remove one:
  // picking the session to restore below drops an invalid one.
  SessionAutosave.onRemoved((key) => { void clipModule.then((m) => m?.SampleAutosave.dropSession(key)); });
  // The song validator is a lazy chunk, requested only when a session is stored
  // (session-autosave.md REQ-the-validator-loads-only-with-a-stored-session), so a
  // first visit never fetches it and a returning one fetches it alongside the
  // worklets. `undefined`: nothing stored. `null`: stored, but the validator would
  // not load — then the session is left exactly as it is.
  const validator = SessionAutosave.hasStored()
    ? loadSongValidator().then((m) => m.validateSongFile, () => null)
    : Promise.resolve(undefined);
  // Which session restores is pure localStorage once the validator is in, so it is
  // decided before the engine: the clips to read are that session's
  // (REQ-clips-belong-to-a-session). It is APPLIED further down, once the engine exists.
  // First this tab makes sure its id is its own: a duplicated tab starts with the
  // original's (session-autosave.md REQ-a-copied-tab-takes-its-own-id).
  const claimed = SessionAutosave.claimTab();
  const restoredPromise = claimed.then(() => validator).then((v) => v ? SessionAutosave.loadSession(v) : null);
  // Persisted sampler clips (sample-persistence.md REQ-boot-restores-clips-before-the-ui): kick the IndexedDB
  // read off as soon as the session is known — it needs no AudioContext, so its I/O
  // overlaps the worklet loading in engine.init() below and costs the boot ~nothing.
  const clipsPromise: Promise<ClipRestore | null> = restoredPromise.then((restored) => restored
    ? clipModule.then((m) => m ? m.SampleAutosave.loadFor(restored.key) : { from: restored.key, clips: [] })
    : null);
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
  const restored = await restoredPromise;
  const ownSession = SessionAutosave.ownKey(); // settled: the claim precedes the restore
  // A stored session this boot could not read: restore nothing, remove nothing,
  // write nothing over it (REQ-the-validator-loads-only-with-a-stored-session).
  const sessionUnread = (await validator) === null;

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

  // Silent session recovery (session-autosave.md REQ-boot-restores-an-autosave-silently): restore the autosaved
  // working session over the boot patch, BEFORE the UI mounts so every control
  // constructs already reading the restored values.
  if (restored) {
    Song.apply(restored.file, bus, engine.patterns, engine.arrangement, xy, engine.sampler);
    // Same pin SongSession.apply makes (presets.md REQ-a-songs-sound-is-a-selectable-entry) — which is
    // why the pinned sound needs no persistence of its own: restoring the song
    // restores it.
    pinAppliedSong(session, restored.file.name, bus);
  }

  // Whether the session is in a saved song or file (unsaved-changes.md). The
  // capture's name is irrelevant: a fingerprint ignores it.
  const baseline = new SessionBaseline(() =>
    Song.capture(bus, engine.patterns, engine.arrangement, 'session', xy));
  // A restored session brings back whether it was saved; a fresh boot holds
  // nothing to lose (REQ-the-baseline-survives-a-reload).
  if (restored) baseline.set(restored.base);
  else baseline.mark();

  // …and its sampler audio (sample-persistence.md). Awaited here, still before
  // mountApp, so the sampler panel constructs already seeing loaded slots — no
  // .needs-reload flash, and no race with the share-link / launchQueue
  // importers wired further down. A clip is restored only for a slot the
  // session names (sample-persistence.md REQ-clips-restore-only-with-a-session); orphans are dropped, undecodable ones skipped
  // (sample-persistence.md REQ-an-undecodable-clip-is-skipped) so the slot simply keeps its hint.
  const clips = await clipModule;
  const restoredClips = clips ? await restoreSamplerClips(clips, engine, clipsPromise, ownSession) : null;
  // The boot's catch-all (REQ-clips-go-with-their-session): clips of a session
  // that is neither stored nor this tab's go. The v2 store's records stay only
  // while this boot is holding them (REQ-legacy-clips-are-adopted-once), and a
  // saved song's stay as long as the song does (REQ-a-deleted-song-takes-its-clips).
  // With no session restored, this tab's own clips are orphans too: they named
  // a session that is gone, and kept they could come back under another
  // sample's name. That leaves the saved songs' and any session another tab
  // stores meanwhile.
  if (clips && !sessionUnread) {
    const adopted = restoredClips && restoredClips.clips.length > 0 ? [restoredClips.from] : [];
    const own = restoredClips ? [ownSession] : [];
    void clips.SampleAutosave.sweep(() => [
      ...SessionAutosave.liveKeys(), ...own, ...adopted, ...Song.clipOwners(),
    ]);
  }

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

  // Continuous autosave — attached AFTER the restore so the restore itself
  // doesn't schedule a redundant rewrite. From here on, every param/pattern/
  // chain/xy edit re-arms a debounced full-session capture.
  // Not at all in a boot that could not read the stored session: it would be
  // written over by the first edit (REQ-the-validator-loads-only-with-a-stored-session).
  const autosave = sessionUnread ? null : new SessionAutosave(() =>
    Song.capture(bus, engine.patterns, engine.arrangement, session.label || 'My Song', xy),
  { base: () => baseline.fingerprint });
  if (autosave) {
    autosave.attach({ bus, patterns: engine.patterns, arr: engine.arrangement, xy });
    // A Save or Export changes nothing the autosave listens to, so the moved
    // baseline re-arms it itself — or a reload would forget the save (REQ-the-baseline-survives-a-reload).
    baseline.onChange(() => autosave.touch());
  } else {
    showToast({
      message: 'Your last session could not be read, so it was not restored. It is kept: reload to try again. Changes made now are not autosaved.',
      durationMs: 0,
      testId: 'session-unread-toast',
    });
  }

  // The audio sibling: one hook (SamplerMachine.onBufferChange) covers every
  // slot-filling path. Seeded with what the restore just handed back, so those
  // clips are not immediately re-encoded and re-written.
  // Written under this tab's own session, and only once that session is stored
  // (sample-persistence.md REQ-a-session-is-written-before-its-clips).
  let suspendClips = (): Promise<() => void> => Promise.resolve(() => {});
  if (clips && autosave) {
    const clipStore = new clips.SampleAutosave(engine.sampler, undefined, {
      session: ownSession,
      sessionExists: () => SessionAutosave.liveKeys().includes(ownSession),
    });
    if (restoredClips) clipStore.noteRestored(restoredClips, engine.sampler.buffers);
    autosave.onWritten((fresh) => clipStore.sessionWritten(fresh));
    clipStore.attach();
    setClipStatsSource(() => clipStore.stats());
    suspendClips = () => clipStore.suspend();
  }

  // For whoever copies, replaces or wipes a whole store: a workspace export and
  // import, and the factory reset (workspace.md, factory-reset.md). Unbound when the
  // stored session could not be read: the song in memory is then not the player's.
  if (autosave) {
    bindAutosaves({
      suspend: async () => {
        const resumeSession = autosave.suspend();
        const resumeClips = await suspendClips();
        return () => { resumeSession(); resumeClips(); };
      },
      openSong: {
        payload: () => autosave.payload(),
        get buffers() { return engine.sampler.buffers; },
        unsaved: () => baseline.isUnsaved(),
      },
    });
  }

  // Keep the display awake exactly while the synth can make sound: the wake
  // lock follows the AudioContext state. Platform concern, so it lives here and
  // not in Engine (pwa-install.md REQ-wake-lock-follows-the-context).
  //
  // `statechange` alone is not enough, and that is the auto-start path's doing: a
  // context the browser created `running` never changes state, and resuming an
  // already-running one does not either — so the listener would never fire and
  // the lock would never be taken on exactly the devices that skip the modal.
  // Hence the explicit sync below, after the start gate.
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

  // OS-launched song files (installed-PWA file_handlers; Chromium desktop
  // only today). Applying a song is pure state and decodeAudioData works on
  // a suspended context, so a file arriving before the start gate applies fine —
  // behind the modal where there is one. See pwa-install.md REQ-manifest-declares-install-extras.
  if (window.launchQueue) {
    window.launchQueue.setConsumer((params) => {
      void (async () => {
        for (const handle of params.files) {
          // Handed over unread, so it is sized before a byte is buffered
          // (untrusted-input.md REQ-a-file-is-sized-before-it-is-read).
          await bridge.importSongFile(await handle.getFile());
        }
      })();
    });
  }

  // Shareable song links (song-share-link.md): #song=<payload> embeds the
  // song, #songUrl=<https url> points at a hosted song/project file. Both
  // funnel through the same import path as the Import button / launchQueue,
  // so parse errors surface in the normal import dialog. The hash is consumed
  // only on success (song-share-link.md REQ-hash-clears-only-on-success), so a bad link stays visible in the address bar for
  // the user to inspect/copy.
  const link = parseSongLink(window.location.hash);

  const applySongLink = async (l: NonNullable<typeof link>): Promise<void> => {
    try {
      let bytes: Uint8Array;
      let name = 'shared-song.json';
      if (l.kind === 'data') {
        // Self-contained: no network, no third party. The payload is size-capped
        // in decodeSongPayload, whose codec loads only for a link
        // (song-share-link.md REQ-the-decoder-loads-only-for-a-song-link).
        const { decodeSongPayload } = await import('./state/song-link');
        bytes = new TextEncoder().encode(await decodeSongPayload(l.payload));
      } else {
        const fetched = await fetchSharedSong(l.url);
        if (!fetched) return; // declined — leave the hash for the user to inspect
        bytes = fetched;
        // Keep the URL's filename tail so a .zip project routes through the
        // magic-byte sniff with its extension fallback intact.
        name = l.url.replace(/[?#].*$/, '').replace(/^.*\//, '') || name;
      }
      const ok = await bridge.importSongBytes(bytes, name);
      if (ok) history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) {
      await alertDialog({
        title: 'Could not load the shared song',
        message: thrownMessage(e),
        copyable: buildFailureReportFor('Could not load the shared song', thrownMessage(e),
          l.kind === 'data' ? 'shared link (embedded payload)' : l.url),
        copyLabel: 'Copy error',
      });
    }
  };

  // An embedded payload applies at boot: it is pure state, so it works behind
  // the start modal (like launchQueue above). A #songUrl= link cannot — it has
  // to ASK first (song-share-link.md REQ-a-linked-fetch-needs-consent), and a dialog raised now would render *under* the start
  // modal, unreachable. So it waits for the start gesture, the same reason the
  // restored-clips toast does.
  if (link?.kind === 'data') void applySongLink(link);

  // A sound link (preset-share-link.md). A song link wins when a hash carries
  // both (REQ-a-preset-link-opens-the-import-wizard). Its whole path waits for
  // the start handler: it opens the import wizard, a modal, which raised now
  // would sit under the start modal, unreachable — and so would its error dialog.
  const presetLink = link ? null : parsePresetLink(window.location.hash);
  const openPresetLink = async (l: NonNullable<typeof presetLink>): Promise<void> => {
    let text: string;
    let reader: typeof import('./state/preset-link');
    try {
      // The decoder loads only for a sound link, and a failed load is reported
      // like a bad payload (REQ-the-decoder-loads-only-for-a-sound-link).
      reader = await import('./state/preset-link');
      text = await reader.decodePresetLink(l.payload); // capped (REQ-a-preset-link-is-bounded)
    } catch (e) {
      await alertDialog({
        title: 'Could not load the shared sound',
        message: thrownMessage(e),
        copyable: buildFailureReportFor('Could not load the shared sound', thrownMessage(e), 'shared link (embedded payload)'),
        copyLabel: 'Copy error',
      });
      return; // the hash stays, to inspect or retry
    }
    // The wizard reviews it; confirming stores (and, for one sound, loads) it and
    // clears the hash (REQ-a-one-sound-link-imports-and-loads, REQ-a-preset-link-clears-when-imported).
    bridge.openPresetImport(reader.readPresetLink(text, bus), {
      onImported: () => history.replaceState(null, '', window.location.pathname + window.location.search),
    });
  };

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
    const restoredCount = restoredClips?.clips.length ?? 0;
    if (restoredCount > 0) {
      showToast({
        message: `Restored ${plural(restoredCount, 'sampler clip')}`,
        testId: 'clips-restored-toast',
      });
    }
    // A #songUrl= link needs consent (song-share-link.md REQ-a-linked-fetch-needs-consent); same reason it
    // waited — its dialog would have been trapped under the start modal.
    if (link?.kind === 'url') void applySongLink(link);
    if (presetLink) void openPresetLink(presetLink);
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

  // Offline support — PRODUCTION-ONLY: the dev server (and Playwright, which
  // drives it) must never run under a service worker or HMR breaks. The `?v=`
  // query names the cache and makes each release a fresh registration URL.
  // Deferred to `load` to stay off the boot critical path — but boot() is
  // async, so `load` may have ALREADY fired by this line; check readyState or
  // the listener (and the registration) would silently never run.
  // See pwa-install.md REQ-service-worker-is-registered.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const register = () =>
      void navigator.serviceWorker.register(`/sw.js?v=${__APP_VERSION__}`).catch(() => {});
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register);
    // A newer release's worker claiming this tab has just purged our cache, so
    // later fetches of this release's files will start failing: say so, once
    // (version-skew.md REQ-a-takeover-by-a-newer-worker-is-announced).
    watchForTakeover(navigator.serviceWorker, (v) => onTakeover(v));
  }

  // The MP3 encoder (~153 kB of pre-minified lamejs) is split into its own
  // chunk and only imported when something actually encodes MP3, so it stays
  // off the boot critical path. Warm it once boot is idle: the service worker
  // has no precache manifest of hashed assets, so a chunk never fetched while
  // online would be missing offline. Failures are ignored — the real import
  // inside encodeMp3 retries. See audio-export.md REQ-the-mp3-encoder-loads-lazily.
  const warmMp3 = () => void import('./vendor/lamejs').catch(() => {});
  // The onboarding body (tour + info badges + ~54 kB of help copy) is behind the
  // same kind of split, and help is exactly what a user reaches for when they
  // are stuck — including offline, on a revisit. Warming it also means the
  // first-visit tour is never still fetching when its 350 ms auto-launch fires.
  // pwa-install.md REQ-deferred-chunks-are-warmed-on-idle, runtime-performance.md REQ-boot-cost-matches-the-request.
  const warmOnboarding = () => void import('./ui/onboarding/onboarding-impl').catch(() => {});
  // The About card is the door those live behind — the app's single help
  // surface (onboarding.md REQ-about-is-the-single-door-for-help) — and warming the room but not the door left
  // the ? button dead offline, doing nothing at all. Same split, same warm.
  // onboarding.md REQ-the-help-door-never-fails-silently, pwa-install.md REQ-deferred-chunks-are-warmed-on-idle.
  const warmAbout = () => void import('./ui/components/about-modal').catch(() => {});
  // The second sweep of deferred surfaces and operations (runtime-performance.md
  // REQ-boot-cost-matches-the-request v12) — every one is something a player uses
  // offline: importing or pasting a song (the dialect expander, the zip codec, the
  // Paste dialog), exporting it, and the Performance settings. The AI Prompt body is left cold: its round trip needs an AI, so
  // offline it has nothing to offer, and its trigger reports a failed load.
  // pwa-install.md REQ-deferred-chunks-are-warmed-on-idle.
  const warmDeferred = () => {
    for (const load of [
      // The song validator, behind every song read (song-file.md REQ-the-validator-loads-on-first-read).
      () => loadSongValidator(),
      // Song import/export and the project codec (project-export.md REQ-file-io-loads-on-first-use).
      () => import('./ui/panels/song-io-impl'),
      // A dropped song or preset file's reader (paste-import.md REQ-the-drop-reader-loads-on-drop).
      () => import('./ui/file-drop-reader'),
      // The floating window shell, which every shared window opens in (floating-window.md REQ-the-shell-loads-with-the-first-window).
      loadFloatingWindow,
      // The empty-play hint (empty-play-hint.md REQ-the-hint-loads-on-the-press).
      () => import('./ui/components/empty-play-modal'),
      () => import('./state/song-author'),
      () => import('./utils/zip'),
      () => import('./ui/components/paste-import'),
      () => import('./ui/components/export-song-modal'),
      // A workspace's review and export (workspace.md); the latter only the Export dialog loads.
      () => import('./ui/components/workspace-import-modal'),
      () => import('./ui/components/workspace-export'),
      // The MIDI import review, its parser and drafter (midi-import.md REQ-the-importer-loads-on-demand).
      () => import('./ui/components/midi-import-modal'),
      () => import('./ui/components/perf-settings-modal'),
      // The flanger's DSP, imported on its first switch-on (flanger.md REQ-the-flanger-loads-on-first-use).
      () => import('./audio/effects/flanger-live'),
      // The delay's types, imported on the first non-digital choice (delay-types.md REQ-the-other-types-load-on-first-use).
      () => import('./audio/effects/delay-switch'),
      // Dirt's other types, imported on their first choice (dirt-types.md REQ-the-other-dirt-types-load-on-first-use).
      () => import('./audio/effects/dirt-switch'),
      // The wave shapes, imported on the first custom oscillator wave (custom-waves.md REQ-shapes-load-on-first-use).
      () => import('./state/wave-shapes'),
      () => import('./ui/components/wave-editor'),
      () => import('./ui/components/mod-matrix-table'),
      // The XY pad surface, imported on its first open (xy-pad.md REQ-the-pad-loads-on-first-open).
      () => import('./ui/components/xy-pad'),
      // The FX pager's page-turn slide (knob-pager.md REQ-a-page-turn-slides). The
      // pager itself is in the entry chunk (the FX rack imports it), so it is called,
      // not imported: only its slide is a chunk of its own.
      warmKnobSlide,
      // Sync works offline (MIDI; WiFi on a LAN), so its lazy halves are warmed too
      // (midi-clock-sync.md REQ-the-sync-roles-load-with-the-mode, webrtc-sync.md REQ-the-wifi-transport-loads-at-pairing).
      () => import('./audio/transport/sync/sync-roles'),
      () => import('./audio/transport/sync/webrtc-sync-transport'),
    ]) void load().catch(() => {});
  };
  // A factory reset that deleted a saved offline copy asked for it back
  // (factory-reset.md REQ-reset-redownloads-the-offline-copy). One sessionStorage read decides; without the
  // intent nothing is imported. A failed import leaves the intent in place for
  // the next boot. play-offline.md REQ-the-copy-is-fetched-again-after-a-reset.
  const resumeOffline = () => {
    if (!offlineRedownloadPending()) return;
    void import('./ui/components/offline-notices')
      .then((m) => { m.resumeOfflineRedownload(); })
      .catch(() => {});
  };
  const warm = () => {
    warmMp3();
    warmOnboarding();
    warmAbout();
    warmDeferred();
    resumeOffline();
  };
  whenIdle(warm);
}

/**
 * Repopulate the sampler slots from the persisted clip store
 * (sample-persistence.md REQ-boot-restores-clips-before-the-ui,
 * sample-persistence.md REQ-clips-restore-only-with-a-session/REQ-an-undecodable-clip-is-skipped).
 * Returns the clips that actually landed and whose session they came from, so
 * the autosaver can seed its identity table with them — or null with no session.
 *
 * Clips only make sense next to the session that named them: with no restored
 * session there is nothing to restore (the boot sweep drops the orphans and
 * keeps the saved songs' clips), and within one, a clip whose
 * slot the session does not name is dropped too — keeping the invariant that a
 * named slot is either loaded or shows `.needs-reload`.
 */
async function restoreSamplerClips(
  { SampleAutosave, LEGACY_CLIP_SESSION }: ClipModule,
  engine: Engine,
  clipsPromise: Promise<ClipRestore | null>,
  ownSession: string,
): Promise<ClipRestore | null> {
  // No session: nothing to restore. Its orphans go in the boot sweep, which
  // keeps the saved songs' clips (REQ-a-deleted-song-takes-its-clips).
  const stored = await clipsPromise;
  if (!stored) return null;
  const { from, clips } = stored;
  const restored: StoredClip[] = [];
  // Sequentially, like the project-zip import: 8 × multi-MB decodes at once
  // is a needless memory spike (project-export.md REQ-clip-codec-is-memory-aware).
  for (const clip of clips) {
    if (engine.patterns.sampleNames[clip.slot] == null) {
      // Only this tab's own (or the legacy store's) orphans are ours to delete: another
      // open tab may have written a clip its session has not caught up with yet
      // (sample-persistence.md REQ-clips-belong-to-a-session).
      if (from === ownSession || from === LEGACY_CLIP_SESSION) void SampleAutosave.drop(from, clip.slot);
      continue;
    }
    try {
      // .slice() is mandatory: decodeAudioData detaches the buffer it is given
      // (the same gotcha as the zip import).
      engine.sampler.setBuffer(clip.slot, await engine.ctx.decodeAudioData(clip.data.slice().buffer));
      restored.push(clip);
    } catch {
      // Undecodable clip: skip it — the slot keeps its .needs-reload hint.
    }
  }
  return { from, clips: restored };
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

/**
 * Fetch a `#songUrl=` target, but only with the user's say-so
 * (song-share-link.md REQ-a-linked-fetch-needs-consent, untrusted-input.md REQ-a-link-may-not-fetch-silently).
 *
 * Without consent, one link made any visitor's browser issue an attacker-chosen
 * GET the moment the page loaded — a beacon, or a probe of the visitor's own
 * LAN. `parseSongLink` already restricts the scheme to `https:`; this adds the
 * gate and the request hardening. Resolves `null` when the user declines.
 */
async function fetchSharedSong(url: string): Promise<Uint8Array | null> {
  const origin = new URL(url).origin;
  const ok = await confirmDialog({
    title: 'Load a song from the web?',
    message: `This link asks to download a song from ${origin}.`,
    detail: 'That site will see your IP address. Only continue if you trust whoever sent you the link.',
    confirmLabel: 'Download song',
  });
  if (!ok) return null;

  const resp = await fetch(url, {
    // No ambient credentials, no following a redirect somewhere else, and a
    // bounded wait — a hostile or merely dead host must not hang boot.
    credentials: 'omit',
    redirect: 'error',
    mode: 'cors',
    signal: AbortSignal.timeout(SONG_FETCH_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`The download failed (HTTP ${resp.status}).`);

  // Read under the cap as it streams — `Content-Length` is advisory, so the
  // read is cancelled mid-flight past the cap. A zip inside is capped again by
  // the zip reader.
  const { readCappedBody } = await import('./state/song-link');
  const bytes = await readCappedBody(resp, MAX_SONG_JSON_BYTES);
  if (!bytes) throw new Error(`That song is larger than the ${MAX_SONG_JSON_BYTES} byte limit.`);
  return bytes;
}

// Before boot, so an error during boot is kept for the Debug panel too
// (debug-panel.md REQ-the-panel-keeps-the-last-errors).
installErrorLog();

boot().catch((err) => {
  console.error(err);
  // Deliberately the native alert(): this is the failure path for boot ITSELF,
  // so the app's own dialog component may be exactly what did not come up.
  alert('WebSynth failed to start: ' + (err as Error).message);
});
