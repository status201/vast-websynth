import styles from '../styles/knob.module.css';
import type { ParamBus, ParamDef } from '../../state/params';
import { toNorm, fromNorm } from '../../utils/taper';
import { clamp01 } from '../../utils/math';
import { formatParam } from '../format-param';
import { modDepthDeps, modOffsetFor, modReachFor, modSignFor } from '../../state/mod-depth';
import { tempoLockFor } from '../../state/tempo-lock';
import { createTempoLock, type TempoLock } from './tempo-lock';
import { DOUBLE_TAP_MS } from './gesture-timing';
import { dragStillHeld } from './pointer-drag';

export interface KnobOptions {
  bus: ParamBus;
  paramId: string;
  label?: string;
  size?: number;
  /**
   * Soft ceiling in **param units** (10 = 10 Hz, not a fraction): above it the
   * value arc stops filling, so travel the engine does not act on reads as dead
   * rather than live (knob-soft-ceiling.md REQ-knob-accepts-a-soft-ceiling). Paint only — the drag, the
   * pointer line and the readout still cover the whole registered range.
   */
  uiMax?: number;
  /**
   * Lay the control out as one **row** — label, dial, readout — instead of the
   * default column. For a knob that has to live inside an existing control row
   * without setting its height: a column knob is ~50px tall whatever `size` is,
   * because the label and the readout stack above and below the dial, and four
   * of those would have added ~104px to the sequencer's track grid
   * (sequencer.md REQ-a-seq-track-carries-a-pan).
   */
  inline?: boolean;
}

const SWEEP_DEG = 280; // Knob sweeps from -140° to +140°

/** A drag covers the whole travel in this many pixels (knob-drag.md REQ-a-knob-drag-is-coarse-or-fine)… */
export const KNOB_DRAG_PX = 200;
/** …or in this many when fine: Shift, or a second finger resting on the knob. */
export const KNOB_FINE_DRAG_PX = 600;
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Decimal places kept when rounding the indicator angle / arc dash for the
 * repaint guards in `render`. Two places is ~0.005° and ~0.01 px on a 56 px
 * dial — far below anything a display can resolve, so the rounding is invisible
 * while collapsing the redundant writes an automated sweep produces.
 */
const ROTATION_PRECISION = 2;
const ARC_PRECISION = 2;

/** Radius of the modulation range ring — inside the value arc's 26, so the two
 *  never overlap and the part of a band below the value stays visible. */
const MOD_ARC_R = 21;

/** Angular width of the live-position tick, in degrees of the knob's sweep. */
const MARKER_DEG = 7;

/**
 * Where a param's value arc starts, as a normalized position: the point where the
 * control does nothing (knob-arc-origin.md REQ-the-arc-runs-from-the-origin). Zero for
 * a range symmetric around it, the right end for a param that rests at its maximum,
 * the left end for everything else.
 */
export function arcOrigin(def: ParamDef): number {
  if (def.restsAtMax) return 1;
  return def.min === -def.max ? toNorm(def, 0) : 0;
}

