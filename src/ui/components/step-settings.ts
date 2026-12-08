import switchStyles from '../styles/switch.module.css';
import styles from '../styles/step-settings.module.css';
import {
  BEND_SHAPES, type SeqStep, type StepSettings, type TriggerCell, type SamplerStep,
} from '../../state/patterns';
import { BEND_MAX, MICRO_MAX, MICRO_UNITS, MAX_RATCHET, STEP_PITCH_MAX, SLICE_MAX } from '../../state/limits';
import { createButton } from './button';
import type { StepButton } from './step-button';
import { plural } from '../../utils/format';
import { clamp01 } from '../../utils/math';
import { dragStillHeld } from './pointer-drag';
import { UI_ICONS } from './ui-icons';
import { onPress } from '../press'; // touch-press.md

/**
 * Per-step settings edit row shared by the sequencer, drum and sampler
 * panels: velocity / gate / prob / micro sliders, the ratchet 1–4 group and the
 * tie LED button. The panel owns the selection cursor and hands in get/set for
 * the selected step; extra controls (the seq's note picker) can be prepended
 * into `el`. Testids: `<prefix>-vel/-gate/-prob/-micro/-ratchet(-<n>)/-tie`, plus
 * `<prefix>-bend` and `<prefix>-bend-scoop/-fall` when `bend` is passed (the seq),
 * `<prefix>-pitch` and `<prefix>-slice` when `sampler` is passed.
 */
/** The seq-only bend fields (step-settings.md REQ-a-seq-step-carries-a-bend). */
type BendFields = Pick<SeqStep, 'bend' | 'bendShape'>;
/** The sampler-only locks (sampler-step-locks.md REQ-a-sampler-step-carries-two-locks). */
type LockFields = Pick<SamplerStep, 'pitch' | 'slice'>;

export interface StepSettingsEditorOptions {
  testidPrefix: string; // 'seq' | 'drum' | 'sampler'
  get: () => StepSettings | undefined;
  set: (patch: Partial<StepSettings>) => void;
  gateMin?: number; // default 0.05
  /** The seq's bend controls; absent on the drum and sampler rows, which have no
   *  pitched voice to bend (step-settings.md REQ-a-seq-step-carries-a-bend). */
  bend?: {
    get: () => BendFields | undefined;
    set: (patch: Partial<BendFields>) => void;
  };
  /** The sampler's Pitch and Slice locks (step-settings.md
   *  REQ-the-sampler-row-carries-its-locks). `sliceCount` is the selected slot's
   *  SLICES, read on every refresh, so the readout says which part plays. */
  sampler?: {
    get: () => LockFields | undefined;
    set: (patch: Partial<LockFields>) => void;
    sliceCount: () => number;
  };
}

export class StepSettingsEditor {
  readonly el: HTMLElement;
  private readonly refreshers: Array<() => void> = [];

