import { describe, it, expect, beforeEach } from 'vitest';
import { ParamBus } from '../../src/state/params';
import { HAND_IDLE_MS } from '../../src/state/param-holds';

/** param-holds.md — who is heard on an automated param, and what it returns to. */
let now = 0;
let bus: ParamBus;
let heard: number[];
let edits: number[];

beforeEach(() => {
  now = 1000;
  bus = new ParamBus(() => now);
  bus.register({ id: 'x', min: 0, max: 100, default: 1 });
  bus.register({ id: 'y', min: 0, max: 100, default: 2 });
  bus.set('x', 80);
  heard = [];
  edits = [];
  bus.subscribe('x', (v) => heard.push(v));
  bus.onChange((_id, v) => edits.push(v));
  heard.length = 0;
});

describe('who is heard (REQ-the-top-hold-is-heard)', () => {
  it('tape over pad over motion over home, whatever order they came in', () => {
    bus.hold('tape', 'x', 10);
    bus.hold('motion', 'x', 30);
    bus.hold('pad', 'x', 20);
    expect(bus.get('x')).toBe(10);
    bus.letGo('tape', 'x');
    expect(bus.get('x')).toBe(20);
    bus.letGo('pad', 'x');
    expect(bus.get('x')).toBe(30);
    bus.letGo('motion', 'x');
    expect(bus.get('x')).toBe(80);
  });

  it('a holder beneath keeps writing unheard, and is landed on where it is now', () => {
    bus.hold('motion', 'x', 30);
    bus.hold('pad', 'x', 20);
    heard.length = 0;
    bus.hold('motion', 'x', 35);
    bus.hold('motion', 'x', 40);
    expect(heard).toEqual([]);
    expect(bus.under('pad', 'x')).toBe(40);
    bus.letGo('pad', 'x');
    expect(bus.get('x')).toBe(40);
  });

  it('letting go of a hold that is not there changes nothing', () => {
    bus.letGo('pad', 'x');
    bus.hold('motion', 'x', 30);
    bus.letGo('pad', 'x');
    expect(bus.get('x')).toBe(30);
  });

  it('a hold is clamped, and a NaN or an unknown id is refused', () => {
    bus.hold('pad', 'x', 500);
    expect(bus.get('x')).toBe(100);
    bus.hold('pad', 'x', NaN);
    expect(bus.get('x')).toBe(100);
    bus.hold('pad', 'ghost', 5);
    expect(bus.snapshot()).toEqual({ x: 80, y: 2 });
  });
});

describe('one home (REQ-a-held-param-has-one-home, REQ-a-capture-stores-the-home)', () => {
  it('a second holder never takes the first one\'s value for the authored one', () => {
    bus.hold('motion', 'x', 30);
    bus.hold('pad', 'x', 20);
    bus.letGo('motion', 'x'); // Stop, with the pad still parked
    expect(bus.get('x')).toBe(20);
    bus.letGo('pad', 'x');
    expect(bus.get('x')).toBe(80);
  });

  it('snapshot() reports the home of held params only; get() stays live', () => {
    bus.hold('motion', 'x', 30);
    expect(bus.snapshot()).toEqual({ x: 80, y: 2 });
    expect(bus.home('x')).toBe(80);
    expect(bus.get('x')).toBe(30);
    bus.letGo('motion', 'x');
    bus.set('x', 40);
    expect(bus.snapshot()).toEqual({ x: 40, y: 2 });
    expect(bus.home('x')).toBe(40);
  });

  it('holding is not editing (REQ-a-hold-is-not-an-edit)', () => {
    bus.hold('pad', 'x', 20);
    bus.hold('pad', 'x', 25);
    bus.letGo('pad', 'x');
    expect(heard).toEqual([20, 25, 80]);
    expect(edits).toEqual([]);
  });

  it('the hold is gone before the write (REQ-a-hold-is-dropped-before-the-write)', () => {
    bus.hold('motion', 'x', 30);
    const seen: boolean[] = [];
    bus.subscribe('x', () => seen.push(bus.isHeld('motion', 'x')));
    seen.length = 0;
    bus.letGo('motion', 'x');
    expect(seen).toEqual([false]);
  });
});

