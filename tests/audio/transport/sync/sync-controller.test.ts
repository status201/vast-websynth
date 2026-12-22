// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Clock } from '../../../../src/audio/transport/clock';
import { TimeoutTimer } from '../../../../src/audio/transport/tick-timer';
import { SyncController } from '../../../../src/audio/transport/sync/sync-controller';
import * as roles from '../../../../src/audio/transport/sync/sync-roles';
import type { SyncMessage, SyncTransport } from '../../../../src/audio/transport/sync/sync-types';
import { installLocalStorageMock } from '../../../storage-mock';

class FakeTransport implements SyncTransport {
  sent: Array<{ msg: SyncMessage; atMs: number | undefined }> = [];
  private ins = 1;
  private outs = 1;
  private readonly cbs = new Set<(msg: SyncMessage, at: number) => void>();
  private readonly portCbs = new Set<() => void>();
  send(msg: SyncMessage, atMs?: number): void { this.sent.push({ msg, atMs }); }
  onMessage(cb: (msg: SyncMessage, at: number) => void): () => void {
    this.cbs.add(cb);
    return () => { this.cbs.delete(cb); };
  }
  emit(msg: SyncMessage, at = 0): void { for (const cb of this.cbs) cb(msg, at); }
  ports() { return { ins: this.ins, outs: this.outs }; }
  onPortsChange(cb: () => void): () => void {
    this.portCbs.add(cb);
    return () => { this.portCbs.delete(cb); };
  }
  /** Simulate a port-count change (e.g. a link opening) + fire the listeners. */
  setPorts(ins: number, outs: number): void {
    this.ins = ins;
    this.outs = outs;
    for (const cb of this.portCbs) cb();
  }
}

function setup(persist = false, lazyRoles = false, meter?: () => { beats: number; unit: number }) {
  vi.useFakeTimers();
  const ctx = { currentTime: 0 } as unknown as AudioContext;
  const clock = new Clock(ctx, { timer: new TimeoutTimer() });
  clock.setBpm(120);
  // v4: the link-liveness watchdog reads an injected clock (REQ-link-liveness-beats-port-presence) so tests
  // can age a link deterministically; `knobBpm` doubles as the bus so the
  // tempo handoff (REQ-tempo-handoff-on-release) is observable.
  let nowMs = 0;
  const knobBpm = { value: 120 };
  const followed: Array<number | null> = [];
  const ctrl = new SyncController(clock, {
    toPerfMs: (t) => t * 1000,
    toAudioTime: (ms) => ms / 1000,
    localBpm: () => knobBpm.value,
    setLocalBpm: (b) => { knobBpm.value = b; },
    followTempo: (b) => { followed.push(b); },
    persist,
    nowMs: () => nowMs,
    watchdogTimer: new TimeoutTimer(),
    // Injected, so roles run synchronously; `lazyRoles` exercises the real import
    // (midi-clock-sync.md REQ-the-sync-roles-load-with-the-mode).
    ...(lazyRoles ? {} : { roles }),
    ...(meter ? { meter } : {}),
  });
  const transport = new FakeTransport();
  /** Advance the injected wall clock *and* let the watchdog fire. */
  const advance = (ms: number): void => { nowMs += ms; vi.advanceTimersByTime(ms); };
  return { clock, ctrl, transport, knobBpm, followed, advance, ctx: ctx as unknown as { currentTime: number } };
}

let store: Map<string, string>;

beforeEach(() => {
  store = installLocalStorageMock();
});

afterEach(() => {
  vi.useRealTimers();
});

/** One bar of 16ths — the unit a playhead jump moves in. */
const SEQ_LENGTH_BARS = 16;

const clockBpm = (clock: Clock): number => 15 / clock.sixteenthDuration();
const intervalMs = (bpm: number): number => 60000 / (bpm * 24);

