// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CHORD_LABELS, SCALE_LABELS } from '../../src/utils/music';
import { installLocalStorageMock } from '../storage-mock';
import { noteRig } from './note-rig';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Song } from '../../src/state/song';
import { PatternStore } from '../../src/state/patterns';
import { fixtureSong } from '../fixtures/song-fixture';
import { fakeArrangement } from '../fixtures/fake-arrangement';

/** note-latch.md — Latch through the whole note path: arp, engine, voices, MIDI. */
beforeEach(() => { installLocalStorageMock(); });
afterEach(() => { Reflect.deleteProperty(navigator, 'requestMIDIAccess'); vi.restoreAllMocks(); });

type Rig = Awaited<ReturnType<typeof noteRig>>;
function play(r: Rig, ...notes: number[]): void {
  for (const n of notes) r.bus.noteOn(n);
  for (const n of notes) r.bus.noteOff(n);
}
const poolOf = (r: Rig): number[] => r.arp.heldKeys().map((k) => k.note);

describe('Latch and the voices', () => {
  it('keeps a chord sounding, replaces it with the next, and lets go when off', async () => {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    play(r, 60, 64, 67);
    expect(r.take()).toEqual(['on 60', 'on 64', 'on 67']);
    r.bus.noteOn(65);
    expect(r.take()).toEqual(['off 60', 'off 64', 'off 67', 'on 65']);
    r.bus.noteOn(69);
    r.bus.noteOff(65); r.bus.noteOff(69);
    expect(r.sounding()).toBe(2);
    r.bus.setLatch(false);
    expect(r.sounding()).toBe(0);
  });

  it('does not cut a note both chords share', async () => {
    const r = await noteRig('poly');
    r.scale.setRoot(0);
    r.scale.setScale(SCALE_LABELS.indexOf('major'));
    r.scale.setPoly(true);
    r.scale.setChord(CHORD_LABELS.indexOf('triad'));
    r.bus.setLatch(true);
    play(r, 60);
    expect(r.take()).toEqual(['on 60', 'on 64', 'on 67']);
    r.bus.noteOn(64);
    expect(r.take()).toEqual(['off 60', 'off 64', 'off 67', 'on 64', 'on 67', 'on 71']);
    expect(r.sounding()).toBe(3);
  });

  it.each([['last', 60], ['low', 67], ['high', 60]])('mono %s strikes the new note once', async (priority, next) => {
    const r = await noteRig('mono', priority);
    r.bus.setLatch(true);
    play(r, 64);
    r.take();
    r.bus.noteOn(next);
    expect(r.take()).toEqual(['off 64', `on ${next}`]);
  });

  it.each(['last', 'low', 'high'])('switching off strikes nothing in mono %s', async (priority) => {
    const r = await noteRig('mono', priority);
    r.bus.setLatch(true);
    play(r, 64, 60, 67);
    r.take();
    r.bus.setLatch(false);
    const heard = r.take();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^off/);
  });

  it('a sound change keeps the chord, and no snapshot carries Latch', async () => {
    const r = await noteRig('poly');
    r.bus.subscribe('voicing.mode', (v) => r.engine.setPoly(v >= 0.5));
    const before = Object.keys(r.bus.snapshot());
    r.bus.setLatch(true);
    play(r, 60, 64);
    r.bus.restore({ 'voicing.mode': 1, 'filter.cutoff': 50 });
    expect(r.sounding()).toBe(2);
    expect(r.bus.latchOn).toBe(true);
    expect(Object.keys(r.bus.snapshot())).toEqual(before);
  });
});

describe('a song load over a latched chord (REQ-latch-is-not-a-param, regression)', () => {
  it.each([[0, 'passthrough'], [1, 'arp']])('keeps it between two MONO songs, arp.on %i (%s)', async (arpOn) => {
    const r = await noteRig('mono');
    r.bus.subscribe('voicing.mode', (v) => r.engine.setPoly(v >= 0.5));
    r.bus.subscribe('arp.on', (v) => r.engine.setArpEnabled(v >= 0.5));
    const load = (): void => Song.apply(
      { ...fixtureSong(), params: { 'voicing.mode': 0, 'arp.on': arpOn } }, r.bus, new PatternStore(), fakeArrangement());
    load();
    r.bus.setLatch(true);
    play(r, 60);
    r.take();
    const stops = vi.fn();
    r.clock.onStop(stops);
    load();
    expect(r.take()).toEqual([]);
    expect(stops).not.toHaveBeenCalled();
    expect(poolOf(r)).toEqual([60]);
    expect(r.bus.latchOn).toBe(true);
  });
});

