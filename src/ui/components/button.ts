import styles from '../styles/switch.module.css';
import djStyles from '../styles/song-panel.module.css';
import { onPress } from '../press';
import { UI_ICONS } from './ui-icons';

/**
 * Shared button factory. Every button in the app is a switch-styled
 * `<button>`; some (the transport Play button) carry an LED dot + a label
 * span so the `.on` state can glow. One helper keeps that markup in one
 * place instead of being hand-rolled at each call site.
 */
export interface ButtonOptions {
  label: string;
  /**
   * Inline SVG markup rendered *instead of* the text label (icon-only button,
   * e.g. the header utility buttons). The `label` then becomes the accessible
   * name (`aria-label`) unless `ariaLabel` overrides it.
   */
  icon?: string;
  /**
   * Inline SVG rendered *alongside* the text label rather than instead of it
   * (`← Back`, the AI Prompt sparkle). The glyph is `aria-hidden`, so the
   * accessible name stays the text alone — iconography.md REQ-an-icon-is-aria-hidden.
   */
  iconBefore?: string;
  /** As `iconBefore`, on the other side (a trailing caret). */
  iconAfter?: string;
  /** Tooltip (`title` attribute). */
  title?: string;
  /** Accessible name; defaults to `label` when `icon` replaces the text. */
  ariaLabel?: string;
  /** CSS class(es). Defaults to the shared switch style. */
  className?: string;
  type?: 'button' | 'submit';
  onClick?: (ev: MouseEvent) => void;
  /** Render `<span.switch-led>` + `<span.switch-label>` (e.g. Play/Stop). */
  led?: boolean;
  /** Stable `data-testid` for E2E selectors. */
  testId?: string;
}

export function createButton(opts: ButtonOptions): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = opts.type ?? 'button';
  btn.className = opts.className ?? styles.root!;

  if (opts.led) {
    const led = document.createElement('span');
    led.className = `${styles.led!} switch-led`;
    const label = document.createElement('span');
    label.className = `${styles.label!} switch-label`;
    label.textContent = opts.label;
    btn.appendChild(led);
    btn.appendChild(label);
  } else if (opts.icon) {
    btn.innerHTML = opts.icon;
  } else if (opts.iconBefore || opts.iconAfter) {
    // A span around the text, not a bare node: `base.css` puts the gap on
    // `.icon-label`, so no call site has to style the pairing itself.
    btn.innerHTML =
      (opts.iconBefore ?? '')
      + `<span class="icon-label">${opts.label}</span>`
      + (opts.iconAfter ?? '');
  } else {
    btn.textContent = opts.label;
  }

  if (opts.title) btn.title = opts.title;
  const ariaLabel = opts.ariaLabel ?? (opts.icon ? opts.label : undefined);
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  if (opts.testId) btn.dataset.testid = opts.testId;
  // touch-press.md REQ-a-tap-lands-while-other-fingers-hold — the header Play included.
  if (opts.onClick) onPress(btn, opts.onClick);
  return btn;
}

/**
 * Update a button's text, honouring the label span if present — either the LED
 * variant's `.label` or the `.icon-label` an `iconBefore`/`iconAfter` button
 * wraps its text in. Writing `textContent` on one of those would take the glyph
 * with it, which is exactly the bug this branch exists to avoid.
 */
export function setButtonLabel(btn: HTMLButtonElement, text: string): void {
  const label = btn.querySelector<HTMLElement>(`.${styles.label!}, .icon-label`);
  if (label) label.textContent = text;
  else btn.textContent = text;
}

/** Swap an icon-only button's SVG (e.g. fullscreen expand ↔ compress). */
export function setButtonIcon(btn: HTMLButtonElement, icon: string): void {
  btn.innerHTML = icon;
}

/**
 * A DJ-row button: switch-styled, plus the song panel's `.djBtn`.
 *
 * The transport row and the LIVE FX row each had a private `djButton` of their
 * own — identical bodies, and identical in effect too, since the two local
 * aliases (`styles` there, `songStyles` here) both resolved to
 * `song-panel.module.css`. Eight call sites between them, so the duplication
 * was load-bearing rather than incidental.
 */
export function createDjButton(label: string, testid: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${styles.root!} ${djStyles.djBtn!}`;
  b.textContent = label;
  b.dataset.testid = testid;
  return b;
}

/**
 * A faceplate launcher that doubles as its row's section title (TRANSPORT, LIVE
 * FX), wearing the "opens a new window" glyph — drawn rather than typed
 * (iconography.md); aria-hidden, since the button's own aria-label carries the
 * meaning. Wire it to its window with `windowDoor` (window-controller.ts).
 */
export function createPopOutButton(label: string, testid: string): HTMLButtonElement {
  const b = createDjButton(label, testid);
  const glyph = document.createElement('span');
  glyph.className = djStyles.winGlyph!;
  glyph.innerHTML = UI_ICONS.popOut;
  glyph.setAttribute('aria-hidden', 'true');
  b.appendChild(glyph);
  b.setAttribute('aria-label', `Open ${label} window`);
  return b;
}
