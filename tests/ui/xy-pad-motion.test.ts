import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createXyPad } from '../../src/ui/components/xy-pad';
import { Knob } from '../../src/ui/components/knob';
import { Strip } from '../../src/ui/components/strip';
import { MotionMachine } from '../../src/audio/transport/motion-machine';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { XyPadStore } from '../../src/state/xy-pad';
import { fromNorm } from '../../src/utils/taper';
import { TestClock } from '../audio/transport/test-clock';

/**
 * The hand against a real motion machine (param-holds.md, issue #166): the pad and
 * a knob on filter.cutoff while a STEP lane plays it. Authored 80; the lane's bar
 * starts high and drops at step 8.
 */
const CUT = 'filter.cutoff';
const AUTHORED = 80;
const STEP_S = 0.125;

const pointer = (type: string, x: number, y: number): MouseEvent => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  return e;
};

let now = 0;
let rafs: Array<{ id: number; cb: () => void }> = [];
const cleanups: Array<() => void> = [];

beforeEach(() => {
  now = 0;
  rafs = [];
  let id = 0;
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { rafs.push({ id: ++id, cb }); return id; });
  vi.stubGlobal('cancelAnimationFrame', (h: number) => { rafs = rafs.filter((r) => r.id !== h); });
});
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function rig() {
  const bus = new ParamBus();
  registerDefaults(bus);
  bus.set(CUT, AUTHORED);
  const patterns = new PatternStore();
  const clock = new TestClock();
  const xy = new XyPadStore();
  const machine = new MotionMachine(clock, patterns, new Arrangement(patterns, clock), xy, bus, {
    raf: () => 0, caf: () => {},
  });
  machine.setEnabled(true);
  machine.setSlide(false);
  patterns.setMotionStep(0, { on: true, x: 0.9, y: 0.2 });
  patterns.setMotionStep(8, { on: true, x: 0.6, y: 0.2 });
  const def = bus.def(CUT)!;
  const high = fromNorm(def, 0.9);
  const low = fromNorm(def, 0.6);

  const play = (): void => { clock.fireStart(); clock.fireTick(0); machine.frame(0); };
  /** Move the playhead past the step-8 anchor, without a frame. */
  const toStep8 = (): void => { for (let i = 1; i <= 8; i++) clock.fireTick(i * STEP_S); };

  const pad = createXyPad(bus, xy);
  document.body.appendChild(pad.el);
  cleanups.push(() => pad.destroy());
  const surface = pad.el.querySelector<HTMLElement>('[data-testid="xypad-surface"]')!;
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) as DOMRect;
  const hold = pad.el.querySelector<HTMLButtonElement>('[data-testid="xypad-hold"]')!;
  const down = (nx: number): void => { surface.dispatchEvent(pointer('pointerdown', nx * 100, 50)); };
  const up = (): void => { surface.dispatchEvent(pointer('pointerup', 0, 0)); };
  /** Run the spring-back, with a motion frame between the pad's own. */
  const spring = (atS: number): void => {
    for (let i = 0; i < 20; i++) {
      now += 16;
      const batch = rafs;
      rafs = [];
      for (const r of batch) r.cb();
      machine.frame(atS);
    }
  };
  return { bus, clock, machine, def, high, low, play, toStep8, hold, down, up, spring };
}