  constructor(opts: StepSettingsEditorOptions) {
    const { testidPrefix: prefix, get, set, gateMin = 0.05 } = opts;
    this.el = document.createElement('div');
    this.el.className = styles.edit!;

    const velSlider = makeSlider('Velocity', 0, 1, () => get()?.velocity ?? 0.8,
      (v) => set({ velocity: v }));
    velSlider.el.dataset.testid = `${prefix}-vel`;
    this.el.appendChild(velSlider.el);

    const gateSlider = makeSlider('Gate', gateMin, 1, () => get()?.gate ?? 1,
      (v) => set({ gate: v }));
    gateSlider.el.dataset.testid = `${prefix}-gate`;
    this.el.appendChild(gateSlider.el);

    const probSlider = makeSlider('Prob', 0, 1, () => get()?.prob ?? 1,
      (v) => set({ prob: v }));
    probSlider.el.dataset.testid = `${prefix}-prob`;
    this.el.appendChild(probSlider.el);

    // Micro — nudge this one step off the grid, in 1/24 of its own cell
    // (step-settings.md REQ-a-step-carries-a-micro-offset). Bipolar, so it is centre-detented and snapped to
    // the integer notch ladder rather than sweeping continuously like the three
    // above; arrow keys give the single-notch precision a 25-position track
    // cannot (see the spec's gesture inventory).
    const microSlider = makeSlider('Micro', -MICRO_MAX, MICRO_MAX, () => get()?.micro ?? 0,
      (v) => set({ micro: v }), {
        center: true,
        stepper: true,
        snap: 1,
        keyStep: 1,
        resetTo: 0,
        format: microLabel,
        testid: `${prefix}-micro`,
        title: 'Micro-timing — drag, −/+ or the arrow keys to nudge this step early/late;'
          + ' double-click to reset',
        stepTitles: ['Earlier by one notch', 'Later by one notch'],
      });
    this.el.appendChild(microSlider.el);
    this.refreshers.push(microSlider.refresh);

    // Bend — the seq's per-step pitch bend (step-settings.md v5): the Micro
    // slider's factory again, in semitones, then the shape as two labelled
    // buttons (a toggle would read as on/off, and "fall" is not "scoop off").
    if (opts.bend) this.mountBend(prefix, opts.bend);
    // The sampler's per-step locks (sampler-step-locks.md
    // REQ-the-edit-row-carries-pitch-and-slice): the same factory again.
    if (opts.sampler) this.mountLocks(prefix, opts.sampler);

    // Ratchet — 1..4 sub-hits within the step.
    const ratchetCtrl = document.createElement('div');
    ratchetCtrl.className = styles.ctrl!;
    ratchetCtrl.dataset.testid = `${prefix}-ratchet`;
    const ratchetLabel = document.createElement('div');
    ratchetLabel.className = styles.ctrlLabel!;
    ratchetLabel.textContent = 'Ratchet';
    ratchetCtrl.appendChild(ratchetLabel);
    const ratchetBtns: HTMLButtonElement[] = [];
    for (let n = 1; n <= MAX_RATCHET; n++) {
      const b = document.createElement('button');
      b.className = switchStyles.root!;
      b.textContent = String(n);
      b.dataset.testid = `${prefix}-ratchet-${n}`;
      b.title = `${plural(n, 'hit')} per step`;
      onPress(b, () => set({ ratchet: n }));
      ratchetBtns.push(b);
      ratchetCtrl.appendChild(b);
    }
    const refreshRatchet = () => {
      const r = Math.max(1, Math.round(get()?.ratchet ?? 1));
      ratchetBtns.forEach((b, i) => b.classList.toggle('on', i + 1 === r));
    };
    this.el.appendChild(ratchetCtrl);

    // Tie — hold this step into the next (seq: legato/slide; one-shots: skip the choke).
    const tieBtn = createButton({
      label: 'Tie',
      led: true,
      testId: `${prefix}-tie`,
      onClick: () => set({ tie: !get()?.tie }),
    });
    tieBtn.title = 'Tie — hold into the next step';
    const refreshTie = () => tieBtn.classList.toggle('on', !!get()?.tie);
    this.el.appendChild(tieBtn);

    this.refreshers.push(velSlider.refresh, gateSlider.refresh, probSlider.refresh,
      refreshRatchet, refreshTie);
    this.refresh();
  }

  private mountBend(prefix: string, bend: NonNullable<StepSettingsEditorOptions['bend']>): void {
    const slider = makeSlider('Bend', -BEND_MAX, BEND_MAX, () => bend.get()?.bend ?? 0,
      (v) => bend.set({ bend: v }), {
        center: true,
        stepper: true,
        snap: 1,
        keyStep: 1,
        resetTo: 0,
        format: semitoneLabel,
        testid: `${prefix}-bend`,
        title: 'Pitch bend — drag, −/+ or the arrow keys to set how many semitones'
          + ' this note bends; double-click for none',
        stepTitles: ['Down a semitone', 'Up a semitone'],
      });
    this.el.appendChild(slider.el);

    const shapeCtrl = document.createElement('div');
    shapeCtrl.className = styles.ctrl!;
    shapeCtrl.dataset.testid = `${prefix}-bend-shape`;
    const shapeTitles = {
      scoop: 'Scoop — start the bend away and slide onto the note',
      fall: 'Fall — start on the note and bend away from it',
    } as const;
    const shapeBtns = BEND_SHAPES.map((shape) => {
      const b = document.createElement('button');
      b.className = switchStyles.root!;
      b.textContent = shape === 'scoop' ? 'Scoop' : 'Fall';
      b.dataset.testid = `${prefix}-bend-${shape}`;
      b.title = shapeTitles[shape];
      onPress(b, () => bend.set({ bendShape: shape }));
      shapeCtrl.appendChild(b);
      return b;
    });
    this.el.appendChild(shapeCtrl);

    this.refreshers.push(slider.refresh, () => {
      const s = bend.get();
      const shape = s?.bendShape ?? 'scoop';
      shapeBtns.forEach((b, i) => b.classList.toggle('on', BEND_SHAPES[i] === shape));
      // Still editable at bend 0 — shape first, amount second is a fine order —
      // but dimmed, because it is not audible yet.
      shapeCtrl.classList.toggle(styles.inert!, !s?.bend);
    });
  }

