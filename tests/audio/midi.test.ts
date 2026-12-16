import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initMIDI } from '../../src/audio/midi';
import { setMidiInputChannel, resetMidiInputChannelForTests } from '../../src/state/midi-channel';
import { installLocalStorageMock } from '../storage-mock';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { MidiSyncTransport } from '../../src/audio/transport/sync/midi-sync-transport';
import { makeFakeMidiAccess, type FakeMidiAccess, type FakeMidiInput } from './fake-midi-access';
import type { Engine } from '../../src/audio/engine';
import type { SyncMessage } from '../../src/audio/transport/sync/sync-types';

/**
 * `midi.ts` — the raw-byte ingest surface (midi-input.md REQ-midi-maps-note-on-and-off/REQ-one-module-owns-the-midi-access/REQ-the-sustain-pedal-is-midi-layer,
 * midi-clock-sync.md REQ-song-position-pointer-jumps-the-slave). `handleMessage` is module-private on purpose, so
 * every case here drives it the way a device does: through `initMIDI`, which
 * assigns `onmidimessage` on each port, then feeding bytes into that handler.
 *
 * The sync transport is the real `MidiSyncTransport` captured from the engine's
 * `addTransport` call and observed through its own `onMessage`/`onPortsChange`
 * listeners — no module mocking, so the routing under test is the shipped one.
 */

interface Rig {
  bus: ParamBus;
  notes: Array<{ on: boolean; note: number; velocity: number }>;
  sync: MidiSyncTransport;
  syncMsgs: Array<{ msg: SyncMessage; at: number }>;
  portChanges: () => number;
  midi: FakeMidiAccess;
  input: FakeMidiInput;
  addTransport: ReturnType<typeof vi.fn>;
  /** Sampler slot triggers from channel 10 (midi-input.md REQ-channel-ten-plays-the-sampler). */
  pads: Array<[slot: number, velocity: number]>;
  /** Pressure sent to the engine: [note, value, rounded back to 0..127]. */
  pressed: Array<[note: number, value: number]>;
  /** The last pool pressure, in 0..127. */
  pool: () => number;
  /** Whether a matrix route reads `pressure`. */
  route(on: boolean): void;
}

/** A bus with the real catalogue, so the CC map meets the real param ranges. */
function newBus(): ParamBus {
  const bus = new ParamBus();
  registerDefaults(bus);
  return bus;
}

/** Stub `navigator.requestMIDIAccess` — jsdom has no Web MIDI at all. */
function stubRequest(impl: ((options?: { sysex?: boolean }) => Promise<MIDIAccess>) | undefined): void {
  if (impl === undefined) {
    Reflect.deleteProperty(navigator, 'requestMIDIAccess');
    return;
  }
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: impl, configurable: true, writable: true });
}

async function makeRig(ins = 1): Promise<Rig> {
  const midi = makeFakeMidiAccess(ins, 1);
  stubRequest(() => Promise.resolve(midi.access));

  const bus = newBus();
  const notes: Rig['notes'] = [];
  bus.onNote((on, note, velocity) => notes.push({ on, note, velocity }));

  const addTransport = vi.fn();
  const pads: Rig['pads'] = [];
  const pressed: Rig['pressed'] = [];
  let routed = false;
  let pool = 0;
  const engine = {
    sync: { addTransport },
    sampler: { triggerSlot: (slot: number, v: number) => pads.push([slot, v]) },
    get pressureRouted() { return routed; },
    setKeyPressure: (note: number, v: number) => pressed.push([note, Math.round(v * 127)]),
    setPoolPressure: (v: number) => { pool = Math.round(v * 127); },
  } as unknown as Engine;
  const access = await initMIDI(engine, bus);
  expect(access).toBe(midi.access);

  const sync = addTransport.mock.calls[0]![1] as MidiSyncTransport;
  const syncMsgs: Rig['syncMsgs'] = [];
  sync.onMessage((msg, at) => syncMsgs.push({ msg, at }));
  let ports = 0;
  sync.onPortsChange(() => { ports++; });

  return { bus, notes, sync, syncMsgs, portChanges: () => ports, midi, input: midi.inputs[0]!, addTransport, pads,
    pressed, pool: () => pool, route: (on) => { routed = on; } };
}

