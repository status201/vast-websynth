import styles from '../styles/dropdown.module.css';
import { UI_ICONS } from './ui-icons';
import { anchorMenu, menuClosed, menuOpened } from './menu-anchor';
import { onPress } from '../press'; // touch-press.md

/**
 * Option count at which the menu grows a live filter row (dropdown.md REQ-a-long-list-carries-a-filter).
 * Well above the ~9-10 rows the 280px menu fits: a list that scrolls a little
 * keeps its zero-chrome look, and only the genuinely long ones (the ~198 bus
 * param ids behind the XY/Motion assign pickers) pay for the extra row.
 */
const FILTER_MIN_OPTIONS = 30;

/**
 * Magnifier. Local to this component rather than in `header-icons.ts` — that
 * module is the header's utility buttons, and its `svg.hdr-icon` CSS is sized
 * for 15px header slots. No inline colour: stroke comes from `currentColor`.
 */
const SEARCH_ICON =
  `<svg class="${styles.searchIcon!}" viewBox="0 0 16 16" aria-hidden="true">` +
  '<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4 L14 14"/>' +
  '</svg>';

export interface DropdownOptions {
  /** Force the filter row on/off; omitted = auto by option count (REQ-a-long-list-carries-a-filter). */
  filter?: boolean;
  /** A legend line above the value: the toggle becomes the panel's title (REQ-a-toggle-can-carry-a-legend). */
  legend?: string;
}

export interface SetOptionsOptions {
  /**
   * Draw a group rule beneath the option at index `dividerAfter - 1` (REQ-a-list-can-be-split-by-dividers).
   * Presentation only — a count, not a group model, so it cannot desynchronize
   * from `options` the way a parallel group list would.
   */
  dividerAfter?: number;
  /** Text under an option's label, by label; the first of two lines is bold (REQ-an-option-can-carry-a-detail). */
  details?: Readonly<Record<string, string>>;
}

/**
 * Vintage-styled dropdown. Native `<select>` can't have its open menu
 * cross-browser-styled, so this is a button + absolute-positioned popover.
 */
export class Dropdown {
  readonly el: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly menu: HTMLElement;
  /** The scrolling option box. Separate from `menu` so the filter row can sit
   *  pinned above it and survive `setOptions` (REQ-a-long-list-carries-a-filter). */
  private readonly list: HTMLElement;
  private readonly empty: HTMLElement;
  private filterRow: HTMLElement | null = null;
  private filterInput: HTMLInputElement | null = null;
  private options: string[] = [];
  /** Where `setOptions` asked for a divider, kept for the build. */
  private dividerAt = -1;
  private details: SetOptionsOptions['details'];
  /** The option buttons no longer match `options`: built on the next open
   *  (REQ-options-are-built-when-the-menu-opens). */
  private stale = false;
  /** Labels that render but cannot be chosen (REQ-an-option-can-be-unselectable). Kept as a set rather
   *  than a per-button flag so it survives `setOptions` rebuilding the list. */
  private disabledOpts = new Set<string>();
  private _value = '';
  private listener: ((v: string) => void) | null = null;
  private open = false;
  private readonly forceFilter: boolean | undefined;
  private readonly legend: string | undefined;

