import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { DRAW_WAVE, SHAPE_POINTS, drawPointId, type DrawOsc } from '../../src/state/osc-waves';
import { openWaveEditor } from '../../src/ui/components/wave-editor';

/** specs/features/wave-editor.md — the window. */

const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)!;
let bus: ParamBus;
const points = (osc: DrawOsc = 'osc1') => Array.from({ length: SHAPE_POINTS }, (_, i) => bus.get(drawPointId(osc, i)));

beforeEach(() => {
  vi.useFakeTimers();
  bus = new ParamBus();
  registerDefaults(bus);
  bus.set('osc1.wave', DRAW_WAVE);
  openWaveEditor(bus, 'osc1');
  for (const id of ['wave-graph', 'wave-bars']) {
    $(id).getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 100 }) as DOMRect;
  }
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pointer = (id: string, type: string, x: number, y: number) =>
  $(id).dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }), { pointerId: 1 }));
const stroke = (id: string, ...at: Array<[number, number]>) => {
  pointer(id, 'pointerdown', ...at[0]!);
  for (const p of at.slice(1)) pointer(id, 'pointermove', ...p);
  pointer(id, 'pointerup', ...at.at(-1)!);
  vi.runOnlyPendingTimers();
};

describe('drawing', () => {
  it('starts an empty drawing from its sine (REQ-an-empty-drawing-starts-as-its-sine)', () => {
    stroke('wave-graph', [5, 100]);
    expect(points()[0]).toBe(-1);
    expect(points()[8]).toBeCloseTo(Math.sin((2 * Math.PI * 8.5) / SHAPE_POINTS), 6);
  });

  it('a fast drag leaves no column behind, and undoes as one (REQ-one-gesture-is-one-undo)', () => {
    stroke('wave-graph', [5, 0], [105, 0]);
    expect(points().slice(0, 11)).toEqual(new Array(11).fill(1));
    const drawn = points();
    $('wave-undo').click();
    expect(points()).toEqual(new Array(SHAPE_POINTS).fill(0));
    vi.runOnlyPendingTimers();
    $('wave-redo').click();
    expect(points()).toEqual(drawn);
  });

  it('a stroke ends when the editor moves on (REQ-one-gesture-is-one-undo, regression)', () => {
    pointer('wave-graph', 'pointerdown', 5, 0);
    $('wave-tab-osc2').click();
    pointer('wave-graph', 'pointermove', 105, 0);
    expect(points('osc2')).toEqual(new Array(SHAPE_POINTS).fill(0));
    pointer('wave-graph', 'pointerup', 105, 0);
    vi.runOnlyPendingTimers();
    expect($<HTMLButtonElement>('wave-undo').disabled).toBe(true);
    $('wave-tab-osc1').click();
    $('wave-undo').click();
    expect(points()).toEqual(new Array(SHAPE_POINTS).fill(0));
  });

  it('draws again after its window closed under the finger (regression)', () => {
    const graph = $('wave-graph');
    pointer('wave-graph', 'pointerdown', 5, 0);
    $('wave-editor').querySelector<HTMLButtonElement>('[aria-label="Close"], [title="Close"]')!.click();
    vi.runAllTimers();
    expect(graph.isConnected).toBe(false);
    openWaveEditor(bus, 'osc1');
    stroke('wave-graph', [5, 100]);
    expect(points()[0]).toBe(-1);
  });

  it('undoing a copy brings the edge back too (regression)', () => {
    stroke('wave-graph', [5, 100]);
    bus.set('osc1.drawEdge', 2);
    $('wave-copy').click();
    $('wave-tab-osc2').click();
    $('wave-undo').click();
    expect(points('osc2')).toEqual(new Array(SHAPE_POINTS).fill(0));
    expect(bus.get('osc2.drawEdge')).toBe(1);
  });

  it('a loaded preset empties the history', () => {
    stroke('wave-graph', [5, 0]);
    bus.restore({ [drawPointId('osc1', 3)]: 0.5 });
    const loaded = points();
    $('wave-undo').click();
    expect(points()).toEqual(loaded);
  });

  it('a bar sets its harmonic', () => {
    stroke('wave-bars', [320 * (2.5 / 15), 0]); // the third harmonic, all the way up
    const p = points();
    const amp = (k: number) => {
      let s = 0;
      p.forEach((v, i) => { s += v * Math.sin((2 * Math.PI * k * (i + 0.5)) / SHAPE_POINTS); });
      return Math.abs(s);
    };
    expect(amp(3) / amp(1)).toBeCloseTo(1, 6);
    expect(amp(2) / amp(1)).toBeLessThan(1e-6);
  });

  it('works from the keyboard, and keeps the keys it handles to itself', () => {
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    const key = (k: string) => $('wave-graph').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    key('ArrowRight');
    const before = Math.sin((2 * Math.PI * 1.5) / SHAPE_POINTS);
    key('ArrowUp');
    expect(points()[1]).toBeCloseTo(before + 0.1, 6);
    expect(seen).not.toHaveBeenCalled();
    key('Escape');
    expect(seen).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', seen);
  });
});

describe('two oscillators (REQ-one-editor-two-oscillators)', () => {
  it('each keep their own drawing, and a silent one offers to play', () => {
    expect($('wave-note').hidden).toBe(true);
    $('wave-tab-osc2').click();
    expect($('wave-note').hidden).toBe(false);
    expect($('wave-note').textContent).toContain('OSC 2 is playing saw');
    stroke('wave-graph', [5, 100]);
    expect(points('osc1')).toEqual(new Array(SHAPE_POINTS).fill(0));
    $('wave-play').click();
    vi.runOnlyPendingTimers();
    expect(bus.get('osc2.wave')).toBe(DRAW_WAVE);
    expect($('wave-note').hidden).toBe(true);
  });

  it('copy gives the other one the drawing and its edge', () => {
    stroke('wave-graph', [5, 100]);
    bus.set('osc1.drawEdge', 2);
    $('wave-copy').click();
    expect(points('osc2')).toEqual(points('osc1'));
    expect(bus.get('osc2.drawEdge')).toBe(2);
  });
});

describe('the formula field (REQ-a-formula-fills-the-points)', () => {
  const apply = (text: string) => {
    $<HTMLInputElement>('wave-formula').value = text;
    $<HTMLInputElement>('wave-formula').form!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  };

  it('fills the points, or says what is wrong and leaves them', () => {
    apply('square(x)');
    expect(points()).toEqual(Array.from({ length: SHAPE_POINTS }, (_, i) => (i < 16 ? 1 : -1)));
    apply('squair(x)');
    expect($('wave-formula-error').textContent).toContain('squair');
    expect(points()[0]).toBe(1);
    apply('1/0');
    expect($('wave-formula-error').textContent).toContain('no number');
    apply('-square(x)');
    expect($('wave-formula-error').textContent).toBe('');
    expect(points()[0]).toBe(-1);
  });
});