export class Knob {
  readonly el: HTMLElement;
  private readonly indicator: HTMLElement;
  private readonly arc: SVGCircleElement;
  private readonly valueLabel: HTMLElement;
  /** The drag target and the keyboard slider (knob-keyboard-access.md). */
  private readonly dial: HTMLElement;
  private readonly def: ParamDef;
  private unsubscribe: () => void = () => {};
  private dragging = false;
  /** The pointer driving the drag — a window listener hears every finger
   *  (runtime-performance REQ-a-drag-follows-only-its-own-pointer). */
  private dragPointer = -1;
  /** Where that pointer was captured — its capture is how a live drag is told
   *  from one whose pointerup was lost. */
  private captureEl: Element | null = null;
  private startY = 0;
  private startValue = 0;
  /** The dragging pointer's last Y — where the drag re-anchors when its sensitivity changes. */
  private lastY = 0;
  /** The pixels-per-travel the drag was last measured at (knob-drag.md REQ-a-change-of-sensitivity-never-jumps). */
  private dragPx = KNOB_DRAG_PX;
  /** Further fingers resting on the dial: while any is down the drag is fine
   *  (knob-drag.md REQ-a-second-finger-makes-the-drag-fine). */
  private readonly fineFingers = new Set<number>();
  private lastTap = 0;
  private disabled = false;
  private circumference: number;
  /** Soft ceiling as a normalized position — converted once on set, not per
   *  frame. `1` (the default) means no ceiling. See `setUiMax`. */
  private uiMaxNorm = 1;
  /** Where the value arc starts — see `arcOrigin`. */
  private readonly origin: number;
  /** The dead-travel marker, built on demand — see `paintDead`. */
  private dead: SVGCircleElement | null = null;
  /**
   * The tempo lock, on the handful of params that have one (tempo-lock.md REQ-one-table-declares-lockable-params).
   * `undefined` for every other knob, which therefore grows no extra node and
   * takes no extra subscription.
   */
  private lock: TempoLock | undefined;
  /**
   * The modulation range arc, built on demand — most knobs never have one, and a
   * knob nothing modulates must cost nothing (mod-matrix.md REQ-depth-is-in-the-destinations-unit).
   */
  private modArc: SVGCircleElement | null = null;
  /** Reach of the routes pointed here below and above the value, in **param
   *  units**. Both 0 = no arc. */
  private modDown = 0;
  private modUp = 0;
  private lastModDash = '';
  /**
   * Live position inside the band, from sources the main thread already knows — the
   * mod wheel today. `null` when there are none, which is the usual case.
   */
  private modOffset: number | null = null;
  private modMarker: SVGCircleElement | null = null;
  private lastMarkerDash = '';
  /** -1 when every route here is inverted; 0 when mixed or none; 1 when all positive. */
  private modSign: -1 | 0 | 1 = 0;
  /** Last values actually written to the DOM — see `render`. */
  private lastDeg = '';
  private lastDash = '';
  private lastDashOffset = '';
  private lastLabel = '';
  /** The label as built, and the text node that shows it — `setFace` swaps the
   *  text without touching a tempo-lock glyph that may sit beside it. */
  private readonly baseLabel: string;
  private readonly labelNode: Text;
  /** A face's readout format, over the registry's (`setFace`). */
  private faceFormat: ((v: number) => string) | undefined;

