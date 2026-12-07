import type { ParamBus } from '../../state/params';
import type { XyPadStore, XyAssign } from '../../state/xy-pad';
import type { EffectiveXy } from '../../state/xy-effective';
import { Dropdown } from './dropdown';
import { toNorm, fromNorm } from '../../utils/taper';
import { clamp01 } from '../../utils/math';
import styles from '../styles/xy-pad.module.css';
import { UI_ICONS } from './ui-icons';
import { MOTION_XY_LANE, motionTargetAllowed } from '../../state/motion-lanes';
import { onPress } from '../press';

/**
 * XY Pad surface — a Kaoss-pad-style square whose two axes each drive an
 * assignable `ParamBus` param. Dragging (or two-finger scroll) sweeps both
 * params through their tapers; on gesture end both **spring back** to their
 * pre-gesture values (momentary DJ-FX semantics) — unless HOLD is on, which
 * leaves a released sweep parked (REQ-hold-parks-the-pad). The axis assignment lives in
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

/**
 * Every live pad — the window's and the widget's — so the two act as one
 * instrument (REQ-two-pads-are-one-pad): a gesture starting on one takes over the
 * other's return values, and no pad's write reads as a user edit to another.
 */
interface LivePad {
  /** Only pads on one bus are one instrument. */
  readonly bus: ParamBus;
  readonly pre: Map<string, number>;
  /** Let go of a held gesture without writing: another pad has taken it over. */
  yieldHold(): void;
}
const livePads = new Set<LivePad>();
/** Above zero while any pad is writing. */
let padWrites = 0;

