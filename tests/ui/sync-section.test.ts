// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { buildSyncSection } from '../../src/ui/components/sync-section';
import type { SyncController } from '../../src/audio/transport/sync/sync-controller';
import type { SyncMode, SyncStatus, SyncLink } from '../../src/audio/transport/sync/sync-types';
import type { WebRtcSyncTransport } from '../../src/audio/transport/sync/webrtc-sync-transport';

/** Structural stub — buildSyncSection only touches mode/setMode/status/onStatus. */
function stubController(status: Partial<SyncStatus> = {}) {
  let statusCb: ((s: SyncStatus) => void) | null = null;
  const state = {
    mode: (status.mode ?? 'off') as SyncMode,
    status: {
      mode: 'off', activeMode: 'off', links: [] as SyncLink[], playing: false,
      followedBpm: null, stalled: false,
      ...status,
    } as SyncStatus,
  };
  const ctrl = {
    get mode() { return state.mode; },
    get status() { return state.status; },
    // The real controller re-emits status on every setMode, so `status.mode`
    // moves with the selection — the section paints from status.
    setMode: vi.fn((m: SyncMode) => {
      state.mode = m;
      state.status = { ...state.status, mode: m };
      statusCb?.(state.status);
    }),
    onStatus: (cb: (s: SyncStatus) => void) => { statusCb = cb; return () => {}; },
    sendNotes: false,
    setSendNotes: vi.fn((on: boolean) => { ctrl.sendNotes = on; }),
  };
  const push = (s: SyncStatus) => { state.status = s; statusCb?.(s); };
  return { ctrl: ctrl as unknown as SyncController, setMode: ctrl.setMode, push };
}

/** WiFi transport stub — only `onPortsChange`/`linked` are touched on open. */
const rtcStub = { linked: false, onPortsChange: () => () => {} } as unknown as WebRtcSyncTransport;

const q = (root: HTMLElement, testid: string) =>
  root.querySelector(`[data-testid="${testid}"]`) as HTMLElement;