beforeEach(() => {
  installLocalStorageMock();
  resetMidiInputChannelForTests();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  stubRequest(undefined);
  vi.restoreAllMocks();
});

describe('initMIDI wiring (midi-input.md REQ-one-module-owns-the-midi-access)', () => {
  it('registers exactly one sync transport, bound to the shared access', async () => {
    const r = await makeRig(2);
    expect(r.addTransport).toHaveBeenCalledTimes(1);
    expect(r.addTransport.mock.calls[0]![0]).toBe('midi');
    expect(r.sync).toBeInstanceOf(MidiSyncTransport);
    // Bound to the same handle the caller got back, not a second request.
    expect(r.sync.ports()).toEqual({ ins: 2, outs: 1 });
  });

  it('owns onmidimessage on every port present at init', async () => {
    const r = await makeRig(2);
    for (const input of r.midi.inputs) expect(input.onmidimessage).toBeTypeOf('function');
  });

  it('wires a port that arrives later and refreshes the port counts', async () => {
    const r = await makeRig(1);
    expect(r.portChanges()).toBe(0);

    const late = r.midi.plugInput(); // fires statechange, as a real hot-plug does
    expect(late.onmidimessage).toBeTypeOf('function');
    expect(r.portChanges()).toBe(1);

    // And the newly-wired port really reaches the bus.
    late.receive([0x90, 64, 100]);
    expect(r.notes).toEqual([{ on: true, note: 64, velocity: 100 / 127 }]);
  });

  it('is a silent no-op when the browser has no Web MIDI', async () => {
    stubRequest(undefined);
    const addTransport = vi.fn();
    const engine = { sync: { addTransport } } as unknown as Engine;
    await expect(initMIDI(engine, newBus())).resolves.toBeNull();
    expect(addTransport).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalled();
  });

  it('is a logged no-op when the permission prompt is denied', async () => {
    stubRequest(() => Promise.reject(new DOMException('denied', 'SecurityError')));
    const addTransport = vi.fn();
    const engine = { sync: { addTransport } } as unknown as Engine;
    await expect(initMIDI(engine, newBus())).resolves.toBeNull();
    expect(addTransport).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('channel-voice messages', () => {
  it('note-on carries a normalized velocity; note-off releases', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0x80, 60, 0]);
    expect(r.notes).toEqual([
      { on: true, note: 60, velocity: 100 / 127 },
      { on: false, note: 60, velocity: 0 },
    ]);
  });

  it('reads the channel nibble as part of the status, so channel 16 plays too', async () => {
    const r = await makeRig();
    r.input.receive([0x9f, 72, 127]); // note-on, channel 16
    expect(r.notes).toEqual([{ on: true, note: 72, velocity: 1 }]);
  });

  // midi-input.md REQ-midi-maps-note-on-and-off — the edge every controller relies on.
  it('note-on with velocity 0 is a note-off', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 0]);
    expect(r.notes).toEqual([{ on: false, note: 60, velocity: 0 }]);
  });

  it('pitch bend reassembles the 14-bit value around a centred 8192', async () => {
    const r = await makeRig();
    r.input.receive([0xe0, 0x00, 0x40]); // centre
    expect(r.bus.get('master.pitchBend')).toBe(0);
    r.input.receive([0xe0, 0x00, 0x00]); // fully down
    expect(r.bus.get('master.pitchBend')).toBe(-1);
    r.input.receive([0xe0, 0x7f, 0x7f]); // fully up (16383 is one step shy of +1)
    expect(r.bus.get('master.pitchBend')).toBeCloseTo(1, 3);
  });
});