  private mountLocks(prefix: string, lock: NonNullable<StepSettingsEditorOptions['sampler']>): void {
    const pitch = makeSlider('Pitch', -STEP_PITCH_MAX, STEP_PITCH_MAX, () => lock.get()?.pitch ?? 0,
      (v) => lock.set({ pitch: v }), {
        center: true,
        stepper: true,
        snap: 1,
        keyStep: 1,
        resetTo: 0,
        format: semitoneLabel,
        testid: `${prefix}-pitch`,
        title: 'Step pitch — drag, −/+ or the arrow keys to transpose this step'
          + ' against the slot; double-click for none',
        stepTitles: ['Down a semitone', 'Up a semitone'],
      });
    this.el.appendChild(pitch.el);

    const slice = makeSlider('Slice', 0, SLICE_MAX, () => lock.get()?.slice ?? 0,
      (v) => lock.set({ slice: v }), {
        stepper: true,
        snap: 1,
        keyStep: 1,
        resetTo: 0,
        format: (v) => sliceReadout(v, lock.sliceCount()),
        testid: `${prefix}-slice`,
        title: 'Slice — which part of the slot this step plays, once the slot has'
          + ' SLICES; drag, −/+ or the arrow keys; double-click for the whole sample',
        stepTitles: ['Previous slice', 'Next slice'],
      });
    this.el.appendChild(slice.el);

    this.refreshers.push(pitch.refresh, slice.refresh, () => {
      // Still editable while inert — pick the slice, then set SLICES — but
      // dimmed, because it is not audible yet (the Bend shape's rule).
      const k = lock.get()?.slice ?? 0;
      slice.el.classList.toggle(styles.inert!, k === 0 || lock.sliceCount() <= 1);
    });
  }

  /** Repaint every control from the current selected step. */
  refresh(): void {
    for (const fn of this.refreshers) fn();
  }
}

/** The Micro readout: `0`, `+3/24`, `-12/24` — notches over the ladder they sit
 *  on, the fraction-of-a-step idiom Elektron's display uses. */
function microLabel(v: number): string {
  return v === 0 ? '0' : `${v > 0 ? '+' : ''}${v}/${MICRO_UNITS}`;
}

/** A semitone readout — the Bend's and the sampler Pitch's: `0`, `+2 st`, `-12 st`. */
function semitoneLabel(v: number): string {
  return v === 0 ? '0' : `${v > 0 ? '+' : ''}${v} st`;
}

/** The part a slice lock plays on a slot of `count` parts, 1-based; 0 when inert. */
function playedSlice(slice: number, count: number): number {
  return slice > 0 && count > 1 ? ((slice - 1) % count) + 1 : 0;
}

/** The Slice readout: `off`; the part that plays as `3/8`; or the bare lock while
 *  the slot has no SLICES, so the value being set is still visible. */
function sliceReadout(v: number, count: number): string {
  if (v === 0) return 'off';
  const part = playedSlice(v, count);
  return part > 0 ? `${part}/${count}` : String(v);
}

/** Tooltip fragment for a step: `vel 80% · gate 50% · prob 100% · ×3 · tie`. */
export function stepTitle(s: StepSettings): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return `vel ${pct(s.velocity)} · gate ${pct(s.gate)} · prob ${pct(s.prob)}`
    + (s.ratchet > 1 ? ` · ×${s.ratchet}` : '')
    + (s.tie ? ' · tie' : '')
    + (s.micro ? ` · micro ${microLabel(s.micro)}` : '')
    + (bendOf(s) ? ` · ${(s as SeqStep).bendShape} ${semitoneLabel(bendOf(s))}` : '');
}

/**
 * A sampler cell's tooltip: `stepTitle` plus its locks as they are heard — the
 * part that plays as `k/N`, nothing for an inert slice — so it agrees with the
 * label and the edit row (sampler-step-locks.md REQ-a-locked-cell-says-what-it-plays).
 * Only the sampler painter calls it, so a drum cell's stray lock is never named.
 */
