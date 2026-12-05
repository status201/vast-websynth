import type { ParamBus } from '../../state/params';
import {
  DRAW_EDGE_LABELS, DRAW_OSCS, DRAW_WAVE, OSC_WAVE_LABELS, SHAPE_POINTS, drawPointId, type DrawOsc,
} from '../../state/osc-waves';
import { pointsToHarmonics, synthesize } from '../../state/wave-shapes';
import {
  BARS, barsOf, displayPoints, formulaPoints, pointsOfBars, smoothPoints, startPoints, type Bars,
} from '../../state/wave-edit';
import { FORMULA_FUNCTIONS, FORMULA_PRESETS, parseFormula } from '../../state/wave-formula';
import { MAX_FORMULA_CHARS } from '../../state/limits';
import { EditHistory } from '../../state/edit-history';
import { FloatingWindow } from './floating-window';
import { Segmented } from './segmented';
import { Dropdown } from './dropdown';
import { createButton } from './button';
import segmentedStyles from '../styles/segmented.module.css';
import styles from '../styles/wave-editor.module.css';

/** The wave editor (wave-editor.md). Loaded by its button's first press. */

const W = 320;
const H = 140;
const BARS_H = 64;
const START_FROM = 'start from';
const TRY_FUNCTION = 'try a function';
const NAMES: Record<DrawOsc, string> = { osc1: 'OSC 1', osc2: 'OSC 2' };
const otherOsc = (osc: DrawOsc): DrawOsc => (osc === 'osc1' ? 'osc2' : 'osc1');

interface PlotOptions {
  label: string;
  testId: string;
  columns: number;
  height: number;
  /** Where column `i` stands, as a height 0..1 from the bottom. */
  level(i: number): number;
  text(i: number): string;
  begin(): void;
  /** Write columns at these heights; one call per pointer event. */
  set(levels: Map<number, number>): void;
  end(): void;
}

/**
 * A row of columns you draw across, by pointer or keyboard. Both the points and the
 * harmonic bars are one (wave-editor.md "Gesture inventory").
 */
class Plot {
  readonly el: SVGSVGElement;
  private readonly paths: SVGPathElement[];
  private readonly cursor: SVGRectElement;
  private column = 0;
  private last: { column: number; level: number } | null = null;
  /** The pointer drawing now. */
  private pointer: number | null = null;

  constructor(private readonly opts: PlotOptions, pathClasses: string[]) {
    const svg = <K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] =>
      document.createElementNS('http://www.w3.org/2000/svg', tag);
    this.el = svg('svg');
    this.el.setAttribute('class', styles.plot!);
    this.el.setAttribute('viewBox', `0 0 ${W} ${opts.height}`);
    this.el.setAttribute('preserveAspectRatio', 'none');
    this.el.setAttribute('tabindex', '0');
    this.el.setAttribute('role', 'slider');
    this.el.setAttribute('aria-label', opts.label);
    this.el.setAttribute('aria-valuemin', '0');
    this.el.setAttribute('aria-valuemax', '100');
    this.el.dataset.testid = opts.testId;

