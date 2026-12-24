// The About modal's collapsible Debug section (debug-panel.md): a live key/value
// readout of runtime state plus the actions that act on it.
//
// The largest of about.ts's five former tenants, and the one with its own spec —
// so it gets its own file. It rides the lazy About chunk
// (runtime-performance.md REQ-boot-cost-matches-the-request); the late-bound row sources it reads are in
// `state/debug-sources.ts` precisely so the boot can bind them without
// importing any of this.
import { Modal } from './modal';
import { createButton, setButtonLabel } from './button';
import { confirmDialog } from './dialog';
import { createCollapseToggle } from './collapse-toggle';
import { copyText, flashCopied } from '../clipboard';
import { isIOS } from '../../platform/ios';
import { perfDiagnostics } from '../../state/perf-mode';
import { SessionAutosave } from '../../state/session-autosave';
import { suspendAutosaves } from '../../state/autosave-control';
import { SampleAutosave, LEGACY_CLIP_SESSION } from '../../state/sample-autosave';
import { storageUsage } from '../../state/slot-store';
import { SAMPLER_SLOT_COUNT } from '../../state/patterns';
import { clipStats, midiStats, scopeStats, wakeState } from '../../state/debug-sources';
import { errorLog } from '../../state/error-log';
import { takeOfflineRedownload } from '../../state/offline-redownload';
import { getOfflineCopy, type OfflineState } from '../../utils/offline-copy';
import { formatBytes, plural } from '../../utils/format';
import type { StudioApi } from '../studio-api';
import switchStyles from '../styles/switch.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/modal.module.css';

/** An inline action button attached to a row's value cell (REQ-a-debug-row-may-carry-one-action). */
interface RowAction {
  label: string;
  testId: string;
  onClick: () => void;
  /** Destructive: styled red and confirmed before it runs. */
  danger?: boolean;
  /** Confirm copy — required when `danger`. */
  confirm?: { title: string; message: string; confirmLabel: string };
}


