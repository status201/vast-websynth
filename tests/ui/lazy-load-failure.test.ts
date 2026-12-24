import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { ParamBus, registerDefaults } from '../../src/state/params';
import modalStyles from '../../src/ui/styles/modal.module.css';
import type { StudioApi } from '../../src/ui/studio-api';
import type { TourCtx } from '../../src/ui/onboarding/tour';
import type { AiPromptRoutes } from '../../src/ui/components/ai-prompt';
import type { SyncController } from '../../src/audio/transport/sync/sync-controller';
import type { WebRtcSyncTransport } from '../../src/audio/transport/sync/webrtc-sync-transport';

/**
 * onboarding.md REQ-the-help-door-never-fails-silently (runtime-performance.md REQ-boot-cost-matches-the-request): the help door is behind
 * two `import()`s, and before this it failed *silently* — a `?` button that
 * appended no card and said nothing, which reads as a broken app rather than a
 * missing download.
 *
 * Both lazy modules are mocked to throw on evaluation, which is what a rejected
 * chunk fetch looks like from the importer's side. The flags are hoisted so a
 * test can switch a module from failing to working and re-drive the same
 * gesture — that is the Retry path, and for the facade it is also the proof
 * that a rejection was not memoized.
 *
 * Lives apart from about.test.ts / onboarding-facade.test.ts on purpose: those
 * suites need the real modules, and a module-level `vi.mock` is file-scoped.
 *
 * ORDER MATTERS, in one direction only. A factory that *throws* leaves nothing
 * in the module cache, so failure-path tests are free to repeat; a factory that
 * *returns* is cached for the rest of the file, and `vi.resetModules()` does not
 * evict it. So per mocked module, every failure test must come before the
 * recovery test that switches its flag off — hence the two "…and stays
 * retryable" cases sit last in their group. Adding a failure case for a module
 * after its recovery case will silently load the real thing.
 */
const h = vi.hoisted(() => ({ aboutFails: true, implFails: true }));

// Online, a failure first asks the server which version it serves
// (version-skew.md REQ-a-failure-asks-whether-a-newer-version-is-live). Answer
// "unknown", so every online case here reports the failed download as before;
// the skew branch is tests/ui/version-skew.test.ts's.
beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// The recovery case stubs the card rather than returning the real module. Two
// suites racing to transform the whole About graph (about-modal → about-shortcuts
// + about-debug → patterns.ts, dropdown.ts) is enough to push about.test.ts past
// its own load-bearing 15 s timeout in a full run — and what is under test here
// is the retry seam, not the card's contents, which about.test.ts owns.
vi.mock('../../src/ui/components/about-modal', () => {
  if (h.aboutFails) throw new Error('Failed to fetch dynamically imported module');
  const backdrop = document.createElement('div');
  backdrop.dataset.testid = 'about-card-stub';
  return {
    buildModal: (): ReturnType<typeof import('../../src/ui/components/about-modal').buildModal> =>
      ({ backdrop, refreshDebug: () => {}, disposeDebug: () => {}, refreshOffline: () => {} }),
  };
});

vi.mock('../../src/ui/onboarding/onboarding-impl', () => {
  if (h.implFails) throw new Error('Failed to fetch dynamically imported module');
  return { createOnboardingImpl: () => ({ startTour, toggleInfoBadges }) };
});