  constructor(private readonly opts: KnobOptions) {
    const bus = opts.bus;
    const def = bus.def(opts.paramId);
    if (!def) throw new Error(`Unknown param: ${opts.paramId}`);
    this.def = def;
    this.origin = arcOrigin(def);

    this.el = document.createElement('div');
    this.el.className = styles.root!;
    this.el.dataset.testid = `knob-${opts.paramId}`;
    if (opts.size) this.el.style.setProperty('--knob-size', `${opts.size}px`);
    const label = document.createElement('div');
    label.className = styles.label!;
    const labelText = opts.label ?? this.deriveLabel(opts.paramId);
    this.baseLabel = labelText;
    this.labelNode = document.createTextNode(labelText);
    label.appendChild(this.labelNode);
    this.el.appendChild(label);

    if (opts.inline) {
      this.el.classList.add(styles.inline!);
      // The text label is dropped on a narrow viewport (knob.module.css), so the
      // name has to survive somewhere the pointer and a screen reader can reach.
      this.el.title = labelText;
    }

    const dial = document.createElement('div');
    // A global class alongside the module one, the `switch-label` idiom: the dial
    // is where the drag actually lands, and with `inline` it is no longer at the
    // root's centre — so a test (or anything else outside this module) needs a
    // stable way to point at it. See src/ui/styles/CLAUDE.md.
    dial.className = `knob-dial ${styles.dial!}`;

    this.indicator = document.createElement('div');
    this.indicator.className = styles.indicator!;
    dial.appendChild(this.indicator);

    const svgNS = SVG_NS;
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', styles.arc!);
    svg.setAttribute('viewBox', '0 0 56 56');
    const trackCircle = document.createElementNS(svgNS, 'circle');
    trackCircle.setAttribute('class', styles.track!);
    trackCircle.setAttribute('cx', '28');
    trackCircle.setAttribute('cy', '28');
    trackCircle.setAttribute('r', '26');
    const valueCircle = document.createElementNS(svgNS, 'circle');
    valueCircle.setAttribute('class', styles.value!);
    valueCircle.setAttribute('cx', '28');
    valueCircle.setAttribute('cy', '28');
    valueCircle.setAttribute('r', '26');
    this.circumference = 2 * Math.PI * 26;
    const dashOn = (this.circumference * SWEEP_DEG) / 360;
    const dashOff = this.circumference - dashOn;
    valueCircle.setAttribute('stroke-dasharray', `${dashOn} ${dashOff}`);
    // Rotate so the sweep starts at -140° from top
    valueCircle.setAttribute('transform', `rotate(${90 + (360 - SWEEP_DEG) / 2} 28 28)`);
    trackCircle.setAttribute('stroke-dasharray', `${dashOn} ${dashOff}`);
    trackCircle.setAttribute('transform', `rotate(${90 + (360 - SWEEP_DEG) / 2} 28 28)`);
    svg.appendChild(trackCircle);
    svg.appendChild(valueCircle);
    dial.appendChild(svg);

    this.arc = valueCircle;
    this.el.appendChild(dial);

    this.valueLabel = document.createElement('div');
    this.valueLabel.className = styles.num!;
    this.el.appendChild(this.valueLabel);

    // Drag listeners are attached to `window` on pointerdown and removed on
    // pointerup/destroy (see specs/recipes/add-a-ui-component.md) — a
    // constructor-attached window listener would leak on every rebuilt Knob
    // (the drum tuning strip rebuilds on track change) and run on every page
    // pointer move.
    dial.addEventListener('pointerdown', this.onPointerDown);

    // A focusable slider (knob-keyboard-access.md REQ-a-knob-is-a-focusable-slider). The dial, not the
    // root: it is what the pointer drags, and a tempo-locked knob hides it —
    // taking it out of the tab order with it, so the lock chip is reached instead.
    this.dial = dial;
    dial.setAttribute('role', 'slider');
    dial.tabIndex = 0;
    dial.setAttribute('aria-label', labelText);
    dial.setAttribute('aria-valuemin', String(def.min));
    dial.setAttribute('aria-valuemax', String(def.max));
    dial.addEventListener('keydown', this.onKeyDown);

    // Before the subscribe: `subscribe` fires immediately, so the very first
    // paint already honours the ceiling and no separate repaint is needed.
    if (opts.uiMax !== undefined) this.applyUiMax(opts.uiMax);

    // Self-wiring, ADR-008 — the same shape as the `modDepthDeps` block below:
    // the knob asks whether its *own* param can be locked to the tempo and grows
    // the control only if so (tempo-lock.md REQ-one-table-declares-lockable-params). Almost none can, so almost
    // every knob builds nothing here. Before the value subscription, so the very
    // first paint already shows the derived readout.
    const quantity = tempoLockFor(opts.paramId);
    if (quantity !== undefined) {
      const lock = createTempoLock({
        bus,
        paramId: opts.paramId,
        quantity,
        label: labelText,
        host: {
          setSynced: (on) => this.el.classList.toggle('synced', on),
          repaint: () => this.render(bus.get(opts.paramId)),
        },
      });
      this.lock = lock;
      // The glyph hangs in the gutter to the left of the label; the chip is a
      // **sibling** of the dial, never a child — the drag listener lives on the
      // dial, so a chip inside it would start a drag (tempo-lock.md REQ-locked-the-division-replaces-the-dial).
      this.el.classList.add(styles.hasLock!);
      label.insertBefore(lock.lock, label.firstChild);
      this.el.insertBefore(lock.chip, this.valueLabel);
      // `createTempoLock` paints once from its own immediate subscription fire,
      // which lands before `this.lock` exists — so the readout it produced is the
      // raw param value. Repaint now that the lock can be consulted.
      this.render(bus.get(opts.paramId));
    }

    this.unsubscribe = bus.subscribe(opts.paramId, (v) => this.render(v));

    // Self-wiring, ADR-008: the knob asks whether anything can modulate *it* and
    // subscribes only if so. `modDepthDeps` is empty for all but a handful of params,
    // so the ~100 knobs on the faceplate overwhelmingly subscribe to nothing here.
    const deps = modDepthDeps(opts.paramId);
    if (deps.length > 0) {
      const read = (id: string): number => bus.get(id);
      const refresh = (): void => {
        const reach = modReachFor(opts.paramId, read);
        this.setModReach(reach.down, reach.up);
        this.setModOffset(modOffsetFor(opts.paramId, read));
        // The band itself carries the sign, so an inverted route is visible on the
        // faceplate with the matrix window shut (mod-matrix.md REQ-the-bands-direction-has-a-colour).
        this.setModSign(modSignFor(opts.paramId, read));
      };
      const unsubs = deps.map((id) => bus.subscribe(id, refresh));
      const dropValue = this.unsubscribe;
      this.unsubscribe = (): void => {
        dropValue();
        for (const u of unsubs) u();
      };
    }
  }