export function samplerStepTitle(cell: SamplerStep, sliceCount: number): string {
  const part = playedSlice(cell.slice ?? 0, sliceCount);
  return stepTitle(cell)
    + (cell.pitch ? ` · pitch ${semitoneLabel(cell.pitch)}` : '')
    + (part ? ` · slice ${part}/${sliceCount}` : '');
}

/** A step's bend, 0 for a trigger cell (which has none). */
function bendOf(s: StepSettings): number {
  return 'bend' in s ? (s as SeqStep).bend : 0;
}

/**
 * Repaint a one-shot trigger cell (drum track / sampler slot): lit state, the
 * per-step settings viz and the tooltip. The seq panel keeps its own painter —
 * it additionally writes the note name as the button label.
 */
export function paintTriggerCell(sb: StepButton, cell: TriggerCell): void {
  sb.setOn(cell.on);
  sb.setViz(cell);
  sb.el.title = stepTitle(cell);
}

/**
 * A sampler cell's label: what its locks make it play (sampler-step-locks.md
 * REQ-a-locked-cell-says-what-it-plays) — the part that sounds when the slot is
 * sliced, then the pitch: `3`, `+5`, `3 +5`. Empty at the defaults, and a slice
 * lock the slot's SLICES leaves inert shows nothing, because nothing is heard.
 */
export function samplerCellLabel(cell: LockFields, sliceCount: number): string {
  const parts: string[] = [];
  const part = playedSlice(cell.slice ?? 0, sliceCount);
  if (part > 0) parts.push(String(part));
  const pitch = cell.pitch ?? 0;
  if (pitch !== 0) parts.push(`${pitch > 0 ? '+' : ''}${pitch}`);
  return parts.join(' ');
}

/** {@link paintTriggerCell}, plus the label a sampler step's locks write. */
export function paintSamplerCell(sb: StepButton, cell: SamplerStep, sliceCount: number): void {
  paintTriggerCell(sb, cell);
  sb.el.title = samplerStepTitle(cell, sliceCount);
  sb.setLabel(samplerCellLabel(cell, sliceCount));
}

/**
 * Options for the bipolar/stepped variant. Every one is absent for the three
 * unipolar sliders, which keep their exact pre-v3 behaviour.
 */
interface SliderOptions {
  /** Fill grows from the centre rather than the left edge (a bipolar value). */
  center?: boolean;
  /** Flank the track with −/+ buttons, one `keyStep` each. Requires `keyStep`. */
  stepper?: boolean;
  /** Quantise the dragged value to this increment (1 = integer notches). */
  snap?: number;
  /** Make the track focusable and let the arrow keys move by this much. */
  keyStep?: number;
  /** Value a double-click returns to. */
  resetTo?: number;
  /** Readout text; defaults to the normalized percentage. */
  format?: (v: number) => string;
  /** Tooltip on the track — states the gesture, not the noun (ADR-014 law 1). */
  title?: string;
  /** Tooltips for the − and + steppers, in that order. */
  stepTitles?: readonly [string, string];
  /** Mints the root testid plus `-track` / `-dec` / `-inc` / `-value` on the
   *  parts, at the factory rather than per caller (design-an-interaction step 3).
   *  Without it the parts are only reachable positionally, which breaks the
   *  moment the row grows a button. */
  testid?: string;
}

