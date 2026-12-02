import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createWheelStepper, WHEEL_IDLE_MS, WHEEL_NOTCH_PX } from '../../src/ui/wheel-steps';

/**
 * wheel-steps.md REQ-a-wheel-gesture-steps-by-distance. Three controls moved a semitone per `wheel`
 * EVENT, which is right for a mouse (one event per notch) and wrong for a
 * touchpad (dozens of small events per swipe): one gentle swipe sent a note or a
 * bar's transpose straight to the clamp.
 */
type Ev = Pick<WheelEvent, 'deltaY' | 'deltaMode'>;
const ev = (deltaY: number, deltaMode = 0): WheelEvent => ({ deltaY, deltaMode } as Ev as WheelEvent);

function stepper() {
  let t = 0;
  const step = createWheelStepper(() => t);
  return {
    /** Feed events `gapMs` apart; returns the steps they produced. */
    run: (deltas: number[], gapMs: number, deltaMode = 0): number[] =>
      deltas.map((d) => { t += gapMs; return step(ev(d, deltaMode)); }),
    wait: (ms: number) => { t += ms; },
  };
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

describe('createWheelStepper (wheel-steps.md)', () => {
  it('a mouse notch moves one step, however small the platform reports it', () => {
    for (const d of [-4, -100]) {
      const s = stepper();
      s.wait(1000);
      expect(s.run([d], 0)).toEqual([1]); // up = +1
    }
    const s = stepper();
    expect(s.run([3], 1000)).toEqual([-1]); // down = -1, lines or pixels alike
  });

  it('a touchpad swipe moves in proportion to its distance, not per event (regression)', () => {
    const s = stepper();
    s.wait(1000);
    const steps = s.run(Array(30).fill(4), 10); // 120 px in 30 small events
    // The bug: 30 events were 30 semitones. First event, then one per 40 px.
    expect(sum(steps)).toBe(-3);
    expect(steps[0]).toBe(-1);
  });

  it('a fast mouse spin steps exactly once per notch (edge)', () => {
    const s = stepper();
    s.wait(1000);
    expect(s.run(Array(6).fill(-100), 20)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('a pause or a reversal starts a new gesture, forgetting the old distance', () => {
    const s = stepper();
    s.wait(1000);
    s.run([-4, -4, -4], 10); // mid-gesture, some distance banked
    s.wait(WHEEL_IDLE_MS + 1);
    expect(s.run([-4], 0)).toEqual([1]); // fresh after the pause
    expect(s.run([4], 10)).toEqual([-1]); // fresh on reversal, at once
  });

  it('normalises lines and pages to pixels', () => {
    const s = stepper();
    s.wait(1000);
    // A line is 16 px: the first steps, then 2 more lines (32 px) do not, a third does.
    expect(s.run([1, 1, 1, 1], 10, 1)).toEqual([-1, 0, 0, -1]);
    expect(WHEEL_NOTCH_PX).toBe(40);
  });
});

// The three call sites, by source: none may count events, and none may wire its
// own wheel listener — that listener is where the page scroll used to be caught.
describe('every stepped wheel control uses attachWheelSteps (wheel-steps.md)', () => {
  const src = (rel: string): string =>
    readFileSync(fileURLToPath(new URL('../../' + rel, import.meta.url)), 'utf8');
  for (const file of ['src/ui/components/chain-lane.ts', 'src/ui/panels/seq-panel.ts']) {
    it(`${file} drives its semitones through attachWheelSteps`, () => {
      const s = src(file);
      expect(s).toContain('attachWheelSteps(');
      // The old per-event idiom: a step straight from the sign of deltaY.
      expect(s).not.toMatch(/e\.deltaY\s*<\s*0\s*\?/);
      // A raw wheel listener would preventDefault an unaimed scroll again.
      expect(s).not.toMatch(/addEventListener\(\s*'wheel'/);
    });
  }
});

/**
 * wheel-steps.md REQ-a-wheel-control-takes-only-an-aimed-gesture (issue #138). A page scroll slid
 * the step grid under a resting pointer, which caught the wheel: the page stopped
 * and a step changed pitch unseen, leaving the song out of tune.
 */
describe('attachWheelSteps: aim, then wheel (wheel-steps.md)', () => {
  type Mod = typeof import('../../src/ui/wheel-steps');
  let mod: Mod;
  let t: number;
  const steps: number[] = [];

  beforeEach(async () => {
    // The intent state is module-level: a fresh module per test.
    vi.resetModules();
    mod = await import('../../src/ui/wheel-steps');
    t = 10_000;
    steps.length = 0;
    document.body.innerHTML = '';
  });

  const control = (): HTMLElement => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    mod.attachWheelSteps(el, (dir) => steps.push(dir), { now: () => t });
    return el;
  };
  /** jsdom may lack PointerEvent; the helper only reads the coordinates. */
  const move = (target: EventTarget, x: number, y: number): void => {
    target.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
  };
  /** Dispatch one notch; returns whether it was consumed (true = page held still). */
  const wheel = (target: EventTarget, deltaY = -100): boolean => {
    const e = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const armed = (el: HTMLElement): boolean => el.classList.contains(mod.WHEEL_ARMED_CLASS);

  it('a page scroll that slides a step under a resting pointer passes through (regression #138)', () => {
    const step = control();
    // The pointer rests over blank page; the page scrolls by wheel…
    move(document.body, 50, 50);
    expect(wheel(document.body)).toBe(false);
    t += 50;
    // …and the step arrives under it: the browser's hover update has the same coordinates.
    move(step, 50, 50);
    for (let i = 0; i < 5; i++) {
      t += 60;
      expect(wheel(step)).toBe(false); // the page keeps scrolling
    }
    expect(steps).toEqual([]);
    expect(armed(step)).toBe(false);
  });

  it('aim, then wheel: a real move arms the step, shows the ring, and the notch edits', () => {
    const step = control();
    move(document.body, 10, 10);
    move(step, 12, 10);
    expect(armed(step)).toBe(true);
    expect(wheel(step, -100)).toBe(true);
    expect(steps).toEqual([1]);
  });

  it('a pointer at rest is not aimed, even on a step it has not touched yet (edge)', () => {
    const a = control();
    const b = control();
    move(a, 20, 20); // a real move: a is armed
    expect(armed(a)).toBe(true);
    move(b, 20, 20); // b slid under the same coordinates
    expect(armed(b)).toBe(false);
    expect(wheel(b)).toBe(false);
    expect(steps).toEqual([]);
  });

  it('a page scroll disarms, and a move within WHEEL_IDLE_MS of it does not re-arm (edge)', () => {
    const step = control();
    move(step, 30, 30);
    expect(armed(step)).toBe(true);
    // A wheel nobody consumed — over some other part of the page.
    expect(wheel(document.body)).toBe(false);
    expect(armed(step)).toBe(false);
    t += mod.WHEEL_IDLE_MS - 1;
    move(step, 31, 30); // moving during the scroll is not aiming
    expect(armed(step)).toBe(false);
    expect(wheel(step)).toBe(false);
    t += mod.WHEEL_IDLE_MS + 1;
    move(step, 32, 30);
    expect(armed(step)).toBe(true);
    expect(wheel(step)).toBe(true);
  });

  it('leaving the control drops the ring', () => {
    const step = control();
    move(step, 5, 5);
    step.dispatchEvent(new MouseEvent('pointerleave'));
    expect(armed(step)).toBe(false);
    expect(wheel(step)).toBe(false);
  });

  it('a rebuilt chip keeps the arm, however long until the next notch (edge)', () => {
    const old = control();
    move(old, 40, 40);
    expect(wheel(old)).toBe(true);
    // The nudge relabels the chip: a new element in its place, pointer unmoved.
    const fresh = control();
    mod.handOverWheelArm(old, fresh);
    old.remove();
    t += 1000;
    expect(armed(fresh)).toBe(true);
    expect(wheel(fresh)).toBe(true);
    expect(steps).toEqual([1, 1]);
    // A hand-over from an element that never held the arm is a no-op.
    const other = control();
    mod.handOverWheelArm(old, other);
    expect(armed(other)).toBe(false);
  });

  it('touch moves never arm', () => {
    const step = control();
    const e = new MouseEvent('pointermove', { clientX: 70, clientY: 70, bubbles: true });
    Object.defineProperty(e, 'pointerType', { value: 'touch' });
    step.dispatchEvent(e);
    expect(armed(step)).toBe(false);
  });
});
