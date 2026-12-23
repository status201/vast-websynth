import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { recordError, clearErrorLog } from '../../src/state/error-log';
import { createAboutButton } from '../../src/ui/components/about-button';
import { anyModalOpen } from '../../src/ui/modal-stack';
import { formatOfflineState } from '../../src/ui/components/about-debug';
import { setClipStatsSource } from '../../src/state/debug-sources';
import { SampleAutosave, LEGACY_CLIP_SESSION } from '../../src/state/sample-autosave';
import { SessionAutosave } from '../../src/state/session-autosave';
import { restoreFactorySettings } from '../../src/state/factory-reset';
import { requestOfflineRedownload, offlineRedownloadPending } from '../../src/state/offline-redownload';
import { getOfflineCopy } from '../../src/utils/offline-copy';
import { installLocalStorageMock } from '../storage-mock';
import modalStyles from '../../src/ui/styles/modal.module.css';
import { NOTE_ROWS } from '../../src/ui/shortcuts';
import {
  LAYOUTS, writeLayoutPref, resetDetectionForTests,
} from '../../src/state/keyboard-layout';
import type { StudioApi } from '../../src/ui/studio-api';
import type { IosAudioDiagnostics } from '../../src/audio/ios-audio-session';
import type { MediaSessionDiagnostics } from '../../src/audio/media-session';
import type { WatchdogDiagnostics } from '../../src/audio/background-watchdog';
import type { AudioRecoveryState } from '../../src/audio/engine';

// The About modal wires the factory-reset button to this helper; the helper's
// own behaviour (clear + reload) is pinned by tests/state/factory-reset.test.ts.
vi.mock('../../src/state/factory-reset', () => ({ restoreFactorySettings: vi.fn() }));

/** The onboarding hook the modal's "Take the guided tour" button calls
 *  (onboarding.md REQ-about-is-the-single-door-for-help). Injected, so about.ts never imports onboarding. */
const TOUR = { startTour: vi.fn() };

const INERT_IOS: IosAudioDiagnostics = { active: false, status: 'n/a', routed: false, paused: null, currentTime: null, audioSessionSet: false };
const INERT_MEDIA: MediaSessionDiagnostics = {
  active: false, status: 'n/a', playbackState: 'n/a', handlers: 0, paused: null, currentTime: null,
};
const IDLE_BG: WatchdogDiagnostics = {
  supported: true, watching: false, underrunRatio: 0, worstUnderrunRatio: 0, driftRatio: 1, suspensions: 0,
};
/** Nothing has gone wrong with a resume (audio-lifecycle.md REQ-a-resume-that-does-not-take-is-retried). */
const OK_RECOVERY: AudioRecoveryState = { blocked: false, attempts: 0, gestureArmed: false };

/** Minimal StudioApi — the Debug panel reads the context, the clock/sync state,
 *  the iOS + Android session diagnostics, and (for its actions) panic/resume/sampler. */