describe('SyncController', () => {
  it('mode off ignores incoming messages (the gate)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    transport.emit({ type: 'start' });
    expect(clock.playing).toBe(false);
    expect(ctrl.mode).toBe('off');
  });

  it('mode master ignores incoming messages (no feedback loops)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('master');
    transport.emit({ type: 'start' });
    expect(clock.playing).toBe(false);
  });

  it('mode slave follows incoming start/stop', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    // v8: a join sounds on its first pulse (REQ-a-join-is-timed-by-its-first-pulse).
    transport.emit({ type: 'pulse' });
    expect(clock.playing).toBe(true);
    transport.emit({ type: 'stop' });
    expect(clock.playing).toBe(false);
  });

  it('mode master broadcasts local transport + pulses + tempo through the wire', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('master');
    clock.start();
    clock.stop();
    const types = transport.sent.map((s) => s.msg.type);
    expect(types).toContain('start');
    expect(types).toContain('pulse');
    expect(types).toContain('tempo'); // v2: explicit tempo emission
    expect(types[types.length - 1]).toBe('stop');
    // 'start' precedes the first 'pulse' (slaves realign then follow).
    expect(types.indexOf('start')).toBeLessThan(types.indexOf('pulse'));
  });

  it('broadcasts to every added transport (MIDI + WiFi coexist)', () => {
    const { clock, ctrl, transport } = setup();
    const wifi = new FakeTransport();
    ctrl.addTransport('midi', transport);
    ctrl.addTransport('wifi', wifi);
    ctrl.setMode('master');
    clock.start();
    clock.stop();
    expect(transport.sent.some((s) => s.msg.type === 'start')).toBe(true);
    expect(wifi.sent.some((s) => s.msg.type === 'start')).toBe(true);
  });

  it('accepts incoming from any transport while slaved', () => {
    const { clock, ctrl, transport } = setup();
    const wifi = new FakeTransport();
    ctrl.addTransport('midi', transport);
    ctrl.addTransport('wifi', wifi);
    ctrl.setMode('slave');
    wifi.emit({ type: 'start' });
    wifi.emit({ type: 'pulse' }); // v8: the join's first pulse
    expect(clock.playing).toBe(true);
  });

  it('a link opening mid-play announces to that transport only (no MIDI restart)', () => {
    const { clock, ctrl, transport } = setup();
    const wifi = new FakeTransport();
    wifi.setPorts(0, 0); // starts unlinked
    ctrl.addTransport('midi', transport);
    ctrl.addTransport('wifi', wifi);
    ctrl.setMode('master');
    clock.start();
    transport.sent = []; // ignore the start burst
    wifi.sent = [];
    // The WiFi link comes up mid-play.
    wifi.setPorts(1, 1);
    const wifiTypes = wifi.sent.map((s) => s.msg.type);
    expect(wifiTypes).toEqual(['tempo', 'songposition', 'continue']); // targeted join
    expect(transport.sent.length).toBe(0); // the locked MIDI slave hears nothing new
    clock.stop();
  });

  it('a same-id addTransport replaces and unsubscribes the old wire', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    const replacement = new FakeTransport();
    ctrl.addTransport('midi', replacement);
    ctrl.setMode('master');
    clock.start();
    clock.stop();
    expect(replacement.sent.some((s) => s.msg.type === 'start')).toBe(true);
    expect(transport.sent.length).toBe(0); // the old wire is dead
  });

  it('leaving slave mode restores the knob tempo', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    const dt = intervalMs(140);
    for (let i = 0; i < 96; i++) transport.emit({ type: 'pulse' }, i * dt); // settle + 2 beats
    expect(Math.abs(clockBpm(clock) - 140)).toBeLessThan(0.5);
    ctrl.setMode('off');
    expect(clockBpm(clock)).toBeCloseTo(120, 6);
  });

  it('is inert but switchable before a transport is added (REQ-no-web-midi-degrades-gracefully)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.setMode('master');
    expect(ctrl.status.links).toEqual([]);
    expect(() => clock.start()).not.toThrow(); // sends go nowhere, no crash
    clock.stop();
    ctrl.addTransport('midi', transport); // late add re-arms the same role
    expect(ctrl.status.links).toEqual([{ id: 'midi', ins: 1, outs: 1 }]);
    clock.start();
    expect(transport.sent.some((s) => s.msg.type === 'start')).toBe(true);
  });

  it('persists the mode under websynth.midisync and restores it', () => {
    const { ctrl } = setup(true);
    ctrl.setMode('slave');
    expect(store.get('websynth.midisync')).toBe('slave');
    const { ctrl: reborn } = setup(true); // fresh controller, same storage
    expect(reborn.mode).toBe('slave');
  });

  // ---- v4: a disconnected link must release the transport (REQ-selected-mode-versus-active-role..22) ----

  // tempo-lock.md REQ-a-lock-follows-the-running-tempo (regression #255)
  it('reports the tempo it follows, and gives it back when the role ends', () => {
    const { ctrl, transport, followed, knobBpm } = setup();
    ctrl.addTransport('wifi', transport);
    ctrl.setMode('slave');
    expect(followed.at(-1)).toBeNull(); // armed, nothing followed yet
    transport.emit({ type: 'tempo', bpm: 60 });
    expect(followed.at(-1)).toBeCloseTo(60, 6);
    expect(knobBpm.value).toBe(120);
    ctrl.setMode('off');
    expect(followed.at(-1)).toBeNull();
  });

  it('a slave with a link but no traffic is armed, not active', () => {
    const { ctrl, transport } = setup();
    ctrl.addTransport('midi', transport); // 1 in / 1 out, but nothing sending
    ctrl.setMode('slave');
    expect(ctrl.mode).toBe('slave');       // the selection is remembered
    expect(ctrl.activeMode).toBe('off');   // ...but inert
    expect(ctrl.status.activeMode).toBe('off');
  });

  it('an incoming message arms the role before it is handled', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    expect(ctrl.activeMode).toBe('off');
    transport.emit({ type: 'start' });
    expect(ctrl.activeMode).toBe('slave'); // activated by the message...
    transport.emit({ type: 'pulse' });     // (v8: a join sounds on its first pulse)
    expect(clock.playing).toBe(true);      // ...and that same message still landed
  });

  it('losing the wire releases the role and hands the tempo back (the reported bug)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    const dt = intervalMs(140);
    for (let i = 0; i < 96; i++) transport.emit({ type: 'pulse' }, i * dt);
    transport.emit({ type: 'stop' });
    expect(ctrl.activeMode).toBe('slave');

    transport.setPorts(0, 0); // cable pulled / DataChannel torn down
    expect(ctrl.mode).toBe('slave');      // still selected...
    expect(ctrl.activeMode).toBe('off');  // ...no longer in charge
    expect(clockBpm(clock)).toBeCloseTo(120, 6); // the knob owns the tempo again
    expect(clock.playing).toBe(false);
  });

  it('clock silence releases only once stopped (REQ-a-stalled-pulse-stream-is-tolerated stall tolerance held)', () => {
    const { clock, ctrl, transport, advance } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    transport.emit({ type: 'pulse' }); // the join's first pulse — then ports linger (loopMIDI), traffic stops
    expect(clock.playing).toBe(true);

    advance(4000); // past LINK_IDLE_MS, but mid-performance
    expect(ctrl.activeMode).toBe('slave');

    clock.stop(); // the stop edge re-derives the role — nothing has arrived since
    expect(ctrl.activeMode).toBe('off');
  });

  it('re-arms by itself when the clock comes back', () => {
    const { ctrl, transport, advance } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'pulse' }, 0);
    expect(ctrl.activeMode).toBe('slave');
    advance(4000); // silence while stopped -> the watchdog releases it
    expect(ctrl.activeMode).toBe('off');
    transport.emit({ type: 'pulse' }, 0); // the master is back
    expect(ctrl.activeMode).toBe('slave');
  });

  it('an automatic release while playing adopts the followed tempo (no jump)', () => {
    const { clock, ctrl, transport, knobBpm } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    const dt = intervalMs(140);
    for (let i = 0; i < 96; i++) transport.emit({ type: 'pulse' }, i * dt);
    expect(Math.abs(clockBpm(clock) - 140)).toBeLessThan(0.5);

    transport.setPorts(0, 0); // link lost mid-performance
    expect(ctrl.activeMode).toBe('off');
    expect(Math.abs(knobBpm.value - 140)).toBeLessThan(0.5);   // knob tells the truth
    expect(Math.abs(clockBpm(clock) - 140)).toBeLessThan(0.5); // and nothing lurched
  });

  it('an explicit Off still snaps back to the knob tempo (REQ-slave-follows-tempo-from-pulses, not the handoff)', () => {
    const { clock, ctrl, transport, knobBpm } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'start' });
    const dt = intervalMs(140);
    for (let i = 0; i < 96; i++) transport.emit({ type: 'pulse' }, i * dt);

    ctrl.setMode('off'); // deliberate exit, while playing
    expect(knobBpm.value).toBe(120);              // never adopted
    expect(clockBpm(clock)).toBeCloseTo(120, 6);
  });

  it('a master with no outputs is armed; a link opening announces exactly once', () => {
    const { clock, ctrl, transport } = setup();
    transport.setPorts(0, 0);
    ctrl.addTransport('midi', transport);
    ctrl.setMode('master');
    expect(ctrl.activeMode).toBe('off');
    clock.start();
    expect(transport.sent.length).toBe(0); // armed: no idle clock, no broadcasts

    transport.setPorts(1, 1); // an output appears mid-play
    expect(ctrl.activeMode).toBe('master');
    // The activating enable() already announced — the targeted per-transport
    // join must not fire on top of it.
    expect(transport.sent.map((s) => s.msg.type)).toEqual(['tempo', 'songposition', 'continue']);
    clock.stop();
  });

  // midi-clock-sync.md REQ-a-midi-master-announces-its-seek — a slave counts pulses from its own start, so an
  // unannounced local jump leaves it permanently behind.
  it('announcePosition tells peers where the playhead went (v5)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('master');
    clock.start();
    transport.sent.length = 0;

    // v7: the seek alone is enough — the controller hears clock.onSeek.
    clock.seek(SEQ_LENGTH_BARS * 2);

    const types = transport.sent.map((s) => s.msg.type);
    expect(types.filter((t) => t === 'songposition')).toHaveLength(1); // once, not twice
    expect(types).toContain('continue');
    // `start` would realign every slave to bar 0 — the one thing a mid-song
    // jump must never do (REQ-slave-restarts-from-zero-on-start).
    expect(types).not.toContain('start');
    const spp = transport.sent.find((s) => s.msg.type === 'songposition');
    expect(spp && 'beat' in spp.msg ? spp.msg.beat : -1).toBe(clock.step);
    clock.stop();
  });

  // transport-loop.md REQ-a-sync-master-announces-every-wrap — a loop wrap is a jump no click started, routed
  // inside the clock's drain (transport.md REQ-a-step-router-can-redirect-the-next-step). Slaves must hear it, or they
  // fall one loop behind per pass.
  it('a routed loop wrap announces the new position too (v7)', () => {
    const { clock, ctrl, transport, ctx } = setup();
    ctrl.addTransport('midi', transport);
    ctrl.setMode('master');
    clock.setStepRouter((next) => (next === 4 ? 0 : next));
    clock.start(); // emits step 0 (and maybe 1) synchronously
    transport.sent.length = 0;

    for (let i = 0; i < 6; i++) { ctx.currentTime += 0.125; vi.advanceTimersByTime(25); }

    const spp = transport.sent.filter((s) => s.msg.type === 'songposition');
    expect(spp.length).toBeGreaterThanOrEqual(1);
    expect(spp[0] && 'beat' in spp[0].msg ? spp[0].msg.beat : -1).toBe(0);
    expect(transport.sent.map((s) => s.msg.type)).not.toContain('start');
    clock.stop();
  });

  it('announcePosition is a no-op in any role but a running master (v5)', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    clock.start();
    transport.sent.length = 0;

    ctrl.announcePosition();          // mode 'off'
    expect(transport.sent).toEqual([]);

    ctrl.setMode('slave');
    transport.sent.length = 0;
    ctrl.announcePosition();
    expect(transport.sent).toEqual([]);
    clock.stop();
  });

  it('emits status on mode changes and transport edges', () => {
    const { clock, ctrl, transport } = setup();
    ctrl.addTransport('midi', transport);
    const seen: string[] = [];
    ctrl.onStatus((s) => seen.push(`${s.mode}:${s.playing ? 'play' : 'stop'}`));
    ctrl.setMode('master');
    clock.start();
    clock.stop();
    expect(seen).toContain('master:play');
    expect(seen[seen.length - 1]).toBe('master:stop');
  });
});