/** "3 min ago" / "just now" — enough to tell a stale autosave from a live one. */
function ago(at: number | null): string {
  if (at === null) return 'unknown age';
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/**
 * The scope's liveness in one line (scope-health.md REQ-the-panel-says-whether-it-is-drawing). `drawing` is the common case
 * and reads as such; anything else names what is wrong, because this row exists to
 * be read back off a device that cannot be attached to a debugger. The counters are
 * always shown once non-zero — a scope that recovered is still evidence.
 */
function formatScopeHealth(h: ReturnType<typeof scopeStats>): string {
  if (!h) return 'n/a';
  const state = h.paused ? 'paused (widgets)'
    : h.contextLost ? 'ctx lost'
    : !h.hasBox ? 'no box'
    : h.asleep ? 'asleep'
    : h.drawing ? 'drawing'
    : `stalled ${(Math.min(h.frameAgeMs, h.paintAgeMs) / 1000).toFixed(1)}s`;
  const counts = [
    h.restarts ? `${h.restarts} restarts` : null,
    h.rebuilds ? `${h.rebuilds} rebuilds` : null,
    h.losses ? `${h.losses} losses` : null,
  ].filter((s) => s !== null);
  return counts.length ? `${state} · ${counts.join(' · ')}` : state;
}

/** The offline copy's state in one line (REQ-the-debug-extension-contract — play-offline.md's row). */
export function formatOfflineState(s: OfflineState): string {
  switch (s.kind) {
    case 'unsupported': return s.reason === 'dev' ? 'unavailable (dev build)' : 'unsupported';
    case 'checking': return 'checking';
    case 'none': return 'not saved';
    case 'downloading':
      return s.totalFiles ? `downloading ${s.doneFiles}/${s.totalFiles}` : 'preparing';
    case 'complete':
      return `saved · ${plural(s.files, 'file')} · ${formatBytes(s.totalBytes)}`
        + (s.persisted ? ' · persistent' : ' · may be evicted');
    case 'error': return `failed (${s.reason})`;
    case 'needs-reload': return 'saved · reload to use';
  }
}

/**
 * Default-collapsed Debug section (debug-panel.md). Cross-platform and
 * intentionally minimal + extensible — a feature adds a row (and, since v3, an
 * action) without a contract change.
 *
 * The actions exist because a remote device has no console: on a borrowed phone
 * or a BrowserStack session, *observing* a wedged AudioContext or a poisoned
 * autosave is only half of what you need — you also have to be able to do
 * something about it, and "Restore to Factory Settings" is far too big a hammer.
 */
export function buildDebugSection(engine: StudioApi): {
  header: HTMLElement;
  body: HTMLElement;
  refresh: () => void;
  dispose: () => void;
} {
  const header = document.createElement('div');
  header.className = `${Modal.secClass} ${styles.secFold!}`;
  const label = document.createElement('span');
  label.className = styles.secFoldLabel!;
  label.textContent = 'Debug';
  header.appendChild(label);

  // The section body wraps the key/value grid AND the actions row, so collapsing
  // hides both and the grid keeps its own two-column layout.
  const body = document.createElement('div');
  body.className = styles.debugBody!;
  body.dataset.testid = 'debug-section';

  const grid = document.createElement('div');
  grid.className = Modal.keysClass;
  body.appendChild(grid);

  /** Every row, in order — the source for the copyable report (REQ-a-panel-level-actions-block). */
  const rows: Array<{ name: string; el: HTMLElement }> = [];

  const rowButton = (action: RowAction): HTMLButtonElement => createButton({
    label: action.label,
    className: `${switchStyles.root!} ${styles.debugBtn!}${action.danger ? ` ${dialogStyles.danger!}` : ''}`,
    testId: action.testId,
    onClick: () => {
      if (!action.confirm) { action.onClick(); return; }
      const c = action.confirm;
      void confirmDialog({ ...c, danger: action.danger ?? false }).then((ok) => {
        if (ok) action.onClick();
      });
    },
  });

  const addRow = (name: string, action?: RowAction): HTMLElement => {
    const k = document.createElement('div');
    k.className = Modal.keyClass;
    k.textContent = name;
    const v = document.createElement('div');
    v.className = Modal.actClass;
    grid.appendChild(k);
    grid.appendChild(v);
    if (!action) {
      rows.push({ name, el: v });
      return v;
    }
    // The value lives in its own span so `refresh` writing textContent can
    // never wipe the button beside it.
    v.classList.add(styles.debugActRow!);
    const val = document.createElement('span');
    v.appendChild(val);
    v.appendChild(rowButton(action));
    rows.push({ name, el: val });
    return val;
  };

  const stateVal = addRow('AudioContext');
  stateVal.dataset.testid = 'debug-ctx-state';
  const rateVal = addRow('Sample rate');
  const latencyVal = addRow('Latency');
  latencyVal.dataset.testid = 'debug-latency';
  // Transport: the clock's OWN bpm, which a slaved clock writes directly —
  // a disagreement with `transport.bpm` is the bug worth seeing (sync).
  const transportVal = addRow('Transport');
  transportVal.dataset.testid = 'debug-transport';
  const iosVal = addRow('iOS');
  // Device / performance-mode diagnostics (owned by performance-mode.md).
  const tierVal = addRow('Perf tier');
  tierVal.dataset.testid = 'debug-perf-tier';
  const coresVal = addRow('CPU cores');
  const memVal = addRow('Device memory');
  const mobileVal = addRow('Mobile UA');
  const profileVal = addRow('Audio profile');
  // Persisted sampler audio (owned by sample-persistence.md) — in-memory
  // bookkeeping, so opening About never touches IndexedDB.
  const clipsClear: RowAction = {
    label: 'Clear',
    testId: 'debug-clips-clear',
    danger: true,
    confirm: {
      title: 'Clear stored sampler clips',
      message: 'Empty every sampler slot and delete the audio this tab keeps on this device. The song itself is not touched.',
      confirmLabel: 'Clear clips',
    },
    onClick: () => {
      // Nulling the slots is what the autosaver watches, so it deletes them
      // too; the explicit drop also clears any orphan the session never named.
      // This tab's session only: other tabs' clips are theirs
      // (sample-persistence.md REQ-debug-shows-the-clip-store-size).
      for (let i = 0; i < SAMPLER_SLOT_COUNT; i++) engine.sampler.setBuffer(i, null);
      void SampleAutosave.dropSession(SessionAutosave.ownKey());
      // Clips adopted from before sessions owned them are this tab's too.
      void SampleAutosave.dropSession(LEGACY_CLIP_SESSION);
    },
  };
  const clipsVal = addRow('Sampler clips', clipsClear);
  clipsVal.dataset.testid = 'debug-sampler-clips';
  const clipsBtn = clipsVal.nextElementSibling as HTMLButtonElement;
  // Session autosave (owned by session-autosave.md) — clearing it is the small
  // hammer for a session the app chokes on.
  const sessionVal = addRow('Session autosave', {
    label: 'Clear',
    testId: 'debug-session-clear',
    danger: true,
    confirm: {
      title: 'Clear the autosaved session',
      message: 'Forget the working session restored at boot. Saved songs, presets and drum kits are untouched; the app reloads.',
      confirmLabel: 'Clear session',
    },
    onClick: () => {
      // Or the reload flushes a pending edit into the key just cleared
      // (factory-reset.md REQ-the-reset-stops-the-autosaves-first).
      void suspendAutosaves();
      SessionAutosave.clear();
      location.reload();
    },
  });
  sessionVal.dataset.testid = 'debug-session';
  const storageVal = addRow('Local storage');
  storageVal.dataset.testid = 'debug-storage';
  // Service worker (owned by pwa-install.md) — a stale cache is the classic
  // "why am I not seeing the new version?" on an installed PWA.
  const swVal = addRow('Service worker', {
    label: 'Unregister',
    testId: 'debug-sw-unregister',
    danger: true,
    confirm: {
      title: 'Unregister the service worker',
      message: 'Unregister the service worker and reload. The app registers it again on this visit; saved files stay cached.',
      confirmLabel: 'Unregister',
    },
    onClick: () => { void unregisterServiceWorkers(); },
  });
  swVal.dataset.testid = 'debug-sw';
  // Whether this device holds a full offline copy (play-offline.md) — the
  // answer to "why did that part not open offline?". Read from the page's one
  // state machine, which About's own Play offline section keeps current.
  // Clear deletes the copy without a reset's re-download (play-offline.md
  // REQ-the-copy-can-be-cleared); shown only while there is a whole copy to clear.
  const offlineVal = addRow('Offline copy', {
    label: 'Clear',
    testId: 'debug-offline-clear',
    danger: true,
    confirm: {
      title: 'Clear the offline copy',
      message: 'Delete every file saved on this device for offline play. The app keeps working online; Play offline saves it again.',
      confirmLabel: 'Clear copy',
    },
    onClick: () => {
      // The pending re-download is the one offline setting stored — drop it
      // first, or a reset's intent would bring the copy straight back.
      takeOfflineRedownload();
      void getOfflineCopy().clear();
    },
  });
  offlineVal.dataset.testid = 'debug-offline';
  const offlineBtn = offlineVal.nextElementSibling as HTMLButtonElement;
  const midiVal = addRow('MIDI ports');
  midiVal.dataset.testid = 'debug-midi';
  const wakeVal = addRow('Wake lock');
  wakeVal.dataset.testid = 'debug-wake';
  // Is the scope actually painting? (scope-health.md REQ-the-panel-says-whether-it-is-drawing) The panel going dead after a
  // backgrounding has now been reported twice from devices with no console, and
  // both times there was nothing to read. The counters are the whole point.
  const scopeVal = addRow('Scope');
  scopeVal.dataset.testid = 'debug-scope';
  // iOS audio-session diagnostics (owned by ios-audio.md; inert off iOS).
  const unlockVal = addRow('Audio unlock');
  unlockVal.dataset.testid = 'debug-ios-unlock';
  const loopVal = addRow('Silent loop');
  loopVal.dataset.testid = 'debug-ios-loop';
  // Android keep-alive (owned by media-session.md; inert off Android).
  const mediaVal = addRow('Media session');
  mediaVal.dataset.testid = 'debug-media-session';
  // What the audio thread reports about itself while the page is hidden — the
  // one reading that says whether a background crackle is ours (audio-lifecycle).
  const bgVal = addRow('Background audio');
  bgVal.dataset.testid = 'debug-background';
  // The one class of problem the panel could not show without a console
  // (REQ-the-panel-keeps-the-last-errors).
  const errorsVal = addRow('Errors');
  errorsVal.dataset.testid = 'debug-errors';

  // ---- service-worker state (async, so polled far slower than the rows) ----
  let swText = 'unsupported';
  let swChecked = 0;
  const readSw = (): void => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistrations().then((regs) => {
      swText = regs.length === 0
        ? 'none registered'
        : `${regs.length} registered${navigator.serviceWorker.controller ? ' · controlling' : ''}`;
      swVal.textContent = swText;
    }).catch(() => { swText = 'unavailable'; });
  };

  // ---- actions (REQ-a-panel-level-actions-block) ----
  const actions = document.createElement('div');
  actions.className = styles.debugActions!;
  actions.dataset.testid = 'debug-actions';

  const ctxToggle = createButton({
    label: 'Resume',
    className: `${switchStyles.root!} ${styles.debugBtn!}`,
    testId: 'debug-ctx-toggle',
    onClick: () => {
      // Suspending is how you prove a stuck note is the graph and not the
      // device; resuming is the escape hatch when the OS suspended us.
      // Through the Engine, not ctx.suspend(): that is what marks it deliberate
      // so the automatic re-arm leaves it alone (audio-lifecycle.md REQ-an-unasked-suspension-is-recovered).
      if (engine.ctx.state === 'running') void engine.suspendForDebug();
      else void engine.resume();
    },
  });

  const panicBtn = createButton({
    label: 'Panic',
    className: `${switchStyles.root!} ${styles.debugBtn!}`,
    testId: 'debug-panic',
    onClick: () => engine.panic(),
  });

  let stopTone: (() => void) | null = null;
  const toneBtn = createButton({
    label: 'Test tone',
    className: `${switchStyles.root!} ${styles.debugBtn!}`,
    testId: 'debug-test-tone',
    onClick: () => {
      stopTone?.();
      try {
        stopTone = playTestTone(engine.ctx, () => {
          stopTone = null;
          setButtonLabel(toneBtn, 'Test tone');
        });
        setButtonLabel(toneBtn, 'Playing…');
      } catch {
        setButtonLabel(toneBtn, 'Failed');
      }
    },
  });

  const report = (): string => {
    const log = errorLog();
    return [
      // The build id names the commit (build-id.md REQ-reports-name-the-build).
      `VAST G1-J8 ${__APP_BUILD__}`,
      new Date().toISOString(),
      navigator.userAgent,
      '',
      ...rows.map((r) => `${r.name}: ${r.el.textContent ?? ''}`),
      // Every kept entry, not just the row's last one (REQ-the-panel-keeps-the-last-errors).
      ...(log.entries.length
        ? ['', `Errors (last ${log.entries.length} of ${log.total}):`,
          ...log.entries.map((e) => `${new Date(e.at).toISOString()} ${e.kind}: ${e.message}`)]
        : []),
    ].join('\n');
  };

  const copyBtn = createButton({
    label: 'Copy report',
    className: `${switchStyles.root!} ${styles.debugBtn!}`,
    testId: 'debug-copy',
    // The whole point of the panel on a device with no console: hand the
    // readout to someone else in one gesture.
    onClick: () => flashCopied(copyBtn, 'Copy report', copyText(report())),
  });

  actions.append(ctxToggle, panicBtn, toneBtn, copyBtn);

  // Only where the platform has a share sheet — an absent control, not a
  // disabled one (REQ-the-report-can-be-shared).
  if (typeof navigator.share === 'function') {
    actions.appendChild(createButton({
      label: 'Share report',
      className: `${switchStyles.root!} ${styles.debugBtn!}`,
      testId: 'debug-share',
      // A dismissed sheet rejects with AbortError — not an error, nothing to do.
      onClick: () => { navigator.share({ title: 'VAST G1-J8 debug report', text: report() }).catch(() => {}); },
    }));
  }
  body.appendChild(actions);

  // ---- polling tiers (REQ-debug-refresh-is-tiered-by-row-cost) ---------------------------------------------
  // The rows differ wildly in cost. Most are plain field reads, but the storage
  // and session rows walk (and JSON.parse) localStorage *synchronously* — far
  // too expensive to run at the interval's rate behind a playing audio graph.
  // A row that isn't due simply keeps the text it already has.
  const SLOW_MS = 2000;
  const SW_MS = 5000;
  let slowChecked = 0;

  const refresh = (force = false): void => {
    // ---- every tick: cheap field reads ----
    // `suspended` alone cannot tell "the OS took it" from "we asked and were
    // refused" — the suffix is the difference (audio-lifecycle.md REQ-a-resume-that-does-not-take-is-retried).
    // `autoplay ok` is the verdict that decided whether a start modal was shown
    // at all (audio-lifecycle.md REQ-the-gesture-is-required-only-when-required) — and on a machine that reports a click
    // at boot it is the one-glance confirmation of why (REQ-nothing-is-audible-before-the-first-start).
    const ctxNotes = [
      engine.autoplayAllowed ? 'autoplay ok' : null,
      engine.audioRecovery.gestureArmed ? 'awaiting gesture' : null,
    ].filter((s) => s !== null);
    stateVal.textContent = [engine.ctx.state, ...ctxNotes].join(' · ');
    setButtonLabel(ctxToggle, engine.ctx.state === 'running' ? 'Suspend' : 'Resume');
    rateVal.textContent = `${engine.ctx.sampleRate} Hz`;
    const base = engine.ctx.baseLatency;
    const out = engine.ctx.outputLatency;
    latencyVal.textContent =
      `base ${base != null ? `${(base * 1000).toFixed(1)} ms` : '—'} · ` +
      `output ${out ? `${(out * 1000).toFixed(1)} ms` : '—'}`;
    transportVal.textContent =
      `${engine.clock.playing ? 'playing' : 'stopped'} · ` +
      `${engine.clock.bpm.toFixed(1)} BPM · sync ${engine.sync.mode} · ` +
      // The only on-device evidence that the wakeup source stalled — the phone
      // this happens on has no console (audio-lifecycle.md REQ-the-glitch-recovery-is-observable).
      `${engine.clock.dropouts} dropouts`;
    iosVal.textContent = isIOS() ? 'yes' : 'no';
    const clips = clipStats();
    clipsVal.textContent = clips ? `${clips.count} · ${formatBytes(clips.bytes)}` : 'n/a';
    // REQ-an-unbound-action-renders-disabled — an action whose source never bound is disabled, not broken.
    clipsBtn.disabled = clips === undefined;
    const midi = midiStats();
    midiVal.textContent = midi ? `${midi.inputs} in · ${midi.outputs} out` : 'n/a';
    const wake = wakeState();
    wakeVal.textContent = wake ? (wake.supported ? (wake.held ? 'held' : 'released') : 'unsupported') : 'n/a';
    scopeVal.textContent = formatScopeHealth(scopeStats());
    const ios = engine.iosAudio;
    unlockVal.textContent = ios.status
      + (ios.routed ? ' · routed' : '')
      + (ios.audioSessionSet ? ' · session:playback' : '');
    // The reason the tick is as fast as it is: this clock visibly advances.
    loopVal.textContent = ios.paused === null
      ? (ios.active ? 'idle' : 'n/a')
      : (ios.paused ? 'paused' : `playing t=${(ios.currentTime ?? 0).toFixed(1)}`);
    // Android: did the session actually form? The keep-alive loop's own clock
    // advances beside it, which is what says the element is really playing.
    const bg = engine.backgroundAudio;
    const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
    bgVal.textContent =
      `${bg.watching ? 'watching' : 'idle'} · `
      + (bg.supported ? `underrun ${pct(bg.underrunRatio)} (worst ${pct(bg.worstUnderrunRatio)})` : 'underrun n/a')
      + ` · clock ${pct(bg.driftRatio)} · ${bg.suspensions} suspends`;
    const media = engine.mediaSession;
    const offline = getOfflineCopy().state;
    offlineVal.textContent = formatOfflineState(offline);
    offlineBtn.hidden = offline.kind !== 'complete';
    const log = errorLog();
    const last = log.entries[log.entries.length - 1];
    errorsVal.textContent = last
      ? `${log.total} · last ${ago(last.at)}: ${last.message}`
      : 'none';
    mediaVal.textContent = !media.active
      ? 'n/a'
      : `${media.status} · ${media.playbackState} · ${media.handlers} actions`
        + (media.paused === false ? ` · t=${(media.currentTime ?? 0).toFixed(1)}` : '');

    const now = Date.now();

    // ---- ~2 s: synchronous localStorage walks + near-static device info ----
    if (force || now - slowChecked > SLOW_MS) {
      slowChecked = now;
      // Near-static, but re-read so a live Perf-modal change still shows up.
      const perf = perfDiagnostics();
      tierVal.textContent = `${perf.tier} (${perf.pref === 'auto' ? 'auto' : 'forced'})`;
      coresVal.textContent = perf.cores != null ? String(perf.cores) : 'unknown';
      memVal.textContent = perf.memoryGb != null ? `${perf.memoryGb} GB` : 'unknown';
      mobileVal.textContent = perf.mobile ? 'yes' : 'no';
      const p = perf.profile;
      profileVal.textContent =
        `${p.latencyHint} · ${p.voiceCount} voices · ${p.fps} fps · ` +
        `lookahead ${Math.round(p.scheduleAheadS * 1000)}ms · IR ≤${p.reverbIrMaxS}s · ` +
        `oversample ${p.fxOversample ? 'on' : 'off'}`;
      const session = SessionAutosave.stats();
      sessionVal.textContent = session
        ? `${formatBytes(session.bytes)} · ${ago(session.savedAt)}`
        : 'none';
      const store = storageUsage();
      storageVal.textContent = `${plural(store.keys, 'key')} · ${formatBytes(store.bytes)}`;
    }

    // ---- ~5 s: getRegistrations() is async, so it caches and rewrites ----
    if (force || now - swChecked > SW_MS) { swChecked = now; readSw(); }
    swVal.textContent = swText;
  };
  refresh(true);

  // Whole-header click toggles (chevron included), persisted; default collapsed.
  // Folded shut, the rows aren't merely invisible — they go unread (REQ-debug-refreshes-while-expanded):
  // someone who opened About for the credits shouldn't pay for a readout that
  // isn't on screen. `onChange` also fires once here with the stored/default
  // state, so `visible` is correct from the start without a second source.
  let visible = false;
  const toggle = createCollapseToggle(body, 'websynth.debug.about', {
    defaultCollapsed: () => true,
    trigger: header,
    onChange: (collapsed) => {
      visible = !collapsed;
      // Repaint every tier on expand, so the panel is never shown stale.
      if (visible) refresh(true);
    },
  });
  header.appendChild(toggle.el);

  /** What the modal's interval and `statechange` drive — gated per REQ-debug-refreshes-while-expanded. */
  const tick = (): void => { if (visible) refresh(); };

  // REQ-nothing-an-action-starts-outlives-the-panel — nothing an action started may outlive the modal.
  const dispose = (): void => {
    stopTone?.();
    stopTone = null;
    setButtonLabel(toneBtn, 'Test tone');
  };

  return { header, body, refresh: tick, dispose };
}

/**
 * A 1 s A440 straight to `ctx.destination`, deliberately **bypassing** the
 * master chain: this answers "is this device making any sound at all?", which a
 * muted mix or a closed filter would otherwise hide. Returns a stopper.
 */
function playTestTone(ctx: AudioContext, onEnded: () => void): () => void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime;
  osc.frequency.value = 440;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
  gain.gain.setValueAtTime(0.2, t + 0.9);
  gain.gain.linearRampToValueAtTime(0, t + 1);
  osc.connect(gain).connect(ctx.destination);
  osc.onended = () => { gain.disconnect(); onEnded(); };
  osc.start(t);
  osc.stop(t + 1);
  return () => {
    try { osc.stop(); } catch { /* already stopped */ }
    osc.disconnect();
    gain.disconnect();
  };
}

/**
 * Drop every service-worker registration, then reload. The caches stay: the next
 * registration of the same version reuses them. Deleting them is the factory
 * reset's job (factory-reset.md REQ-reset-redownloads-the-offline-copy), which also brings an offline copy back.
 */
async function unregisterServiceWorkers(): Promise<void> {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  } catch {
    // no service worker / storage blocked — the reload below is still correct
  }
  location.reload();
}