describe('control change map', () => {
  it('CC1 and CC7 write the mod wheel and master volume across their full range', async () => {
    const r = await makeRig();
    r.input.receive([0xb0, 1, 127]);
    r.input.receive([0xb0, 7, 0]);
    expect(r.bus.get('master.modWheel')).toBe(1);
    expect(r.bus.get('master.volume')).toBe(0);
  });

  // The two filter CCs are scaled to land exactly on each param's own range —
  // no clamping, so a controller reaches both ends. Cutoff is a MIDI NOTE
  // NUMBER (ADR-005), which is why the map is `30 + n * 100` and not a Hz sweep.
  it('CC74 sweeps filter.cutoff across its full note range', async () => {
    const r = await makeRig();
    const def = r.bus.def('filter.cutoff')!;
    r.input.receive([0xb0, 74, 0]);
    expect(r.bus.get('filter.cutoff')).toBe(def.min);
    r.input.receive([0xb0, 74, 127]);
    expect(r.bus.get('filter.cutoff')).toBe(def.max);
  });

  it('CC71 sweeps filter.resonance across its full range', async () => {
    const r = await makeRig();
    const def = r.bus.def('filter.resonance')!;
    r.input.receive([0xb0, 71, 0]);
    expect(r.bus.get('filter.resonance')).toBe(def.min);
    r.input.receive([0xb0, 71, 127]);
    expect(r.bus.get('filter.resonance')).toBeCloseTo(def.max, 10);
  });

  it('ignores a CC nothing is mapped to', async () => {
    const r = await makeRig();
    const before = r.bus.snapshot();
    r.input.receive([0xb0, 22, 127]);
    expect(r.bus.snapshot()).toEqual(before);
    expect(r.notes).toEqual([]);
  });

  // midi-input.md REQ-the-sustain-pedal-is-midi-layer — the pedal integrated *through* midi.ts, which the
  // SustainPedal unit test cannot see: the note-off never reaches the bus until
  // CC64 is released.
  it('CC64 defers a note-off until the pedal comes up, then flushes it once', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 64, 127]); // pedal down
    r.input.receive([0x80, 60, 0]);   // key released, voice keeps ringing
    expect(r.notes.filter((n) => !n.on)).toEqual([]);

    r.input.receive([0xb0, 64, 0]);   // pedal up
    expect(r.notes.filter((n) => !n.on)).toEqual([{ on: false, note: 60, velocity: 0 }]);
  });

  // midi-input.md: a velocity-0 note-on is a note-off *in disguise*, so it
  // has to take the deferral path too — the two are one branch in midi.ts, and
  // the pedal helper alone cannot show that they meet.
  it('a velocity-0 note-on obeys the pedal exactly like an 0x80 note-off', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 64, 127]); // pedal down
    r.input.receive([0x90, 60, 0]);   // note-off in disguise
    expect(r.notes.filter((n) => !n.on)).toEqual([]);

    r.input.receive([0xb0, 64, 0]);
    expect(r.notes.filter((n) => !n.on)).toEqual([{ on: false, note: 60, velocity: 0 }]);
  });

  it('reads value >= 64 as pedal down (no half-pedalling)', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 64, 63]); // still up
    r.input.receive([0x80, 60, 0]);
    expect(r.notes.filter((n) => !n.on)).toHaveLength(1);
  });
});

describe('system messages route before the channel mask', () => {
  // 0xF8 & 0xF0 === 0xF0, so a clock byte reaching the channel switch would
  // mis-dispatch. Each of these must leave the note/CC path completely untouched.
  it('a real-time clock byte goes to the sync transport only', async () => {
    const r = await makeRig();
    const before = r.bus.snapshot();
    r.input.receive([0xf8], 42);
    expect(r.syncMsgs).toEqual([{ msg: { type: 'pulse' }, at: 42 }]);
    expect(r.notes).toEqual([]);
    expect(r.bus.snapshot()).toEqual(before);
  });

  it('start / continue / stop reach the transport with their timestamps', async () => {
    const r = await makeRig();
    r.input.receive([0xfa], 1);
    r.input.receive([0xfb], 2);
    r.input.receive([0xfc], 3);
    expect(r.syncMsgs).toEqual([
      { msg: { type: 'start' }, at: 1 },
      { msg: { type: 'continue' }, at: 2 },
      { msg: { type: 'stop' }, at: 3 },
    ]);
    expect(r.notes).toEqual([]);
  });

  // midi-clock-sync.md REQ-song-position-pointer-jumps-the-slave — 0xF2 is System Common, below the 0xF8 floor, so
  // it needs its own branch ahead of the mask.
  it('a Song Position Pointer reassembles its 14-bit beat', async () => {
    const r = await makeRig();
    r.input.receive([0xf2, 44, 2], 7); // (2 << 7) | 44 === 300
    expect(r.syncMsgs).toEqual([{ msg: { type: 'songposition', beat: 300 }, at: 7 }]);
    expect(r.notes).toEqual([]);
  });

  it('ignores real-time bytes with no sync meaning (active sensing, reset)', async () => {
    const r = await makeRig();
    r.input.receive([0xfe]);
    r.input.receive([0xff]);
    expect(r.syncMsgs).toEqual([]);
    expect(r.notes).toEqual([]);
  });
});