// meter.md REQ-meter-travels-on-the-wifi-wire (regression #254): a role that came up
// with the link, stopped, announced its tempo and never its meter.
describe('SyncController - a peer has the meter before the first Play', () => {
  it.each(['mode first', 'link first'])('%s', (order) => {
    const { clock, ctrl, transport } = setup(false, false, () => ({ beats: 7, unit: 1 }));
    transport.setPorts(0, 0);
    ctrl.addTransport('wifi', transport);
    if (order === 'mode first') ctrl.setMode('master');
    transport.setPorts(1, 1);
    if (order === 'link first') ctrl.setMode('master');
    clock.start();
    const types = transport.sent.map((s) => s.msg.type);
    expect(types.filter((t) => t === 'meter')).toHaveLength(1);
    expect(types.indexOf('meter')).toBeLessThan(types.indexOf('start'));
    ctrl.setMode('off');
  });
});

describe('the roles load with the mode (midi-clock-sync.md REQ-the-sync-roles-load-with-the-mode)', () => {
  /** Let the dynamic import and its continuation run under fake timers. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await vi.dynamicImportSettled();
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  it('a selected master is armed but inert until its code lands, then runs', async () => {
    const { ctrl, transport } = setup(false, true);
    ctrl.addTransport('midi', transport);
    const seen: string[] = [];
    ctrl.onStatus((st) => seen.push(st.activeMode));
    ctrl.setMode('master');
    expect(ctrl.mode).toBe('master');
    expect(ctrl.activeMode).toBe('off');
    await settle();
    expect(ctrl.activeMode).toBe('master');
    expect(seen.at(-1)).toBe('master');
  });

  it('a message that arrives first still arms the slave once the code lands', async () => {
    const { clock, ctrl, transport } = setup(false, true);
    ctrl.addTransport('midi', transport);
    ctrl.setMode('slave');
    transport.emit({ type: 'stop' }); // refreshes liveness; there is no slave yet to handle it
    expect(ctrl.activeMode).toBe('off');
    await settle();
    expect(ctrl.activeMode).toBe('slave');
    transport.emit({ type: 'start' });
    transport.emit({ type: 'pulse' }); // a join sounds on its first pulse
    expect(clock.playing).toBe(true);
  });

  it('mode off loads nothing', async () => {
    const { ctrl, transport } = setup(false, true);
    ctrl.addTransport('midi', transport);
    await settle();
    expect((ctrl as unknown as { roles: unknown }).roles).toBeNull();
  });
});