    this.cursor = svg('rect');
    this.cursor.setAttribute('class', styles.cursor!);
    this.cursor.setAttribute('width', String(W / opts.columns));
    this.cursor.setAttribute('height', String(opts.height));
    this.el.append(this.cursor);
    this.paths = pathClasses.map((c) => {
      const p = svg('path');
      p.setAttribute('class', c);
      this.el.append(p);
      return p;
    });

    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.pointer !== null) return;
      this.pointer = e.pointerId;
      this.el.setPointerCapture?.(e.pointerId);
      opts.begin();
      this.draw(e);
    });
    this.el.addEventListener('pointermove', (e) => { if (e.pointerId === this.pointer) this.draw(e); });
    const up = (e: PointerEvent): void => { if (e.pointerId === this.pointer) this.release(); };
    this.el.addEventListener('pointerup', up);
    this.el.addEventListener('pointercancel', up);
    this.el.addEventListener('keydown', (e) => this.onKey(e));
  }

  /** End the stroke in hand, whether or not its pointer ever reports lifting. */
  release(): void {
    if (this.pointer === null) return;
    this.pointer = null;
    this.last = null;
    this.opts.end();
  }

  /** Every column between the last event and this one, along a straight line. */
  private draw(e: PointerEvent): void {
    // A ratio of two client-space lengths, so no zoom enters it (ui-scale.md).
    const r = this.el.getBoundingClientRect();
    const unit = (v: number): number => Math.min(1, Math.max(0, v));
    const column = Math.min(this.opts.columns - 1, Math.floor(unit((e.clientX - r.left) / r.width) * this.opts.columns));
    const level = unit(1 - (e.clientY - r.top) / r.height);
    const from = this.last ?? { column, level };
    const n = Math.abs(column - from.column);
    const levels = new Map<number, number>([[column, level]]);
    for (let i = 1; i < n; i++) {
      levels.set(from.column + Math.sign(column - from.column) * i, from.level + ((level - from.level) * i) / n);
    }
    this.last = { column, level };
    this.column = column;
    this.opts.set(levels);
  }

  private onKey(e: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const lift = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step === undefined && lift === undefined) return;
    // Handled here, so no global shortcut sees it (input-control.md).
    e.preventDefault();
    e.stopPropagation();
    if (step !== undefined) {
      this.column = (this.column + step + this.opts.columns) % this.opts.columns;
    } else if (this.pointer === null) {
      const to = this.opts.level(this.column) + lift! * (e.shiftKey ? 0.01 : 0.05);
      this.opts.begin();
      this.opts.set(new Map([[this.column, Math.min(1, Math.max(0, to))]]));
      this.opts.end();
    }
    this.paint();
  }

  /** The cursor and what a screen reader says; the paths when given. */
  paint(...d: string[]): void {
    d.forEach((path, i) => this.paths[i]?.setAttribute('d', path));
    this.cursor.setAttribute('x', String((this.column * W) / this.opts.columns));
    this.el.setAttribute('aria-valuenow', String(Math.round(this.opts.level(this.column) * 100)));
    this.el.setAttribute('aria-valuetext', this.opts.text(this.column));
  }
}

/** A drawing as undo keeps it. */
interface Drawing { points: number[]; edge: number; formula: string }

class WaveEditor {
  private readonly win: FloatingWindow;
  private osc: DrawOsc = 'osc1';
  private readonly histories = {
    osc1: new EditHistory<Drawing>({ depth: 50, budget: Infinity, size: () => 1 }),
    osc2: new EditHistory<Drawing>({ depth: 50, budget: Infinity, size: () => 1 }),
  };
  /** The formula each drawing came from, or '' (REQ-the-field-follows-the-drawing). */
  private readonly formulas: Record<DrawOsc, string> = { osc1: '', osc2: '' };
  private points: number[] = [];
  private bars: Bars = barsOf(displayPoints([]));
  /** The drawing as the gesture in hand found it. */
  private before: Drawing | null = null;
  private queued = false;
  /** Undo, Redo or Copy is writing: their edge is part of their own step. */
  private restoring = false;

  private readonly graph: Plot;
  private readonly spectrum: Plot;
  private readonly tabs = {} as Record<DrawOsc, HTMLButtonElement>;
  private readonly edges = {} as Record<DrawOsc, HTMLElement>;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly copyBtn: HTMLButtonElement;
  private readonly formula = document.createElement('input');
  private readonly formulaError = row(styles.error!);
  private readonly tip = row(styles.tip!);
  private readonly applyBtn: HTMLButtonElement;
  private readonly note = document.createElement('div');
  private readonly noteText = document.createElement('span');