// untrusted-input.md — a device is an ingest surface, and nothing it sends may
// throw its way out of the handler.
describe('malformed input', () => {
  it('survives an empty or truncated message', async () => {
    const r = await makeRig();
    expect(() => r.input.receive([])).not.toThrow();
    expect(() => r.input.receive([0x90])).not.toThrow();
    expect(() => r.input.receive([0xb0, 74])).not.toThrow();
    expect(() => r.input.receive([0xf2, 44])).not.toThrow();
  });
});

// midi-input.md — channel 10, the input channel, CC11 and aftertouch.
describe('channel 10 plays the sampler (REQ-channel-ten-plays-the-sampler)', () => {
  it('maps C1 upward onto slots 1..8 at the note velocity, and never the synth', async () => {
    const r = await makeRig();
    r.input.receive([0x99, 36, 100]);   // note-on, channel 10, C1
    r.input.receive([0x99, 43, 127]);   // G1 = slot 8
    expect(r.pads).toEqual([[0, 100 / 127], [7, 1]]);
    expect(r.notes).toEqual([]);
  });

  it('ignores notes outside the pads, note-offs, and every other channel-10 message', async () => {
    const r = await makeRig();
    const before = r.bus.snapshot();
    r.input.receive([0x99, 35, 100]);
    r.input.receive([0x99, 44, 100]);
    r.input.receive([0x99, 36, 0]);     // velocity-0 note-on is a note-off
    r.input.receive([0x89, 36, 0]);
    r.input.receive([0xb9, 7, 0]);      // a CC on 10 must not move the volume
    r.input.receive([0xe9, 0, 0]);      // nor a bend
    expect(r.pads).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.bus.snapshot()).toEqual(before);
  });
});

describe('the synth input channel (REQ-the-midi-input-channel-is-selectable)', () => {
  it('omni plays every channel but 10', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0x91, 62, 100]);
    expect(r.notes.map((n) => n.note)).toEqual([60, 62]);
  });

  it('a chosen channel plays alone', async () => {
    setMidiInputChannel(2);
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);   // channel 1
    r.input.receive([0x91, 62, 100]);   // channel 2
    r.input.receive([0xb0, 7, 0]);      // a channel-1 CC is filtered too
    expect(r.notes.map((n) => n.note)).toEqual([62]);
    expect(r.bus.get('master.volume')).toBe(0.8);
  });
});

