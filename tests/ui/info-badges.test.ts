// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { InfoBadges } from '../../src/ui/onboarding/info-badges';
import { ParamBus } from '../../src/state/params';

/**
 * info-badges.md REQ-a-badge-shows-only-where-reachable — a badge is shown only where it can be reached. The
 * badges are `position: fixed`, so `position()` re-pins them on every scroll
 * frame and must bound the viewport at BOTH ends. The sticky-header half was
 * there from the start; the below-the-fold half was not, so scrolling a control
 * past the bottom left its badge pinned off-screen — in the layer, styled
 * visible, reachable by nothing.
 *
 * jsdom lays nothing out (every rect is 0×0, which is the *hidden anchor* case),
 * so anchors get stubbed rects and the viewport a fixed height.
 */

const VIEWPORT_H = 800;
const HEADER_H = 60;
/** Keep in sync with BADGE_SIZE in info-badges.ts / `.badge` in tour.module.css. */
const BADGE_SIZE = 20;

/** Stub `getBoundingClientRect` — position() reads top/height/right/width. */
function place(el: Element, top: number, height = 24, width = 100): void {
  el.getBoundingClientRect = () => ({
    top, bottom: top + height, height, left: 300, right: 300 + width, width,
    x: 300, y: top, toJSON: () => ({}),
  }) as DOMRect;
}

function anchor(testId: string, top: number): HTMLElement {
  const el = document.createElement('div');
  el.dataset.testid = testId;
  document.body.appendChild(el);
  place(el, top);
  return el;
}

let badges: InfoBadges | null = null;
/** Fire the badges' ResizeObserver, and what it watches. */
let resized: () => void = () => {};
let observed: Element[] = [];

function show(): void {
  badges = new InfoBadges(new ParamBus(), async () => {}, () => null);
  badges.enable();
}

/** '' (shown) or 'none' (hidden) — the two values position() writes. */
const display = (topic: string): string | undefined =>
  document.querySelector<HTMLElement>(`[data-testid="info-badge-${topic}"]`)?.style.display;

beforeEach(() => {
  document.body.innerHTML = '';
  Object.defineProperty(window, 'innerHeight', { value: VIEWPORT_H, configurable: true });
  // Reflow is rAF-deferred; run it inline so a dispatched scroll is observable.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
  // jsdom has no ResizeObserver, and enable() observes the body unconditionally.
  observed = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resized = cb; }
    observe(el: Element): void { observed.push(el); }
    disconnect(): void {}
  });

  // The sticky header, pinned at the top. Anchors inside it are exempt from the
  // upper band — they never scroll away.
  const header = document.createElement('div');
  header.dataset.testid = 'app-header';
  document.body.appendChild(header);
  place(header, 0, HEADER_H);
  const play = document.createElement('button');
  play.dataset.testid = 'transport-play';
  header.appendChild(play);
  place(play, 20, 24);
});

afterEach(() => {
  badges?.disable();
  badges = null;
  vi.unstubAllGlobals();
});

describe('InfoBadges.position visibility (info-badges.md REQ-a-badge-shows-only-where-reachable)', () => {
  it('shows a badge whose anchor sits between the header and the fold', () => {
    anchor('keyboard', 400);
    show();
    expect(display('keyboard')).toBe('');
  });

  it('hides one scrolled up under the sticky header (the half that already worked)', () => {
    anchor('keyboard', 10);
    show();
    expect(display('keyboard')).toBe('none');
  });

  it('hides one scrolled below the fold instead of pinning it off-screen', () => {
    anchor('keyboard', VIEWPORT_H + 200);
    show();
    expect(display('keyboard')).toBe('none');
  });

  it('hides one only half past the bottom edge — any overlap, like the band above', () => {
    // 'corner' places the badge at anchor.top - 6, so this one straddles the
    // fold: top 787, bottom 807.
    anchor('keyboard', VIEWPORT_H + 6 - BADGE_SIZE + 1);
    show();
    expect(display('keyboard')).toBe('none');
  });

  it('keeps one whose badge ends exactly at the fold (touching is not overlapping)', () => {
    anchor('keyboard', VIEWPORT_H + 6 - BADGE_SIZE);
    show();
    expect(display('keyboard')).toBe('');
  });

  it('brings a badge back when its anchor scrolls into view again', () => {
    const el = anchor('keyboard', VIEWPORT_H + 200);
    show();
    expect(display('keyboard')).toBe('none');

    place(el, 300);
    window.dispatchEvent(new Event('scroll'));
    expect(display('keyboard')).toBe('');
  });

  it('leaves header badges alone — a header anchor is near neither edge', () => {
    show();
    expect(display('transport')).toBe('');
  });

  it('still hides a zero-size anchor (REQ-a-container-must-tell-badges-when-it-hides, no regression)', () => {
    const el = anchor('keyboard', 400);
    place(el, 0, 0, 0);
    show();
    expect(display('keyboard')).toBe('none');
  });
});