export function createXyPad(
  bus: ParamBus,
  xy: XyPadStore,
  effective?: EffectiveXy,
  opts: { testIdPrefix?: string } = {},
): { el: HTMLElement; gear: HTMLElement; destroy(): void; endGesture(): void } {
  // A widget and the window may both show a pad; each mints its own testids
  // (widget-area.md REQ-the-widget-catalogue).
  const p = opts.testIdPrefix ?? 'xypad';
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
  ddX.el.dataset.testid = `${p}-assign-x`;
  const ddY = new Dropdown(ids, base.y);
  ddY.el.dataset.testid = `${p}-assign-y`;

  assignRow.appendChild(labeled('X', ddX.el));
  assignRow.appendChild(labeled('Y', ddY.el));
  el.appendChild(assignRow);

  // --- Gear: toggles the assign row. Lives in the FloatingWindow title bar
  // (the caller places it via the window's `leading` slot). Starts collapsed so
  // the pad is compact; the on-surface axis labels keep the assignment visible.
  const gear = document.createElement('button');
  gear.type = 'button';
  gear.className = styles.gearBtn!;
  gear.innerHTML = UI_ICONS.gear;
  gear.dataset.testid = `${p}-gear`;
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
  surface.dataset.testid = `${p}-surface`;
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
  xLabel.dataset.testid = `${p}-axis-x`;
  const yLabel = document.createElement('span');
  yLabel.className = styles.axisLabelY!;
  yLabel.dataset.testid = `${p}-axis-y`;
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
  dot.dataset.testid = `${p}-dot`;
  surface.appendChild(dot);
  el.appendChild(surface);

  // --- Footer: trackpad hint + HOLD ---
  const footer = document.createElement('div');
  footer.className = styles.footer!;
  const hint = document.createElement('div');
  hint.className = styles.hint!;
  hint.dataset.testid = `${p}-hint`;
  hint.textContent = 'Two-finger scroll to nudge';
  const holdBtn = document.createElement('button');
  holdBtn.type = 'button';
  holdBtn.className = styles.holdBtn!;
  holdBtn.dataset.testid = `${p}-hold`;
  holdBtn.textContent = 'HOLD';
  holdBtn.title = 'Hold: a released sweep stays where you let go';
  footer.appendChild(hint);
  footer.appendChild(holdBtn);
  el.appendChild(footer);

  // --- Gesture state ---
  let state: GestureState = 'idle';
  /**
   * The value each held param returns to; empty = holding nothing. It is also a
   * snapshot overlay, so a capture taken mid-gesture or while parked stores
   * these, not the swept values (REQ-a-held-param-saves-its-return-value).
   */
  const pre = new Map<string, number>();
  const removeOverlay = bus.addSnapshotOverlay(pre);
  /** HOLD: a gesture's end parks instead of springing back (REQ-hold-parks-the-pad). */
  let hold = false;
  let rampRaf = 0;
  /** Any pad's write — this one's or the other's — never moves `pre` (REQ-two-pads-are-one-pad). */
  const write = (id: string, v: number): void => {
    padWrites++;
    try { bus.set(id, v); } finally { padWrites--; }
  };
  // A user edit or a load of a held param replaces what it returns to, so
  // HOLD off never brings back a value the player has replaced.
  const unsubEdit = bus.onChange((id, v) => {
    if (padWrites === 0 && pre.has(id)) pre.set(id, v);
  });
  const me: LivePad = {
    bus,
    pre,
    yieldHold: () => { cancelRamp(); pre.clear(); state = 'idle'; },
  };
  livePads.add(me);
  const unsubBulk = bus.onBulkApply((ids) => {
    for (const id of ids) if (pre.has(id)) pre.set(id, bus.get(id));
  });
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
    if (dx) write(ax, fromNorm(dx, clamp01(nx)));
    if (dy) write(ay, fromNorm(dy, clamp01(ny)));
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
    // A restart mid-ramp or while parked keeps the ORIGINAL pre, so a flurry of
    // gestures still returns to the true starting point.
    cancelRamp();
    if (pre.size === 0) {
      // The other pad's gesture, if it holds one, is this one's to continue: its
      // return values come along, and it lets go (REQ-two-pads-are-one-pad).
      for (const other of livePads) {
        if (other === me || other.bus !== bus || other.pre.size === 0) continue;
        for (const [id, v] of other.pre) pre.set(id, v);
        other.yieldHold();
      }
      if (!pre.has(ax)) pre.set(ax, bus.get(ax));
      if (!pre.has(ay)) pre.set(ay, bus.get(ay));
    }
    state = next;
  }

  /** Parked: HOLD left a released gesture where it was. */
  const parked = (): boolean => state === 'idle' && pre.size > 0 && rampRaf === 0;

  /** Every gesture's end: park under HOLD, else spring back. */
  function release(): void {
    if (hold) state = 'idle';
    else springBack();
  }

  function springBack(): void {
    state = 'idle';
    if (pre.size === 0) return;
    const axL = ax;
    const ayL = ay;
    const fromX = bus.get(axL);
    const fromY = bus.get(ayL);
    // `pre` stays set for the duration of the ramp: a gesture that restarts
    // mid-ramp (startGesture cancels the ramp but keeps `pre`) must spring back
    // to the ORIGINAL start, not the half-sprung value. It is cleared only when
    // the ramp actually completes (below) or a gesture aborts (abortGesture).
    // Read per frame: an edit during the ramp moves where it lands.
    const toX = (): number => pre.get(axL) ?? fromX;
    const toY = (): number => pre.get(ayL) ?? fromY;
    const t0 = performance.now();
    const tick = (): void => {
      const k = Math.min(1, (performance.now() - t0) / SPRING_MS);
      const e = 1 - (1 - k) * (1 - k); // ease-out
      write(axL, fromX + (toX() - fromX) * e);
      write(ayL, fromY + (toY() - fromY) * e);
      if (k < 1) {
        rampRaf = requestAnimationFrame(tick);
      } else {
        write(axL, toX()); // exact snap
        write(ayL, toY());
        rampRaf = 0;
        pre.clear(); // ramp finished cleanly -> next gesture recaptures fresh
      }
    };
    cancelRamp();
    rampRaf = requestAnimationFrame(tick);
  }

  /** Snap the held params back to `pre` and drop the gesture — used on axis
   *  reassignment and destroy. */
  function abortGesture(): void {
    cancelRamp();
    for (const [id, v] of pre) write(id, v);
    pre.clear();
    state = 'idle';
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
    abortGesture(); // snap the OLD axes home before switching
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
    livePads.delete(me);
    removeOverlay();
    unsubEdit();
    unsubBulk();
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
 *  (`filter.cutoff` -> `cutoff`). Used for the on-surface axis labels. */
function shortName(id: string): string {
  return (id.split('.').pop() ?? id).toLowerCase();
}