// midi-input.md REQ-a-midi-note-is-released-by-whatever-ended-it (regression).
describe('a MIDI note is always released', () => {
  it('after the input channel changes with the key down', async () => {
    setMidiInputChannel(1);
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);   // channel 1, held
    setMidiInputChannel(2);
    r.input.receive([0x80, 60, 0]);     // its note-off, now "another channel's"
    expect(r.notes.map((n) => [n.on, n.note])).toEqual([[true, 60], [false, 60]]);
    r.input.receive([0x90, 62, 100]);   // a fresh channel-1 note-on is still filtered
    expect(r.notes).toHaveLength(2);
  });

  it('when its keyboard is unplugged: notes, the pedal and the bend', async () => {
    const r = await makeRig(2);
    const other = r.midi.inputs[1]!;
    other.receive([0x90, 72, 100]);     // a second keyboard, still plugged in
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 64, 127]);   // pedal down
    r.input.receive([0x90, 64, 100]);
    r.input.receive([0x80, 64, 0]);     // deferred by the pedal
    r.input.receive([0xe0, 0, 127]);    // bend up
    expect(r.bus.get('master.pitchBend')).toBeGreaterThan(0.9);

    r.midi.unplugInput(r.input.id);
    const offs = r.notes.filter((n) => !n.on).map((n) => n.note).sort();
    expect(offs).toEqual([60, 64]);
    expect(r.bus.get('master.pitchBend')).toBe(0);
    expect(offs).not.toContain(72);     // the other keyboard's note keeps sounding
  });

  it('an unplug leaves a pedal held on ANOTHER device down', async () => {
    const r = await makeRig(2);
    const pedalBox = r.midi.inputs[1]!;
    pedalBox.receive([0xb0, 64, 127]);  // the pedal, on the device that stays
    r.input.receive([0x90, 60, 100]);
    r.midi.unplugInput(r.input.id);
    expect(r.notes.filter((n) => !n.on)).toEqual([]); // 60 is still sustained
    pedalBox.receive([0xb0, 64, 0]);
    expect(r.notes.filter((n) => !n.on).map((n) => n.note)).toEqual([60]);
  });

  it('a pedal-up and a bend back to centre pass a channel change', async () => {
    setMidiInputChannel(1);
    const r = await makeRig();
    r.input.receive([0xb0, 64, 127]);   // pedal down, channel 1
    r.input.receive([0xe0, 0, 127]);    // bend up, channel 1
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0x80, 60, 0]);     // sustained
    setMidiInputChannel(2);
    r.input.receive([0xb0, 64, 0]);     // pedal up — on channel 1, now "another channel's"
    expect(r.notes.filter((n) => !n.on).map((n) => n.note)).toEqual([60]);
    r.input.receive([0xe0, 0, 64]);     // bend home (8192)
    expect(r.bus.get('master.pitchBend')).toBe(0);
    r.input.receive([0xe0, 0, 127]);    // a NEW bend on channel 1 is filtered again
    expect(r.bus.get('master.pitchBend')).toBe(0);
  });
});

describe('channel mode messages (REQ-channel-mode-messages-release-and-reset)', () => {
  const offs = (r: Rig): number[] => r.notes.filter((n) => !n.on).map((n) => n.note);

  it.each([123, 124, 125, 126, 127])('CC%i releases only its sender\'s notes', async (cc) => {
    const r = await makeRig(2);
    r.input.receive([0x90, 60, 100]);             // port 1, channel 1
    r.input.receive([0x91, 62, 100]);             // port 1, channel 2
    r.midi.inputs[1]!.receive([0x90, 64, 100]);   // port 2, channel 1
    r.input.receive([0xb0, cc, 0]);
    expect(offs(r)).toEqual([60]);
  });

  it('CC123 obeys the pedal', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 64, 127]);
    r.input.receive([0xb0, 123, 0]);
    expect(offs(r)).toEqual([]);
    r.input.receive([0xb0, 64, 0]);
    expect(offs(r)).toEqual([60]);
  });

  it('CC120 lifts the pedal and releases held and sustained notes once each', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);             // still down
    r.input.receive([0xb0, 64, 127]);
    r.input.receive([0x90, 62, 100]);
    r.input.receive([0x80, 62, 0]);               // sustained
    r.input.receive([0xb0, 120, 0]);
    expect(offs(r).sort()).toEqual([60, 62]);
    r.input.receive([0xb0, 64, 0]);
    expect(offs(r)).toHaveLength(2);
  });

  it('CC121 resets the gestures and leaves the settings and held keys', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);             // a key still down
    r.input.receive([0xb0, 64, 127]);
    r.input.receive([0x90, 62, 100]);
    r.input.receive([0x80, 62, 0]);               // sustained
    r.input.receive([0xb0, 1, 100]);
    r.input.receive([0xd0, 127]);
    r.input.receive([0xb0, 11, 40]);
    r.input.receive([0xe0, 0, 127]);
    for (const [cc, v] of [[7, 90], [71, 50], [74, 70]]) r.input.receive([0xb0, cc!, v!]);
    const settings = ['master.volume', 'filter.resonance', 'filter.cutoff'];
    const before = settings.map((id) => r.bus.get(id));

    r.input.receive([0xb0, 121, 0]);
    expect(r.bus.get('master.modWheel')).toBe(0);
    expect(r.bus.get('master.expression')).toBe(1);
    expect(r.bus.get('master.pitchBend')).toBe(0);
    expect(settings.map((id) => r.bus.get(id))).toEqual(before);
    expect(offs(r)).toEqual([62]);                // the pedal came up; the held key stays

    r.input.receive([0xb0, 1, 32]);               // the old pressure is forgotten
    expect(r.bus.get('master.modWheel')).toBeCloseTo(32 / 127, 6);
  });

  it('a dropped channel can still let go, but resets nothing it does not hold', async () => {
    setMidiInputChannel(1);
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xe0, 0, 127]);
    setMidiInputChannel(2);
    r.input.receive([0xb1, 1, 64]);               // channel 2's wheel and expression
    r.input.receive([0xb1, 11, 64]);
    r.input.receive([0xb0, 123, 0]);
    r.input.receive([0xb0, 121, 0]);
    expect(offs(r)).toEqual([60]);
    expect(r.bus.get('master.pitchBend')).toBe(0);
    expect(r.bus.get('master.modWheel')).toBeCloseTo(64 / 127, 6);
    expect(r.bus.get('master.expression')).toBeCloseTo(64 / 127, 6);
  });
});