function makeSlider(
  label: string,
  min: number,
  max: number,
  get: () => number,
  set: (v: number) => void,
  opts: SliderOptions = {},
): { el: HTMLElement; refresh(): void } {
  const root = document.createElement('div');
  root.className = styles.slider!;
  if (opts.testid) root.dataset.testid = opts.testid;
  const l = document.createElement('div');
  l.className = styles.sliderLabel!;
  l.textContent = label;
  root.appendChild(l);

  const track = document.createElement('div');
  track.className = styles.sliderTrack! + (opts.center ? ` ${styles.sliderTrackCenter!}` : '');
  if (opts.title) track.title = opts.title;
  if (opts.testid) track.dataset.testid = `${opts.testid}-track`;
  const fill = document.createElement('div');
  fill.className = styles.sliderFill!;
  track.appendChild(fill);

  const valLabel = document.createElement('div');
  valLabel.className = styles.sliderValue!;

  const refresh = () => {
    const v = get();
    const n = (v - min) / (max - min);
    // scaleX, not width — see the .sliderFill comment (compositor, not layout).
    // A centre slider spans between the midpoint and the value, so it also needs
    // an offset: translate to the nearer end, then scale by the distance. Both
    // are still one composited transform.
    if (opts.center) {
      const from = Math.min(0.5, n);
      fill.style.transform = `translateX(${from * 100}%) scaleX(${Math.abs(n - 0.5)})`;
    } else {
      fill.style.transform = `scaleX(${n})`;
    }
    valLabel.textContent = opts.format ? opts.format(v) : `${Math.round(n * 100)}%`;
  };

  /** Snap, clamp, and write only on an actual change — a snapped drag reports the
   *  same notch for most of its moves, and each write is a PatternStore mutation
   *  with an undo entry behind it (pattern-undo.md). */
  const write = (v: number) => {
    const snapped = opts.snap ? Math.round(v / opts.snap) * opts.snap : v;
    const clamped = Math.max(min, Math.min(max, snapped));
    if (opts.snap && clamped === get()) return;
    set(clamped);
    refresh();
  };

  // − and + BRACKET the track rather than sitting at either end of the row: they
  // belong to the thing they move, and the readout still terminates the control
  // the way the unipolar sliders' percentage does.
  const stepBtn = (glyph: string, dir: number, tid: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.className = `${switchStyles.root!} ${styles.stepBtn!}`;
    b.innerHTML = glyph; // a drawn glyph (iconography.md), so it needs a name
    const titles = opts.stepTitles;
    if (titles) b.title = dir > 0 ? titles[1] : titles[0];
    b.setAttribute('aria-label', titles ? b.title : dir > 0 ? 'Increase' : 'Decrease');
    if (opts.testid) b.dataset.testid = `${opts.testid}-${tid}`;
    onPress(b, () => write(get() + dir * (opts.keyStep ?? 1)));
    return b;
  };

  if (opts.stepper) root.appendChild(stepBtn(UI_ICONS.minus, -1, 'dec'));
  root.appendChild(track);
  if (opts.stepper) root.appendChild(stepBtn(UI_ICONS.plus, 1, 'inc'));
  root.appendChild(valLabel);
  if (opts.testid) valLabel.dataset.testid = `${opts.testid}-value`;

  // Drag listeners live on `window` only for the duration of a stroke, attached
  // on pointerdown and removed on up/cancel — the same discipline as Knob and
  // Strip (specs/recipes/add-a-ui-component.md, runtime-performance.md REQ-global-listeners-live-only-for-a-gesture).
  // Held from the constructor instead, three sliders x three editors put nine
  // pointermove handlers on every mouse move anywhere on the page.
  // The track box is measured once per stroke: reading it per move is a forced
  // layout, and the slider cannot move mid-drag.
  let bounds: { left: number; width: number } | null = null;
  // The finger driving the stroke (runtime-performance REQ-a-drag-follows-only-its-own-pointer).
  let pointer = -1;

  const handle = (clientX: number) => {
    if (!bounds || bounds.width === 0) return;
    const n = clamp01((clientX - bounds.left) / bounds.width);
    write(min + n * (max - min));
  };

  const onMove = (e: PointerEvent): void => {
    if (e.pointerId === pointer) handle(e.clientX);
  };
  const endStroke = (): void => {
    bounds = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerId === pointer) endStroke();
  };
  let captureEl: Element | null = null;

  track.addEventListener('pointerdown', (e) => {
    if (bounds) {
      if (dragStillHeld(captureEl, pointer)) return; // one stroke at a time
      endStroke(); // its pointerup was lost: this touch takes over
    }
    const rect = track.getBoundingClientRect();
    bounds = { left: rect.left, width: rect.width };
    pointer = e.pointerId;
    captureEl = e.target as Element;
    captureEl.setPointerCapture?.(e.pointerId);
    handle(e.clientX);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  const keyStep = opts.keyStep;
  if (keyStep !== undefined) {
    track.tabIndex = 0;
    track.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (dir === 0) return;
      write(get() + dir * keyStep);
      e.preventDefault();
      // shortcuts.ts binds its global keys on `window` in the BUBBLE phase and
      // only skips text inputs, so an unstopped Shift+arrow would ALSO move the
      // playhead a bar — one gesture, two outcomes (ADR-014 law 2). (Until
      // input-control.md v17 a bare arrow shifted the octave too.) Stopping here
      // keeps the rule local to the control that owns the keys.
      e.stopPropagation();
    });
  }

  if (opts.resetTo !== undefined) {
    const resetTo = opts.resetTo;
    track.addEventListener('dblclick', (e) => {
      write(resetTo);
      e.preventDefault();
    });
  }

  return { el: root, refresh };
}