  constructor(private readonly bus: ParamBus) {
    this.win = new FloatingWindow({ title: 'Wave editor', testId: 'wave-editor', windowClass: styles.window!, onClose: () => this.settle() });

    const tabs = row(segmentedStyles.root!);
    tabs.setAttribute('role', 'tablist');
    for (const osc of DRAW_OSCS) {
      const b = createButton({ label: NAMES[osc], className: '', testId: `wave-tab-${osc}`, onClick: () => this.show(osc) });
      b.setAttribute('role', 'tab');
      this.tabs[osc] = b;
      tabs.append(b);
    }

    this.noteText.className = styles.noteText!;
    this.note.className = styles.note!;
    this.note.dataset.testid = 'wave-note';
    this.note.append(this.noteText, createButton({
      label: 'Play this drawing', testId: 'wave-play', onClick: () => bus.set(`${this.osc}.wave`, DRAW_WAVE),
    }));

    const begin = (): void => { this.before = this.drawing(); };
    const end = (): void => this.commit();
    this.graph = new Plot({
      label: 'Wave points', testId: 'wave-graph', columns: SHAPE_POINTS, height: H, begin, end,
      level: (i) => (this.points[i]! + 1) / 2,
      text: (i) => `Point ${i + 1} of ${SHAPE_POINTS}: ${this.points[i]!.toFixed(2)}`,
      set: (levels) => {
        const next = [...this.points];
        levels.forEach((l, i) => { next[i] = l * 2 - 1; });
        this.write(next);
      },
    }, [styles.grid!, styles.points!, styles.wave!]);
    // The square root spreads the quiet harmonics, which the ear weighs, over the height.
    this.spectrum = new Plot({
      label: 'Harmonics', testId: 'wave-bars', columns: BARS, height: BARS_H, begin, end,
      level: (i) => Math.sqrt(Math.min(1, this.bars.amps[i]!)),
      text: (i) => `Harmonic ${i + 1}: ${Math.round(this.bars.amps[i]! * 100)}%`,
      set: (levels) => {
        const bars = { amps: [...this.bars.amps], phases: this.bars.phases };
        levels.forEach((l, i) => { bars.amps[i] = l * l; });
        this.write(pointsOfBars(bars));
        // As set, not re-read: scaling the points to fit would move the bar under the finger.
        this.bars = bars;
      },
    }, [styles.bars!]);

    const edges = row(styles.tools!);
    for (const osc of DRAW_OSCS) {
      this.edges[osc] = new Segmented(bus, `${osc}.drawEdge`, DRAW_EDGE_LABELS).el;
      let edge = bus.get(`${osc}.drawEdge`);
      bus.subscribe(`${osc}.drawEdge`, (v) => {
        const was = edge;
        edge = v;
        if (v !== was && !this.restoring) this.recordEdge(osc, was);
      });
      edges.append(this.edges[osc]);
    }
    const start = new Dropdown(OSC_WAVE_LABELS.filter((_, i) => i !== DRAW_WAVE), START_FROM);
    start.el.dataset.testid = 'wave-start';
    start.onChange((name) => {
      this.replace(startPoints(OSC_WAVE_LABELS.indexOf(name)));
      start.setValue(START_FROM);
    });
    edges.append(start.el);

    const tools = row(styles.tools!);
    this.undoBtn = createButton({ label: 'Undo', testId: 'wave-undo', onClick: () => this.step('undo') });
    this.redoBtn = createButton({ label: 'Redo', testId: 'wave-redo', onClick: () => this.step('redo') });
    this.copyBtn = createButton({ label: 'Copy', testId: 'wave-copy', onClick: () => this.copy() });
    tools.append(
      this.undoBtn, this.redoBtn,
      createButton({ label: 'Smooth', testId: 'wave-smooth', onClick: () => this.replace(smoothPoints(this.points)) }),
      this.copyBtn,
    );

    this.applyBtn = createButton({ label: 'Apply', testId: 'wave-formula-apply', onClick: () => this.applyFormula() });
    this.win.body.append(tabs, this.note, this.graph.el, caption('Harmonics 1-15'), this.spectrum.el, edges, tools, this.formulaRow());

    const refresh = (): void => this.refresh();
    for (const osc of DRAW_OSCS) {
      for (let i = 0; i < SHAPE_POINTS; i++) bus.subscribe(drawPointId(osc, i), refresh);
      bus.subscribe(`${osc}.drawEdge`, refresh);
      bus.subscribe(`${osc}.wave`, refresh);
    }
    // A loaded sound brings its own drawing; undo must not put the old one into it.
    bus.onBulkApply(() => {
      this.before = null;
      this.settle();
      for (const osc of DRAW_OSCS) {
        this.histories[osc].clear();
        this.formulas[osc] = '';
      }
      this.showFormula();
      this.refresh();
    });
  }

  open(osc: DrawOsc): void {
    this.win.open();
    this.show(osc);
  }

  /** End a stroke still in hand, on the oscillator it began on. */
  private settle(): void {
    this.graph.release();
    this.spectrum.release();
  }

  private show(osc: DrawOsc): void {
    this.settle();
    this.osc = osc;
    this.points = [];
    this.showFormula();
    this.paint();
    this.win.refreshSize(); // the note may have appeared
  }

