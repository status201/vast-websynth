import type { ParamBus } from '../../state/params';
import type { XyPadStore, XyAssign } from '../../state/xy-pad';
import type { EffectiveXy } from '../../state/xy-effective';
import { Dropdown } from './dropdown';
import { toNorm, fromNorm } from '../../utils/taper';
import { clamp01 } from '../../utils/math';
import styles from '../styles/xy-pad.module.css';
import iconButton from '../styles/icon-button.module.css';
import { UI_ICONS } from './ui-icons';
import { MOTION_XY_LANE, motionTargetAllowed } from '../../state/motion-lanes';
import { onPress } from '../press';

/**
 * XY Pad surface — a Kaoss-pad-style square whose two axes each drive an
 * assignable `ParamBus` param. Dragging (or two-finger scroll) sweeps both
 * params through their tapers; on gesture end both **spring back** (momentary
 * DJ-FX semantics) — unless HOLD is on, which leaves a released sweep parked
 * (REQ-hold-parks-the-pad). The pad is a *holder* of both: it is heard over a
 * motion lane, and the bus keeps what they return to (param-holds.md). The axis assignment lives in
 * the pure `XyPadStore` (persisted via SongFile v3). No audio wiring here —
 * assignable params drive the live graph through the existing `bus.subscribe`.
 * See `specs/features/xy-pad.md`.
 *
 * When an `effective` source is passed (app.ts builds one from the motion
 * sequencer's play bank — xy-effective.ts), the pad's *axes* — labels, dot,
 * drag/wheel targets — follow the effective assignment so they stay truthful
 * while motion bank overrides play; the gear dropdowns still edit the base
 * `XyPadStore` assignment.
 */

/** Wheel sensitivity: normalized units per pixel of scroll. */
const WHEEL_K = 1 / 400;
/** Spring-back ramp duration (ms). */
const SPRING_MS = 180;
/** An arrow press, and a Shift+arrow, in normalized units (REQ-the-arrow-keys-move-the-dot). */
const KEY_STEP = 0.05;
const KEY_STEP_FINE = 0.01;
/** Each arrow's axis and direction. */
const ARROWS: Record<string, readonly [axis: 'x' | 'y', dir: 1 | -1]> = {
  ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', 1], ArrowDown: ['y', -1],
};

type GestureState = 'idle' | 'drag' | 'wheel' | 'key';