describe('sync-section', () => {
  it('renders the three mode buttons and marks the current mode active', () => {
    const { ctrl } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    for (const m of ['off', 'master', 'slave']) expect(q(el, `sync-mode-${m}`)).toBeTruthy();
    expect(q(el, 'sync-mode-off').classList.contains('active')).toBe(true);
  });

  it('clicking a mode calls setMode and moves the active class', () => {
    const { ctrl, setMode } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    q(el, 'sync-mode-master').click();
    expect(setMode).toHaveBeenCalledWith('master');
    expect(q(el, 'sync-mode-master').classList.contains('active')).toBe(true);
    expect(q(el, 'sync-mode-off').classList.contains('active')).toBe(false);
  });

  // midi-input.md REQ-the-midi-input-channel-is-selectable
  it('the MIDI in picker shows only while a MIDI input is connected, in any mode', () => {
    const { ctrl, push } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    const dd = q(el, 'sync-midi-channel');
    expect(dd.hidden).toBe(true); // no Web MIDI yet
    const base = ctrl.status;
    push({ ...base, links: [{ id: 'midi', ins: 0, outs: 2 }] });
    expect(dd.hidden).toBe(true);
    push({ ...base, links: [{ id: 'midi', ins: 1, outs: 0 }] });
    expect(dd.hidden).toBe(false);
    push({ ...base, mode: 'slave', links: [{ id: 'midi', ins: 1, outs: 0 }] });
    expect(dd.hidden).toBe(false);
  });

  // midi-program-change.md REQ-the-programs-picker-sits-by-midi-in
  it('asks for the Programs picker with the first MIDI input, and hides it with the last', async () => {
    const { ctrl, push } = stubController();
    const el = document.createElement('span');
    let ready = false; // the first load fails, quietly
    const programs = vi.fn(async () => (ready ? el : null));
    const root = buildSyncSection(ctrl, rtcStub, programs);
    const base = ctrl.status;
    const ins = async (n: number): Promise<void> => {
      push({ ...base, links: [{ id: 'midi', ins: n, outs: 0 }] });
      await Promise.resolve();
      await Promise.resolve();
    };
    await ins(0);
    expect(programs).not.toHaveBeenCalled();
    await ins(1);
    await ins(1);
    expect(programs).toHaveBeenCalledTimes(1);
    ready = true;
    await ins(0);
    await ins(1);
    expect(q(root, 'sync-midi-channel').nextElementSibling).toBe(el);
    expect(el.hidden).toBe(false);
    await ins(0);
    expect(el.hidden).toBe(true);
    await ins(1);
    expect(el.hidden).toBe(false);
    expect(programs).toHaveBeenCalledTimes(2);
  });

  // sync-note-forwarding.md REQ-a-master-can-send-its-notes
  it('the Send notes switch shows only with Master selected', () => {
    const { ctrl } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    const btn = q(el, 'sync-send-notes');
    expect(btn.hidden).toBe(true);
    q(el, 'sync-mode-master').click();
    expect(btn.hidden).toBe(false);
    q(el, 'sync-mode-slave').click();
    expect(btn.hidden).toBe(true);
  });

  it('the Send notes switch starts off and toggles the controller', () => {
    const { ctrl } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    q(el, 'sync-mode-master').click();
    const btn = q(el, 'sync-send-notes');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    btn.click();
    expect(ctrl.sendNotes).toBe(true);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.classList.contains('on')).toBe(true);
    btn.click();
    expect(ctrl.sendNotes).toBe(false);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('renders a WiFi link button (opens the pair modal)', () => {
    const { ctrl } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    expect(q(el, 'sync-wifi-link')).toBeTruthy();
  });

  it('shows "MIDI unavailable" when no transport has links', () => {
    const { ctrl } = stubController({ links: [] });
    const el = buildSyncSection(ctrl, rtcStub);
    expect(q(el, 'sync-status').textContent).toBe('MIDI unavailable');
  });

  it('shows "No MIDI ports" when the MIDI transport has none', () => {
    const { ctrl } = stubController({ links: [{ id: 'midi', ins: 0, outs: 0 }] });
    const el = buildSyncSection(ctrl, rtcStub);
    expect(q(el, 'sync-status').textContent).toBe('No MIDI ports');
  });

  it('appends the WiFi link state to the status line', () => {
    const { ctrl } = stubController({
      links: [{ id: 'midi', ins: 1, outs: 1 }, { id: 'wifi', ins: 0, outs: 0 }],
    });
    const el = buildSyncSection(ctrl, rtcStub);
    expect(q(el, 'sync-status').textContent).toContain('WiFi: not linked');

    const { ctrl: linked } = stubController({
      links: [{ id: 'midi', ins: 1, outs: 1 }, { id: 'wifi', ins: 1, outs: 1 }],
    });
    expect(q(buildSyncSection(linked, rtcStub), 'sync-status').textContent).toContain('WiFi: linked');
  });

  // v4 (midi-clock-sync REQ-an-armed-sync-section): a selected-but-unconnected mode stays the
  // *selected* segment (so the setting visibly persists) but reads as armed.
  it('marks a selected-but-inactive mode armed, keeping it selected', () => {
    const { ctrl } = stubController({ mode: 'slave', activeMode: 'off' });
    const el = buildSyncSection(ctrl, rtcStub);
    const slave = q(el, 'sync-mode-slave');
    expect(slave.classList.contains('active')).toBe(true);
    expect(slave.classList.contains('armed')).toBe(true);
    expect(slave.title).toContain('Remembered');
  });

  it('does not mark an active role armed', () => {
    const { ctrl } = stubController({
      mode: 'slave', activeMode: 'slave', links: [{ id: 'midi', ins: 1, outs: 0 }],
    });
    const el = buildSyncSection(ctrl, rtcStub);
    expect(q(el, 'sync-mode-slave').classList.contains('armed')).toBe(false);
    expect(q(el, 'sync-status').textContent).not.toContain('armed');
  });

  it('spells out why an armed mode is inert', () => {
    const noLink = stubController({ mode: 'slave', activeMode: 'off', links: [{ id: 'midi', ins: 0, outs: 0 }] });
    expect(q(buildSyncSection(noLink.ctrl, rtcStub), 'sync-status').textContent)
      .toContain('Slave armed — no link');

    // Ports present but nothing arriving — the lingering-virtual-cable case.
    const noClock = stubController({ mode: 'slave', activeMode: 'off', links: [{ id: 'midi', ins: 1, outs: 1 }] });
    expect(q(buildSyncSection(noClock.ctrl, rtcStub), 'sync-status').textContent)
      .toContain('Slave armed — no clock');

    const master = stubController({ mode: 'master', activeMode: 'off', links: [{ id: 'midi', ins: 1, outs: 0 }] });
    expect(q(buildSyncSection(master.ctrl, rtcStub), 'sync-status').textContent)
      .toContain('Master armed — nothing connected');
  });

  it('re-renders on status pushes: ports, followed BPM, stall', () => {
    const { ctrl, push } = stubController();
    const el = buildSyncSection(ctrl, rtcStub);
    const base: SyncStatus = {
      mode: 'slave', activeMode: 'slave', links: [{ id: 'midi', ins: 2, outs: 1 }], playing: true,
      followedBpm: 120.44, stalled: false,
    };
    push(base);
    expect(q(el, 'sync-status').textContent).toContain('2 in');
    expect(q(el, 'sync-status').textContent).toContain('following 120.4 BPM');
    push({ ...base, stalled: true });
    expect(q(el, 'sync-status').textContent).toContain('stalled (free-running)');
    // A status push also repaints the mode (e.g. restored from persistence).
    expect(q(el, 'sync-mode-slave').classList.contains('active')).toBe(true);
  });
});