  /**
   * Paint the dial. Each of the three writes is guarded on what it is about to
   * *write* rather than on the incoming value, so the DOM never lags behind the
   * latest value at the resolution actually rendered (the same discipline as
   * `Scope.mirrorPeak` and `StepButton.setViz`; runtime-performance.md REQ-dom-writes-are-guarded-on-what-is-rendered).
   *
   * This matters because a knob is not only dragged: the motion sequencer
   * automates up to four params at frame rate, and a slow sweep re-writes the
   * same rounded angle and the same formatted string for many frames running.
   * The angle is rounded to ROTATION_PRECISION first — finer than a knob 56 px
   * across can show — which is what turns "almost always different" into
   * "usually the same".
   */
  private render(value: number): void {
    const norm = this.normalize(value);
    const startDeg = -SWEEP_DEG / 2;
    const deg = (startDeg + norm * SWEEP_DEG).toFixed(ROTATION_PRECISION);
    if (deg !== this.lastDeg) {
      this.lastDeg = deg;
      this.indicator.style.transform = `translateX(-50%) rotate(${deg}deg)`;
    }

    // The arc runs between the origin and the value, whichever side that is
    // (knob-arc-origin.md REQ-the-arc-runs-from-the-origin).
    // It — and only it — stops at the soft ceiling
    // (knob-soft-ceiling.md REQ-soft-ceiling-is-paint-only). Capping *before* the `lastDash` guard means a
    // value moving around above the ceiling writes nothing at all, so a capped
    // knob is cheaper to automate than an uncapped one, never dearer (REQ-ceiling-applies-before-repaint-guard).
    const dashOn = (this.circumference * SWEEP_DEG) / 360;
    const from = Math.min(this.origin, norm);
    const to = Math.min(Math.max(this.origin, norm), this.uiMaxNorm);
    const visible = dashOn * Math.max(0, to - from);
    const dash = `${visible.toFixed(ARC_PRECISION)} ${(this.circumference - visible).toFixed(ARC_PRECISION)}`;
    if (dash !== this.lastDash) {
      this.lastDash = dash;
      this.arc.setAttribute('stroke-dasharray', dash);
    }
    // `0 -` keeps a left-filling arc at "0.00" rather than "-0.00".
    const offset = (0 - dashOn * from).toFixed(ARC_PRECISION);
    if (offset !== this.lastDashOffset) {
      this.lastDashOffset = offset;
      this.arc.setAttribute('stroke-dashoffset', offset);
    }

    // While tempo-locked the knob is not what sets the value, so the readout
    // shows the one that is — `2.67Hz`, `375ms` — formatted through the param's
    // own `format` (tempo-lock.md REQ-locked-the-division-replaces-the-dial). The dial is off screen in that state,
    // so the arc and pointer above keep tracking the stored value undisturbed.
    const label = this.formatValue(this.lock?.effectiveValue() ?? value);
    if (label !== this.lastLabel) {
      this.lastLabel = label;
      this.valueLabel.textContent = label;
      // Behind the readout's own guard (knob-keyboard-access.md REQ-the-aria-value-is-written-like-the-dial),
      // so an automated sweep writes these no more often than the label.
      this.dial.setAttribute('aria-valuenow', String(value));
      this.dial.setAttribute('aria-valuetext', label);
    }

    if (this.modDown > 0 || this.modUp > 0) this.paintModRange(value);
    if (this.modOffset !== null) this.paintModMarker(value);
  }

