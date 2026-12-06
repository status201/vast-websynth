import { describe, it, expect, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SegmentedGroup } from '../../src/ui/components/segmented-group';

/** segmented-group.md — the one way to build a segmented row. */

/** jsdom has no layout: `elementFromPoint` (where a touch was released) answers whatever `hit` says. */
let hit: () => Element | null = () => null;
Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit() });

afterEach(() => {
  document.body.innerHTML = '';
  hit = () => null;
});

type Fmt = 'wav' | 'mp3';

function fmtGroup(value?: Fmt, extra: { tablist?: boolean } = {}) {
  const calls: Fmt[] = [];
  const g = new SegmentedGroup<Fmt>({
    testId: 'fmt',
    options: (['wav', 'mp3'] as Fmt[]).map((f) => ({ value: f, label: f.toUpperCase(), testId: `fmt-${f}` })),
    value,
    onSelect: (f) => calls.push(f),
    ...extra,
  });
  document.body.appendChild(g.el);
  return { g, calls };
}

const lit = (g: SegmentedGroup<unknown>): number[] =>
  g.buttons.flatMap((b, i) => (b.classList.contains('active') ? [i] : []));

const ptr = (type: string, id: number): PointerEvent => {
  const e = new MouseEvent(type, { clientX: 10, clientY: 10, bubbles: true, cancelable: true });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: 'touch' });
  return e as PointerEvent;
};

describe('SegmentedGroup (segmented-group.md)', () => {
  it('builds one button per option, in order, with the caller\'s testids (REQ-the-caller-names-every-segment)', () => {
    const { g } = fmtGroup('wav');
    expect(g.el.dataset.testid).toBe('fmt');
    expect(Array.from(g.el.children)).toEqual(g.buttons);
    expect(g.buttons.map((b) => b.dataset.testid)).toEqual(['fmt-wav', 'fmt-mp3']);
    expect(g.buttons.map((b) => b.textContent)).toEqual(['WAV', 'MP3']);
    expect(g.buttons.every((b) => b.type === 'button')).toBe(true);
  });

  it('a press lights its segment, then reports it (REQ-a-press-lights-its-segment-then-reports)', () => {
    const { g, calls } = fmtGroup('wav');
    expect(lit(g)).toEqual([0]);
    g.buttons[1]!.click();
    expect(lit(g)).toEqual([1]);
    expect(g.value).toBe('mp3');
    expect(calls).toEqual(['mp3']);
    g.buttons[1]!.click(); // the lit one still reports
    expect(calls).toEqual(['mp3', 'mp3']);
  });

  it('set() repaints without calling back; no value lights none (REQ-a-press-lights-its-segment-then-reports)', () => {
    const { g, calls } = fmtGroup();
    expect(lit(g)).toEqual([]);
    expect(g.value).toBeUndefined();
    g.set('mp3');
    expect(lit(g)).toEqual([1]);
    expect(calls).toEqual([]);
    g.set('flac' as Fmt);
    expect(lit(g)).toEqual([]);
  });

  it('exposes a segment for the caller\'s own decoration (REQ-the-caller-owns-the-value)', () => {
    const { g } = fmtGroup('wav');
    expect(g.button('mp3')).toBe(g.buttons[1]);
    expect(g.button('flac' as Fmt)).toBeUndefined();
  });

  it('a touch tap under a held finger presses (REQ-a-segment-presses-through-on-press)', () => {
    const { g, calls } = fmtGroup('wav');
    const key = document.createElement('div');
    document.body.appendChild(key);
    key.dispatchEvent(ptr('pointerdown', 1)); // held throughout
    hit = () => g.buttons[1]!;
    g.buttons[1]!.dispatchEvent(ptr('pointerdown', 2));
    g.buttons[1]!.dispatchEvent(ptr('pointerup', 2)); // the browser sends no click
    expect(calls).toEqual(['mp3']);
    expect(lit(g)).toEqual([1]);
  });

  it('a disabled segment never presses', () => {
    const { g, calls } = fmtGroup('wav');
    g.buttons[1]!.disabled = true;
    g.buttons[1]!.click();
    expect(calls).toEqual([]);
    expect(lit(g)).toEqual([0]);
  });

  it('a tab row is a tablist with aria-selected on the lit tab (REQ-a-tab-row-says-it-is-tabs)', () => {
    const { g } = fmtGroup(undefined, { tablist: true });
    expect(g.el.getAttribute('role')).toBe('tablist');
    expect(g.buttons.every((b) => b.getAttribute('role') === 'tab')).toBe(true);
    g.set('mp3');
    expect(g.buttons.map((b) => b.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  });

  it('a choice row carries no role', () => {
    const { g } = fmtGroup('wav');
    expect(g.el.hasAttribute('role')).toBe(false);
    expect(g.buttons.some((b) => b.hasAttribute('role') || b.hasAttribute('aria-selected'))).toBe(false);
  });

  it('an icon option draws its glyph and keeps the label as its name', () => {
    const g = new SegmentedGroup<number>({
      options: [{ value: 0, label: 'Sine', icon: '<svg data-i="0"></svg>' }, { value: 1, label: 'Saw' }],
      onSelect: () => {},
    });
    const [a, b] = g.buttons;
    expect(a!.querySelector('svg')).not.toBeNull();
    expect(a!.getAttribute('aria-label')).toBe('Sine');
    expect(a!.title).toBe('Sine');
    expect(b!.textContent).toBe('Saw');
  });
});

describe('no hand-rolled segmented row (REQ-one-primitive-builds-every-segmented-row)', () => {
  // Vitest runs from the repo root; jsdom's URL cannot carry a file: import.meta.url.
  const UI_DIR = join(process.cwd(), 'src', 'ui');
  /** Only these may import the segmented stylesheet. */
  const ALLOWED = new Set([
    'components/segmented-group.ts',
    'components/segmented.ts',
    'components/draw-wave-button.ts', // decorates a Segmented's existing DRAW segment
  ]);

  function tsFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return tsFiles(p);
      return p.endsWith('.ts') ? [p] : [];
    });
  }

  it('only the primitive, Segmented and the DRAW decoration import segmented.module.css', () => {
    const importers = tsFiles(UI_DIR)
      .filter((f) => /segmented\.module\.css['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(UI_DIR, f).replace(/\\/g, '/'))
      .filter((f) => !ALLOWED.has(f));
    expect(importers).toEqual([]);
  });
});