describe('CC11 and aftertouch', () => {
  it('CC11 writes expression and leaves the volume alone (REQ-cc11-is-expression)', async () => {
    const r = await makeRig();
    r.input.receive([0xb0, 11, 64]);
    expect(r.bus.get('master.expression')).toBeCloseTo(64 / 127, 6);
    expect(r.bus.get('master.volume')).toBe(0.8);
  });

  it('pressure and the wheel share the mod wheel, the larger winning (REQ-aftertouch-joins-the-mod-wheel)', async () => {
    const r = await makeRig();
    r.input.receive([0xb0, 1, 32]);     // wheel at ~0.25
    const wheel = 32 / 127;
    expect(r.bus.get('master.modWheel')).toBeCloseTo(wheel, 6);
    r.input.receive([0xd0, 127]);       // press hard
    expect(r.bus.get('master.modWheel')).toBe(1);
    r.input.receive([0xd0, 0]);         // let go: back to the wheel
    expect(r.bus.get('master.modWheel')).toBeCloseTo(wheel, 6);
  });
});

describe('aftertouch on the wheel, with no pressure route (REQ-aftertouch-joins-the-mod-wheel)', () => {
  const wheel = (r: Rig): number => Math.round(r.bus.get('master.modWheel') * 127);

  it('polyphonic aftertouch pushes it, the hardest key winning', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0x90, 64, 100]);
    r.input.receive([0xa0, 60, 64]);
    r.input.receive([0xa0, 64, 100]);
    expect(wheel(r)).toBe(100);
    r.input.receive([0x80, 64, 0]);     // no 0xA0 back to 0 first
    expect(wheel(r)).toBe(64);
    expect(r.pressed).toEqual([]);      // unrouted: the voices are told nothing
  });

  it('ignores 0xA0 for a key that is not down', async () => {
    const r = await makeRig();
    r.input.receive([0xa0, 60, 100]);
    expect(wheel(r)).toBe(0);
  });

  it('never sticks: not after a channel change, not after an unplug, not after CC121', async () => {
    setMidiInputChannel(1);
    const r = await makeRig();
    r.input.receive([0xd0, 100]);
    expect(wheel(r)).toBe(100);
    setMidiInputChannel(2);
    r.input.receive([0xd0, 0]);
    expect(wheel(r)).toBe(0);
    r.input.receive([0xd0, 90]);        // a fresh press on channel 1 is filtered
    expect(wheel(r)).toBe(0);
    r.input.receive([0xd1, 80]);
    expect(wheel(r)).toBe(80);
    setMidiInputChannel(3);
    r.input.receive([0xb1, 121, 0]);    // the holder resets from a dropped channel
    expect(wheel(r)).toBe(0);
    r.input.receive([0xd2, 70]);
    r.midi.unplugInput(r.input.id);
    expect(wheel(r)).toBe(0);
  });
});