  /**
   * A tick showing where a **main-thread-knowable** source currently has this param —
   * the mod wheel (mod-matrix.md REQ-a-modulated-knob-shows-its-reach).
   *
   * The band alone says how far a route *can* move the knob; for a control the player
   * is holding, that reads as nothing happening. This is the one source whose live
   * value costs nothing to know, so it is the one that gets a position.
   */
  private paintModMarker(value: number): void {
    const circ = 2 * Math.PI * MOD_ARC_R;
    const dashOn = (circ * SWEEP_DEG) / 360;
    const at = clamp01(this.normalize(value + (this.modOffset ?? 0)));
    const seg = (dashOn * MARKER_DEG) / SWEEP_DEG;
    // Centred on the position, so it does not drift off the end at the extremes.
    const start = Math.max(0, Math.min(dashOn - seg, dashOn * at - seg / 2));
    const dash = `${seg.toFixed(ARC_PRECISION)} ${(circ - seg).toFixed(ARC_PRECISION)}`;
    const offset = (-start).toFixed(ARC_PRECISION);
    const key = `${dash}|${offset}`;
    if (key === this.lastMarkerDash) return;
    this.lastMarkerDash = key;
    const m = this.ensureModMarker();
    m.setAttribute('stroke-dasharray', dash);
    m.setAttribute('stroke-dashoffset', offset);
  }

  private ensureModMarker(): SVGCircleElement {
    if (this.modMarker) return this.modMarker;
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', styles.modMarker!);
    c.setAttribute('cx', '28');
    c.setAttribute('cy', '28');
    c.setAttribute('r', String(MOD_ARC_R));
    c.setAttribute('transform', `rotate(${90 + (360 - SWEEP_DEG) / 2} 28 28)`);
    // Above the band it rides in, below the value arc.
    this.arc.parentNode!.insertBefore(c, this.arc);
    this.modMarker = c;
    return c;
  }

  /** Colour the band and tick by which way the routes push (REQ-the-bands-direction-has-a-colour). */
  setModSign(sign: -1 | 0 | 1): void {
    if (sign === this.modSign) return;
    this.modSign = sign;
    this.el.classList.toggle(styles.modPos!, sign === 1);
    this.el.classList.toggle(styles.modNeg!, sign === -1);
  }

  /**
   * Set the live position, in **param units** offset from the knob's own value, or
   * `null` when no main-thread-knowable source targets this param.
   */
  setModOffset(offset: number | null): void {
    if (offset === this.modOffset) return;
    this.modOffset = offset;
    if (offset === null) {
      this.modMarker?.remove();
      this.modMarker = null;
      this.lastMarkerDash = '';
      return;
    }
    this.lastMarkerDash = '';
    this.render(this.opts.bus.get(this.opts.paramId));
  }

  /**
   * The band modulation can move this knob over, `value - down` to `value + up`,
   * drawn behind the value arc (mod-matrix.md REQ-a-modulated-knob-shows-its-reach).
   *
   * Both ends are converted through the param's own taper rather than offsetting the
   * normalized position, so the arc is honest on a `power`-tapered knob like
   * `filter.resonance`, where equal param steps are not equal travel.
   *
   * This shows **reach, not position**. Where modulation currently *is* lives on the
   * audio thread and is per-voice — eight voices have eight different filter-envelope
   * values — so drawing it would need a port message per frame and an answer to
   * "which voice?". Reach costs nothing and answers the question a player actually
   * has: how far will this move?
   */
  private paintModRange(value: number): void {
    // Its own, smaller circumference: the band rides an INNER ring (MOD_ARC_R), not
    // the value arc's radius. Sharing the radius put the value arc on top of the
    // band's lower half, so an LFO route — which swings both ways — read as
    // one-sided headroom.
    const circ = 2 * Math.PI * MOD_ARC_R;
    const dashOn = (circ * SWEEP_DEG) / 360;
    const lo = clamp01(this.normalize(value - this.modDown));
    const hi = clamp01(this.normalize(value + this.modUp));
    const seg = dashOn * Math.max(0, hi - lo);
    const dash = `${seg.toFixed(ARC_PRECISION)} ${(circ - seg).toFixed(ARC_PRECISION)}`;
    const offset = (-dashOn * lo).toFixed(ARC_PRECISION);
    const key = `${dash}|${offset}`;
    if (key === this.lastModDash) return;
    this.lastModDash = key;
    const arc = this.ensureModArc();
    arc.setAttribute('stroke-dasharray', dash);
    arc.setAttribute('stroke-dashoffset', offset);
  }

