// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Clock } from '../../../../src/audio/transport/clock';
import { TimeoutTimer } from '../../../../src/audio/transport/tick-timer';
import { SyncController } from '../../../../src/audio/transport/sync/sync-controller';
import * as roles from '../../../../src/audio/transport/sync/sync-roles';
import { PEER_NOTE_SOURCE } from '../../../../src/state/note-source';
import type { SyncMessage, SyncTransport } from '../../../../src/audio/transport/sync/sync-types';
import { installLocalStorageMock } from '../../../storage-mock';

/** sync-note-forwarding.md — a master's live keys reach its slaves. */

class FakeTransport implements SyncTransport {
  sent: SyncMessage[] = [];
  private ins = 1;
  private outs = 1;
  private readonly cbs = new Set<(msg: SyncMessage, at: number) => void>();
  private readonly portCbs = new Set<() => void>();
  send(msg: SyncMessage): void { this.sent.push(msg); }
  onMessage(cb: (msg: SyncMessage, at: number) => void): () => void {
    this.cbs.add(cb);
    return () => { this.cbs.delete(cb); };
  }
  emit(msg: SyncMessage): void { for (const cb of this.cbs) cb(msg, 0); }
  ports() { return { ins: this.ins, outs: this.outs }; }
  onPortsChange(cb: () => void): () => void {
    this.portCbs.add(cb);
    return () => { this.portCbs.delete(cb); };
  }
  setPorts(ins: number, outs: number): void {
    this.ins = ins;
    this.outs = outs;
    for (const cb of this.portCbs) cb();
  }
  /** Just the note traffic, as `on/off:note`. */
  notes(): string[] {
    return this.sent.flatMap((m) => (m.type === 'note' ? [`${m.on ? 'on' : 'off'}:${m.note}`] : []));
  }
}

function setup(persist = false) {
  vi.useFakeTimers();
  const ctx = { currentTime: 0 } as unknown as AudioContext;
  const clock = new Clock(ctx, { timer: new TimeoutTimer() });
  const played: string[] = [];
  const ctrl = new SyncController(clock, {
    toPerfMs: (t) => t * 1000,
    toAudioTime: (ms) => ms / 1000,
    localBpm: () => 120,
    persist,
    nowMs: () => 0,
    watchdogTimer: new TimeoutTimer(),
    roles,
    playNote: (on, note, velocity) => played.push(on ? `on:${note}@${velocity}` : `off:${note}`),
  });
  const t = new FakeTransport();
  ctrl.addTransport('wifi', t);
  return { ctrl, t, played };
}

beforeEach(() => { installLocalStorageMock(); });
afterEach(() => { vi.useRealTimers(); });

describe('a master sends its live keys (REQ-a-master-can-send-its-notes)', () => {
  it('sends a key on and off while master with Send notes on', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.setSendNotes(true);
    ctrl.forwardNote(true, 60, 0.8, 'pointer:1');
    ctrl.forwardNote(false, 60, 0, 'pointer:1');
    expect(t.notes()).toEqual(['on:60', 'off:60']);
    expect(t.sent.find((m) => m.type === 'note')).toEqual({ type: 'note', on: true, note: 60, velocity: 0.8 });
  });

  it('never sends a peer note back', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.setSendNotes(true);
    ctrl.forwardNote(true, 60, 0.8, PEER_NOTE_SOURCE);
    expect(t.notes()).toEqual([]);
  });

  it('remembers the switch across a reload, defaulting off', () => {
    expect(setup(true).ctrl.sendNotes).toBe(false);
    setup(true).ctrl.setSendNotes(true);
    expect(setup(true).ctrl.sendNotes).toBe(true);
  });
});

