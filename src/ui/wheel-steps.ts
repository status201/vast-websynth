/**
 * Turn `wheel` events into whole steps of a stepped value (wheel-steps.md
 * REQ-a-wheel-gesture-steps-by-distance) — one rule for every control that moves
 * a semitone on scroll, so a mouse and a touchpad move it by the same amount for
 * the same intent.
 *
 * A mouse sends one event per notch; a touchpad sends dozens of small ones per
 * swipe. Counting events therefore sent a touchpad straight to the clamp. Instead:
 * the first event of a gesture steps at once (so one notch is always one step,
 * however few pixels the platform reports for it), and after that the distance
 * accumulates and steps every `WHEEL_NOTCH_PX` — never more than once per event,
 * so a fast mouse spin still moves one step per notch.
 */

/** Scroll distance that makes one further step within a gesture. */
export const WHEEL_NOTCH_PX = 40;

/** Quiet this long and the next event starts a new gesture. */
export const WHEEL_IDLE_MS = 200;

/** `deltaMode` 1 (lines) and 2 (pages), in pixels. */
const LINE_PX = 16;
const PAGE_PX = 400;

export type WheelStep = -1 | 0 | 1;

/**
 * One stepper per control — its accumulator is that control's alone. Scrolling
 * up (negative `deltaY`) is `+1`. `now` is injectable for tests.
 */
export function createWheelStepper(now: () => number = () => performance.now()): (e: WheelEvent) => WheelStep {
  let acc = 0;
  let dir = 0;
  let lastAt = -Infinity;
  return (e: WheelEvent): WheelStep => {
    const scale = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
    const dy = e.deltaY * scale;
    if (dy === 0) return 0;
    const d = dy < 0 ? 1 : -1;
    const t = now();
    const fresh = t - lastAt > WHEEL_IDLE_MS || d !== dir;
    lastAt = t;
    if (fresh) {
      // A new gesture steps at once and starts counting distance from here.
      dir = d;
      acc = 0;
      return d;
    }
    acc += Math.abs(dy);
    if (acc < WHEEL_NOTCH_PX) return 0;
    // One step per event at most; keep only the remainder of this notch, so a
    // burst of large deltas cannot bank steps for later.
    acc = Math.min(acc - WHEEL_NOTCH_PX, WHEEL_NOTCH_PX - 1);
    return d;
  };
}

/*
 * Aim, then wheel (wheel-steps.md REQ-a-wheel-control-takes-only-an-aimed-gesture).
 *
 * A page scroll slid the step grid under a resting pointer, which then caught the
 * wheel: the page stopped and a step changed pitch unseen (issue #138). So a
 * control takes the wheel only once a REAL pointer move has landed on it — one at
 * new coordinates; a hover update the browser makes after a scroll keeps the old
 * ones — and any wheel event nobody consumed (the page scrolling) drops the arm
 * and holds re-arming off for `WHEEL_IDLE_MS`. `scroll` events are deliberately
 * not listened to: a programmatic scroll (a selection brought into view) fires
 * them too and would cut an edit off mid-gesture; a keyboard or scrollbar scroll
 * moves a control under a pointer at rest, which the coordinate rule already
 * refuses.
 *
 * The state is module-level because "was the page scrolling" is one fact for the
 * whole window, and only one control can be under the pointer.
 */

/** The global state class on the armed control — the ring the user sees. */
export const WHEEL_ARMED_CLASS = 'wheel-armed';

let clock: () => number = () => performance.now();
let armedEl: HTMLElement | null = null;
let lastX = Number.NaN;
let lastY = Number.NaN;
/** Whether the latest pointermove came to new coordinates (a real move). */
let lastMoveWasReal = false;
/** When a wheel event last went unconsumed — the page (or another scroller) scrolling. */
let lastPageWheelAt = -Infinity;
let installed = false;

function arm(el: HTMLElement): void {
  if (armedEl === el) return;
  armedEl?.classList.remove(WHEEL_ARMED_CLASS);
  armedEl = el;
  el.classList.add(WHEEL_ARMED_CLASS);
}

function disarm(): void {
  armedEl?.classList.remove(WHEEL_ARMED_CLASS);
  armedEl = null;
}

function installWindowListeners(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // Capture, so the position is judged before any control's own listener reads it.
  window.addEventListener('pointermove', (e) => {
    lastMoveWasReal = e.clientX !== lastX || e.clientY !== lastY;
    lastX = e.clientX;
    lastY = e.clientY;
  }, { capture: true, passive: true });
  // Bubble, so a control that consumed the event has already said so.
  window.addEventListener('wheel', (e) => {
    if (e.defaultPrevented) return;
    lastPageWheelAt = clock();
    disarm();
  }, { passive: true });
}

/**
 * A control that rebuilds its own element as it steps (a chain chip relabelled
 * by its nudge) hands the arm to the replacement: the pointer has not moved, so
 * without this the next notch would find a fresh, unarmed element and scroll
 * the page. A no-op unless `from` holds the arm.
 */
export function handOverWheelArm(from: HTMLElement, to: HTMLElement): void {
  if (armedEl === from) arm(to);
}

export interface WheelStepsOptions {
  /** Share one stepper across elements that are one control (rebuilt chips). */
  stepper?: (e: WheelEvent) => WheelStep;
  /** The intent clock — one for the whole window; injectable for tests. */
  now?: () => number;
}

/**
 * Wire a stepped wheel control: it takes a wheel gesture only once aimed at,
 * then steps by distance (`createWheelStepper`). Owns the `preventDefault`, so an
 * unaimed wheel scrolls the page as if the control were not there. Returns a
 * disposer.
 */
export function attachWheelSteps(
  el: HTMLElement,
  onStep: (dir: 1 | -1, e: WheelEvent) => void,
  opts: WheelStepsOptions = {},
): () => void {
  if (opts.now) clock = opts.now;
  installWindowListeners();
  const step = opts.stepper ?? createWheelStepper(() => clock());

  const onMove = (e: PointerEvent): void => {
    if (!lastMoveWasReal || e.pointerType === 'touch') return;
    // Moving the mouse while the page is still scrolling is not aiming.
    if (clock() - lastPageWheelAt < WHEEL_IDLE_MS) return;
    arm(el);
  };
  const onLeave = (): void => { if (armedEl === el) disarm(); };
  const onWheel = (e: WheelEvent): void => {
    if (armedEl !== el) return; // not aimed at: let the page scroll
    e.preventDefault();
    const dir = step(e);
    if (dir !== 0) onStep(dir, e);
  };

  el.addEventListener('pointermove', onMove, { passive: true });
  el.addEventListener('pointerleave', onLeave, { passive: true });
  el.addEventListener('wheel', onWheel, { passive: false });
  return () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
    el.removeEventListener('wheel', onWheel);
    if (armedEl === el) disarm();
  };
}