  private read(osc = this.osc): number[] {
    return Array.from({ length: SHAPE_POINTS }, (_, i) => this.bus.get(drawPointId(osc, i)));
  }

  private drawing(osc = this.osc): Drawing {
    return { points: this.read(osc), edge: this.bus.get(`${osc}.drawEdge`), formula: this.formulas[osc] };
  }

  private write(points: readonly number[], osc = this.osc): void {
    points.forEach((p, i) => this.bus.set(drawPointId(osc, i), p));
    if (osc !== this.osc) return;
    this.points = this.read();
    this.bars = barsOf(this.points);
  }

  /** The gesture ended: one undo step, if it changed anything (REQ-one-gesture-is-one-undo). */
  private commit(formula = ''): void {
    const { before } = this;
    this.before = null;
    if (before && this.read().some((p, i) => p !== before.points[i])) {
      this.histories[this.osc].record(before);
      this.formulas[this.osc] = formula;
      this.showFormula();
    }
    this.refresh();
  }

  /** Another edge was picked: an undo step of its own. */
  private recordEdge(osc: DrawOsc, was: number): void {
    this.settle();
    this.histories[osc].record({ ...this.drawing(osc), edge: was });
  }

  private setEdge(osc: DrawOsc, edge: number): void {
    this.restoring = true;
    this.bus.set(`${osc}.drawEdge`, edge);
    this.restoring = false;
  }

  private replace(points: readonly number[], formula = ''): void {
    this.settle();
    this.before = this.drawing();
    this.write(points);
    this.commit(formula);
  }

  private step(way: 'undo' | 'redo'): void {
    this.settle();
    const to = this.histories[this.osc][way](this.drawing());
    if (to) {
      this.write(to.points);
      this.setEdge(this.osc, to.edge);
      this.formulas[this.osc] = to.formula;
      this.showFormula();
    }
    this.refresh();
  }

  private copy(): void {
    const to = otherOsc(this.osc);
    this.settle();
    this.histories[to].record(this.drawing(to));
    this.write(this.points, to);
    this.setEdge(to, this.bus.get(`${this.osc}.drawEdge`));
    this.formulas[to] = this.formulas[this.osc];
  }

  private formulaRow(): HTMLElement {
    const box = document.createElement('form');
    box.className = styles.formula!;
    const input = this.formula;
    input.type = 'text';
    input.maxLength = MAX_FORMULA_CHARS;
    input.placeholder = 'sin(x) + sin(3x)/3';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Formula');
    input.title = `x runs from 0 to 2pi over one cycle. Functions: ${FORMULA_FUNCTIONS.join(', ')}`;
    input.dataset.testid = 'wave-formula';
    input.addEventListener('input', () => this.markFormula());
    this.formulaError.setAttribute('role', 'status');
    this.formulaError.dataset.testid = 'wave-formula-error';
    this.tip.dataset.testid = 'wave-tip';

    const functions = new Dropdown([]);
    functions.el.classList.add(styles.functions!);
    functions.el.dataset.testid = 'wave-functions';
    functions.setOptions(FORMULA_PRESETS.map((p) => p.name), {
      details: Object.fromEntries(FORMULA_PRESETS.map((p) => [p.name, `${p.formula}\n${p.why}`])),
    });
    functions.setValue(TRY_FUNCTION);
    functions.onChange((name) => {
      input.value = FORMULA_PRESETS.find((p) => p.name === name)!.formula;
      this.applyFormula();
      functions.setValue(TRY_FUNCTION);
    });

    box.append(input, this.applyBtn, this.formulaError, functions.el, this.tip);
    // Enter in the field.
    box.addEventListener('submit', (e) => { e.preventDefault(); this.applyFormula(); });
    return box;
  }

  private applyFormula(): void {
    const text = this.formula.value.trim();
    if (!text || text === this.formulas[this.osc]) return;
    const f = parseFormula(text);
    const points = f.fn ? formulaPoints(f.fn) : null;
    this.formulaError.textContent = f.error ?? (points ? '' : 'This gives no number somewhere in the cycle');
    if (!points) return;
    this.replace(points, text);
    // Also when the points were that shape already, and nothing had to change.
    this.formulas[this.osc] = text;
    this.showFormula();
  }

