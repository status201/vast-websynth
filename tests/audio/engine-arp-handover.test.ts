import { describe, it, expect, vi } from 'vitest';
import { Engine } from '../../src/audio/engine';
import { Arpeggiator } from '../../src/audio/transport/arpeggiator';
import { ScaleQuantizer } from '../../src/audio/transport/scale-quantizer';
import { ParamBus } from '../../src/state/params';
import { CHORD_LABELS, SCALE_LABELS } from '../../src/utils/music';
import { TestClock } from './transport/test-clock';

/**
 * arpeggiator.md REQ-a-held-chord-changes-hands: switching the arp while keys are
 * held hands them between the passthrough and the arp instead of dropping them.
 *
 * A real `Engine` needs an AudioContext and an async `init()`, none of which the
 * note paths touch. So, as in `engine-scale.test.ts`, the production methods run
 * on a structural stub: `handleNote`, `setArpEnabled` and `panic` from
 * `Engine.prototype`, with a real `Arpeggiator` and bus, wired the way the engine
 * wires them (the arp listens first, then the passthrough).
 */
function rig(scale = new ScaleQuantizer()) {
  const bus = new ParamBus();
  const clock = new TestClock();
  const playNote = vi.fn();
  const releaseNote = vi.fn();
  // The passthrough's key path (voicing.md REQ-mono-keys-fall-back-by-priority) lands on the
  // same two spies, as Polyphony's poly branch does; `releaseKeys` also records each batch.
  const releaseKeys = vi.fn((ns: readonly number[]) => { for (const n of ns) releaseNote(n); });
  const arpOut = { playNote: vi.fn(), releaseNote: vi.fn() };
  const arp = new Arpeggiator(arpOut, bus, clock, scale);
  const stub = {
    bus,
    scale,
    arp,
    clock,
    polyphony: { killAll: vi.fn() },
    heldIn: new Map<number, unknown>(),
    get arpPassthroughSuppressed() { return arp.passthroughSuppressed; },
    playNote,
    releaseNote,
    pressKey: playNote,
    releaseKeys,
    handleNote: Engine.prototype.handleNote,
    flushLetGo: Engine.prototype['flushLetGo'],
    setArpEnabled: Engine.prototype.setArpEnabled,
    panic: Engine.prototype.panic,
  } as unknown as Engine;
  bus.onNote((on, n, v, src) => stub.handleNote(on, n, v, src));
  return { bus, clock, arp, arpOut, playNote, releaseNote, releaseKeys, engine: stub };
}

/** [note, velocity] of each call, in order. */
function calls(fn: ReturnType<typeof vi.fn>): [number, number][] {
  return fn.mock.calls.map((c) => [c[0] as number, c[1] as number]);
}
function notes(fn: ReturnType<typeof vi.fn>): number[] {
  return fn.mock.calls.map((c) => c[0] as number);
}

describe('switching the arp off mid-hold (REQ-a-held-chord-changes-hands, regression)', () => {
  it('sounds the held chord through the passthrough at its press velocities', () => {
    const r = rig();
    r.engine.setArpEnabled(true);
    r.bus.noteOn(60, 0.5);
    r.bus.noteOn(64, 0.6);
    r.bus.noteOn(67, 0.7);
    expect(r.playNote).not.toHaveBeenCalled();   // the arp owns them

    r.engine.setArpEnabled(false);
    expect(calls(r.playNote)).toEqual([[60, 0.5], [64, 0.6], [67, 0.7]]);
    expect(r.clock.playing).toBe(false);          // the transport it auto-started stops

    r.bus.noteOff(64);
    expect(notes(r.releaseNote)).toEqual([64]);
  });

  it('carries both holds of a key two sources hold', () => {
    const r = rig();
    r.engine.setArpEnabled(true);
    r.bus.noteOn(60, 0.8, 'pointer:1');
    r.bus.noteOn(60, 0.8, 'keys');
    r.engine.setArpEnabled(false);

    r.bus.noteOff(60, 'pointer:1');
    expect(r.releaseNote).not.toHaveBeenCalled();
    r.bus.noteOff(60, 'keys');
    expect(notes(r.releaseNote)).toEqual([60]);
  });

  it('sounds a held key through chord memory and the key, as a fresh press would', () => {
    const scale = new ScaleQuantizer();
    scale.setRoot(0);
    scale.setScale(SCALE_LABELS.indexOf('major'));
    scale.setChord(CHORD_LABELS.indexOf('triad'));
    scale.setPoly(true);
    const r = rig(scale);
    r.engine.setArpEnabled(true);
    r.bus.noteOn(60);
    r.engine.setArpEnabled(false);
    expect(scale.chord(60)).toHaveLength(3);        // the triad really is engaged
    expect(notes(r.playNote)).toEqual(scale.chord(60));
    r.bus.noteOff(60);
    expect(notes(r.releaseNote)).toEqual(scale.chord(60));
  });
});

describe('switching the arp on mid-hold (REQ-a-held-chord-changes-hands, regression)', () => {
  it('releases the passthrough voices and arpeggiates the chord in press order', () => {
    const r = rig();
    r.bus.noteOn(64);
    r.bus.noteOn(60);
    expect(notes(r.playNote)).toEqual([64, 60]);

    r.arp.setPattern(4);                          // as played
    r.engine.setArpEnabled(true);
    expect(notes(r.releaseNote)).toEqual([64, 60]);
    // One batch, so a mono key stack falls back to nothing on the way out
    // (voicing.md REQ-mono-keys-fall-back-by-priority).
    expect(r.releaseKeys.mock.calls).toEqual([[[64, 60]]]);
    expect(r.clock.playing).toBe(true);
    r.clock.fireTick(0);
    r.clock.fireTick(1);
    expect(notes(r.arpOut.playNote)).toEqual([64, 60]);

    // The passthrough already let go: the key-ups release nothing more there.
    r.bus.noteOff(64);
    r.bus.noteOff(60);
    expect(notes(r.releaseNote)).toEqual([64, 60]);
  });

  it('a round trip leaves exactly one sounding copy of the chord', () => {
    const r = rig();
    r.bus.noteOn(60);
    r.engine.setArpEnabled(true);
    r.engine.setArpEnabled(false);
    expect(notes(r.playNote)).toEqual([60, 60]);  // the press, then the hand-back
    expect(notes(r.releaseNote)).toEqual([60]);   // the hand-over in between
    r.bus.noteOff(60);
    expect(notes(r.releaseNote)).toEqual([60, 60]);
  });

  it('switching to the state it is already in hands nothing over', () => {
    const r = rig();
    r.bus.noteOn(60);
    r.engine.setArpEnabled(false);
    expect(notes(r.playNote)).toEqual([60]);
    expect(r.releaseNote).not.toHaveBeenCalled();
  });
});

describe('panic and the arp (REQ-a-held-chord-changes-hands, edge)', () => {
  it('forgets the arp’s held keys, so a lost note-off cannot sound at the next switch', () => {
    const r = rig();
    r.engine.setArpEnabled(true);
    r.bus.noteOn(60);                             // its note-off never comes
    r.engine.panic();
    r.engine.setArpEnabled(false);
    expect(r.playNote).not.toHaveBeenCalled();
  });
});