function stubEngine(
  state: AudioContextState = 'running',
  iosAudio: IosAudioDiagnostics = INERT_IOS,
  mediaSession: MediaSessionDiagnostics = INERT_MEDIA,
  backgroundAudio: WatchdogDiagnostics = IDLE_BG,
  audioRecovery: AudioRecoveryState = OK_RECOVERY,
) {
  const osc = {
    frequency: { value: 0 },
    connect: vi.fn(() => gain),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    onended: null as null | (() => void),
  };
  const gain = {
    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const ctx = {
    state,
    sampleRate: 48000,
    currentTime: 0,
    baseLatency: 0.005,
    outputLatency: 0.012,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    suspend: vi.fn(async () => {}),
    createOscillator: vi.fn(() => osc),
    createGain: vi.fn(() => gain),
    destination: {},
  };
  const engine = {
    ctx,
    iosAudio,
    mediaSession,
    backgroundAudio,
    audioRecovery,
    clock: { playing: false, bpm: 120, dropouts: 0 },
    sync: { mode: 'off' },
    sampler: { setBuffer: vi.fn() },
    panic: vi.fn(),
    resume: vi.fn(async () => {}),
    suspendForDebug: vi.fn(async () => {}),
    onAudioBlocked: vi.fn(() => () => {}),
  };
  return { engine: engine as unknown as StudioApi, ctx, osc, api: engine };
}

const debugSection = () => document.querySelector('[data-testid="debug-section"]') as HTMLElement | null;
const ctxStateRow = () => document.querySelector('[data-testid="debug-ctx-state"]') as HTMLElement | null;
const unlockRow = () => document.querySelector('[data-testid="debug-ios-unlock"]') as HTMLElement | null;
const mediaRow = () => document.querySelector('[data-testid="debug-media-session"]') as HTMLElement | null;
const bgRow = () => document.querySelector('[data-testid="debug-background"]') as HTMLElement | null;
const clipsRow = () => document.querySelector('[data-testid="debug-sampler-clips"]') as HTMLElement | null;
const clipsClearBtn = () => document.querySelector('[data-testid="debug-clips-clear"]') as HTMLButtonElement | null;

/**
 * Open the modal and wait for the card.
 *
 * The body loads behind a dynamic `import()` (runtime-performance.md REQ-boot-cost-matches-the-request), so
 * the click no longer builds the card synchronously and a bare `click()` would
 * assert against an empty document. One `await Promise.resolve()` is not enough
 * either — the import settles later than a single microtask. The tour button is
 * the wait target because it is present in every card, whatever the engine stub.
 */
async function openModal(btn: HTMLButtonElement): Promise<void> {
  btn.click();
  await waitForCard();
}

/**
 * `vi.waitFor`'s 1 s default is not enough here. In a full-suite run the first
 * open in this file is what makes Vite transform the whole About graph
 * (about-modal → about-shortcuts + about-debug → patterns.ts, dropdown.ts), and
 * on a loaded machine that overruns a second. It fails destructively rather
 * than flakily: the timed-out `open()` is still pending, so it appends its card
 * *after* the next test's `beforeEach` has cleared the DOM, and that test then
 * sees two cards. Generous here costs nothing — the wait ends when the card
 * lands, not when the timeout does.
 *
 * Raised 15 s → 30 s when lazy-load-failure.test.ts joined the suite: it drives
 * the same trigger modules (about-button, ai-prompt → state/song, sync-section)
 * in a parallel worker, and on a loaded machine that was enough to push this
 * file's first open past 15 s. The number is a contention guard, not an
 * assertion about how fast the modal opens — nothing here measures speed.
 */
const CARD_TIMEOUT = 30_000;

// The guard above only holds if the *test* may run that long. Left at Vitest's
// 5 s default, a loaded machine killed the first open at 5 s and the 30 s wait
// never got its chance — the failures looked like contention because they were,
// but the guard meant to absorb it was dead. The About graph also grew with
// Play offline (about-offline → offline-copy, offline-notices, progress-bar), so
// the first cold open costs more than it did. File-scoped.
vi.setConfig({ testTimeout: CARD_TIMEOUT + 5_000 });

function waitForCard(): Promise<void> {
  return vi.waitFor(
    () => { expect(document.querySelector('[data-testid="start-tour"]')).toBeTruthy(); },
    { timeout: CARD_TIMEOUT },
  );
}

/**
 * The shortcuts key/value grid: the element directly above the Play offline
 * section (play-offline.md REQ-the-about-card-hosts-play-offline), which itself sits above the factory reset.
 */
function keysGrid(): HTMLElement {
  const offline = document.querySelector('[data-testid="play-offline"]') as HTMLElement;
  return offline.previousElementSibling as HTMLElement;
}

/** Close any open modal so its refresh interval / capturing keydown listener don't leak. */
function closeOpenModal(): void {
  const closeBtn = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close');
  closeBtn?.click();
}

/**
 * The section is default-collapsed and only refreshes while expanded
 * (debug-panel.md REQ-debug-refreshes-while-expanded), so any test that wants *live* rows must open it
 * first. The header above the body is the click target.
 */
function expandDebug(): void {
  (debugSection()!.previousElementSibling as HTMLElement).click();
}

describe('About modal — Debug section', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
    vi.mocked(restoreFactorySettings).mockClear();
  });
  afterEach(() => closeOpenModal());

  it('opens with a default-collapsed Debug section showing the context state', async () => {
    const { engine } = stubEngine('running');
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);

    const section = debugSection();
    expect(section).not.toBeNull();
    expect(section!.classList.contains('collapsed')).toBe(true);
    expect(ctxStateRow()?.textContent).toBe('running');
  });

  it('shows the build id on the version line (build-id.md REQ-about-shows-the-build-id)', async () => {
    const { engine } = stubEngine('running');
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);

    const line = [...document.querySelectorAll('div')].find((d) => d.firstChild?.textContent === 'Version ');
    expect(line?.textContent).toMatch(/^Version \d+\.\d+\.\d+(\+\d+\.[0-9a-f]{7,}(\.dirty)?)?$/);
    expect(line?.textContent).toBe(`Version ${__APP_BUILD__}`);
  });

  // runtime-performance.md REQ-boot-cost-matches-the-request — the card is behind a dynamic import, so both
  // clicks of a double-click get past the `if (!backdrop)` guard if that guard
  // is read before the await. Checking it afterwards is what makes this pass.
  it('joins the modal stack while open, so the global shortcuts stand down (input-control.md REQ-shortcuts-yield-to-an-open-modal, regression)', async () => {
    const { engine } = stubEngine('running');
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    expect(anyModalOpen()).toBe(false);
    await openModal(btn);
    expect(anyModalOpen()).toBe(true);
    closeOpenModal();
    expect(anyModalOpen()).toBe(false);
  });

  it('builds one card when two clicks race the lazy import', async () => {
    const { engine } = stubEngine('running');
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);

    btn.click();
    btn.click();
    await waitForCard();

    expect(document.querySelectorAll('[data-testid="start-tour"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="debug-section"]')).toHaveLength(1);
  });

  // debug-panel.md REQ-debug-refreshes-while-expanded (regression): each racing open
  // set its own interval, and close() cleared only the last one.
  it('leaves no refresh interval running after a double-click open is closed', async () => {
    const live = new Set<number>();
    let nextId = 1000;
    const set = vi.spyOn(window, 'setInterval').mockImplementation((() => {
      live.add(++nextId);
      return nextId;
    }) as unknown as typeof window.setInterval);
    const clear = vi.spyOn(window, 'clearInterval').mockImplementation(((id?: number) => { if (id !== undefined) live.delete(id); }) as typeof window.clearInterval);
    try {
      const { engine } = stubEngine('running');
      const btn = createAboutButton(engine, TOUR);
      document.body.appendChild(btn);
      btn.click();
      btn.click();
      await waitForCard();
      await new Promise((r) => setTimeout(r, 0)); // the second open's continuation
      expect(live.size).toBe(1);
      closeOpenModal();
      expect(live.size).toBe(0);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });

  it('keeps the readout live via the ctx statechange listener while open', async () => {
    const { engine, ctx } = stubEngine('suspended');
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);
    expandDebug(); // REQ-debug-refreshes-while-expanded — a folded section reads nothing.

    expect(ctxStateRow()?.textContent).toBe('suspended');

    const handler = ctx.addEventListener.mock.calls.find((c) => c[0] === 'statechange')?.[1] as (() => void) | undefined;
    expect(handler).toBeTypeOf('function');
    ctx.state = 'running';
    handler!();
    expect(ctxStateRow()?.textContent).toBe('running');
  });

  it('renders the iOS audio-unlock diagnostics row', async () => {
    const ios: IosAudioDiagnostics = { active: true, status: 'playing', routed: true, paused: false, currentTime: 1.2, audioSessionSet: true };
    const { engine } = stubEngine('running', ios);
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);

    expect(unlockRow()?.textContent).toBe('playing · routed · session:playback');
  });

  // media-session.md REQ-session-is-observable-on-device — on the phone where the crackle reproduces, this row
  // is the only way to tell "the session never formed" from "it formed anyway".
  it('renders the Android keep-alive row, and n/a off Android', async () => {
    const media: MediaSessionDiagnostics = {
      active: true, status: 'playing', playbackState: 'playing', handlers: 3,
      paused: false, currentTime: 12.34,
    };
    const { engine } = stubEngine('running', INERT_IOS, media);
    await openModal(document.body.appendChild(createAboutButton(engine, TOUR)));
    expect(mediaRow()?.textContent).toBe('playing · playing · 3 actions · t=12.3');

    document.body.innerHTML = '';
    const { engine: off } = stubEngine('running');
    await openModal(document.body.appendChild(createAboutButton(off, TOUR)));
    expect(mediaRow()?.textContent).toBe('n/a');
  });

  // audio-lifecycle.md REQ-the-measurement-is-visible-either-way — the reading that says whether a background
  // crackle is even ours: zero underruns means it happened downstream of us.
  it('renders the background-watchdog readings', async () => {
    const bg: WatchdogDiagnostics = {
      supported: true, watching: true, underrunRatio: 0.0312, worstUnderrunRatio: 0.081,
      driftRatio: 0.994, suspensions: 2,
    };
    const { engine } = stubEngine('running', INERT_IOS, INERT_MEDIA, bg);
    await openModal(document.body.appendChild(createAboutButton(engine, TOUR)));
    expect(bgRow()?.textContent)
      .toBe('watching · underrun 3.1% (worst 8.1%) · clock 99.4% · 2 suspends');

    // Without renderCapacity the drift fallback is all there is; say so.
    document.body.innerHTML = '';
    const { engine: noCap } = stubEngine('running', INERT_IOS, INERT_MEDIA, { ...bg, supported: false });
    await openModal(document.body.appendChild(createAboutButton(noCap, TOUR)));
    expect(bgRow()?.textContent).toContain('underrun n/a');
  });

  // debug-panel.md REQ-the-debug-extension-contract/REQ-an-unbound-row-reads-n-a — the late-bound row idiom, used by
  // sample-persistence.md for the IndexedDB clip store.
  it('reads the sampler-clip row from its late-bound source, or n/a when unbound', async () => {
    const { engine } = stubEngine('running');
    await openModal(document.body.appendChild(createAboutButton(engine, TOUR)));
    expect(clipsRow()?.textContent).toBe('n/a');
    // REQ-an-unbound-action-renders-disabled — the action-side mirror: an unbound source disables its action
    // rather than offering a button that cannot work. (This runs before any
    // other test binds the module-level source, so it pins the real thing.)
    expect(clipsClearBtn()?.disabled).toBe(true);

    closeOpenModal();
    document.body.innerHTML = '';
    setClipStatsSource(() => ({ count: 2, bytes: 4_200_000 }));
    await openModal(document.body.appendChild(createAboutButton(engine, TOUR)));
    expect(clipsRow()?.textContent).toBe('2 · 4.2 MB');
    expect(clipsClearBtn()?.disabled).toBe(false);
  });

  it('places Play offline, Workspace, then the factory-reset button, between the shortcuts grid and Debug', async () => {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);

    const reset = document.querySelector('[data-testid="factory-reset"]') as HTMLElement;
    expect(reset).not.toBeNull();
    expect(reset.textContent).toBe('Restore to Factory Settings');
    // play-offline.md REQ-the-about-card-hosts-play-offline / factory-reset.md REQ-about-modal-has-a-reset-button : shortcuts grid →
    // Play offline → Workspace → Restore to Factory Settings → Debug header.
    const workspace = reset.previousElementSibling as HTMLElement;
    expect(workspace.dataset.testid).toBe('workspace');
    const offline = workspace.previousElementSibling as HTMLElement;
    expect(offline.dataset.testid).toBe('play-offline');
    expect(offline.querySelector('[data-testid="play-offline-button"]')?.textContent).toBe('Play offline');
    expect(offline.previousElementSibling?.textContent).toContain('Play / stop transport');
    expect(reset.nextElementSibling?.textContent).toContain('Debug');
  });

  it('confirming the factory-reset dialog restores factory settings', async () => {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);

    (document.querySelector('[data-testid="factory-reset"]') as HTMLButtonElement).click();
    // The styled confirm carries the Nintendo exit line, italic via .detail.
    const detail = document.querySelector('[data-testid="dialog-detail"]') as HTMLElement;
    expect(detail.textContent).toBe('“Everything not saved will be lost.”');
    // factory-reset.md REQ-reset-redownloads-the-offline-copy (v5): the message says what happens to an offline copy.
    expect(detail.previousElementSibling?.textContent).toMatch(/A saved offline copy is downloaded again, fresh\.$/);

    (document.querySelector('[data-testid="dialog-confirm"]') as HTMLButtonElement).click();
    await Promise.resolve(); // let the awaited confirmDialog promise settle
    expect(restoreFactorySettings).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the confirm, not the About modal beneath it', async () => {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);

    (document.querySelector('[data-testid="factory-reset"]') as HTMLButtonElement).click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await Promise.resolve();

    // The confirm resolved false (no restore) and its backdrop is fading out…
    expect(restoreFactorySettings).not.toHaveBeenCalled();
    const dialogBackdrop = document
      .querySelector('[data-testid="dialog-confirm"]')!
      .closest('[class*="backdrop"]')!;
    expect(dialogBackdrop.classList.contains('hidden')).toBe(true);
    // …while the About modal underneath stays open.
    const aboutBackdrop = debugSection()!.closest('[class*="backdrop"]')!;
    expect(aboutBackdrop.classList.contains('hidden')).toBe(false);
  });

  it('cancelling the factory-reset dialog changes nothing', async () => {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);

    (document.querySelector('[data-testid="factory-reset"]') as HTMLButtonElement).click();
    (document.querySelector('[data-testid="dialog-cancel"]') as HTMLButtonElement).click();
    await Promise.resolve();
    expect(restoreFactorySettings).not.toHaveBeenCalled();
  });

  // ---- v3: interactive actions — debug-panel.md REQ-a-debug-row-may-carry-one-action
  // through debug-panel.md REQ-nothing-an-action-starts-outlives-the-panel ----

  const openAbout = async (engine: StudioApi): Promise<void> => {
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);
  };
  const byId = <T extends HTMLElement>(id: string): T =>
    document.querySelector(`[data-testid="${id}"]`) as T;

  it('offers the panel actions and follows the context state', async () => {
    const { engine, ctx, api } = stubEngine('suspended');
    await openAbout(engine);
    expandDebug(); // REQ-debug-refreshes-while-expanded — the label only follows the ctx while expanded.

    const toggle = byId<HTMLButtonElement>('debug-ctx-toggle');
    expect(byId('debug-actions')).not.toBeNull();
    // Suspended: the button offers the escape hatch.
    expect(toggle.textContent).toBe('Resume');
    toggle.click();
    expect(api.resume).toHaveBeenCalledTimes(1);

    // Running: it offers the opposite, and suspends the real context — through
    // the Engine, so the suspend is marked deliberate and the automatic re-arm
    // leaves it alone (audio-lifecycle.md REQ-an-unasked-suspension-is-recovered).
    ctx.state = 'running';
    const handler = ctx.addEventListener.mock.calls.find((c) => c[0] === 'statechange')?.[1] as () => void;
    handler();
    expect(toggle.textContent).toBe('Suspend');
    toggle.click();
    expect(api.suspendForDebug).toHaveBeenCalledTimes(1);
    expect(ctx.suspend).not.toHaveBeenCalled();
  });

  it('says when a resume is waiting for a gesture (audio-lifecycle REQ-a-resume-that-does-not-take-is-retried)', async () => {
    const { engine } = stubEngine('suspended', INERT_IOS, INERT_MEDIA, IDLE_BG, {
      blocked: true, attempts: 1, gestureArmed: true,
    });
    await openAbout(engine);
    expandDebug();
    // "suspended" alone cannot tell "the OS took it" from "we asked and were
    // refused"; the suffix is the difference.
    expect(ctxStateRow()?.textContent).toBe('suspended · awaiting gesture');
  });

  it('panics and plays a test tone straight to the destination', async () => {
    const { engine, ctx, osc, api } = stubEngine('running');
    await openAbout(engine);

    byId<HTMLButtonElement>('debug-panic').click();
    expect(api.panic).toHaveBeenCalledTimes(1);

    const tone = byId<HTMLButtonElement>('debug-test-tone');
    tone.click();
    expect(osc.start).toHaveBeenCalled();
    expect(osc.frequency.value).toBe(440);
    // Deliberately NOT through the master chain — this asks "is the device
    // silent?", which a muted mix would otherwise hide.
    expect(ctx.createOscillator).toHaveBeenCalledTimes(1);
    expect(tone.textContent).toBe('Playing…');

    // REQ-nothing-an-action-starts-outlives-the-panel — closing the panel stops it.
    closeOpenModal();
    expect(osc.stop).toHaveBeenCalled();
  });

  it('copies a report of every row plus the build id and UA (REQ-a-panel-level-actions-block)', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { engine } = stubEngine('running');
    await openAbout(engine);

    byId<HTMLButtonElement>('debug-copy').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const report = writeText.mock.calls[0]![0];
    // build-id.md REQ-reports-name-the-build — the report names the build, not just the release.
    expect(report.split('\n')[0]).toBe(`VAST G1-J8 ${__APP_BUILD__}`);
    expect(report).toContain(navigator.userAgent);
    expect(report).toContain('AudioContext: running');
    expect(report).toContain('Sample rate: 48000 Hz');
    expect(report).toContain('Transport: stopped · 120.0 BPM · sync off');
  });

  // ---- v14: debug-panel.md REQ-the-panel-keeps-the-last-errors / REQ-the-report-can-be-shared ----

  it('the Errors row reads none, then the last error once one is recorded', async () => {
    clearErrorLog();
    const { engine } = stubEngine('running');
    await openAbout(engine);
    expandDebug();
    expect(byId('debug-errors').textContent).toBe('none');
    // No navigator.share in jsdom: the control is absent, not disabled.
    expect(byId('debug-share')).toBeNull();
  });

  it('shows the last error and puts every kept one in the report', async () => {
    clearErrorLog();
    recordError('error', new TypeError('x is undefined'));
    recordError('rejection', 'decode failed');
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { engine } = stubEngine('running');
    await openAbout(engine);
    expandDebug();
    expect(byId('debug-errors').textContent).toBe('2 · last just now: decode failed');

    byId<HTMLButtonElement>('debug-copy').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const report = writeText.mock.calls[0]![0];
    expect(report).toContain('Errors: 2 · last just now: decode failed');
    expect(report).toContain('Errors (last 2 of 2):');
    expect(report).toMatch(/Z error: x is undefined/);
    expect(report).toMatch(/Z rejection: decode failed/);
    clearErrorLog();
  });

  it('Share report hands the report text to navigator.share', async () => {
    // A dismissed sheet rejects with AbortError; that must not surface.
    const share = vi.fn(() => Promise.reject(new DOMException('dismissed', 'AbortError')));
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      const { engine } = stubEngine('running');
      await openAbout(engine);
      byId<HTMLButtonElement>('debug-share').click();
      expect(share).toHaveBeenCalledTimes(1);
      const arg = (share.mock.calls[0] as unknown as [{ title: string; text: string }])[0];
      expect(arg.title).toBe('VAST G1-J8 debug report');
      expect(arg.text).toContain(navigator.userAgent);
      expect(arg.text).toContain('AudioContext: running');
    } finally {
      delete (navigator as unknown as { share?: unknown }).share;
    }
  });

  // REQ-a-debug-row-may-carry-one-action — a destructive action never fires on the click alone.
  it('confirms before clearing the autosaved session', async () => {
    const { engine } = stubEngine('running');
    localStorage.setItem('websynth.session', JSON.stringify({ v: 1, savedAt: Date.now(), file: {} }));
    await openAbout(engine);

    byId<HTMLButtonElement>('debug-session-clear').click();
    byId<HTMLButtonElement>('dialog-cancel').click();
    await Promise.resolve();
    expect(localStorage.getItem('websynth.session')).not.toBeNull();
  });

  it('clears the sampler slots when the clip clear is confirmed', async () => {
    const { engine, api } = stubEngine('running');
    setClipStatsSource(() => ({ count: 2, bytes: 1000 }));
    const dropSession = vi.spyOn(SampleAutosave, 'dropSession').mockResolvedValue();
    const clear = vi.spyOn(SampleAutosave, 'clear').mockResolvedValue();
    await openAbout(engine);

    byId<HTMLButtonElement>('debug-clips-clear').click();
    byId<HTMLButtonElement>('dialog-confirm').click();
    await Promise.resolve();
    expect(api.sampler.setBuffer).toHaveBeenCalledTimes(8);
    expect(api.sampler.setBuffer).toHaveBeenCalledWith(0, null);
    // This tab's clips only — other tabs' are theirs (sample-persistence.md v3).
    expect(dropSession).toHaveBeenCalledWith(SessionAutosave.ownKey());
    expect(dropSession).toHaveBeenCalledWith(LEGACY_CLIP_SESSION); // adopted clips are this tab's too
    expect(clear).not.toHaveBeenCalled();
    dropSession.mockRestore();
    clear.mockRestore();
  });

  // play-offline.md REQ-the-copy-can-be-cleared — nothing whole to clear, no button.
  it('hides the offline Clear unless a complete copy is saved', async () => {
    const { engine } = stubEngine('running');
    await openAbout(engine);
    expect(getOfflineCopy().state.kind).not.toBe('complete');
    expect(byId<HTMLButtonElement>('debug-offline-clear').hidden).toBe(true);
  });

  it('clears the offline copy and its pending re-download once confirmed', async () => {
    const copy = getOfflineCopy();
    const state = vi.spyOn(copy, 'state', 'get')
      .mockReturnValue({ kind: 'complete', files: 40, totalBytes: 2_500_000, persisted: true });
    const clear = vi.spyOn(copy, 'clear').mockResolvedValue();
    requestOfflineRedownload();
    try {
      const { engine } = stubEngine('running');
      await openAbout(engine);
      const btn = byId<HTMLButtonElement>('debug-offline-clear');
      expect(btn.hidden).toBe(false);

      btn.click();
      byId<HTMLButtonElement>('dialog-cancel').click();
      await Promise.resolve();
      expect(clear).not.toHaveBeenCalled();
      expect(offlineRedownloadPending()).toBe(true);

      btn.click();
      byId<HTMLButtonElement>('dialog-confirm').click();
      await Promise.resolve();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(offlineRedownloadPending()).toBe(false);
    } finally {
      state.mockRestore();
      clear.mockRestore();
      sessionStorage.clear();
    }
  });

  it('reports storage, session and platform rows', async () => {
    const { engine } = stubEngine('running');
    localStorage.setItem('websynth.preset.mine', '{"a":1}');
    await openAbout(engine);

    // debug-panel.md v12: one key reads '1 key', and a few bytes read in kB, not '0.0 MB'.
    expect(byId('debug-storage').textContent).toMatch(/^1 key · \d+ kB$/);
    expect(byId('debug-latency').textContent).toBe('base 5.0 ms · output 12.0 ms');
    // Unbound late-bound sources read n/a rather than crashing (REQ-an-unbound-row-reads-n-a).
    expect(byId('debug-midi').textContent).toBe('n/a');
    expect(byId('debug-wake').textContent).toBe('n/a');
    // jsdom has no service worker.
    expect(byId('debug-sw').textContent).toBe('unsupported');
  });

  it('expands the Debug section when its header is clicked', async () => {
    const { engine } = stubEngine();
    const btn = createAboutButton(engine, TOUR);
    document.body.appendChild(btn);
    await openModal(btn);

    const section = debugSection()!;
    expect(section.classList.contains('collapsed')).toBe(true);
    // The header (the .sec sibling carrying the chevron) is the click target.
    const header = section.previousElementSibling as HTMLElement;
    header.click();
    expect(section.classList.contains('collapsed')).toBe(false);
  });

  // ---- v4: the panel costs nothing it doesn't have to (REQ-debug-refreshes-while-expanded/REQ-debug-refresh-is-tiered-by-row-cost) ----

  it('reads nothing at all while the Debug section is collapsed (REQ-debug-refreshes-while-expanded)', async () => {
    vi.useFakeTimers();
    try {
      const { engine, ctx } = stubEngine('suspended');
      await openAbout(engine);
      expect(debugSection()!.classList.contains('collapsed')).toBe(true);
      expect(ctxStateRow()?.textContent).toBe('suspended');

      // The interval keeps firing behind a folded panel — and must do nothing:
      // opening About for the credits shouldn't pay for an off-screen readout.
      ctx.state = 'running';
      vi.advanceTimersByTime(5000);
      expect(ctxStateRow()?.textContent).toBe('suspended');
    } finally {
      vi.useRealTimers();
    }
  });

  it('repaints immediately when the section is expanded, before any tick (REQ-debug-refreshes-while-expanded)', async () => {
    const { engine, ctx } = stubEngine('suspended');
    await openAbout(engine);

    ctx.state = 'running';
    expect(ctxStateRow()?.textContent).toBe('suspended');
    expandDebug();
    // No timer was advanced — expanding forces the repaint itself.
    expect(ctxStateRow()?.textContent).toBe('running');
  });

  it('re-reads the localStorage-backed rows on the slow tier only (REQ-debug-refresh-is-tiered-by-row-cost)', async () => {
    vi.useFakeTimers();
    try {
      const { engine } = stubEngine('running');
      await openAbout(engine);
      expandDebug();

      const storageRow = byId('debug-storage');
      const before = storageRow.textContent;

      // A new key changes what storageUsage() would report...
      localStorage.setItem('websynth.slow-tier.probe', 'x'.repeat(64));

      // ...but a single ~500 ms tick must not walk localStorage looking for it.
      vi.advanceTimersByTime(500);
      expect(storageRow.textContent).toBe(before);

      // The ~2 s tier does.
      vi.advanceTimersByTime(2000);
      expect(storageRow.textContent).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

// onboarding.md REQ-about-key-symbols-are-drawn — the About list is the canonical on-screen shortcut
// reference, and its arrow rows were unreadable.
describe('About modal — keyboard shortcut list', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
  });
  afterEach(() => closeOpenModal());

  async function openAbout() {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);
    return keysGrid();
  }

  /** Card order is [.., header, layout row, keys, ..] — the picker's row sits
   *  between the foldable header and the grid it folds. */
  const headerOf = (keys: HTMLElement): HTMLElement =>
    keys.previousElementSibling!.previousElementSibling as HTMLElement;

  /** Rows are two cells each, so a "row" is a key cell and its action cell. */
  const visibleKeyCells = (keys: HTMLElement): Element[] =>
    [...keys.children].filter((c) => !c.classList.contains(modalStyles.keyOverflow!));

  it('names every global shortcut, including the transport ones', async () => {
    const text = (await openAbout()).textContent ?? '';
    for (const s of [
      'Play / stop transport',
      'Move the playhead to bar 1',
      'Move the playhead one bar',
      'Clear the selected step',
      'Undo the last grid edit',
      'Panic — all notes off',
    ]) {
      expect(text, s).toContain(s);
    }
    expect(text).toContain('Home');
    expect(text).toContain('Ctrl/Cmd + Z');
  });

  it('names the ? route to the info badges, and no longer a Help gesture', async () => {
    const keys = await openAbout();
    const text = keys.textContent ?? '';
    expect(text).toContain('Show / hide the info badges');
    // The key itself must be listed, not just described.
    const cells = [...keys.children].map((k) => k.textContent);
    expect(cells).toContain('?');
    // v15 deleted the modifier-click and the long press, so the row that
    // advertised them would now be teaching a gesture that does nothing.
    expect(text).not.toContain('Shift + click Help');
  });

  // onboarding.md REQ-the-key-list-folds-to-six-rows — folded is the resting state; the full list is one
  // click away, which is what keeps REQ-about-key-symbols-are-drawn's "names every global key" true.
  it('shows rows through Space by default, and no further', async () => {
    const keys = await openAbout();
    expect(keys.classList.contains('collapsed')).toBe(true);

    const shown = visibleKeyCells(keys);
    expect(shown).toHaveLength(12); // 6 rows × (key + action)
    expect(shown[10]?.textContent).toBe('Space');
    // The rest are hidden, not absent — same grid, so the columns never jump.
    expect(keys.children.length).toBeGreaterThan(shown.length);
  });

  it('the header row expands the full list and flips the hint to "Show less"', async () => {
    const keys = await openAbout();
    const header = headerOf(keys);
    expect(header.textContent).toContain('Keyboard Shortcuts');
    // The verb, not a bare "all" — the hint says what the click does.
    expect(header.textContent).toContain('Show all');

    header.click();
    expect(keys.classList.contains('collapsed')).toBe(false);
    expect(header.textContent).toContain('Show less');
    expect(header.textContent).not.toContain('Show all');
    // Every row is now reachable, including the ones past the cut.
    expect(keys.textContent).toContain('Fine knob control');
  });

  // input-control.md REQ-pitch-bend-is-p-and-l — the list mirrors the keys: up above down.
  it('stacks the two pitch-bend keys, and lists none of the unbound ones', async () => {
    const keys = await openAbout();
    const cells = [...keys.children].map((c) => c.textContent);
    const up = cells.indexOf('Pitch bend up');
    const down = cells.indexOf('Pitch bend down');
    expect(up).toBeGreaterThan(-1);
    expect(down).toBe(up + 2); // the very next row
    expect(cells[up - 1]).toBe('P');
    expect(cells[down - 1]).toBe('L');
    // No combined row survives, and the punctuation keys are nowhere.
    expect(keys.textContent).not.toContain('Pitch bend up / down');
    for (const key of ["'", '/', '.']) expect(cells).not.toContain(key);
  });

  it('remembers the expanded choice separately from the Debug fold', async () => {
    const keys = await openAbout();
    headerOf(keys).click();
    expect(localStorage.getItem('websynth.shortcuts.about')).toBe('0');
    // Opening Debug must not be what un-folds the shortcuts, or vice versa.
    expect(localStorage.getItem('websynth.debug.about')).not.toBe('0');
  });

  // onboarding.md REQ-about-is-the-single-door-for-help — the modal is the only tour-replay route.
  it('carries the guided-tour button above the shortcuts header', async () => {
    const keys = await openAbout();
    const tourBtn = document.querySelector('[data-testid="start-tour"]') as HTMLButtonElement;
    expect(tourBtn).not.toBeNull();
    expect(tourBtn.textContent).toContain('Take the guided tour');

    const card = keys.parentElement!;
    const order = [...card.children];
    expect(order.indexOf(tourBtn)).toBeLessThan(order.indexOf(headerOf(keys)));

    TOUR.startTour.mockClear();
    tourBtn.click();
    expect(TOUR.startTour).toHaveBeenCalledTimes(1);
    // It closes on the way out — the tour needs the screen it is spotlighting.
    expect(document.querySelector('[data-testid="start-tour"]')?.closest('.hidden')).not.toBeNull();
  });

  it('draws every arrow cap rather than typing it (REQ-about-key-symbols-are-drawn, iconography.md)', async () => {
    const keys = await openAbout();
    const caps = [...keys.querySelectorAll(`.${modalStyles.cap!}`)];
    const drawn = caps.filter((c) => c.querySelector('svg.ui-icon'));
    expect(drawn.length).toBeGreaterThan(0);

    for (const a of drawn) {
      // The cap holds no text at all, so `role=img` + a label are the only
      // thing a screen reader has to go on (iconography.md REQ-an-icon-is-aria-hidden).
      expect(a.getAttribute('role')).toBe('img');
      expect(a.getAttribute('aria-label')).toBeTruthy();
      expect(a.classList.contains(modalStyles.iconCap!)).toBe(true);
    }

    // The regression this replaced a font-swap for: not one arrow *character*
    // survives anywhere in the list. Re-facing them worked on a desktop and
    // could never work on Android, where the sans face has no arrow either.
    expect(keys.textContent).not.toMatch(/[←→↑↓⌫⏮]/);
  });

  // onboarding.md REQ-keys-are-drawn-as-keys — the row must not read as a keyboard shortcut.
  it('caps only the real key in "Shift + drag"', async () => {
    const keys = await openAbout();
    const cell = [...keys.children].find((k) => k.textContent === 'Shift + drag');
    expect(cell).toBeTruthy();
    const caps = cell!.querySelectorAll(`.${modalStyles.cap!}`);
    expect(caps).toHaveLength(1);
    expect(caps[0]!.textContent).toBe('Shift');
    // "drag" stays a text node beside it.
    expect([...cell!.childNodes].some((n) => n.nodeType === Node.TEXT_NODE)).toBe(true);
  });

  it('caps only "F" in "F (hold)"', async () => {
    const keys = await openAbout();
    const cell = [...keys.children].find((k) => k.textContent === 'F (hold)');
    expect(cell).toBeTruthy();
    expect(cell!.querySelectorAll(`.${modalStyles.cap!}`)).toHaveLength(1);
  });
});