  /** Put the shown drawing's own formula in the field (REQ-the-field-follows-the-drawing). */
  private showFormula(): void {
    this.formula.value = this.formulas[this.osc];
    this.formulaError.textContent = '';
    const other = NAMES[otherOsc(this.osc)];
    this.tip.textContent = `Tip: press Copy to ${other} and open its tab. Change the last + to a - and apply, then detune `
      + `${other} slightly. That creates slow, chorus-like movement while keeping the harmonic structure locked together.`;
    this.tip.hidden = !this.formulas[this.osc];
    this.markFormula();
    this.win.refreshSize(); // the tip may have
  }

  private markFormula(): void {
    const text = this.formula.value.trim();
    this.applyBtn.disabled = !text || text === this.formulas[this.osc];
  }

  /** Repaint once for any number of changes, and only while there is something to see. */
  private refresh(): void {
    if (this.queued || !this.win.isOpen) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.paint(); });
  }

  private paint(): void {
    const { bus, osc } = this;
    // Mid-gesture the points are as drawn, even flat ones: they must not turn into a sine in the hand.
    const now = this.before ? this.read() : displayPoints(this.read());
    if (now.some((p, i) => p !== this.points[i])) {
      this.points = now;
      this.bars = barsOf(now);
    }
    for (const o of DRAW_OSCS) {
      this.tabs[o].classList.toggle('active', o === osc);
      this.tabs[o].setAttribute('aria-selected', String(o === osc));
      this.edges[o].hidden = o !== osc;
    }
    this.undoBtn.disabled = !this.histories[osc].canUndo;
    this.redoBtn.disabled = !this.histories[osc].canRedo;
    this.copyBtn.textContent = `Copy to ${NAMES[otherOsc(osc)]}`;
    const wave = Math.round(bus.get(`${osc}.wave`));
    this.note.hidden = wave === DRAW_WAVE;
    this.noteText.textContent = `${NAMES[osc]} is playing ${OSC_WAVE_LABELS[wave]}.`;

    const x = (i: number): number => (i * W) / SHAPE_POINTS;
    const y = (v: number): number => Number((H / 2 - v * (H / 2 - 3)).toFixed(1));
    this.graph.paint(
      `M0 ${H / 2}H${W}M${W / 4} 0V${H}M${W / 2} 0V${H}M${(3 * W) / 4} 0V${H}`,
      now.map((p, i) => `M${x(i)} ${y(p)}H${x(i + 1)}`).join(''),
      this.heard(now, y),
    );
    const bw = W / BARS;
    this.spectrum.paint(this.bars.amps.map((a, i) => {
      const top = (BARS_H - 2) * (1 - Math.sqrt(Math.min(1, a)));
      return `M${(i * bw + 3).toFixed(1)} ${BARS_H}V${top.toFixed(1)}H${((i + 1) * bw - 3).toFixed(1)}V${BARS_H}Z`;
    }).join(''));
  }

  /** The cycle as it sounds, laid over its points (REQ-the-graph-shows-points-and-sound). */
  private heard(points: number[], y: (v: number) => number): string {
    const n = 512;
    const cycle = synthesize(pointsToHarmonics(points, Math.round(this.bus.get(`${this.osc}.drawEdge`))), n, 200);
    // Back from the levelled, DC-free wave to the drawing's own scale and height.
    const mean = points.reduce((a, p) => a + p, 0) / points.length;
    let pw = 0;
    let ww = 0;
    points.forEach((p, i) => {
      const w = cycle[((i + 0.5) * n) / SHAPE_POINTS]!;
      pw += p * w;
      ww += w * w;
    });
    let d = '';
    for (let i = 0; i <= n; i += 2) {
      const v = Math.min(1.04, Math.max(-1.04, mean + (cycle[i % n]! * pw) / (ww || 1)));
      d += `${i ? 'L' : 'M'}${(i * W) / n} ${y(v)}`;
    }
    return d;
  }
}

const row = (className: string): HTMLElement => {
  const el = document.createElement('div');
  el.className = className;
  return el;
};

const caption = (text: string): HTMLElement => {
  const el = row(styles.caption!);
  el.textContent = text;
  return el;
};

const editors = new WeakMap<ParamBus, WaveEditor>();

/** Open the editor on `osc`; one window per app (REQ-one-editor-two-oscillators). */
export function openWaveEditor(bus: ParamBus, osc: DrawOsc): void {
  let e = editors.get(bus);
  if (!e) editors.set(bus, (e = new WaveEditor(bus)));
  e.open(osc);
}