describe('the XY Pad over a playing lane (xy-pad.md REQ-the-pad-plays-over-motion)', () => {
  it('is heard while held, hands back to the lane, and Stop is the authored value (regression)', () => {
    const r = rig();
    r.play();
    expect(r.bus.get(CUT)).toBeCloseTo(r.high, 6);
    r.down(0.2);
    r.machine.frame(0.001);
    expect(r.bus.get(CUT)).toBeCloseTo(fromNorm(r.def, 0.2), 6);
    expect(r.bus.snapshot()[CUT]).toBe(AUTHORED);
    r.up();
    r.spring(0.01);
    expect(r.bus.get(CUT)).toBeCloseTo(r.high, 6);
    expect(r.bus.snapshot()[CUT]).toBe(AUTHORED);
    r.clock.fireStop();
    expect(r.bus.get(CUT)).toBe(AUTHORED);
  });

  it('springs back to where the lane is now, not where it was at the press', () => {
    const r = rig();
    r.play();
    r.down(0.2);
    r.toStep8();
    r.machine.frame(8 * STEP_S);
    r.up();
    r.spring(8 * STEP_S + 0.01);
    expect(r.bus.get(CUT)).toBeCloseTo(r.low, 6);
  });

  it('a park outlives Stop, and HOLD off goes to the authored value (regression)', () => {
    const r = rig();
    r.play();
    r.hold.click();
    r.down(0.2);
    r.up();
    r.machine.frame(0.001);
    const parked = fromNorm(r.def, 0.2);
    expect(r.bus.get(CUT)).toBeCloseTo(parked, 6);
    r.clock.fireStop();
    expect(r.bus.get(CUT)).toBeCloseTo(parked, 6);
    r.hold.click();
    r.spring(0);
    expect(r.bus.get(CUT)).toBe(AUTHORED);
  });

  it('parked before Play, it is still what is heard', () => {
    const r = rig();
    r.hold.click();
    r.down(0.2);
    r.up();
    r.play();
    expect(r.bus.get(CUT)).toBeCloseTo(fromNorm(r.def, 0.2), 6);
    r.hold.click();
    r.spring(0.01);
    expect(r.bus.get(CUT)).toBeCloseTo(r.high, 6);
    r.clock.fireStop();
    expect(r.bus.get(CUT)).toBe(AUTHORED);
  });
});

describe('a knob over a playing lane (param-holds.md REQ-a-hand-on-the-control-beats-motion)', () => {
  function withKnob() {
    const r = rig();
    const knob = new Knob({ bus: r.bus, paramId: CUT, label: 'cutoff' });
    document.body.appendChild(knob.el);
    cleanups.push(() => knob.destroy());
    const dial = knob.el.querySelector<HTMLElement>('[role="slider"]')!;
    now = 5000; // clear of the double-tap window
    return { ...r, knob, dial };
  }

  it('is heard until it is let go, however long it is held still', () => {
    const r = withKnob();
    r.play();
    r.dial.dispatchEvent(pointer('pointerdown', 0, 100));
    window.dispatchEvent(pointer('pointermove', 0, 150)); // down: less cutoff
    const left = r.bus.get(CUT);
    expect(left).toBeLessThan(r.high);
    now += 2000;
    r.machine.frame(0.01);
    expect(r.bus.get(CUT)).toBe(left);
    window.dispatchEvent(pointer('pointerup', 0, 150));
    r.machine.frame(0.02);
    expect(r.bus.get(CUT)).toBeCloseTo(r.high, 6);
    r.clock.fireStop();
    expect(r.bus.get(CUT)).toBe(left);
  });

  // A mouse keeps one pointerId, so its next press is not "another finger".
  it('a mouse press after a lost pointerup is one touch, not two (regression)', () => {
    const r = withKnob();
    r.play();
    r.dial.dispatchEvent(pointer('pointerdown', 0, 100)); // its pointerup never comes
    now += 1000;
    r.dial.dispatchEvent(pointer('pointerdown', 0, 100));
    window.dispatchEvent(pointer('pointerup', 0, 100));
    r.toStep8();
    r.machine.frame(8 * STEP_S);
    expect(r.bus.get(CUT)).toBeCloseTo(r.low, 6);
  });

  it('nor does a strip count it twice (regression)', () => {
    const r = rig();
    vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
    const strip = new Strip({ bus: r.bus, paramId: CUT, label: 'cutoff' });
    document.body.appendChild(strip.el);
    cleanups.push(() => strip.destroy());
    r.play();
    strip.el.dispatchEvent(pointer('pointerdown', 0, 10));
    strip.el.dispatchEvent(pointer('pointerdown', 0, 10));
    window.dispatchEvent(pointer('pointerup', 0, 10));
    now += 1000;
    r.toStep8();
    r.machine.frame(8 * STEP_S);
    expect(r.bus.get(CUT)).toBeCloseTo(r.low, 6);
  });

  it('a knob destroyed mid-drag lets go (edge)', () => {
    const r = withKnob();
    r.play();
    r.dial.dispatchEvent(pointer('pointerdown', 0, 100));
    r.knob.destroy();
    r.toStep8();
    r.machine.frame(8 * STEP_S);
    expect(r.bus.get(CUT)).toBeCloseTo(r.low, 6);
  });
});
