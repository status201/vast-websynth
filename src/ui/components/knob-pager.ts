import styles from '../styles/knob-pager.module.css';
import { UI_ICONS } from './ui-icons';
import { onPress } from '../press';

/** How many knobs an FX rack panel shows at once (knob-pager.md REQ-a-panel-shows-four-knobs-at-a-time). */
export const KNOBS_PER_PAGE = 4;

/**
 * The most knobs a panel on two rows of three shows without paging
 * (knob-pager.md REQ-a-wrapped-panel-shows-what-two-rows-hold). Script only marks
 * such a panel; the container query in knob-pager.module.css decides whether the
 * panel is in that band, so nothing here measures or listens for a resize.
 */
export const WRAPPED_SHOWS_ALL_UP_TO = 6;

/**
 * The most knobs a panel shows in one row on a rack from 1900px, without paging
 * (knob-pager.md REQ-a-wide-rack-shows-five-in-a-row). A viewport query in
 * knob-pager.module.css applies it.
 */
export const WIDE_SHOWS_ALL_UP_TO = 5;

/**
 * The page-turn slide, in a chunk of its own so the boot bundle does not carry it
 * (knob-pager.md REQ-a-page-turn-slides). Until it has loaded, or if it fails to,
 * a page turns at once; a later turn retries.
 */
let slideMod: typeof import('./knob-slide') | null = null;
let slideLoad: Promise<void> | null = null;
export function warmKnobSlide(): Promise<void> {
  slideLoad ??= import('./knob-slide')
    .then((m) => { slideMod = m; })
    .catch(() => { slideLoad = null; });
  return slideLoad;
}

/** Pages for `n` knobs — at least 1. */
export function pageCount(n: number, perPage = KNOBS_PER_PAGE): number {
  return Math.max(1, Math.ceil(n / perPage));
}

/**
 * The first knob (0-based) of `page` (0-based): `min(perPage·page, n − perPage)`,
 * so the last page ends on the last knob and is always full. 0 when everything fits.
 */
export function pageStart(n: number, page: number, perPage = KNOBS_PER_PAGE): number {
  return Math.max(0, Math.min(perPage * page, n - perPage));
}

/**
 * The `‹ k/n ›` control for an FX rack panel's header (knob-pager.md). Applies
 * page 1 to `knobs` at once; `null` when the knobs fit on one page, so a panel of
 * four or fewer is built exactly as before. Off-page knobs carry `offPage`, never
 * removed: they stay subscribed to their params (REQ-a-hidden-knob-stays-live).
 * A class, not `hidden`, so CSS can show them again on two rows of three
 * (REQ-a-wrapped-panel-shows-what-two-rows-hold). The page lives here and nowhere
 * else (REQ-the-page-is-not-saved).
 */
export function createKnobPager(knobs: readonly HTMLElement[], prefix: string, title: string): HTMLElement | null {
  const n = knobs.length;
  const pages = pageCount(n);
  if (pages < 2) return null;

  const root = document.createElement('div');
  root.className = styles.root!;
  // Marks for the CSS that may show every knob (REQ-a-wrapped-panel-shows-what-two-rows-hold,
  // REQ-a-wide-rack-shows-five-in-a-row): on the pager and on the knob row, so the
  // knobs must be in their row already, as fx-rack.ts builds them.
  const mark = (cls: string): void => {
    root.classList.add(cls);
    knobs[0]!.parentElement?.classList.add(cls);
  };
  if (n <= WRAPPED_SHOWS_ALL_UP_TO) mark(styles.wrapShowsAll!);
  if (n <= WIDE_SHOWS_ALL_UP_TO) mark(styles.wideShowsAll!);

  const button = (dir: 'prev' | 'next'): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = styles.arrow!;
    b.dataset.testid = `fxpage-${prefix}-${dir}`;
    b.innerHTML = dir === 'prev' ? UI_ICONS.chevronLeft : UI_ICONS.chevronRight;
    b.setAttribute('aria-label', `${dir === 'prev' ? 'Previous' : 'Next'} ${title} knobs`);
    b.title = dir === 'prev' ? 'Previous knobs' : 'More knobs';
    // The header is not a drag handle, but nothing under an arrow should see the press.
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    // Aiming at an arrow fetches the slide, so the turn it leads to can use it.
    b.addEventListener('pointerenter', () => { void warmKnobSlide(); });
    b.addEventListener('focus', () => { void warmKnobSlide(); });
    return b;
  };
  const prev = button('prev');
  const next = button('next');
  const readout = document.createElement('span');
  readout.className = styles.readout!;
  readout.dataset.testid = `fxpage-${prefix}`;
  root.append(prev, readout, next);

  let page = 0;
  /** Finishes the slide in flight, if any (REQ-a-page-turn-slides). */
  let settle: () => void = () => {};
  const show = (p: number, animate = true): void => {
    settle();
    const from = pageStart(n, page);
    // Wraps both ways (REQ-paging-wraps-around).
    page = ((p % pages) + pages) % pages;
    const start = pageStart(n, page);
    const onPage = (i: number): boolean => i >= start && i < start + KNOBS_PER_PAGE;
    readout.textContent = `${page + 1}/${pages}`;
    const mod = slideMod;
    if (!animate || start === from || !knobs[0]!.parentElement || !mod || !mod.canSlide(knobs[0]!)) {
      if (animate && !mod) void warmKnobSlide();
      knobs.forEach((k, i) => { k.classList.toggle(styles.offPage!, !onPage(i)); });
      return;
    }
    settle = mod.slide(knobs, onPage, start > from ? 1 : -1, styles.offPage!);
  };
  // On press, so a page turns while another finger holds a chord (REQ-the-arrows-act-on-press).
  onPress(prev, () => show(page - 1));
  onPress(next, () => show(page + 1));
  show(0, false);
  return root;
}