  private ensureModArc(): SVGCircleElement {
    if (this.modArc) return this.modArc;
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', styles.modRange!);
    c.setAttribute('cx', '28');
    c.setAttribute('cy', '28');
    c.setAttribute('r', String(MOD_ARC_R));
    c.setAttribute('transform', `rotate(${90 + (360 - SWEEP_DEG) / 2} 28 28)`);
    // Behind the value arc: the value is what you set, the band is context.
    this.arc.parentNode!.insertBefore(c, this.arc);
    this.modArc = c;
    return c;
  }

  /**
   * Set how far modulation can move this knob down and up from its value, in
   * **param units**, each >= 0. `0, 0` removes the arc. Called by the self-wiring in
   * the constructor; also usable directly.
   */
  setModReach(down: number, up: number): void {
    if (down === this.modDown && up === this.modUp) return;
    this.modDown = down;
    this.modUp = up;
    if (down === 0 && up === 0) {
      this.modArc?.remove();
      this.modArc = null;
      this.lastModDash = '';
      return;
    }
    this.lastModDash = '';                       // force a repaint at the new reach
    this.render(this.opts.bus.get(this.opts.paramId));
  }

  private normalize(v: number): number {
    return toNorm(this.def, v);
  }

  private denormalize(n: number): number {
    return fromNorm(this.def, n);
  }

  private formatValue(v: number): string {
    return this.faceFormat ? this.faceFormat(v) : formatParam(this.def, v);
  }

  private deriveLabel(id: string): string {
    return id.split('.').pop()!.toUpperCase();
  }

  /**
   * Set (or clear, with `null`) the soft ceiling — the point past which the
   * value arc stops filling (knob-soft-ceiling.md REQ-ceiling-is-settable-later). Given in **param
   * units**, so `setUiMax(10)` on `lfo.rate` caps the arc at 10 Hz.
   *
   * Use this where the ceiling only applies in some states — the LFO RATE knob
   * is capped only while `lfo.dest === pulse`, because that is the only path the
   * engine clamps (oscillators.md REQ-pwm-rate-is-clamped). Where a control is inert *entirely*,
   * `setDisabled` is the right treatment instead (knob-soft-ceiling.md REQ-ceiling-is-for-inert-upper-travel): a soft ceiling says
   * "this part of the travel does nothing", dimming says "none of it does".
   */
  setUiMax(max: number | null): void {
    if (!this.applyUiMax(max)) return;
    this.render(this.opts.bus.get(this.opts.paramId));
  }

  /** Shared by the constructor and `setUiMax`; returns whether it changed. The
   *  constructor skips the repaint because `subscribe` is about to paint anyway. */
  private applyUiMax(max: number | null): boolean {
    // `toNorm` does not clamp (only `fromNorm` does), so a ceiling outside
    // [min, max] is clamped here rather than producing an arc past full.
    const n = max === null ? 1 : clamp01(toNorm(this.def, max));
    if (n === this.uiMaxNorm) return false;
    this.uiMaxNorm = n;
    if (max === null || n >= 1) {
      delete this.el.dataset.uimax;
      this.dead?.remove();
      this.dead = null;
    } else {
      this.el.dataset.uimax = String(max);
      this.paintDead(n);
    }
    return true;
  }

  /**
   * Draw the dead travel: a dim red arc from the ceiling to the end of the sweep
   * (knob-soft-ceiling.md REQ-capped-region-is-marked). Built on demand and inserted *under* the value
   * arc, so a knob with no ceiling carries no extra node.
   *
   * Unlike `.track`/`.value` this arc does not start at the sweep origin, so it
   * needs a `stroke-dashoffset` — negative, which delays where the dash begins.
   * It depends only on the ceiling, never on the value, so it is painted here
   * rather than in `render` and costs nothing on the automation path.
   */
  private paintDead(n: number): void {
    if (!this.dead) {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('class', styles.dead!);
      c.setAttribute('cx', '28');
      c.setAttribute('cy', '28');
      c.setAttribute('r', '26');
      c.setAttribute('transform', `rotate(${90 + (360 - SWEEP_DEG) / 2} 28 28)`);
      this.arc.parentNode!.insertBefore(c, this.arc);
      this.dead = c;
    }
    const dashOn = (this.circumference * SWEEP_DEG) / 360;
    const len = dashOn * (1 - n);
    this.dead.setAttribute(
      'stroke-dasharray',
      `${len.toFixed(ARC_PRECISION)} ${(this.circumference - len).toFixed(ARC_PRECISION)}`,
    );
    this.dead.setAttribute('stroke-dashoffset', (-(dashOn * n)).toFixed(ARC_PRECISION));
  }