/**
 * runtime-performance.md REQ-layout-reads-precede-writes. `position()` walks 86
 * badges; reading a rect and writing a style per iteration made each read force
 * a synchronous reflow, because the write just before it marked layout dirty.
 * Measured in real Chromium at 0.330 ms/frame against 0.135 ms when split.
 *
 * jsdom has no layout engine, so the COST is invisible here — but the ORDER is
 * not, and the order is the whole fix. This records the sequence and asserts no
 * read follows a write. It needs **several** badges on screen: with one, the
 * interleaved and split sequences are identical and the test proves nothing.
 */
describe('InfoBadges.position batches its layout reads (REQ-layout-reads-precede-writes)', () => {
  it('performs every rect read before any style write', () => {
    // Three visible anchors, so an interleaved loop would read-write-read.
    anchor('transport-play', 200);
    anchor('knob-transport.swing', 260);
    anchor('panic', 320);

    const seq: string[] = [];
    show();

    // `place()` assigns an OWN getBoundingClientRect per element, which shadows
    // the prototype — so wrap the own method, not the prototype.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid]')) {
      const own = el.getBoundingClientRect.bind(el);
      el.getBoundingClientRect = () => { seq.push('read'); return own(); };
    }

    for (const el of document.querySelectorAll<HTMLElement>('[data-testid^="info-badge-"]')) {
      for (const prop of ['display', 'left', 'top'] as const) {
        let v = '';
        Object.defineProperty(el.style, prop, {
          configurable: true,
          get: () => v,
          set: (next: string) => { seq.push('write'); v = next; },
        });
      }
    }

    seq.length = 0;
    window.dispatchEvent(new Event('scroll'));

    const reads = seq.filter((s) => s === 'read').length;
    const writes = seq.filter((s) => s === 'write').length;
    expect(reads).toBeGreaterThan(2);   // several anchors measured
    expect(writes).toBeGreaterThan(2);  // several badges positioned
    expect(seq.lastIndexOf('read')).toBeLessThan(seq.indexOf('write'));
  });
});

describe('badge placement (info-badges.md REQ-a-settings-topic-anchors-to-the-gauge)', () => {
  it("puts the Settings badge on the button's top-left corner, the side away from the ⓘ toggle", () => {
    // place() sets left 300 and right 300 + width; 'corner' overhangs the right
    // edge by 6 (right - 14 for a 20px badge), 'corner-left' the left edge by 6.
    const header = document.querySelector('[data-testid="app-header"]')!;
    const gauge = document.createElement('button');
    gauge.dataset.testid = 'perf-settings';
    header.appendChild(gauge);
    place(gauge, 20, 24, 36);
    show();
    const badge = document.querySelector<HTMLElement>('[data-testid="info-badge-settings"]')!;
    expect(badge.style.display).toBe('');
    expect([badge.style.left, badge.style.top]).toEqual(['294px', '14px']);
    // Every other header badge keeps the default top-right corner.
    const play = document.querySelector<HTMLElement>('[data-testid="info-badge-transport"]')!;
    expect(play.style.left).toBe(`${300 + 100 - 14}px`);
  });
});

describe('a panel that arrives after the badges are on (info-badges.md REQ-a-late-panel-gets-its-badges)', () => {
  it('gets its badge once, and its containers watched', () => {
    show();
    expect(display('transport.ruler.sampler')).toBeUndefined();
    anchor('ruler-sampler', 300);
    const phaser = anchor('fxgroup-fx.sampler.phaser', 200);
    // Scrolling looks nothing up.
    window.dispatchEvent(new Event('scroll'));
    expect(display('transport.ruler.sampler')).toBeUndefined();
    resized();
    resized();
    expect(display('transport.ruler.sampler')).toBe('');
    expect(document.querySelectorAll('[data-testid="info-badge-transport.ruler.sampler"]')).toHaveLength(1);
    expect(observed.filter((el) => el === phaser)).toHaveLength(1);
  });

  it('gets none after the badges are switched off', () => {
    show();
    badges!.disable();
    anchor('ruler-sampler', 300);
    resized();
    expect(display('transport.ruler.sampler')).toBeUndefined();
  });
});
