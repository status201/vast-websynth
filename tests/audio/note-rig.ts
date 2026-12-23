import { vi } from 'vitest';
import { Engine } from '../../src/audio/engine';
import { Polyphony } from '../../src/audio/polyphony';
import type { Voice } from '../../src/audio/voice';
import { Arpeggiator } from '../../src/audio/transport/arpeggiator';
import { ScaleQuantizer } from '../../src/audio/transport/scale-quantizer';
import { initMIDI } from '../../src/audio/midi';
import { NOTE_PRIORITY_LABELS, ParamBus, registerDefaults, VOICING_LABELS } from '../../src/state/params';
import { makeMockAudioContext } from './mock-audio-context';
import { makeFakeMidiAccess } from './fake-midi-access';
import { TestClock } from './transport/test-clock';

/**
 * The live note path end to end: the real bus, `midi.ts`, arpeggiator and voice
 * pool, with the engine's own note methods between them on a structural stub (a
 * real `Engine` needs an async `init()`; `engine-scale.test.ts` does the same).
 * Needs jsdom, for `navigator` and `window`.
 */
export async function noteRig(mode: 'mono' | 'poly' = 'poly', priority = 'last') {
  const bus = new ParamBus();
  registerDefaults(bus);
  const clock = new TestClock();
  const scale = new ScaleQuantizer();

  /** What the voices were told, in order: `on 60`, `off 60`, `cut 60`. */
  const heard: string[] = [];
  const voices = Array.from({ length: 8 }, () => {
    let sounding = 0;
    const v = {
      state: 'idle', noteOnAt: 0, noteOffAt: 0,
      noteOn: (n: number) => { v.state = 'playing'; sounding = n; heard.push(`on ${n}`); },
      noteOff: () => { v.state = 'releasing'; heard.push(`off ${sounding}`); },
      kill: () => { if (v.state !== 'idle') heard.push(`cut ${sounding}`); v.state = 'idle'; },
      setPressure: () => {},
    };
    return v;
  });
  const polyphony = new Polyphony(makeMockAudioContext() as unknown as AudioContext, voices as unknown as Voice[]);
  polyphony.setPriority(NOTE_PRIORITY_LABELS.indexOf(priority));
  polyphony.setPoly(mode === 'poly');
  bus.set('voicing.mode', VOICING_LABELS.indexOf(mode));

  const arpOut = { playNote: vi.fn(), releaseNote: vi.fn() };
  const arp = new Arpeggiator(arpOut, bus, clock, scale);
  const pressures: [note: number, v: number][] = [];
  const own: Record<string, unknown> = {
    bus, clock, scale, arp, polyphony,
    heldIn: new Map(),
    lettingGo: null,
    sync: { addTransport: () => {} },
    sampler: { triggerSlot: () => {} },
    pressureRouted: true,
    setPoolPressure: () => {},
    setKeyPressure: (note: number, v: number) => pressures.push([note, v]),
  };
  // Everything else is the shipped method, `this` being the stub.
  const engine = Object.assign(Object.create(Engine.prototype) as object, {}) as Engine;
  for (const [k, value] of Object.entries(own)) Object.defineProperty(engine, k, { value, writable: true });
  bus.onNote((on, n, v, src) => engine.handleNote(on, n, v, src));
  bus.onNoteBatch((open) => engine.handleNoteBatch(open));

  const midi = makeFakeMidiAccess(1, 1);
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: () => Promise.resolve(midi.access), configurable: true });
  await initMIDI(engine, bus);

  return {
    bus, clock, scale, arp, arpOut, engine, polyphony, heard, pressures, midi,
    input: midi.inputs[0]!,
    /** What was heard since the last call. */
    take: () => heard.splice(0),
    sounding: () => voices.filter((v) => v.state === 'playing').length,
  };
}