  /** The param this knob drives. */
  get paramId(): string { return this.opts.paramId; }

  /**
   * Disable input (e.g. the BPM knob while slaved — midi-clock-sync REQ-the-bpm-knob-shows-slaved):
   * dims the control and blocks both dragging and the double-tap reset. The bus
   * value still repaints, so the dial keeps reflecting the (external) value.
   */
  setDisabled(on: boolean): void {
    this.disabled = on;
    this.el.classList.toggle(styles.disabled!, on);
    this.el.setAttribute('aria-disabled', String(on));
  }

  /**
   * Show this knob under another name and readout — the same param, read the way
   * the current mode reads it (filter-models.md REQ-each-model-has-a-knob-face:
   * SHAPE as VOWEL under one filter model). An omitted field is the knob as
   * built. Display only: the param, its range and its taper do not change.
   */
  setFace(face: { label?: string; format?: (v: number) => string }): void {
    const text = face.label ?? this.baseLabel;
    if (this.labelNode.data !== text) {
      this.labelNode.data = text;
      this.dial.setAttribute('aria-label', text);
      if (this.opts.inline) this.el.title = text;
    }
    if (face.format === this.faceFormat) return;
    this.faceFormat = face.format;
    this.lastLabel = ''; // the readout guard would otherwise keep the old format's string
    this.render(this.opts.bus.get(this.opts.paramId));
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.disabled) return; // blocks drag AND double-tap reset
    if (this.dragging) {
      if (e.pointerId !== this.dragPointer && dragStillHeld(this.captureEl, this.dragPointer)) {
        // A second finger on a knob already held: it drives nothing, but makes
        // the drag fine until it lifts (knob-drag.md REQ-a-second-finger-makes-the-drag-fine).
        e.preventDefault();
        this.fineFingers.add(e.pointerId);
        this.el.classList.add(styles.fine!);
        this.measure(e.shiftKey);
        return;
      }
      // Its pointerup was lost: this touch takes over. A mouse comes back under the same
      // id, and must not count as a second touch (param-holds.md).
      this.endDrag();
    }
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    this.captureEl = e.target as Element;

    const now = performance.now();
    if (now - this.lastTap < DOUBLE_TAP_MS) {
      // Reset to the active preset/song value if one set it, else the global
      // default (see specs/features/param-reset-baseline.md).
      this.opts.bus.reset(this.opts.paramId);
      this.lastTap = 0;
      return;
    }
    this.lastTap = now;