// These two have no recovery case, so their flag never flips and the factory
// never caches a success.
vi.mock('../../src/state/authoring-guide', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

vi.mock('../../src/ui/components/sync-pair-modal', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

// The second sweep's surfaces (runtime-performance.md REQ-boot-cost-matches-the-request v12),
// which reach their bodies through `loadSurface`. No recovery case either.
vi.mock('../../src/ui/components/perf-settings-modal', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const startTour = vi.fn();
const toggleInfoBadges = vi.fn();

const { createAboutButton } = await import('../../src/ui/components/about-button');
const { createOnboarding } = await import('../../src/ui/onboarding');
const { createAiPromptButton } = await import('../../src/ui/components/ai-prompt');
const { buildSyncSection } = await import('../../src/ui/components/sync-section');
const { createPerfSettingsButton } = await import('../../src/ui/components/perf-settings');

const toast = () => document.querySelector('[data-testid="lazy-load-failed-toast"]');
const toastText = () => toast()?.querySelector('span')?.textContent ?? '';
const retry = () => document.querySelector<HTMLButtonElement>('[data-testid="toast-action"]');
const card = () => document.querySelector('[data-testid="about-card-stub"]');

/** `navigator.onLine` is a getter in jsdom; override it per test. */
function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
}

/** StudioApi stub — `open()` only ever touches the context's listener pair. */
const ENGINE = {
  ctx: { addEventListener: () => {}, removeEventListener: () => {} },
} as unknown as StudioApi;

const TOUR_CTX = { bus: {}, engine: {} } as unknown as TourCtx;

function bus(): ParamBus {
  const b = new ParamBus();
  registerDefaults(b);
  return b;
}

/** buildSyncSection only touches mode/status/onStatus, and rtc only on open. */
const SYNC_CTRL = {
  mode: 'off',
  status: {
    mode: 'off', activeMode: 'off', links: [], playing: false, followedBpm: null, stalled: false,
  },
  setMode: () => {},
  onStatus: () => () => {},
} as unknown as SyncController;
const RTC = { linked: false, onPortsChange: () => () => {} } as unknown as WebRtcSyncTransport;

describe('A deferred help surface that cannot load (onboarding.md REQ-the-help-door-never-fails-silently)', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
    h.aboutFails = true;
    h.implFails = true;
    startTour.mockClear();
    toggleInfoBadges.mockClear();
    setOnline(true);
  });

  afterEach(() => setOnline(true));

  it('reports instead of doing nothing when the About body will not load', async () => {
    const btn = createAboutButton(ENGINE, { startTour: vi.fn() });
    document.body.appendChild(btn);

    btn.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    // The regression: before REQ-the-help-door-never-fails-silently this was the whole outcome — no card, and
    // nothing else either.
    expect(card()).toBeNull();
    expect(toastText()).toContain('Help & About');
    expect(retry()?.textContent).toBe('Retry');
  });

  it('says the chunk is missing rather than blaming the network while offline', async () => {
    setOnline(false);
    const btn = createAboutButton(ENGINE, { startTour: vi.fn() });
    document.body.appendChild(btn);

    btn.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    expect(toastText()).toContain("you're offline");
    expect(toastText()).toContain('downloaded');
    // lazy-load-failure.md REQ-the-offline-sentence-points-at-play-offline — what prevents it next time.
    expect(toastText()).toContain('About → Play offline');
  });

  it('blames the download, not the connection state, while online', async () => {
    const btn = createAboutButton(ENGINE, { startTour: vi.fn() });
    document.body.appendChild(btn);

    btn.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    expect(toastText()).toContain('the download failed');
    expect(toastText()).not.toContain('offline');
  });

  it('opens About on Retry once the import stops failing', async () => {
    const btn = createAboutButton(ENGINE, { startTour: vi.fn() });
    document.body.appendChild(btn);

    btn.click();
    await vi.waitFor(() => expect(retry()).toBeTruthy());

    h.aboutFails = false;
    retry()!.click();

    await vi.waitFor(() => expect(card()).toBeTruthy());
    expect(toast()).toBeNull(); // the action dismisses its own toast
  });

  it('names the badges, not the tour, when the ⓘ toggle is what failed', async () => {
    const onboarding = createOnboarding(TOUR_CTX);

    onboarding.toggleInfoBadges();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    expect(toastText()).toContain('the info badges');
    expect(onboarding.isInfoBadgesActive()).toBe(false);
  });

  it('reports a failed tour launch and stays retryable (the memo is not poisoned)', async () => {
    const onboarding = createOnboarding(TOUR_CTX);

    onboarding.startTour();
    await vi.waitFor(() => expect(toast()).toBeTruthy());
    expect(toastText()).toContain('the guided tour');
    expect(startTour).not.toHaveBeenCalled();

    // The regression: `pending` cached the rejection, so every later attempt
    // replayed it and the tour stayed dead for the rest of the session.
    h.implFails = false;
    retry()!.click();

    await vi.waitFor(() => expect(startTour).toHaveBeenCalledTimes(1));
  });

  it('reports when the AI prompt’s authoring guide will not load', async () => {
    const btn = createAiPromptButton(bus(), {} as AiPromptRoutes);
    document.body.appendChild(btn);

    btn.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    expect(toastText()).toContain('the AI prompt');
    expect(document.querySelector(`.${modalStyles.backdrop}`)).toBeNull();
  });

  it('reports when the WiFi pair modal will not load', async () => {
    const section = buildSyncSection(SYNC_CTRL, RTC);
    document.body.appendChild(section);

    section.querySelector<HTMLButtonElement>('[data-testid="sync-wifi-link"]')!.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());

    expect(toastText()).toContain('WiFi pairing');
  });

  it('reports when the Settings will not load', async () => {
    const btn = createPerfSettingsButton();
    document.body.appendChild(btn);
    btn.click();
    await vi.waitFor(() => expect(toast()).toBeTruthy());
    expect(toastText()).toContain('the settings');
    expect(document.querySelector('[data-testid="perf-mode"]')).toBeNull();
  });
});