export function createXyPad(
  bus: ParamBus,
  xy: XyPadStore,
  effective?: EffectiveXy,
): { el: HTMLElement; gear: HTMLElement; destroy(): void; endGesture(): void } {
  // The base assignment is also what the motion XY lane drives, so it offers
  // only what that lane may target (motion-lane-mute.md REQ-a-lane-cannot-target-the-machine-or-itself).
  const ids = bus.ids().filter((id) => motionTargetAllowed(MOTION_XY_LANE, id)).sort();
  // The axes source: the effective assignment when provided, else the store.
  const axes: EffectiveXy = effective ?? {
    get: () => xy.get(),
    onChange: (cb) => xy.onChange(cb),
  };
  const initial = axes.get();
  let ax = initial.x;
  let ay = initial.y;

  const el = document.createElement('div');
  el.className = styles.root!;

  // --- Assign dropdowns (collapsed behind the title-bar gear to save space) ---
  const assignRow = document.createElement('div');
  assignRow.className = styles.assign!;

  const base = xy.get();
  const ddX = new Dropdown(ids, base.x);
  ddX.el.dataset.testid = 'xypad-assign-x';
  const ddY = new Dropdown(ids, base.y);
  ddY.el.dataset.testid = 'xypad-assign-y';

  assignRow.appendChild(labeled('X', ddX.el));
  assignRow.appendChild(labeled('Y', ddY.el));
  el.appendChild(assignRow);

  // --- Gear: toggles the assign row. Lives in the FloatingWindow title bar
  // (the caller places it via the window's `leading` slot). Starts collapsed so
  // the pad is compact; the on-surface axis labels keep the assignment visible.
  const gear = document.createElement('button');
  gear.type = 'button';
  gear.className = `${iconButton.root!} ${iconButton.gear!} ${styles.gearBtn!}`;
  gear.innerHTML = UI_ICONS.gear;
  gear.dataset.testid = 'xypad-gear';
  gear.setAttribute('aria-label', 'Axis assignment');
  // Stop the pointerdown so a click on the gear never starts a window drag.
  gear.addEventListener('pointerdown', (e) => e.stopPropagation());
  let assignOpen = false;
  function renderAssign(): void {
    assignRow.classList.toggle('collapsed', !assignOpen);
    gear.setAttribute('aria-expanded', String(assignOpen));
  }
  gear.addEventListener('click', () => {
    assignOpen = !assignOpen;
    renderAssign();
  });
  renderAssign();

  // --- Surface + dot ---
  const surface = document.createElement('div');
  surface.className = styles.surface!;
  surface.dataset.testid = 'xypad-surface';
  // A tab stop the arrows sweep (REQ-the-arrow-keys-move-the-dot). There is no
  // two-dimensional ARIA slider, so it is a named group.
  surface.tabIndex = 0;
  surface.setAttribute('role', 'group');
  surface.setAttribute('aria-roledescription', 'XY pad');

  // --- Finer dotted grid: quarter-division lines at 25%/75% on both axes.
  // The 50% centre crosshair is drawn by the surface's ::before/::after; these
  // subdivide each existing quadrant into quarters (a 4x4 reference grid).
  const grid = document.createElement('div');
  grid.className = styles.grid!;
  for (const pct of [25, 75]) {
    const v = document.createElement('div');
    v.className = styles.gridV!;
    v.style.left = `${pct}%`;
    const h = document.createElement('div');
    h.className = styles.gridH!;
    h.style.top = `${pct}%`;
    grid.appendChild(v);
    grid.appendChild(h);
  }
  surface.appendChild(grid);

  // --- On-surface axis labels (short param name, kept in sync with ax/ay).
  const xLabel = document.createElement('span');
  xLabel.className = styles.axisLabelX!;
  xLabel.dataset.testid = 'xypad-axis-x';
  const yLabel = document.createElement('span');
  yLabel.className = styles.axisLabelY!;
  yLabel.dataset.testid = 'xypad-axis-y';
  surface.appendChild(xLabel);
  surface.appendChild(yLabel);
  function syncLabels(): void {
    xLabel.textContent = shortName(ax);
    yLabel.textContent = shortName(ay);
    surface.setAttribute('aria-label', `XY pad: ${shortName(ax)} and ${shortName(ay)}`);
  }
  syncLabels();

  const dot = document.createElement('div');
  dot.className = styles.dot!;
  dot.dataset.testid = 'xypad-dot';
  surface.appendChild(dot);
  el.appendChild(surface);

  // --- Footer: trackpad hint + HOLD ---
  const footer = document.createElement('div');
  footer.className = styles.footer!;
  const hint = document.createElement('div');
  hint.className = styles.hint!;
  hint.dataset.testid = 'xypad-hint';
  hint.textContent = 'Two-finger scroll to nudge';
  const holdBtn = document.createElement('button');
  holdBtn.type = 'button';
  holdBtn.className = styles.holdBtn!;
  holdBtn.dataset.testid = 'xypad-hold';
  holdBtn.textContent = 'HOLD';
  holdBtn.title = 'Hold: a released sweep stays where you let go';
  footer.appendChild(hint);
  footer.appendChild(holdBtn);
  el.appendChild(footer);

  // --- Gesture state ---
  let state: GestureState = 'idle';
  /** HOLD: a gesture's end parks instead of springing back (REQ-hold-parks-the-pad). */
  let hold = false;
  let rampRaf = 0;
  /** Params parked on earlier axes: they stay until HOLD goes off (REQ-hold-parks-the-pad). */
  const left = new Set<string>();
  /** Every param the pad may have. */
  const mine = (): string[] => [...new Set([ax, ay, ...left])];
  /** The pad has one of them. An edit or a load of one takes it back, so HOLD
   *  off never brings back a value the player has replaced. */
  const holding = (): boolean => mine().some((id) => bus.isHeld('pad', id));
  // Running normalized position for the incremental gestures (wheel and keys).
  let wheelNx = 0;
  let wheelNy = 0;
  /** The arrows held down; the key gesture lasts while any is. */
  const heldArrows = new Set<string>();

  // --- Dot rendering: subscribe to the two assigned params ---
  let unsubX = bus.subscribe(ax, setDotX);
  let unsubY = bus.subscribe(ay, setDotY);

  function setDotX(v: number): void {
    const def = bus.def(ax);
    if (!def) return;
    dot.style.left = `${clamp01(toNorm(def, v)) * 100}%`;
  }
  function setDotY(v: number): void {
    const def = bus.def(ay);
    if (!def) return;
    dot.style.top = `${(1 - clamp01(toNorm(def, v))) * 100}%`;
  }

  // --- Apply / gesture helpers ---
  function apply(nx: number, ny: number): void {
    const dx = bus.def(ax);
    const dy = bus.def(ay);
    if (dx) bus.hold('pad', ax, fromNorm(dx, clamp01(nx)));
    if (dy) bus.hold('pad', ay, fromNorm(dy, clamp01(ny)));
  }

  function applyFromEvent(e: PointerEvent): void {
    const rect = surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = 1 - (e.clientY - rect.top) / rect.height;
    apply(nx, ny);
  }

  function cancelRamp(): void {
    if (rampRaf) {
      cancelAnimationFrame(rampRaf);
      rampRaf = 0;
    }
  }

  function startGesture(next: GestureState): void {
    // A restart mid-ramp or while parked keeps the hold, so a flurry of gestures
    // still returns to the true starting point.
    if (rampRaf) letGoLeft(); // already on their way home, and out of this gesture's reach
    cancelRamp();
    state = next;
  }

  /** Parked: HOLD left a released gesture where it was. */
  const parked = (): boolean => state === 'idle' && rampRaf === 0 && holding();

  /** Every gesture's end: park under HOLD, else spring back. */
  function release(): void {
    if (hold) state = 'idle';
    else springBack();
  }

  function springBack(): void {
    state = 'idle';
    if (!holding()) return;
    const home = mine().map((id) => ({ id, from: bus.get(id) }));
    // The holds last as long as the ramp: a gesture that restarts mid-ramp must
    // still return to the ORIGINAL start, not the half-sprung value.
    const t0 = performance.now();
    /** One param toward what is beneath the pad — read per frame, since that can be a
     *  lane that is still moving (REQ-the-pad-plays-over-motion). A param an edit
     *  or a load took back meanwhile is left alone. */
    const ease = (id: string, from: number, e: number): void => {
      if (bus.isHeld('pad', id)) bus.hold('pad', id, from + (bus.under('pad', id) - from) * e);
    };
    const tick = (): void => {
      const k = Math.min(1, (performance.now() - t0) / SPRING_MS);
      if (k < 1) {
        const e = 1 - (1 - k) * (1 - k); // ease-out
        for (const p of home) ease(p.id, p.from, e);
        rampRaf = requestAnimationFrame(tick);
      } else {
        rampRaf = 0;
        for (const p of home) bus.letGo('pad', p.id); // lands exactly
        left.clear();
      }
    };
    cancelRamp();
    rampRaf = requestAnimationFrame(tick);
  }

  function letGoLeft(): void {
    for (const id of left) bus.letGo('pad', id);
    left.clear();
  }

  /** Let go of every param at once and drop the gesture. */
  function abortGesture(): void {
    cancelRamp();
    letGoLeft();
    bus.letGo('pad', ax);
    bus.letGo('pad', ay);
    state = 'idle';
  }

  /** The axes are about to move. Under HOLD the old params stay parked and a live
   *  gesture ends there (REQ-hold-parks-the-pad); otherwise they are let go. */
  function leaveAxes(next: XyAssign): void {
    if (!hold || rampRaf) {
      abortGesture();
      return;
    }
    state = 'idle';
    for (const id of [ax, ay]) if (bus.isHeld('pad', id)) left.add(id);
    left.delete(next.x);
    left.delete(next.y);
  }

  // --- HOLD (REQ-hold-parks-the-pad): onPress, so it toggles while the other
  // hand holds a chord or the pad.
  function renderHold(): void {
    holdBtn.setAttribute('aria-pressed', String(hold));
  }
  const unPressHold = onPress(holdBtn, () => {
    hold = !hold;
    renderHold();
    // Off while parked sends the sweep home; off mid-drag waits for the release.
    if (!hold && parked()) springBack();
  });
  renderHold();

  // --- Pointer / wheel handlers ---
  const onPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    surface.setPointerCapture?.(e.pointerId);
    startGesture('drag');
    applyFromEvent(e);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (state !== 'drag') return;
    applyFromEvent(e);
  };
  const onPointerUp = (e: PointerEvent): void => {
    if (state !== 'drag') return;
    surface.releasePointerCapture?.(e.pointerId);
    release();
  };
  const onPointerLeave = (): void => {
    // A captured drag also fires leave, but a drag ends on pointerup — only a
    // wheel gesture ends on leaving the surface.
    if (state === 'wheel') release();
  };
  /** Start an incremental gesture from where the dot is now. */
  function startNudge(next: 'wheel' | 'key'): void {
    startGesture(next);
    const dx = bus.def(ax);
    const dy = bus.def(ay);
    wheelNx = dx ? clamp01(toNorm(dx, bus.get(ax))) : 0;
    wheelNy = dy ? clamp01(toNorm(dy, bus.get(ay))) : 0;
  }
  const onWheel = (e: WheelEvent): void => {
    if (state === 'drag') return;
    e.preventDefault(); // stop the page scrolling under the pad
    if (state !== 'wheel') startNudge('wheel');
    wheelNx = clamp01(wheelNx + e.deltaX * WHEEL_K);
    wheelNy = clamp01(wheelNy - e.deltaY * WHEEL_K);
    apply(wheelNx, wheelNy);
  };

  // --- Keys (REQ-the-arrow-keys-move-the-dot): holding the arrows is the touch;
  // releasing the last one is the lift. Every other key passes through.
  const isPadArrow = (e: KeyboardEvent): boolean =>
    e.key in ARROWS && !e.ctrlKey && !e.altKey && !e.metaKey;
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isPadArrow(e)) return;
    e.preventDefault();
    e.stopPropagation(); // never the transport's Shift+arrows, never a page scroll
    if (state === 'drag') return; // the pointer owns this gesture
    if (state !== 'key') {
      // A fresh gesture: an arrow whose keyup went elsewhere (a close, a drag)
      // must not keep it alive.
      heldArrows.clear();
      startNudge('key');
    }
    heldArrows.add(e.key);
    const [axis, dir] = ARROWS[e.key]!;
    const step = (e.shiftKey ? KEY_STEP_FINE : KEY_STEP) * dir;
    if (axis === 'x') wheelNx = clamp01(wheelNx + step);
    else wheelNy = clamp01(wheelNy + step);
    apply(wheelNx, wheelNy);
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    if (!(e.key in ARROWS)) return;
    heldArrows.delete(e.key);
    if (heldArrows.size === 0 && state === 'key') release();
  };
  // No keyup reaches a surface that lost focus, so leaving it is the lift.
  const onBlur = (): void => {
    heldArrows.clear();
    if (state === 'key') release();
  };

  surface.addEventListener('pointerdown', onPointerDown);
  surface.addEventListener('pointermove', onPointerMove);
  surface.addEventListener('pointerup', onPointerUp);
  surface.addEventListener('pointercancel', onPointerUp);
  surface.addEventListener('pointerleave', onPointerLeave);
  surface.addEventListener('wheel', onWheel, { passive: false });
  surface.addEventListener('keydown', onKeyDown);
  surface.addEventListener('keyup', onKeyUp);
  surface.addEventListener('blur', onBlur);

  // --- Axis reassignment ---
  // The gear dropdowns show/edit the BASE assignment (the store is its single
  // writer); the pad's live axes follow the `axes` source, which may differ
  // while a motion bank override plays.
  ddX.onChange((v) => xy.set({ x: v }));
  ddY.onChange((v) => xy.set({ y: v }));

  const unsubStore = xy.onChange((a: XyAssign) => {
    ddX.setValue(a.x);
    ddY.setValue(a.y);
  });

  const unsubAxes = axes.onChange((a: XyAssign) => {
    if (a.x === ax && a.y === ay) return;
    leaveAxes(a);
    ax = a.x;
    ay = a.y;
    syncLabels();
    unsubX();
    unsubY();
    unsubX = bus.subscribe(ax, setDotX); // fires immediately -> repaint
    unsubY = bus.subscribe(ay, setDotY);
  });

  /**
   * End a gesture that is still live, or a park, springing the params back
   * (xy-pad.md REQ-wheel-nudges-the-dot, REQ-hold-parks-the-pad). HOLD itself
   * stays on. Idle (or a ramp already in flight) is a no-op.
   *
   * The window needs this and cannot use `destroy()`: it keeps the pad alive
   * across closes so the axis assignment survives. A wheel gesture's only other
   * exit is `pointerleave`, which a removed element never fires — so without
   * this, closing the window mid-scroll parked both params at the swept value.
   */
  function endGesture(): void {
    if (state !== 'idle' || parked()) springBack();
  }

  function destroy(): void {
    abortGesture();
    unPressHold();
    unsubX();
    unsubY();
    unsubStore();
    unsubAxes();
    ddX.destroy();
    ddY.destroy();
  }

  return { el, gear, destroy, endGesture };
}

function labeled(text: string, control: HTMLElement): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = styles.field!;
  const span = document.createElement('span');
  span.className = styles.fieldLabel!;
  span.textContent = text;
  wrap.appendChild(span);
  wrap.appendChild(control);
  return wrap;
}

/** Short display name for a param id: its last dotted segment, lowercased
 *  (`filter.cutoff` -> `cutoff`), with the one before it when that is a single
 *  letter (`macro.a` -> `macro a`). Used for the on-surface axis labels. */
function shortName(id: string): string {
  const parts = id.toLowerCase().split('.');
  const last = parts.pop() ?? id;
  return last.length > 1 ? last : [parts.pop(), last].join(' ').trim();
}