describe('a hand beats motion (REQ-a-hand-on-the-control-beats-motion)', () => {
  it('motion is refused for as long as the control is touched, and taken straight after', () => {
    bus.hold('motion', 'x', 30);
    bus.touch('x');
    bus.set('x', 55);
    now += 60_000;
    bus.hold('motion', 'x', 31);
    expect(bus.get('x')).toBe(55);
    bus.untouch('x');
    bus.hold('motion', 'x', 32);
    expect(bus.get('x')).toBe(32);
    bus.letGo('motion', 'x');
    expect(bus.get('x')).toBe(55); // where the knob was left
  });

  it('a write with no touch lets go after the idle time', () => {
    bus.hold('motion', 'x', 30);
    bus.set('x', 55);
    now += HAND_IDLE_MS - 1;
    bus.hold('motion', 'x', 31);
    expect(bus.get('x')).toBe(55);
    now += 1;
    bus.hold('motion', 'x', 32);
    expect(bus.get('x')).toBe(32);
  });

  it('a finger down before motion starts keeps it out too', () => {
    bus.touch('x');
    bus.hold('motion', 'x', 30);
    expect(bus.get('x')).toBe(80);
    expect(bus.isHeld('motion', 'x')).toBe(false);
    bus.untouch('x');
    bus.hold('motion', 'x', 30);
    expect(bus.get('x')).toBe(30);
  });

  it('two controls on one param nest', () => {
    bus.touch('x');
    bus.touch('x');
    bus.untouch('x');
    bus.hold('motion', 'x', 30);
    expect(bus.get('x')).toBe(80);
    bus.untouch('x');
    bus.untouch('x'); // one too many is harmless
    bus.hold('motion', 'x', 30);
    expect(bus.get('x')).toBe(30);
  });

  it('touch keeps out motion only: the pad and the tape are hands themselves', () => {
    bus.touch('x');
    bus.hold('pad', 'x', 20);
    expect(bus.get('x')).toBe(20);
    bus.hold('tape', 'x', 10);
    expect(bus.get('x')).toBe(10);
  });
});

describe('an edit of a held param (REQ-an-edit-moves-the-home)', () => {
  it('stays put when no lane is writing the param any more', () => {
    bus.hold('motion', 'x', 30); // a past bank's last anchor
    bus.set('x', 55);
    now += 60_000;
    expect(bus.get('x')).toBe(55);
    bus.letGo('motion', 'x');
    expect(bus.get('x')).toBe(55);
  });

  it('ends a park, and is heard', () => {
    bus.hold('pad', 'x', 20);
    bus.set('x', 60);
    expect(bus.get('x')).toBe(60);
    expect(bus.isHeld('pad', 'x')).toBe(false);
  });

  it('under the tape it waits its turn, but is an edit at once', () => {
    bus.hold('tape', 'x', 10);
    bus.set('x', 60);
    expect(bus.get('x')).toBe(10);
    expect(edits).toEqual([60]);
    expect(bus.snapshot()['x']).toBe(60);
    bus.letGo('tape', 'x');
    expect(bus.get('x')).toBe(60);
  });

  it('landing on the value motion was playing is still an edit; repeating it is not', () => {
    bus.hold('motion', 'x', 30);
    bus.set('x', 30);
    expect(edits).toEqual([30]);
    bus.set('x', 30);
    expect(edits).toEqual([30]);
    bus.letGo('motion', 'x');
    expect(bus.get('x')).toBe(30);
  });
});

describe('a load (REQ-a-load-ends-the-holds)', () => {
  it('is heard at once and drops the pad and motion; motion may claim again right away', () => {
    bus.hold('motion', 'x', 30);
    bus.hold('pad', 'x', 20);
    bus.restore({ x: 40 });
    expect(bus.get('x')).toBe(40);
    expect(bus.isHeld('pad', 'x')).toBe(false);
    expect(edits).toEqual([]);
    bus.hold('motion', 'x', 31);
    expect(bus.get('x')).toBe(31);
    bus.letGo('motion', 'x');
    expect(bus.get('x')).toBe(40);
  });

  it('leaves the holds on params it does not name', () => {
    bus.hold('pad', 'x', 20);
    bus.restore({ y: 9 });
    expect(bus.get('x')).toBe(20);
  });

  it('resetDefaults too, and the tape stays down through it', () => {
    bus.hold('tape', 'x', 10);
    bus.hold('pad', 'x', 20);
    bus.resetDefaults();
    expect(bus.get('x')).toBe(10);
    bus.letGo('tape', 'x');
    expect(bus.get('x')).toBe(1);
  });
});