// onboarding.md REQ-keys-are-drawn-as-keys — the note rows are a keyboard diagram derived from the
// real bindings, so it cannot disagree with the keys it documents.
describe('About modal — the note-row keyboard diagram', () => {
  beforeEach(() => {
    installLocalStorageMock();
    resetDetectionForTests();
    writeLayoutPref('qwerty'); // the letters below are QWERTY's, explicitly
    document.body.innerHTML = '';
  });
  afterEach(() => closeOpenModal());

  /** The first key cell in the grid is the lower-octave diagram. */
  async function lowerDiagram(): Promise<HTMLElement> {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);
    return keysGrid().firstElementChild as HTMLElement;
  }

  const rankCaps = (rank: Element): HTMLElement[] =>
    [...rank.querySelectorAll<HTMLElement>(`.${modalStyles.cap!}`)];

  it('lays the naturals and sharps out as two ranks', async () => {
    const cell = await lowerDiagram();
    expect(cell.children).toHaveLength(2);
    const [sharpRank, naturalRank] = [...cell.children];

    // Sharps on top, offset; naturals below, in order.
    expect(sharpRank!.classList.contains(modalStyles.notesSharps!)).toBe(true);
    expect(rankCaps(naturalRank!).map((c) => c.textContent))
      .toEqual(['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',']);
    expect(
      rankCaps(sharpRank!)
        .filter((c) => !c.classList.contains(modalStyles.capBlank!))
        .map((c) => c.textContent),
    ).toEqual(['S', 'D', 'G', 'H', 'J']);
  });

  it('leaves cap-sized holes where E-F and B-C have no sharp', async () => {
    const cell = await lowerDiagram();
    const sharpRank = cell.firstElementChild!;
    const slots = rankCaps(sharpRank);
    // One slot per gap between the 8 naturals; two of them are blank.
    expect(slots).toHaveLength(7);
    const blanks = slots
      .map((c, i) => (c.classList.contains(modalStyles.capBlank!) ? i : -1))
      .filter((i) => i >= 0);
    expect(blanks).toEqual([2, 6]); // E-F and B-C
  });

  it('tints the two ranks apart (REQ-keys-are-drawn-as-keys)', async () => {
    const cell = await lowerDiagram();
    const [sharpRank, naturalRank] = [...cell.children];
    for (const c of rankCaps(naturalRank!)) {
      expect(c.classList.contains(modalStyles.capNatural!)).toBe(true);
    }
    for (const c of rankCaps(sharpRank!).filter(
      (c) => !c.classList.contains(modalStyles.capBlank!),
    )) {
      expect(c.classList.contains(modalStyles.capSharp!)).toBe(true);
    }
  });

  it('is derived from the note rows — every physical key appears exactly once', async () => {
    const cell = await lowerDiagram();
    const drawn = rankCaps(cell)
      .filter((c) => !c.classList.contains(modalStyles.capBlank!))
      .map((c) => c.dataset.code);
    expect([...drawn].sort()).toEqual(Object.keys(NOTE_ROWS.lower).sort());
  });

  it('draws the upper octave from its own row, with the same shape', async () => {
    const cell = (await lowerDiagram()).nextElementSibling!.nextElementSibling as HTMLElement;
    const drawn = rankCaps(cell)
      .filter((c) => !c.classList.contains(modalStyles.capBlank!))
      .map((c) => c.dataset.code);
    expect([...drawn].sort()).toEqual(Object.keys(NOTE_ROWS.upper).sort());
    // Same two-rank shape as the lower octave — 8 naturals, 5 sharps.
    expect(rankCaps(cell.lastElementChild!)).toHaveLength(8);
  });

  // keyboard-layout.md REQ-layout-change-needs-no-reload / onboarding.md REQ-keys-are-drawn-as-keys.
  it('relabels in place when the layout changes, keeping its shape', async () => {
    const cell = await lowerDiagram();
    const naturals = () =>
      rankCaps(cell.lastElementChild!).map((c) => c.textContent);
    expect(naturals()).toEqual(['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',']);

    writeLayoutPref('azerty');
    expect(naturals()).toEqual(['W', 'X', 'C', 'V', 'B', 'N', ',', ';']);
    // Structure is the piano's, so it must not have moved.
    expect(rankCaps(cell.firstElementChild!)).toHaveLength(7);
  });

  // keyboard-layout.md REQ-layout-scope-is-note-keys-only (v2): Dvorak puts `f` on a note key, so its
  // fill is the KeyF position — which prints U there. The list said F regardless.
  it('labels the fill by its physical key, so Dvorak reads U', async () => {
    await lowerDiagram(); // opens the modal
    const fill = document.querySelector<HTMLElement>('[data-code="KeyF"]')!; // no note row uses KeyF
    expect(fill.textContent).toBe('F');
    writeLayoutPref('dvorak');
    expect(fill.textContent).toBe('U');
  });

  it('labels the pitch-bend pair by its physical keys too', async () => {
    await lowerDiagram();
    const labels = () => ['KeyP', 'KeyL'].map((c) => document.querySelector(`[data-code="${c}"]`)!.textContent);
    expect(labels()).toEqual(['P', 'L']);
    writeLayoutPref('dvorak');
    expect(labels()).toEqual(['L', 'N']);
  });
});

// keyboard-layout.md REQ-layout-change-needs-no-reload — the gear must not fight the fold it sits in.
describe('About modal — the keyboard-layout picker', () => {
  beforeEach(() => {
    installLocalStorageMock();
    resetDetectionForTests();
    writeLayoutPref('qwerty');
    document.body.innerHTML = '';
  });
  afterEach(() => closeOpenModal());

  async function openAbout(): Promise<{ keys: HTMLElement; gear: HTMLButtonElement; row: HTMLElement }> {
    const { engine } = stubEngine();
    document.body.appendChild(createAboutButton(engine, TOUR));
    await openModal(document.body.firstElementChild as HTMLButtonElement);
    const keys = keysGrid();
    return {
      keys,
      gear: document.querySelector('[data-testid="shortcuts-layout-gear"]')!,
      row: keys.previousElementSibling as HTMLElement,
    };
  }

  it('reveals the select without folding the list', async () => {
    const { keys, gear, row } = await openAbout();
    (keys.previousElementSibling!.previousElementSibling as HTMLElement).click(); // expand the list
    expect(keys.classList.contains('collapsed')).toBe(false);

    expect(row.classList.contains('collapsed')).toBe(true);
    expect(gear.getAttribute('aria-expanded')).toBe('false');

    gear.click();
    expect(row.classList.contains('collapsed')).toBe(false);
    expect(gear.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-testid="shortcuts-layout-select"]')).not.toBeNull();
    // The gear's click must never reach the header, which is the fold's trigger.
    expect(keys.classList.contains('collapsed')).toBe(false);

    gear.click();
    expect(row.classList.contains('collapsed')).toBe(true);
    expect(keys.classList.contains('collapsed')).toBe(false);
  });

  // It rendered an empty button once: an inline hdr-icon SVG only gets its size
  // and `stroke: currentColor` from rules scoped to the *header* button classes.
  // The fix was to use the app's existing in-panel gear instead — the same one
  // the XY Pad's axis-assignment button draws, now from `ui-icons.ts`, which
  // `base.css` strokes wherever it lands (iconography.md REQ-ui-icons-are-self-stroking).
  it('draws the same gear glyph as the XY Pad, beside the section title', async () => {
    const { gear } = await openAbout();
    expect(gear.querySelector('svg.ui-icon')).not.toBeNull();
    expect(gear.textContent).not.toContain('⚙');

    const title = gear.parentElement!;
    expect(title.classList.contains(modalStyles.secFoldTitle!)).toBe(true);
    expect(title.textContent).toContain('Keyboard Shortcuts');
    // Immediately after the label, not adrift at the other end of the header.
    expect(title.children[0]!.textContent).toBe('Keyboard Shortcuts');
    expect(title.children[1]).toBe(gear);
  });

  it('offers auto plus every tabulated layout', async () => {
    const { gear } = await openAbout();
    gear.click();
    const select = document.querySelector<HTMLElement>('[data-testid="shortcuts-layout-select"]')!;
    // Options are built on open (dropdown.md REQ-options-are-built-when-the-menu-opens).
    if (!select.classList.contains('open')) select.querySelector<HTMLButtonElement>('button')!.click();
    const text = select.textContent ?? '';
    expect(text).toContain('Auto-detect');
    for (const id of Object.keys(LAYOUTS) as Array<keyof typeof LAYOUTS>) {
      expect(text, id).toContain(LAYOUTS[id].label);
    }
  });
});

// debug-panel.md v15 — play-offline.md's row, through the extension contract.
describe('Debug panel — Offline copy row', () => {
  it('names every state of the offline copy in one line', () => {
    expect(formatOfflineState({ kind: 'unsupported', reason: 'dev' })).toBe('unavailable (dev build)');
    expect(formatOfflineState({ kind: 'unsupported', reason: 'browser' })).toBe('unsupported');
    expect(formatOfflineState({ kind: 'checking' })).toBe('checking');
    expect(formatOfflineState({ kind: 'none', totalBytes: null, remainingBytes: null })).toBe('not saved');
    expect(formatOfflineState({ kind: 'downloading', doneFiles: 3, totalFiles: 40, doneBytes: 0, totalBytes: 0 }))
      .toBe('downloading 3/40');
    expect(formatOfflineState({ kind: 'downloading', doneFiles: 0, totalFiles: 0, doneBytes: 0, totalBytes: 0 }))
      .toBe('preparing');
    expect(formatOfflineState({ kind: 'complete', files: 40, totalBytes: 2_500_000, persisted: true }))
      .toMatch(/^saved · 40 files · .+ · persistent$/);
    expect(formatOfflineState({ kind: 'complete', files: 40, totalBytes: 2_500_000, persisted: false }))
      .toMatch(/may be evicted$/);
    expect(formatOfflineState({ kind: 'error', reason: 'storage', failed: 2 })).toBe('failed (storage)');
    expect(formatOfflineState({ kind: 'needs-reload' })).toBe('saved · reload to use');
  });
});