/**
 * The behavioural cases above reach the four triggers a jsdom test can build
 * cheaply. The other three live inside `shell/header.ts` / `song-panel.ts` /
 * `sample-studio-door.ts` as functions behind a whole panel's dependency
 * graph, and — more to the point — no behavioural test can pin the *set*: the
 * regression this spec exists to prevent is someone adding an eighth deferred
 * surface and forgetting the catch. So the set is pinned structurally, the way
 * overlay-cost.test.ts pins REQ-the-tour-showcases-the-song-tab by the absence of a declaration.
 */
describe('Every deferred-surface trigger is guarded (lazy-load-failure.md REQ-every-lazy-trigger-reports)', () => {
  /**
   * Runtime `import()`s only. Type positions (`typeof import('x').T`,
   * `: import('x').T`) carry no fetch and must not be flagged.
   */
  const RUNTIME_IMPORT = /\bawait import\(|\bimport\([^)]*\)\s*\.(then|catch)\b|=>\s*import\(|\[\s*import\(/;
  /** A trigger reports either directly or through the `loadSurface` wrapper. */
  const reports = (src: string): boolean => src.includes('showLazyLoadFailure') || src.includes('loadSurface(');

  /** REQ-lazy-report-is-the-backstop and REQ-lazy-scope-is-surfaces-not-operations: the imports that legitimately do not report. */
  const EXEMPT = new Map<string, string>([
    ['src/main.ts', 'REQ-lazy-report-is-the-backstop — the idle warms\' own chunk; not a gesture, and the click that needs a surface still loads it'],
    ['src/boot/warm.ts', 'REQ-lazy-report-is-the-backstop — idle warms; not a gesture, so a toast would be noise'],
    ['src/boot/session-restore.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the clip store at boot; without it the session has no clip persistence (sample-persistence.md REQ-every-clip-storage-failure-is-survivable)'],
    ['src/boot/shared-links.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the link decoders; a failure is reported by the link\'s own dialog (song-share-link.md, preset-share-link.md)'],
    ['src/ui/shell/pattern-row.ts', 'REQ-lazy-report-is-the-backstop — loaders, not triggers: deferPanel reports the showing that needs one (runtime-performance.md REQ-a-hidden-panel-is-built-after-boot)'],
    ['src/dsp/encode.ts', 'REQ-lazy-scope-is-surfaces-not-operations — lamejs mid-export, owned by audio-export.md'],
    ['src/ui/components/sync-pair-modal.ts', 'REQ-lazy-scope-is-surfaces-not-operations — jsqr mid-scan, owned by webrtc-sync.md'],
    ['src/state/song.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the dialect expander mid-parse, a refused parse (song-authoring-dialect.md)'],
    ['src/state/project.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the zip codec mid-import/export (project-export.md)'],
    ['src/audio/effects/flanger.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the flanger DSP on its first switch-on; a failure leaves a wire and retries (flanger.md)'],
    ['src/audio/custom-waves.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the wave shapes on the first custom wave; a failure leaves the wave it was and the next choice retries (custom-waves.md)'],
    ['src/ui/panels/fx-rack.ts', 'REQ-lazy-report-is-the-backstop — the dormant patch-cable scenery at its mount; not a gesture, and a failure leaves an empty cell (fx-patch-decoration.md)'],
    ['src/audio/effects/delay.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the delay-type switch on the first non-digital choice; a failure leaves the delay DIGITAL and the next choice or switch-on retries (delay-types.md)'],
    ['src/audio/effects/dirt.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the other Dirt voicings on their first choice; a failure leaves the type it was and the next choice or switch-on retries (dirt-types.md)'],
    ['src/audio/transport/sync/wifi-sync.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the WiFi transport body at the first pairing step; the pair modal reports a failed step and the next one retries (webrtc-sync.md)'],
    ['src/state/preset.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the factory bank; the header\'s preset pick and the preset manager report through loadSurface, and the boot seed retries next boot (presets.md REQ-the-factory-bank-loads-after-boot)'],
    ['src/audio/transport/sync/sync-controller.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the sync roles when a mode is selected; a failure is logged, the selection stays armed and the next mode or port change retries (midi-clock-sync.md)'],
    ['src/ui/components/knob-pager.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the page-turn slide of the FX pager; until it loads, or if it fails, a page turns at once and the next turn retries (knob-pager.md)'],
    ['src/ui/components/floating-window-load.ts', 'REQ-lazy-report-is-the-backstop — a loader, not a trigger: every window build that calls it reports through loadSurface (floating-window.md REQ-the-shell-loads-with-the-first-window)'],
    ['src/ui/panels/demo-loader.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the project codec mid-demo-load; a failure is a failed demo, reported by its dialog (project-export.md REQ-file-io-loads-on-first-use)'],
    ['src/ui/panels/song-clips.ts', 'REQ-lazy-scope-is-surfaces-not-operations — the clip store mid-Save/Load; a Save reports it as a storage failure, a Load leaves the slots on their hints (sample-persistence.md REQ-a-song-clip-failure-says-so)'],
  ]);

  it('leaves no runtime import() in src/ without a report or a documented exemption', async () => {
    const { readFileSync } = await import('node:fs');
    const { globSync } = await import('node:fs');
    const files = globSync('src/**/*.ts', { cwd: process.cwd() })
      .map((f) => f.replace(/\\/g, '/'))
      .filter((f) => !f.startsWith('src/vendor/'));

    // Guards against the glob silently matching nothing and passing vacuously.
    expect(files.length).toBeGreaterThan(50);

    const unguarded = files.filter((f) => {
      const src = readFileSync(f, 'utf8');
      if (!RUNTIME_IMPORT.test(src)) return false;
      if (EXEMPT.has(f)) return false;
      return !reports(src);
    });

    expect(unguarded).toEqual([]);
  });

  // floating-window.md REQ-the-shell-loads-with-the-first-window: the shell is reached
  // through a loader rather than a bare import(), so the scan above cannot see its
  // callers. Every one but the idle warm must report.
  it('reports wherever the floating-window shell is loaded', async () => {
    const { readFileSync, globSync } = await import('node:fs');
    const callers = globSync('src/**/*.ts', { cwd: process.cwd() })
      .map((f) => f.replace(/\\/g, '/'))
      .filter((f) => f !== 'src/boot/warm.ts' && f !== 'src/ui/components/floating-window-load.ts')
      .filter((f) => readFileSync(f, 'utf8').includes('loadFloatingWindow'));
    expect(callers.length).toBeGreaterThanOrEqual(4);
    for (const f of callers) expect(reports(readFileSync(f, 'utf8')), `${f} does not report a failed load`).toBe(true);
  });

  // song-file.md REQ-the-validator-loads-on-first-read: loadSlot rejects when the
  // validator will not load, so every caller fetches it through loadSurface first.
  it('reports wherever a saved song is read by name', async () => {
    const { readFileSync, globSync } = await import('node:fs');
    const callers = globSync('src/**/*.ts', { cwd: process.cwd() })
      .map((f) => f.replace(/\\/g, '/'))
      .filter((f) => f !== 'src/state/song.ts')
      .filter((f) => readFileSync(f, 'utf8').includes('Song.loadSlot('));
    expect(callers.length).toBeGreaterThanOrEqual(2);
    for (const f of callers) {
      const src = readFileSync(f, 'utf8');
      expect(src.includes('loadSongValidator') && reports(src), `${f} reads a slot without reporting a validator that will not load`).toBe(true);
    }
  });

  it('still covers each trigger the spec names', async () => {
    const { readFileSync } = await import('node:fs');
    const TRIGGERS = [
      'src/ui/components/about-button.ts',
      'src/ui/onboarding/index.ts',
      'src/ui/shell/header.ts',
      'src/ui/panels/song-panel.ts',
      'src/ui/panels/song-io.ts',     // the file I/O body behind its facade (project-export.md REQ-file-io-loads-on-first-use)
      'src/ui/panels/song-io-impl.ts', // the MIDI import review (midi-import.md REQ-the-importer-loads-on-demand)
      'src/ui/panels/sample-studio-door.ts',
      'src/ui/panels/drum-kit-picker.ts', // drum-kits.md REQ-one-door-for-kits
      'src/ui/shell/play-button.ts',  // empty-play-hint.md REQ-the-hint-loads-on-the-press
      'src/ui/file-drop.ts',          // the dropped text's reader (paste-import.md REQ-the-drop-reader-loads-on-drop)
      'src/ui/components/sync-section.ts',
      'src/ui/midi-program-door.ts',   // midi-program-change.md REQ-programs-cost-nothing-until-a-keyboard-is-there
      'src/ui/components/ai-prompt.ts',
      'src/ui/components/perf-settings.ts',
      'src/ui/components/draw-wave-button.ts',
      'src/ui/components/mod-matrix-window.ts',
      'src/ui/components/record-window.ts',   // record-window.md REQ-record-window-is-a-floating-window
      'src/ui/components/xy-pad-window.ts', // xy-pad.md REQ-the-pad-loads-on-first-open
      // The signal-flow map (signal-flow-map.md REQ-the-map-costs-nothing-until-opened):
      // its one opener (About and the help topics), then the dialog's one poster.
      'src/ui/signal-flow/open.ts',
      'src/ui/signal-flow/signal-flow-modal.ts',
    ];
    for (const f of TRIGGERS) {
      const src = readFileSync(f, 'utf8');
      expect(RUNTIME_IMPORT.test(src), `${f} no longer defers anything`).toBe(true);
      expect(reports(src), `${f} does not report a failed load`).toBe(true);
    }
  });
});
