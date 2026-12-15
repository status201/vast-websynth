import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createKnobPager, pageCount, pageStart, warmKnobSlide } from '../../src/ui/components/knob-pager';
import styles from '../../src/ui/styles/knob-pager.module.css';
import { buildFxRack } from '../../src/ui/panels/fx-rack';
import { ParamBus, registerDefaults } from '../../src/state/params';

const knobs = (n: number): HTMLElement[] => Array.from({ length: n }, (_, i) => {
  const el = document.createElement('div');
  el.textContent = `k${i + 1}`;
  return el;
});
const off = (k: HTMLElement): boolean => k.classList.contains(styles.offPage!);
const shown = (ks: HTMLElement[]): string[] => ks.filter((k) => !off(k)).map((k) => k.textContent!);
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

  // REQ-a-wrapped-panel-shows-what-two-rows-hold: script only marks; the band is CSS's.
  it('marks a pager of six knobs or fewer, and its row, to show all on two rows of three', () => {
    for (const [n, marked] of [[5, true], [6, true], [7, false]] as const) {
      const row = document.createElement('div');
      const ks = knobs(n);
      row.append(...ks);
      const pager = createKnobPager(ks, 'fx.x', 'X')!;
      expect(pager.classList.contains(styles.wrapShowsAll!), `pager of ${n}`).toBe(marked);
      expect(row.classList.contains(styles.wrapShowsAll!), `row of ${n}`).toBe(marked);
      expect(ks.some((k) => k.hidden), 'never the hidden attribute').toBe(false);
      expect(ks.filter(off)).toHaveLength(n - 4);
    }
  });

  // REQ-a-wide-rack-shows-five-in-a-row: five in a row from 1900px, six or more page.
  it('marks only a pager of five knobs, and its row, to show all on a wide rack', () => {
    for (const [n, marked] of [[5, true], [6, false]] as const) {
      const row = document.createElement('div');
      const ks = knobs(n);
      row.append(...ks);
      const pager = createKnobPager(ks, 'fx.x', 'X')!;
      expect(pager.classList.contains(styles.wideShowsAll!), `pager of ${n}`).toBe(marked);
      expect(row.classList.contains(styles.wideShowsAll!), `row of ${n}`).toBe(marked);
    }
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
    expect(off(atk)).toBe(true);
    expect(atk.hidden).toBe(false);
    expect(off(amt)).toBe(false);
    bus.set('fx.duck.attack', 0.05);
    press(rack.querySelector('[data-testid="fxpage-fx.duck-next"]')!);
    expect(off(atk)).toBe(false);
    expect(off(amt)).toBe(true);
    expect(atk.textContent).toContain('50');
    // A four-knob panel has no pager.
    expect(rack.querySelector('[data-testid="fxpage-fx.delay"]')).toBeNull();
    rack.remove();
  });
});

// REQ-a-page-turn-slides: jsdom has no layout and no Element.animate, so both are
// stood in for — a knob's left is its place among the knobs in the flow, 50px apart.
describe('a page turn slides (knob-pager.md REQ-a-page-turn-slides)', () => {
  type Call = { el: HTMLElement; frames: Keyframe[] };
  let calls: Call[];
  let resolvers: Array<() => void>;

  beforeEach(async () => { await warmKnobSlide(); });

  function rig(n = 5, reduced = false) {
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({
      matches: reduced && q.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
    calls = [];
    resolvers = [];
    const row = document.createElement('div');
    const ks = knobs(n);
    for (const k of ks) {
      row.appendChild(k);
      Object.defineProperty(k, 'offsetLeft', {
        get: () => (k.style.position === 'absolute'
          ? parseFloat(k.style.left)
          : ks.filter((o) => !off(o) && o.style.position !== 'absolute').indexOf(k) * 50),
      });
      Object.defineProperty(k, 'offsetTop', { get: () => 0 });
      Object.defineProperty(k, 'offsetWidth', { get: () => 44 });
      (k as unknown as { animate: unknown }).animate = (frames: Keyframe[]) => {
        calls.push({ el: k, frames });
        let resolve!: () => void;
        const finished = new Promise<void>((r) => { resolve = r; });
        resolvers.push(resolve);
        return { finished, cancel: vi.fn() };
      };
    }
    document.body.appendChild(row);
    const pager = createKnobPager(ks, 'fx.duck', 'Duck')!;
    document.body.appendChild(pager);
    const next = pager.querySelector('[data-testid="fxpage-fx.duck-next"]')!;
    const end = async (): Promise<void> => { for (const r of resolvers) r(); await Promise.resolve(); await Promise.resolve(); };
    const frameOf = (k: HTMLElement): Keyframe[] | undefined => calls.find((c) => c.el === k)?.frames;
    return { ks, row, next, end, frameOf };
  }

  it('slides the strip left to a later page: stayers move one place, AMT leaves, ATK arrives', async () => {
    const { ks, row, next, end, frameOf } = rig();
    expect(calls).toHaveLength(0); // the first page is applied without a slide
    press(next);
    expect(frameOf(ks[1]!)![0]!.transform).toBe('translate(50px, 0px)');
    expect(frameOf(ks[4]!)![0]).toMatchObject({ transform: 'translateX(50px)', opacity: 0 });
    expect(frameOf(ks[0]!)!.at(-1)).toMatchObject({ transform: 'translateX(-50px)', opacity: 0 });
    expect(off(ks[0]!)).toBe(false); // still sliding out
    expect(row.style.overflow).toBe('hidden');
    await end();
    expect(shown(ks)).toEqual(['k2', 'k3', 'k4', 'k5']);
    expect(ks[0]!.style.position).toBe('');
    expect(row.style.overflow).toBe('');
  });

  it('the wrap back to page 1 slides the strip right', async () => {
    const { ks, next, end, frameOf } = rig();
    press(next);
    await end();
    calls = [];
    press(next);
    expect(frameOf(ks[0]!)![0]).toMatchObject({ transform: 'translateX(-50px)', opacity: 0 });
    expect(frameOf(ks[4]!)!.at(-1)).toMatchObject({ transform: 'translateX(50px)', opacity: 0 });
    await end();
    expect(shown(ks)).toEqual(['k1', 'k2', 'k3', 'k4']);
  });

  it('a page turn mid-slide finishes the slide first', () => {
    const { ks, next } = rig();
    press(next);
    press(next);
    expect(ks[0]!.style.position).toBe('');
    expect(off(ks[4]!)).toBe(false); // sliding out now, on its way back to hidden
    expect(ks[4]!.style.position).toBe('absolute');
  });

  it('turns at once with reduced motion', () => {
    const { ks, next } = rig(5, true);
    press(next);
    expect(calls).toHaveLength(0);
    expect(shown(ks)).toEqual(['k2', 'k3', 'k4', 'k5']);
  });
});
