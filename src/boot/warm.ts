import { warmTickWorker } from '../audio/transport/tick-timer';
import { offlineRedownloadPending } from '../state/offline-redownload';
import { loadSongValidator } from '../state/song';
import { loadFloatingWindow } from '../ui/components/floating-window-load';
import { warmKnobSlide } from '../ui/components/knob-pager';

/**
 * Fetch what the app loads on demand, once nobody is waiting, so it is there offline
 * too (pwa-install.md REQ-deferred-chunks-are-warmed-on-idle). `main.ts` imports this
 * module on idle: the list is no part of the start.
 */
export function warmDeferredChunks(): void {
  // The MP3 encoder (~153 kB of pre-minified lamejs) is split into its own
  // chunk and only imported when something actually encodes MP3, so it stays
  // off the boot critical path. Warm it once boot is idle: the service worker
  // has no precache manifest of hashed assets, so a chunk never fetched while
  // online would be missing offline. Failures are ignored — the real import
  // inside encodeMp3 retries. See audio-export.md REQ-the-mp3-encoder-loads-lazily.
  const warmMp3 = () => void import('../vendor/lamejs').catch(() => {});
  // The onboarding body (tour + info badges + ~54 kB of help copy) is behind the
  // same kind of split, and help is exactly what a user reaches for when they
  // are stuck — including offline, on a revisit. Warming it also means the
  // first-visit tour is never still fetching when its 350 ms auto-launch fires.
  // pwa-install.md REQ-deferred-chunks-are-warmed-on-idle, runtime-performance.md REQ-boot-cost-matches-the-request.
  const warmOnboarding = () => void import('../ui/onboarding/onboarding-impl').catch(() => {});
  // The About card is the door those live behind — the app's single help
  // surface (onboarding.md REQ-about-is-the-single-door-for-help) — and warming the room but not the door left
  // the ? button dead offline, doing nothing at all. Same split, same warm.
  // onboarding.md REQ-the-help-door-never-fails-silently, pwa-install.md REQ-deferred-chunks-are-warmed-on-idle.
  const warmAbout = () => void import('../ui/components/about-modal').catch(() => {});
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
      () => import('../ui/panels/song-io-impl'),
      // A dropped song or preset file's reader (paste-import.md REQ-the-drop-reader-loads-on-drop).
      () => import('../ui/file-drop-reader'),
      // The floating window shell, which every shared window opens in (floating-window.md REQ-the-shell-loads-with-the-first-window).
      loadFloatingWindow,
      // The empty-play hint (empty-play-hint.md REQ-the-hint-loads-on-the-press).
      () => import('../ui/components/empty-play-modal'),
      () => import('../state/song-author'),
      () => import('../utils/zip'),
      () => import('../ui/components/paste-import'),
      () => import('../ui/components/export-song-modal'),
      // A workspace's review and export (workspace.md); the latter only the Export dialog loads.
      () => import('../ui/components/workspace-import-modal'),
      () => import('../ui/components/workspace-export'),
      // The MIDI import review, its parser and drafter (midi-import.md REQ-the-importer-loads-on-demand).
      () => import('../ui/components/midi-import-modal'),
      () => import('../ui/components/perf-settings-modal'),
      () => import('../ui/components/kit-manager-modal'),
      // The flanger's DSP, imported on its first switch-on (flanger.md REQ-the-flanger-loads-on-first-use).
      () => import('../audio/effects/flanger-live'),
      // The delay's types, imported on the first non-digital choice (delay-types.md REQ-the-other-types-load-on-first-use).
      () => import('../audio/effects/delay-switch'),
      // Dirt's other types, imported on their first choice (dirt-types.md REQ-the-other-dirt-types-load-on-first-use).
      () => import('../audio/effects/dirt-switch'),
      // The wave shapes, imported on the first custom oscillator wave (custom-waves.md REQ-shapes-load-on-first-use).
      () => import('../state/wave-shapes'),
      () => import('../ui/components/wave-editor'),
      () => import('../ui/components/mod-matrix-table'),
      // The XY pad surface, imported on its first open (xy-pad.md REQ-the-pad-loads-on-first-open).
      () => import('../ui/components/xy-pad'),
      // The FX pager's page-turn slide (knob-pager.md REQ-a-page-turn-slides). The
      // pager itself is in the boot chunk (the FX rack imports it), so it is called,
      // not imported: only its slide is a chunk of its own.
      warmKnobSlide,
      // Sync works offline (MIDI; WiFi on a LAN), so its lazy halves are warmed too
      // (midi-clock-sync.md REQ-the-sync-roles-load-with-the-mode, webrtc-sync.md REQ-the-wifi-transport-loads-at-pairing).
      () => import('../audio/transport/sync/sync-roles'),
      () => import('../audio/transport/sync/webrtc-sync-transport'),
      // What a program change picks, for a keyboard first plugged in offline (midi-program-change.md).
      () => import('../ui/midi-programs'),
      // The sample studio and the sampler's FIT.
      () => import('../ui/components/record-sound-modal'),
      () => import('../dsp/time-stretch'),
      // Sounds: the preset manager, a sound's share link and QR code, and opening one.
      () => import('../ui/components/preset-manager-modal'),
      () => import('../ui/components/share-dialog'),
      () => import('../state/preset-link'),
      // Songs: the demo library, a song link, a project's clips, recording and audio export.
      () => import('../ui/components/demo-library'),
      () => import('../state/song-link'),
      () => import('../state/project'),
      () => import('../state/workspace'),
      () => import('../ui/panels/song-prepare'),
      () => import('../ui/panels/song-clips-impl'),
      () => import('../ui/components/record-window-body'),
      () => import('../ui/components/export-audio-modal'),
      // Playlists, and the widgets and the dock that show them.
      () => import('../ui/playlist/playlist-window'),
      () => import('../ui/playlist/playlist-runtime'),
      () => import('../ui/playlist/playlist-widget'),
      () => import('../ui/components/widget-area'),
      () => import('../ui/components/dock-picker'),
      // The EQ section's graph and meter, and the FX rack's patch drawing.
      () => import('../ui/components/eq-graph'),
      () => import('../ui/components/vu-meter'),
      () => import('../ui/components/fx-patch-decoration'),
    ]) void load().catch(() => {});
  };
  // A factory reset that deleted a saved offline copy asked for it back
  // (factory-reset.md REQ-reset-redownloads-the-offline-copy). One sessionStorage read decides; without the
  // intent nothing is imported. A failed import leaves the intent in place for
  // the next boot. play-offline.md REQ-the-copy-is-fetched-again-after-a-reset.
  const resumeOffline = () => {
    if (!offlineRedownloadPending()) return;
    void import('../ui/components/offline-notices')
      .then((m) => { m.resumeOfflineRedownload(); })
      .catch(() => {});
  };

  warmMp3();
  warmOnboarding();
  warmAbout();
  warmDeferred();
  // Not a chunk but a script of its own, first asked for by the first Play
  // (transport.md REQ-a-lost-timer-worker-falls-back).
  warmTickWorker();
  resumeOffline();
}