    this.dragging = true;
    // The hand is heard over a motion lane until it lets go (param-holds.md).
    this.opts.bus.touch(this.opts.paramId);
    this.dragPointer = e.pointerId;
    this.startY = e.clientY;
    this.lastY = e.clientY;
    this.startValue = this.opts.bus.get(this.opts.paramId);
    this.dragPx = this.sensitivity(e.shiftKey);
    this.el.classList.add('dragging');
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
  };

  /**
   * The keys a focused knob owns (knob-keyboard-access.md REQ-the-keys-a-focused-knob-owns). Each goes
   * through `bus.set` like a drag, and is consumed so neither the page nor the
   * global shortcuts see it — `Home` would seek, Shift+arrows move a bar,
   * `Delete` clear a step. Every other key passes through: a letter still plays.
   */
  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const { bus, paramId } = this.opts;
    const discrete = this.def.taper === 'discrete';
    // 1 % of travel, a quarter of that with Shift (the drag's 200 : 600 fine
    // ratio, rounded to a keyboard notch), 10 % a page; a discrete param moves
    // exactly one step for any of them.
    const nudge = (fraction: number, dir: 1 | -1): void => {
      const v = bus.get(paramId);
      if (discrete) {
        bus.set(paramId, v + dir * (this.def.step ?? 1));
        return;
      }
      bus.set(paramId, this.denormalize(this.normalize(v) + dir * fraction));
    };
    const fine = e.shiftKey ? 0.0025 : 0.01;
    switch (e.key) {
      case 'ArrowUp': case 'ArrowRight': nudge(fine, 1); break;
      case 'ArrowDown': case 'ArrowLeft': nudge(fine, -1); break;
      case 'PageUp': nudge(0.1, 1); break;
      case 'PageDown': nudge(0.1, -1); break;
      case 'Home': bus.set(paramId, this.def.min); break;
      case 'End': bus.set(paramId, this.def.max); break;
      // The double-tap's reset, so the keyboard reaches the preset/song value.
      case 'Delete': case 'Backspace': bus.reset(paramId); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  /** Pixels for the whole travel right now: fine with Shift or a resting finger. */
  private sensitivity(shift: boolean): number {
    return shift || this.fineFingers.size > 0 ? KNOB_FINE_DRAG_PX : KNOB_DRAG_PX;
  }

  /**
   * Re-anchor the drag where it is when its sensitivity changes, so switching
   * between coarse and fine moves the value by nothing
   * (knob-drag.md REQ-a-change-of-sensitivity-never-jumps).
   */
  private measure(shift: boolean): void {
    const px = this.sensitivity(shift);
    if (px === this.dragPx) return;
    this.dragPx = px;
    this.startY = this.lastY;
    this.startValue = this.opts.bus.get(this.opts.paramId);
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || e.pointerId !== this.dragPointer) return;
    this.measure(e.shiftKey);
    this.lastY = e.clientY;
    const deltaNorm = (this.startY - e.clientY) / this.dragPx;
    const startNorm = this.normalize(this.startValue);
    const newValue = this.denormalize(startNorm + deltaNorm);
    this.opts.bus.set(this.opts.paramId, newValue);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.dragging && e.pointerId !== this.dragPointer) {
      // Another finger lifted. A resting one takes its fine mode with it.
      if (this.fineFingers.delete(e.pointerId)) {
        if (this.fineFingers.size === 0) this.el.classList.remove(styles.fine!);
        this.measure(e.shiftKey);
      }
      return;
    }
    this.endDrag();
  };

  private endDrag(): void {
    this.detachDragListeners();
    this.fineFingers.clear();
    this.el.classList.remove(styles.fine!);
    if (!this.dragging) return;
    this.dragging = false;
    this.opts.bus.untouch(this.opts.paramId);
    this.el.classList.remove('dragging');
  }

  private detachDragListeners(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
  }

  destroy(): void {
    this.unsubscribe();
    this.endDrag();
    this.lock?.destroy();
  }
}

/**
 * Dim the knobs among `knobs` driving `${prefix}.<param>` for a `param` in
 * `overrides`, while `${prefix}.mode` is at any index but 0
 * (chorus.md REQ-the-chorus-mode-overrides-rate-and-depth). Dimmed, not
 * hidden: the dial still shows the stored value the mode is ignoring, which is
 * the value that comes back at index 0. Picked by param, never by position.
 */
export function dimWhileModeSet(
  bus: ParamBus,
  prefix: string,
  overrides: readonly string[],
  knobs: readonly Knob[],
): void {
  dimWhileParamIs(bus, `${prefix}.mode`, (v) => Math.round(v) !== 0, overrides.map((p) => `${prefix}.${p}`), knobs);
}

/**
 * Dim the knobs among `knobs` whose param is in `paramIds` while `controlId`'s
 * value satisfies `dim` — e.g. the delay's CHAR while TYPE is DIGITAL
 * (delay-types.md REQ-type-is-a-header-dropdown-and-char-a-knob). Dimmed, not
 * hidden, for {@link dimWhileModeSet}'s reason. Picked by param, never by position.
 */
export function dimWhileParamIs(
  bus: ParamBus,
  controlId: string,
  dim: (v: number) => boolean,
  paramIds: readonly string[],
  knobs: readonly Knob[],
): void {
  const ids = new Set(paramIds);
  const dimmed = knobs.filter((k) => ids.has(k.paramId));
  bus.subscribe(controlId, (v) => {
    const off = dim(v);
    for (const k of dimmed) k.setDisabled(off);
  });
}
