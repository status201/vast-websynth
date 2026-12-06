import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createKnobPager, pageCount, pageStart } from '../../src/ui/components/knob-pager';
import { buildFxRack } from '../../src/ui/panels/fx-rack';
import { ParamBus, registerDefaults } from '../../src/state/params';

const knobs = (n: number): HTMLElement[] => Array.from({ length: n }, (_, i) => {
  const el = document.createElement('div');
  el.textContent = `k${i + 1}`;
  return el;
});
const shown = (ks: HTMLElement[]): string[] => ks.filter((k) => !k.hidden).map((k) => k.textContent!);
const press = (el: Element): void => { (el as HTMLButtonElement).click(); };

describe('knob pager (knob-pager.md)', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  // REQ-a-panel-shows-four-knobs-at-a-time
  it('pages four at a time, the last page ending on the last knob', () => {
    expect([5, 6, 8, 9].map((n) => pageCount(n))).toEqual([2, 2, 2, 3]);
    expect(pageStart(5, 1)).toBe(1);
    expect(pageStart(6, 1)).toBe(2);
    expect(pageStart(8, 1)).toBe(4);
    expect(pageStart(9, 1)).toBe(4);
    expect(pageStart(9, 2)).toBe(5);
    expect(pageStart(3, 0)).toBe(0);
  });

  it('builds nothing for four knobs or fewer and leaves them all showing', () => {
    const ks = knobs(4);
    expect(createKnobPager(ks, 'fx.x', 'X')).toBeNull();
    expect(shown(ks)).toHaveLength(4);
  });

  // REQ-paging-wraps-around
  it('pages with the arrows and wraps both ways', () => {
    const ks = knobs(5);
    const pager = createKnobPager(ks, 'fx.x', 'X')!;
    const readout = pager.querySelector('[data-testid="fxpage-fx.x"]')!;
    expect(readout.textContent).toBe('1/2');
    expect(shown(ks)).toEqual(['k1', 'k2', 'k3', 'k4']);
    press(pager.querySelector('[data-testid="fxpage-fx.x-next"]')!);
    expect(readout.textContent).toBe('2/2');
    expect(shown(ks)).toEqual(['k2', 'k3', 'k4', 'k5']);
    press(pager.querySelector('[data-testid="fxpage-fx.x-next"]')!);
    expect(readout.textContent).toBe('1/2');
    press(pager.querySelector('[data-testid="fxpage-fx.x-prev"]')!);
    expect(readout.textContent).toBe('2/2');
  });

  it('three pages of nine', () => {
    const ks = knobs(9);
    const pager = createKnobPager(ks, 'fx.x', 'X')!;
    const next = pager.querySelector('[data-testid="fxpage-fx.x-next"]')!;
    press(next);
    expect(shown(ks)).toEqual(['k5', 'k6', 'k7', 'k8']);
    press(next);
    expect(shown(ks)).toEqual(['k6', 'k7', 'k8', 'k9']);
  });

  // REQ-a-hidden-knob-stays-live, on the real DUCK panel.
  it('the DUCK panel hides ATK on page 1, and ATK still follows its param', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const rack = buildFxRack(bus).el;
    document.body.appendChild(rack);
    const atk = rack.querySelector<HTMLElement>('[data-testid="knob-fx.duck.attack"]')!;
    const amt = rack.querySelector<HTMLElement>('[data-testid="knob-fx.duck.amount"]')!;
    expect(atk.hidden).toBe(true);
    expect(amt.hidden).toBe(false);
    bus.set('fx.duck.attack', 0.05);
    press(rack.querySelector('[data-testid="fxpage-fx.duck-next"]')!);
    expect(atk.hidden).toBe(false);
    expect(amt.hidden).toBe(true);
    expect(atk.textContent).toContain('50');
    // A four-knob panel has no pager.
    expect(rack.querySelector('[data-testid="fxpage-fx.delay"]')).toBeNull();
    rack.remove();
  });
});