  constructor(options: string[], initial?: string, opts?: DropdownOptions) {
    this.forceFilter = opts?.filter;
    this.legend = opts?.legend;

    this.el = document.createElement('div');
    this.el.className = `${styles.root!} dropdown`;
    if (this.legend !== undefined) this.el.classList.add(styles.titled!);

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = styles.toggle!;
    onPress(this.toggle, (e) => {
      e.stopPropagation();
      this.setOpen(!this.open);
    });
    this.el.appendChild(this.toggle);

    this.menu = document.createElement('div');
    this.menu.className = styles.menu!;
    this.el.appendChild(this.menu);

    this.list = document.createElement('div');
    this.list.className = styles.list!;
    this.menu.appendChild(this.list);

    // Kept out of `.list` so a filter that matches nothing still leaves
    // something to read instead of an empty box.
    this.empty = document.createElement('div');
    this.empty.className = styles.empty!;
    this.empty.textContent = 'No match';
    this.empty.hidden = true;
    this.menu.appendChild(this.empty);

    this.setOptions(options);
    if (initial !== undefined) this.setValue(initial);

    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onKey);
  }

  /**
   * Rebuild the option list.
   *
   * **Callers whose displayed value may not be an option must call `setValue`
   * after this, not before** (REQ-set-options-never-strands-the-value): the fallback below rewrites `_value` to
   * the first option, which silently repainted the header preset selector from
   * a song's name to "acid" on any rebuild.
   */
  setOptions(options: string[], opts?: SetOptionsOptions): void {
    this.options = [...options];
    // The threshold can be crossed in both directions (`Presets.list()` grows as
    // the user saves), so the row is (re)decided on every call.
    this.ensureFilter(this.forceFilter ?? options.length >= FILTER_MIN_OPTIONS);
    this.dividerAt = (opts?.dividerAfter ?? 0) - 1;
    this.details = opts?.details;
    if (!options.includes(this._value) && options.length > 0) {
      this._value = options[0]!;
    }
    // The buttons wait for an open (REQ-options-are-built-when-the-menu-opens):
    // a closed list is data. One already open is rebuilt now, as the user is
    // looking at it.
    this.stale = true;
    if (this.open) this.renderList();
    else this.list.innerHTML = '';
    this.renderToggle();
  }

  /** Build the option buttons from `options` (REQ-options-are-built-when-the-menu-opens). */
  private renderList(): void {
    this.stale = false;
    this.list.innerHTML = '';
    // A border on the option itself, not a separate element: nothing extra for
    // the arrow-key walk to land on or the filter to count (REQ-a-list-can-be-split-by-dividers).
    const dividerAt = this.dividerAt;
    for (const [i, opt] of this.options.entries()) {
      const item = document.createElement('button');
      item.type = 'button';
      // `dropdown-option` is a bridge class, not styling: the toggle and the
      // option showing the same value are two buttons with the same accessible
      // name, so a by-name lookup is ambiguous by construction. A test picks
      // the option by this class (dropdown.md REQ-an-option-carries-the-bridge-class).
      item.className = `dropdown-option ${styles.option!}`;
      item.textContent = opt;
      // Attributes the stylesheet prints: `textContent` stays the label, which identifies the option.
      const detail = this.details?.[opt];
      if (detail) {
        const [text, lead] = detail.split('\n').reverse();
        item.dataset.detail = text;
        if (lead) {
          item.dataset.lead = lead;
          // The lead is printed by `::before`, which a screen reader would say before the label.
          item.setAttribute('aria-label', `${opt}: ${lead}. ${text}`);
        }
      }
      if (i === dividerAt) item.classList.add(styles.divider!);
      if (opt === this._value) item.classList.add('active');
      this.paintDisabled(item);
      onPress(item, (e) => {
        e.stopPropagation();
        this.setValue(opt);
        this.setOpen(false);
        this.listener?.(opt);
      });
      this.list.appendChild(item);
    }
    this.resetFilter();
  }

  setValue(v: string): void {
    if (this._value === v) return;
    this._value = v;
    this.renderToggle();
    for (const item of this.optionEls()) {
      item.classList.toggle('active', item.textContent === v);
    }
  }

  get value(): string { return this._value; }

  /**
   * Dim the control to say its value is inherited / not set here (REQ-a-dropdown-can-be-dimmed).
   * Presentation only — a dimmed dropdown stays fully operable.
   *
   * Scoped to the toggle deliberately: the menu is `position: fixed` but still a
   * DOM *child* of `this.el`, so `opacity`/`transform`/`filter` on the root would
   * both fade the open option list and trap it in a new stacking context. That
   * is the Motion tab bug REQ-a-dropdown-can-be-dimmed was written for — never move this to `this.el`.
   */
  setDimmed(on: boolean): void {
    this.toggle.classList.toggle(styles.dimmed!, on);
  }

  /**
   * Mark options as unselectable — greyed, still listed (REQ-an-option-can-be-unselectable).
   *
   * Deliberately not "drop them from `setOptions`": that path silently rewrites
   * `_value` when the current label is the one removed, and a row that vanishes
   * tells the user nothing about why. The native `disabled` attribute blocks the
   * click for free, and `visibleOptions` skips these so the arrow keys cannot
   * stall on a button that refuses focus.
   */
  setDisabledOptions(labels: Iterable<string>): void {
    this.disabledOpts = new Set(labels);
    for (const item of this.optionEls()) this.paintDisabled(item);
  }

  private paintDisabled(item: HTMLButtonElement): void {
    const off = this.disabledOpts.has(item.textContent ?? '');
    item.disabled = off;
    item.classList.toggle('disabled', off);
  }

  onChange(cb: (v: string) => void): void { this.listener = cb; }

  destroy(): void {
    menuClosed(this.el);
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onKey);
    window.removeEventListener('scroll', this.onReposition, true);
    window.removeEventListener('resize', this.onReposition);
  }

  private optionEls(): HTMLButtonElement[] {
    return [...this.list.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`)];
  }

  /** Build or drop the filter row (REQ-a-long-list-carries-a-filter). Never touches `.list`. */
  private ensureFilter(want: boolean): void {
    if (want === (this.filterRow !== null)) return;
    if (!want) {
      this.filterRow?.remove();
      this.filterRow = null;
      this.filterInput = null;
      return;
    }
    const row = document.createElement('div');
    row.className = styles.filterRow!;
    row.innerHTML = SEARCH_ICON;
    // Deliberately not a <button> anywhere in here: consumers select the toggle
    // as the dropdown's first button (REQ-a-long-list-carries-a-filter).
    const input = document.createElement('input');
    input.type = 'text';
    input.className = styles.filterInput!;
    input.placeholder = 'Filter…';
    input.setAttribute('aria-label', 'Filter options');
    input.dataset.testid = 'dropdown-filter';
    // A stray click in the field must not reach the toggle or the document
    // outside-click handler.
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('input', () => this.applyFilter(input.value));
    input.addEventListener('keydown', this.onFilterKey);
    row.appendChild(input);
    // Above the option box, so it stays put while the options scroll.
    this.menu.insertBefore(row, this.list);
    this.filterRow = row;
    this.filterInput = input;
  }

  /** Clear the query and show every option. */
  private resetFilter(): void {
    if (this.filterInput) this.filterInput.value = '';
    this.applyFilter('');
  }

  private applyFilter(query: string): void {
    const q = query.trim().toLowerCase();
    let visible = 0;
    for (const item of this.optionEls()) {
      const hit = q === '' || (item.textContent ?? '').toLowerCase().includes(q);
      item.hidden = !hit;
      if (hit) visible++;
    }
    this.empty.hidden = visible > 0 || this.options.length === 0;
  }

  /** The options a filter has not hidden and REQ-an-option-can-be-unselectable has not disabled — what the
   *  arrow keys walk (REQ-arrow-keys-move-the-selection). A disabled button is not focusable, so leaving it
   *  in the walk would stall navigation on it. */
  private visibleOptions(): HTMLButtonElement[] {
    return this.optionEls().filter((o) => !o.hidden && !o.disabled);
  }

  private focusOption(o: HTMLButtonElement): void {
    o.scrollIntoView?.({ block: 'nearest' }); // optional: jsdom has no layout
    o.focus({ preventScroll: true });
  }

  private readonly onFilterKey = (e: KeyboardEvent): void => {
    // Escape and the arrow keys are left to bubble to `onKey`, which owns
    // closing (REQ-the-menu-closes-on-outside-click) and list navigation (REQ-arrow-keys-move-the-selection) for the whole component.
    if (e.key !== 'Enter') return;
    e.preventDefault();
    this.visibleOptions()[0]?.click();
  };

  private renderToggle(): void {
    this.toggle.innerHTML = '';
    const label = document.createElement('span');
    label.className = styles.label!;
    label.textContent = this._value;
    const caret = document.createElement('span');
    // Beside a legend the caret is as tall as its capitals (iconography.md REQ-a-title-caret-is-cap-high).
    caret.className = this.legend !== undefined ? `${styles.caret!} cap-caret` : styles.caret!;
    caret.innerHTML = UI_ICONS.caretDown;
    if (this.legend !== undefined) {
      const legend = document.createElement('span');
      legend.className = styles.legend!;
      legend.textContent = this.legend;
      this.toggle.appendChild(legend);
    }
    this.toggle.appendChild(label);
    this.toggle.appendChild(caret);
  }

  private setOpen(o: boolean): void {
    if (this.open === o) return;
    this.open = o;
    this.el.classList.toggle('open', o);
    if (o) menuOpened(this.el, () => this.setOpen(false));
    else menuClosed(this.el);
    if (o) {
      if (this.stale) this.renderList();
      // Always open on the whole list — a persisted query would be invisible
      // state hiding options (REQ-a-long-list-carries-a-filter, ADR-014 law 5).
      this.resetFilter();
      this.position();
      window.addEventListener('scroll', this.onReposition, true);
      window.addEventListener('resize', this.onReposition);
      // Land on the current selection instead of the top of a long list
      // (specs/features/dropdown.md REQ-the-selected-option-scrolls-into-view). Focusing a native <button> makes
      // Enter select it; preventScroll keeps the page itself still. The
      // optional call guards jsdom, which lacks scrollIntoView.
      const active =
        this.list.querySelector<HTMLButtonElement>(`.${styles.option!}.active`) ??
        this.list.querySelector<HTMLButtonElement>(`.${styles.option!}`);
      active?.scrollIntoView?.({ block: 'nearest' });
      // With a filter, typing is the point of opening — focus the field and let
      // the scroll above still show where the current value sits (REQ-the-selected-option-scrolls-into-view).
      if (this.filterInput) this.filterInput.focus({ preventScroll: true });
      else active?.focus({ preventScroll: true });
    } else {
      window.removeEventListener('scroll', this.onReposition, true);
      window.removeEventListener('resize', this.onReposition);
      // Hand focus back to the toggle so Escape/selection doesn't drop the
      // keyboard user into a display:none menu (REQ-closing-returns-focus-to-the-toggle).
      if (this.el.contains(document.activeElement)) this.toggle.focus();
    }
  }

  private onReposition = (): void => {
    if (this.open) this.position();
  };

  /**
   * The menu is `position: fixed` so it escapes every `overflow` ancestor
   * (panels, tab scrollers) — and every stacking context its own ancestors do
   * not create. `opacity`/`transform`/`filter` on an ancestor still captures it,
   * which is why nothing may put those on `.root` (REQ-a-dropdown-can-be-dimmed). Anchor it to the
   * toggle's viewport rect, flipping above when it would overflow the bottom
   * (`anchorMenu`, REQ-every-fixed-menu-shares-one-anchor-and-dismiss).
   */
  private position(): void {
    anchorMenu(this.toggle, this.menu, 'toggle');
  }

  private onDocClick = (e: Event): void => {
    if (!this.open) return;
    if (this.el.contains(e.target as Node)) return;
    this.setOpen(false);
  };

  /**
   * Escape closes (REQ-the-menu-closes-on-outside-click); Up/Down/Home/End walk the options (REQ-arrow-keys-move-the-selection). One
   * document-level handler serves both the filter input and a focused option,
   * because the keydown bubbles here from either — so there is a single
   * definition of "the next option", not one per focus target.
   */
  private onKey = (e: KeyboardEvent): void => {
    if (!this.open) return;
    if (e.key === 'Escape') {
      // Consumed, like the arrows below (REQ-the-menu-closes-on-outside-click): on the window
      // Escape is Panic, so letting it through stopped the song with the menu.
      // Immediately: a Grid popover around this list hears the same document
      // keydown, and one Escape closes one menu (REQ-one-menu-is-open-at-a-time).
      e.stopImmediatePropagation();
      this.setOpen(false);
      return;
    }

    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 && e.key !== 'Home' && e.key !== 'End') return;
    // Ours now: preventDefault stops the menu scrolling out from under the
    // focus move, and stopPropagation keeps the key off `installShortcuts`
    // (which listens on window and would seek the transport on Home).
    e.preventDefault();
    e.stopPropagation();

    const items = this.visibleOptions();
    if (items.length === 0) return;
    if (e.key === 'Home') { this.focusOption(items[0]!); return; }
    if (e.key === 'End') { this.focusOption(items[items.length - 1]!); return; }

    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) {
      // Focus is on the filter field (or the toggle): enter the list from the
      // end the arrow points at.
      this.focusOption(step > 0 ? items[0]! : items[items.length - 1]!);
      return;
    }
    const next = at + step;
    if (next < 0 || next >= items.length) {
      // Past an end. With a filter, fall back into the field — that is where
      // the user narrows the list, so it belongs in the cycle. Without one,
      // wrap around.
      if (this.filterInput) this.filterInput.focus({ preventScroll: true });
      else this.focusOption(next < 0 ? items[items.length - 1]! : items[0]!);
      return;
    }
    this.focusOption(items[next]!);
  };
}