describe('nothing is sent when off (REQ-forwarding-costs-nothing-when-off)', () => {
  it('Send notes off sends nothing', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.forwardNote(true, 60, 0.8, 'keys');
    expect(t.notes()).toEqual([]);
  });

  it('a slave, or a master with no outputs, sends nothing', () => {
    const { ctrl, t } = setup();
    ctrl.setSendNotes(true);
    ctrl.setMode('slave');
    ctrl.forwardNote(true, 60, 0.8, 'keys');
    ctrl.setMode('master');
    t.setPorts(1, 0);
    ctrl.forwardNote(true, 62, 0.8, 'keys');
    expect(t.notes()).toEqual([]);
  });
});

describe('one note-on per held key (REQ-one-note-on-per-held-key)', () => {
  it('a key held from two sources is sent once and ended by the last', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.setSendNotes(true);
    ctrl.forwardNote(true, 60, 0.8, 'midi');
    ctrl.forwardNote(true, 60, 0.8, 'pointer:1');
    ctrl.forwardNote(false, 60, 0, 'midi');
    expect(t.notes()).toEqual(['on:60']);
    ctrl.forwardNote(false, 60, 0, 'pointer:1');
    expect(t.notes()).toEqual(['on:60', 'off:60']);
  });
});

describe('no note is left hanging (REQ-no-note-is-left-hanging)', () => {
  it('turning Send notes off ends the chord', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.setSendNotes(true);
    ctrl.forwardNote(true, 60, 0.8, 'keys');
    ctrl.forwardNote(true, 64, 0.8, 'keys');
    ctrl.setSendNotes(false);
    expect(t.notes()).toEqual(['on:60', 'on:64', 'off:60', 'off:64']);
    ctrl.forwardNote(false, 60, 0, 'keys'); // the key's own release sends nothing more
    expect(t.notes()).toHaveLength(4);
  });

  it('leaving master ends the chord', () => {
    const { ctrl, t } = setup();
    ctrl.setMode('master');
    ctrl.setSendNotes(true);
    ctrl.forwardNote(true, 60, 0.8, 'keys');
    ctrl.setMode('off');
    expect(t.notes()).toEqual(['on:60', 'off:60']);
  });
});

describe('a slave voices a peer\'s notes (REQ-a-slave-voices-a-peers-notes)', () => {
  it('plays a peer note and releases it when the link drops', () => {
    const { ctrl, t, played } = setup();
    ctrl.setMode('slave');
    t.emit({ type: 'note', on: true, note: 62, velocity: 0.5 });
    expect(ctrl.activeMode).toBe('slave'); // a note is traffic too
    expect(played).toEqual(['on:62@0.5']);
    t.setPorts(0, 0);
    expect(played).toEqual(['on:62@0.5', 'off:62']);
  });

  it('a dropped WiFi link releases its notes while MIDI keeps the slave running', () => {
    const { ctrl, t, played } = setup();
    const midi = new FakeTransport(); // a MIDI keyboard's input port
    ctrl.addTransport('midi', midi);
    ctrl.setMode('slave');
    t.emit({ type: 'note', on: true, note: 62, velocity: 0.5 });
    t.emit({ type: 'start' });
    t.emit({ type: 'pulse' });
    t.setPorts(0, 0);
    expect(ctrl.activeMode).toBe('slave');
    expect(played).toEqual(['on:62@0.5', 'off:62']);
  });

  it('a peer note-off ends only a note it started', () => {
    const { ctrl, t, played } = setup();
    ctrl.setMode('slave');
    t.emit({ type: 'note', on: false, note: 62, velocity: 0 });
    t.emit({ type: 'note', on: true, note: 62, velocity: 0.5 });
    t.emit({ type: 'note', on: false, note: 62, velocity: 0 });
    expect(played).toEqual(['on:62@0.5', 'off:62']);
  });

  it('a master or an off device ignores a peer note', () => {
    const { ctrl, t, played } = setup();
    t.emit({ type: 'note', on: true, note: 62, velocity: 0.5 });
    ctrl.setMode('master');
    t.emit({ type: 'note', on: true, note: 62, velocity: 0.5 });
    expect(played).toEqual([]);
  });
});
