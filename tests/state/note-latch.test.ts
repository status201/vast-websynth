import { describe, it, expect } from 'vitest';
import { ParamBus } from '../../src/state/params';
import { PEER_NOTE_SOURCE } from '../../src/state/note-source';

/** note-latch.md — Latch at the bus: what the listeners are, and are not, told. */
function rig() {
  const bus = new ParamBus();
  const seen: string[] = [];
  bus.onNote((on, note, _v, source) => seen.push(`${on ? 'on' : 'off'} ${note} ${source}`));
  bus.onNoteBatch((open) => seen.push(open ? '[' : ']'));
  const lit: string[] = [];
  bus.onLatchedNote((latched, note, source) => lit.push(`${latched ? '+' : '-'}${note} ${source}`));
  return { bus, lit, take: () => seen.splice(0) };
}

describe('Latch off (REQ-latch-holds-back-note-offs, edge)', () => {
  it('passes every event exactly as it was sent, and opens no batch', () => {
    const { bus, lit, take } = rig();
    bus.noteOn(60, 0.8, 'keys');
    bus.noteOn(60, 0.8, 'pointer:1');
    bus.noteOn(64, 0.8, 'midi');
    bus.noteOn(64, 0.8, 'midi'); // a MIDI retrigger
    bus.noteOff(60, 'keys');
    bus.noteOff(64, 'midi');
    bus.noteOff(64, 'midi'); // a stray one
    bus.noteOff(60, 'pointer:1');
    bus.noteOff(72);
    expect(take()).toEqual([
      'on 60 keys', 'on 60 pointer:1', 'on 64 midi', 'on 64 midi',
      'off 60 keys', 'off 64 midi', 'off 64 midi', 'off 60 pointer:1', 'off 72 default',
    ]);
    expect(lit).toEqual([]);
  });
});

describe('Latch on', () => {
  it('holds back the note-offs of a chord', () => {
    const { bus, lit, take } = rig();
    bus.setLatch(true);
    for (const n of [60, 64, 67]) bus.noteOn(n);
    for (const n of [60, 64, 67]) bus.noteOff(n);
    expect(take()).toEqual(['on 60 default', 'on 64 default', 'on 67 default']);
    expect(lit).toEqual(['+60 default', '+64 default', '+67 default']);
    bus.noteOff(60); // a stray repeat ends nothing
    expect(take()).toEqual([]);
    expect(lit).toHaveLength(3);
  });

  it('catches keys already down when it comes on', () => {
    const { bus, take } = rig();
    bus.noteOn(60);
    bus.noteOn(64);
    bus.setLatch(true);
    bus.noteOff(60);
    bus.noteOff(64);
    expect(take()).toEqual(['on 60 default', 'on 64 default']);
  });

  it('a new chord lets go of the old one first; a key added to it does not', () => {
    const { bus, lit, take } = rig();
    bus.setLatch(true);
    for (const n of [60, 64]) bus.noteOn(n);
    for (const n of [60, 64]) bus.noteOff(n);
    take(); lit.length = 0;
    bus.noteOn(65);
    bus.noteOn(69);
    expect(take()).toEqual(['[', 'off 60 default', 'off 64 default', 'on 65 default', ']', 'on 69 default']);
    expect(lit).toEqual(['-60 default', '-64 default']);
  });

  it('the same key again is let go and struck', () => {
    const { bus, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60); bus.noteOff(60);
    take();
    bus.noteOn(60);
    expect(take()).toEqual(['[', 'off 60 default', 'on 60 default', ']']);
    bus.noteOff(60);
    expect(take()).toEqual([]);
  });

  it('a second source joining while a finger is down adds to the chord', () => {
    const { bus, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60, 0.8, 'pointer:1');
    bus.noteOn(60, 0.8, 'keys');
    bus.noteOff(60, 'pointer:1');
    bus.noteOff(60, 'keys');
    take();
    bus.setLatch(false);
    expect(take()).toEqual(['[', 'off 60 pointer:1', 'off 60 keys', ']']);
  });

  it('a latched key pressed again while another is down is live (REQ-a-latched-key-pressed-again-is-live)', () => {
    const { bus, lit, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60); bus.noteOn(64);
    bus.noteOff(60);
    take(); lit.length = 0;
    bus.noteOn(60);
    expect(take()).toEqual(['on 60 default']);
    expect(lit).toEqual(['-60 default']);
    bus.noteOff(60);
    expect(take()).toEqual([]);
    expect(lit).toEqual(['-60 default', '+60 default']);
  });

  it('off lets go of what no finger holds (REQ-latch-off-lets-go)', () => {
    const { bus, take } = rig();
    const states: boolean[] = [];
    bus.onLatch((on) => states.push(on));
    bus.setLatch(true);
    bus.setLatch(true);
    bus.noteOn(60); bus.noteOn(64);
    bus.noteOff(60);
    take();
    bus.setLatch(false);
    expect(take()).toEqual(['[', 'off 60 default', ']']);
    bus.noteOff(64);
    expect(take()).toEqual(['off 64 default']);
    expect(states).toEqual([false, true, false]);
  });

  it('dropHeldNotes latches none of the keys still down (REQ-silenced-notes-are-not-latched)', () => {
    const { bus, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60); bus.noteOn(64);
    bus.noteOff(60);
    take();
    bus.dropHeldNotes();
    expect(take()).toEqual(['[', 'off 60 default', ']']);
    bus.noteOff(64);
    expect(take()).toEqual(['off 64 default']);
    expect(bus.latchOn).toBe(true);
  });

  it('releases one source and leaves the others', () => {
    const { bus, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60, 0.8, 'midi'); bus.noteOn(64, 0.8, 'keys');
    bus.noteOff(60, 'midi'); bus.noteOff(64, 'keys');
    take();
    bus.releaseLatched('midi');
    expect(take()).toEqual(['[', 'off 60 midi', ']']);
    expect(bus.isLatched(64, 'keys')).toBe(true);
  });

  it('a peer\'s notes pass, count for nothing and replace nothing (REQ-a-peers-notes-are-not-latched)', () => {
    const { bus, take } = rig();
    bus.setLatch(true);
    bus.noteOn(60); bus.noteOff(60);
    take();
    bus.noteOn(64, 0.8, PEER_NOTE_SOURCE);
    bus.noteOff(64, PEER_NOTE_SOURCE);
    expect(take()).toEqual(['on 64 peer', 'off 64 peer']);
    bus.noteOn(64, 0.8, PEER_NOTE_SOURCE);
    take();
    bus.noteOn(67); // no local key is down, so C is replaced
    expect(take()).toEqual(['[', 'off 60 default', 'on 67 default', ']']);
  });
});