describe('a pressure route (REQ-a-pressure-route-takes-over-from-the-wheel, REQ-pressure-belongs-to-its-keys)', () => {
  it('leaves the wheel where the player put it', async () => {
    const r = await makeRig();
    r.route(true);
    r.bus.set('master.modWheel', 0.4);  // the strip on screen
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xd0, 127]);
    r.input.receive([0xd0, 0]);
    expect(r.pressed).toEqual([[60, 127], [60, 0]]);
    expect(r.bus.get('master.modWheel')).toBe(0.4);
  });

  it('going live mid-press takes the push off the wheel', async () => {
    const r = await makeRig();
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xb0, 1, 32]);
    r.input.receive([0xd0, 127]);
    expect(r.bus.get('master.modWheel')).toBe(1);
    r.route(true);
    r.input.receive([0xd0, 120]);
    expect(r.bus.get('master.modWheel')).toBeCloseTo(32 / 127, 6);
  });

  it('channel pressure reaches its own channel\'s keys, and one struck later', async () => {
    const r = await makeRig();
    r.route(true);
    r.input.receive([0x90, 60, 100]);   // channel 1
    r.input.receive([0x91, 64, 100]);   // channel 2
    r.input.receive([0xd1, 50]);
    expect(r.pressed).toEqual([[64, 50]]);
    r.input.receive([0x91, 67, 100]);
    expect(r.pressed).toContainEqual([67, 50]);
    expect(r.pressed.map(([n]) => n)).not.toContain(60);
  });

  it('a key reads the larger of its own pressure and its channel\'s', async () => {
    const r = await makeRig();
    r.route(true);
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xd0, 40]);
    r.input.receive([0xa0, 60, 90]);
    expect(r.pressed.at(-1)).toEqual([60, 90]);
    expect(r.pool()).toBe(90);
    r.input.receive([0xa0, 60, 10]);
    expect(r.pressed.at(-1)).toEqual([60, 40]);
  });

  it('a key let go under the pedal is no longer pressed; without it the tail keeps the value', async () => {
    const r = await makeRig();
    r.route(true);
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xa0, 60, 90]);
    r.input.receive([0xb0, 64, 127]);
    r.input.receive([0x80, 60, 0]);
    expect(r.pressed.at(-1)).toEqual([60, 0]);
    expect(r.notes.filter((n) => !n.on)).toEqual([]);
    r.input.receive([0xb0, 64, 0]);

    r.input.receive([0x90, 62, 100]);
    r.input.receive([0xa0, 62, 90]);
    r.input.receive([0x80, 62, 0]);
    expect(r.pressed.at(-1)).toEqual([62, 90]);
    expect(r.pool()).toBe(0);
  });

  it('a route that goes away does not leave the arp\'s voices pressed', async () => {
    const r = await makeRig();
    r.route(true);
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xd0, 100]);
    expect(r.pool()).toBe(100);
    r.route(false);
    r.input.receive([0xd0, 90]);
    expect(r.pool()).toBe(0);
  });

  // midi-program-change.md REQ-a-program-follows-the-midi-in-channel
  it('hands a program change on through the channel filter, never from channel 10', async () => {
    const midi = makeFakeMidiAccess(1, 0);
    stubRequest(async () => midi.access);
    const programs: number[] = [];
    await initMIDI({ sync: { addTransport: vi.fn() } } as unknown as Engine, newBus(), (n) => programs.push(n));
    const send = (channel: number, program: number) => midi.inputs[0]!.receive([0xc0 | (channel - 1), program]);
    send(1, 0);
    send(10, 5);
    expect(programs).toEqual([0]);
    setMidiInputChannel(2);
    send(1, 7);
    send(2, 127);
    expect(programs).toEqual([0, 127]);
  });
});