describe('a capture (REQ-a-capture-starts-without-latched-notes, regression)', () => {
  it('cuts what was latched and leaves a held key', async () => {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    r.bus.noteOn(60); r.bus.noteOn(64); r.bus.noteOn(67);
    r.bus.noteOff(60); r.bus.noteOff(64);
    r.take();
    r.engine.silenceLatched();
    expect(r.take()).toEqual(['off 60', 'off 64', 'cut 60', 'cut 64']);
    expect(r.sounding()).toBe(1);
  });

  it('touches no voice when nothing is latched', async () => {
    const r = await noteRig('poly');
    play(r, 60);
    r.take();
    r.engine.silenceLatched();
    expect(r.take()).toEqual([]);
  });

  it('is wired to both captures', () => {
    const src = readFileSync(resolve(__dirname, '../../src/audio/engine.ts'), 'utf8');
    expect(src.match(/this\.silenceLatched\(\)/g)).toHaveLength(2);
  });
});

describe('what silences the keys lets go (REQ-silenced-notes-are-not-latched)', () => {
  it.each([
    ['Panic', (r: Rig) => r.engine.panic()],
    ['MONO | POLY', (r: Rig) => r.engine.setPoly(false)],
  ])('%s', async (_name, act) => {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    r.bus.noteOn(60); r.bus.noteOn(64);
    r.bus.noteOff(60);
    act(r);
    expect(r.sounding()).toBe(0);
    expect(r.bus.isLatched(60, 'default')).toBe(false);
    r.bus.noteOff(64);
    expect(r.bus.isLatched(64, 'default')).toBe(false);
    expect(poolOf(r)).toEqual([]);
    expect(r.bus.latchOn).toBe(true);
  });

  it('MONO | POLY leaves a chord the arp is playing', async () => {
    const r = await noteRig('poly');
    r.engine.setArpEnabled(true);
    r.bus.setLatch(true);
    play(r, 60, 64);
    r.engine.setPoly(false);
    expect(poolOf(r)).toEqual([60, 64]);
    expect(r.clock.playing).toBe(true);
  });
});

describe('Latch and the arp', () => {
  it('changes chord without stopping the transport it started, and starts the pattern afresh', async () => {
    const r = await noteRig('poly');
    const stops = vi.fn();
    r.clock.onStop(stops);
    r.engine.setArpEnabled(true);
    r.bus.setLatch(true);
    play(r, 60, 64, 67);
    r.clock.fireTick(0);
    r.clock.fireTick(0.1);
    r.arpOut.playNote.mockClear();
    play(r, 62, 65);
    expect(stops).not.toHaveBeenCalled();
    expect(poolOf(r)).toEqual([62, 65]);
    r.clock.fireTick(0.2);
    r.clock.fireTick(0.3);
    expect(r.arpOut.playNote.mock.calls.map((c) => c[0])).toEqual([62, 65]);
    r.bus.setLatch(false);
    expect(stops).toHaveBeenCalledTimes(1);
  });

  it('leaves a transport the player started running', async () => {
    const r = await noteRig('poly');
    r.clock.start();
    r.engine.setArpEnabled(true);
    r.bus.setLatch(true);
    play(r, 60);
    r.bus.setLatch(false);
    expect(r.clock.playing).toBe(true);
  });
});

describe('Latch and MIDI (REQ-midi-can-end-its-latched-notes)', () => {
  const tap = (r: Rig, n: number): void => { r.input.receive([0x90, n, 100]); r.input.receive([0x80, n, 0]); };
  async function twoLatched(): Promise<Rig> {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    r.bus.noteOn(48, 0.8, 'keys');
    tap(r, 60);
    r.bus.noteOff(48, 'keys');
    r.take();
    return r;
  }

  it('All Notes Off keeps latched notes, All Sound Off ends MIDI\'s', async () => {
    const r = await twoLatched();
    r.input.receive([0xb0, 123, 0]);
    expect(r.take()).toEqual([]);
    r.input.receive([0xb0, 120, 0]);
    expect(r.take()).toEqual(['off 60']);
    expect(r.sounding()).toBe(1);
  });

  it('an unplugged port ends MIDI\'s', async () => {
    const r = await twoLatched();
    r.midi.unplugInput(r.input.id);
    expect(r.take()).toEqual(['off 60']);
  });

  it('a latched key is sent pressure 0 and keeps sounding', async () => {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    r.input.receive([0x90, 60, 100]);
    r.input.receive([0xa0, 60, 127]);
    r.input.receive([0x80, 60, 0]);
    expect(r.pressures.at(-1)).toEqual([60, 0]);
    expect(r.sounding()).toBe(1);
  });

  it('pedalled notes stack, and the pedal coming up latches them', async () => {
    const r = await noteRig('poly');
    r.bus.setLatch(true);
    r.input.receive([0xb0, 64, 127]);
    tap(r, 60);
    tap(r, 64);
    expect(r.sounding()).toBe(2);
    r.input.receive([0xb0, 64, 0]);
    expect(r.sounding()).toBe(2);
    expect(r.bus.isLatched(60, 'midi') && r.bus.isLatched(64, 'midi')).toBe(true);
  });
});
