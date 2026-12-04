import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Dropdown } from '../../src/ui/components/dropdown';
import styles from '../../src/ui/styles/dropdown.module.css';

describe('Dropdown', () => {
  let dd: Dropdown | undefined;

  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    // Drop the document-level listeners so instances don't leak across tests.
    dd?.destroy();
    dd = undefined;
  });

  const toggleOf = (d: Dropdown) =>
    d.el.querySelector<HTMLButtonElement>(`.${styles.toggle!}`)!;
  /** Open the menu if it is not already: the option buttons are built on open
   *  (dropdown.md REQ-options-are-built-when-the-menu-opens). */
  const openMenu = (d: Dropdown): void => {
    if (!d.el.classList.contains('open')) toggleOf(d).click();
  };

  it('renders a toggle and one option per entry, marking the active one', () => {
    dd = new Dropdown(['A', 'B', 'C'], 'B');
    document.body.appendChild(dd.el);
    expect(dd.el.classList.contains(styles.root!)).toBe(true);
    openMenu(dd);
    expect(dd.el.querySelectorAll(`.${styles.option!}`).length).toBe(3);
    expect(dd.value).toBe('B');
    expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('B');
    expect(dd.el.querySelector(`.${styles.option!}.active`)?.textContent).toBe('B');
  });

  // dropdown.md REQ-options-are-built-when-the-menu-opens: built eagerly, the page's 55 dropdowns held
  // 3,177 option buttons, 40% of the boot DOM, mostly in parameter pickers
  // nobody had opened.
  it('builds no option buttons until it opens, yet shows and keeps its value', () => {
    dd = new Dropdown(Array.from({ length: 400 }, (_, i) => 'p' + i), 'p7');
    document.body.appendChild(dd.el);
    expect(dd.el.querySelectorAll(`.${styles.option!}`)).toHaveLength(0);
    expect(dd.value).toBe('p7');
    expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('p7');
    dd.setValue('p9'); // no buttons to touch, and nothing breaks
    toggleOf(dd).click();
    expect(dd.el.querySelectorAll(`.${styles.option!}`)).toHaveLength(400);
    expect(dd.el.querySelector(`.${styles.option!}.active`)?.textContent).toBe('p9');
  });

  it('rebuilds at once when setOptions runs while the menu is open', () => {
    dd = new Dropdown(['A', 'B'], 'A');
    document.body.appendChild(dd.el);
    toggleOf(dd).click();
    dd.setOptions(['A', 'B', 'C']);
    expect(dd.el.querySelectorAll(`.${styles.option!}`)).toHaveLength(3);
  });

  it('toggles the open class when the toggle is clicked', () => {
    dd = new Dropdown(['A', 'B']);
    document.body.appendChild(dd.el);
    toggleOf(dd).click();
    expect(dd.el.classList.contains('open')).toBe(true);
    toggleOf(dd).click();
    expect(dd.el.classList.contains('open')).toBe(false);
  });

  it('selecting an option sets the value, closes, and invokes onChange', () => {
    dd = new Dropdown(['A', 'B', 'C'], 'A');
    document.body.appendChild(dd.el);
    const cb = vi.fn();
    dd.onChange(cb);
    toggleOf(dd).click();
    const optB = [
      ...dd.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`),
    ].find((b) => b.textContent === 'B')!;
    optB.click();
    expect(dd.value).toBe('B');
    expect(dd.el.classList.contains('open')).toBe(false);
    expect(cb).toHaveBeenCalledWith('B');
  });

  it('setValue updates the toggle label and active classes', () => {
    dd = new Dropdown(['A', 'B'], 'A');
    document.body.appendChild(dd.el);
    openMenu(dd);
    dd.setValue('B');
    expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('B');
    expect(dd.el.querySelector(`.${styles.option!}.active`)?.textContent).toBe('B');
  });

  // REQ-a-dropdown-can-be-dimmed. The class MUST land on the toggle: on the root, `opacity` composites
  // the fixed-position menu with it (transparent options) and opens a stacking
  // context that buries the menu under later siblings. jsdom can't see the real
  // CSS, but it can prove the class never reaches the root — which is the bug.
  it('an option with a detail is still its label (REQ-an-option-can-carry-a-detail)', () => {
    dd = new Dropdown([]);
    document.body.appendChild(dd.el);
    dd.setOptions(['Swell', 'Plain'], { details: { Swell: 'warm brass' } });
    dd.setValue('pick one');
    openMenu(dd);
    const [swell, plain] = [...dd.el.querySelectorAll<HTMLButtonElement>('.dropdown-option')];
    expect([swell!.dataset.detail, plain!.dataset.detail]).toEqual(['warm brass', undefined]);
    swell!.click();
    expect(dd.value).toBe('Swell');
    expect(swell!.classList.contains('active')).toBe(true);
  });

  it('a two-line detail leads with its first line (REQ-an-option-can-carry-a-detail)', () => {
    dd = new Dropdown([]);
    document.body.appendChild(dd.el);
    dd.setOptions(['Swell'], { details: { Swell: 'sin(x)\nwarm brass' } });
    openMenu(dd);
    const swell = dd.el.querySelector<HTMLButtonElement>('.dropdown-option')!;
    expect(swell.dataset).toMatchObject({ lead: 'sin(x)', detail: 'warm brass' });
    expect(swell.textContent).toBe('Swell');
    expect(swell.getAttribute('aria-label')).toBe('Swell: sin(x). warm brass');
  });

  describe('dimmed state (REQ-a-dropdown-can-be-dimmed)', () => {
    it('marks the toggle and leaves the root untouched', () => {
      dd = new Dropdown(['A', 'B'], 'A');
      document.body.appendChild(dd.el);
      const rootClasses = dd.el.className;

      dd.setDimmed(true);
      expect(toggleOf(dd).classList.contains(styles.dimmed!)).toBe(true);
      expect(dd.el.className).toBe(rootClasses);
      expect(dd.el.classList.contains(styles.dimmed!)).toBe(false);

      dd.setDimmed(false);
      expect(toggleOf(dd).classList.contains(styles.dimmed!)).toBe(false);
      expect(dd.el.className).toBe(rootClasses);
    });

    it('stays fully operable while dimmed — it is presentation only', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      const cb = vi.fn();
      dd.onChange(cb);
      dd.setDimmed(true);

      toggleOf(dd).click();
      expect(dd.el.classList.contains('open')).toBe(true);
      const optC = [
        ...dd.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`),
      ].find((b) => b.textContent === 'C')!;
      optC.click();

      expect(dd.value).toBe('C');
      expect(cb).toHaveBeenCalledWith('C');
      // …and the dim survives the interaction — it tracks the value's origin,
      // which selecting an option is the consumer's job to re-evaluate.
      expect(toggleOf(dd).classList.contains(styles.dimmed!)).toBe(true);
    });
  });

  it('focuses the active option on open, and the first option without one', () => {
    dd = new Dropdown(['A', 'B', 'C'], 'B');
    document.body.appendChild(dd.el);
    toggleOf(dd).click();
    expect(document.activeElement?.textContent).toBe('B');
    expect(document.activeElement?.classList.contains('active')).toBe(true);
  });

  it('returns focus to the toggle when the menu closes', () => {
    dd = new Dropdown(['A', 'B'], 'A');
    document.body.appendChild(dd.el);
    toggleOf(dd).click(); // open → focus moves to the active option
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.activeElement).toBe(toggleOf(dd));
  });

  it('closes on outside click and on Escape', () => {
    dd = new Dropdown(['A', 'B']);
    document.body.appendChild(dd.el);

    toggleOf(dd).click();
    expect(dd.el.classList.contains('open')).toBe(true);
    document.body.click(); // outside the dropdown
    expect(dd.el.classList.contains('open')).toBe(false);

    toggleOf(dd).click();
    expect(dd.el.classList.contains('open')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(dd.el.classList.contains('open')).toBe(false);
  });

  it('destroy removes the document listeners', () => {
    dd = new Dropdown(['A', 'B']);
    document.body.appendChild(dd.el);
    toggleOf(dd).click(); // open
    dd.destroy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    // listener gone → still open (state unchanged since destroy)
    expect(dd.el.classList.contains('open')).toBe(true);
  });

  // --- Live filter (dropdown.md REQ-a-long-list-carries-a-filter) ---
  describe('live filter', () => {
    /** `n` distinct labels; index 3.. are `opt-<i>` so `cut` matches nothing
     *  unless a test asks for it. */
    const many = (n: number): string[] =>
      Array.from({ length: n }, (_, i) => `opt-${i}`);

    const filterOf = (d: Dropdown) =>
      d.el.querySelector<HTMLInputElement>('[data-testid="dropdown-filter"]');
    const options = (d: Dropdown) => {
      openMenu(d);
      return [...d.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`)];
    };
    const visible = (d: Dropdown) => options(d).filter((o) => !o.hidden);
    const type = (d: Dropdown, q: string): void => {
      const input = filterOf(d)!;
      input.value = q;
      input.dispatchEvent(new Event('input'));
    };

    it('appears at the threshold and not below it', () => {
      dd = new Dropdown(many(29));
      expect(filterOf(dd)).toBeNull();
      dd.destroy();

      dd = new Dropdown(many(30));
      expect(filterOf(dd)).not.toBeNull();
    });

    it('honours an explicit filter flag in both directions', () => {
      dd = new Dropdown(['A', 'B'], 'A', { filter: true });
      expect(filterOf(dd)).not.toBeNull();
      dd.destroy();

      dd = new Dropdown(many(50), undefined, { filter: false });
      expect(filterOf(dd)).toBeNull();
    });

    it('holds no button, so the toggle stays the first button', () => {
      dd = new Dropdown(many(30));
      document.body.appendChild(dd.el);
      expect(dd.el.querySelector('button')).toBe(toggleOf(dd));
    });

    it('narrows the visible options as you type, case-insensitively', () => {
      dd = new Dropdown(['filter.cutoff', 'FX.WAH.CUTOFF', 'lfo.rate'], 'lfo.rate', {
        filter: true,
      });
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      type(dd, 'CUT');
      expect(visible(dd).map((o) => o.textContent)).toEqual([
        'filter.cutoff',
        'FX.WAH.CUTOFF',
      ]);
      // Every option is still in the DOM — filtering hides, it doesn't rebuild.
      expect(options(dd).length).toBe(3);
    });

    it('Enter selects the first visible match and closes', () => {
      dd = new Dropdown(['filter.cutoff', 'fx.delay.mix', 'lfo.rate'], 'lfo.rate', {
        filter: true,
      });
      document.body.appendChild(dd.el);
      const cb = vi.fn();
      dd.onChange(cb);
      toggleOf(dd).click();
      type(dd, 'delay');
      filterOf(dd)!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      expect(dd.value).toBe('fx.delay.mix');
      expect(cb).toHaveBeenCalledTimes(1);
      expect(dd.el.classList.contains('open')).toBe(false);
    });

    it('ArrowDown moves focus from the field to the first match', () => {
      dd = new Dropdown(['a.one', 'b.two'], 'a.one', { filter: true });
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      type(dd, 'two');
      filterOf(dd)!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
      expect(document.activeElement?.textContent).toBe('b.two');
    });

    it('shows a single "No match" line when nothing matches', () => {
      dd = new Dropdown(['a.one', 'b.two'], 'a.one', { filter: true });
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      const empty = dd.el.querySelector<HTMLElement>(`.${styles.empty!}`)!;
      expect(empty.hidden).toBe(true);
      type(dd, 'zzz');
      expect(visible(dd)).toHaveLength(0);
      expect(empty.hidden).toBe(false);
      type(dd, 'one');
      expect(empty.hidden).toBe(true);
    });

    it('focuses the filter on open and still scrolls to the selection', () => {
      dd = new Dropdown(['a.one', 'b.two'], 'b.two', { filter: true });
      document.body.appendChild(dd.el);
      // jsdom has no scrollIntoView; the component optional-calls it. On the
      // prototype, since the option does not exist until the menu opens.
      const proto = HTMLElement.prototype as unknown as { scrollIntoView?: unknown };
      const had = proto.scrollIntoView;
      const spy = vi.fn();
      proto.scrollIntoView = spy;
      try {
        toggleOf(dd).click();
        expect(document.activeElement).toBe(filterOf(dd));
        expect(spy).toHaveBeenCalled();
        expect((spy.mock.contexts[0] as HTMLElement).textContent).toBe('b.two');
      } finally {
        proto.scrollIntoView = had;
      }
    });

    it('reopening clears the query and shows everything again', () => {
      dd = new Dropdown(['a.one', 'b.two'], 'a.one', { filter: true });
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      type(dd, 'two');
      expect(visible(dd)).toHaveLength(1);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      toggleOf(dd).click();
      expect(filterOf(dd)!.value).toBe('');
      expect(visible(dd)).toHaveLength(2);
    });

    it('setOptions across the threshold adds/removes the row and keeps working', () => {
      dd = new Dropdown(many(30));
      document.body.appendChild(dd.el);
      expect(filterOf(dd)).not.toBeNull();

      dd.setOptions(['A', 'B', 'C']);
      expect(filterOf(dd)).toBeNull();
      expect(options(dd).length).toBe(3);
      expect(dd.value).toBe('A'); // fell back, the old value is gone

      dd.setOptions(many(35));
      const input = filterOf(dd);
      expect(input).not.toBeNull();
      expect(options(dd).length).toBe(35);
      // The rebuilt input must be the live node, not a detached leftover.
      expect(dd.el.contains(input!)).toBe(true);
      openMenu(dd);
      type(dd, 'opt-1');
      // opt-1 and opt-10..opt-19
      expect(visible(dd)).toHaveLength(11);
    });

    it('setValue still marks the active option with a filter present', () => {
      dd = new Dropdown(many(30), 'opt-0');
      document.body.appendChild(dd.el);
      openMenu(dd);
      dd.setValue('opt-7');
      expect(dd.el.querySelector(`.${styles.option!}.active`)?.textContent).toBe('opt-7');
      expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('opt-7');
    });
  });

  // --- Arrow-key navigation (dropdown.md REQ-arrow-keys-move-the-selection) ---
  describe('arrow-key navigation', () => {
    const focused = (): string | null | undefined => document.activeElement?.textContent;
    /** Bubbles from wherever focus is, like a real keypress, so the component's
     *  document-level handler sees it. Returns false when preventDefault ran. */
    const arrow = (key: string): boolean =>
      (document.activeElement ?? document).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );

    it('moves one option per press, in both directions', () => {
      dd = new Dropdown(['A', 'B', 'C', 'D'], 'B');
      document.body.appendChild(dd.el);
      toggleOf(dd).click(); // opens focused on the active option, B
      expect(focused()).toBe('B');

      // The bug this pins: the second press used to only scroll the menu.
      arrow('ArrowDown');
      expect(focused()).toBe('C');
      arrow('ArrowDown');
      expect(focused()).toBe('D');
      arrow('ArrowUp');
      expect(focused()).toBe('C');
    });

    it('Home and End jump to the ends', () => {
      dd = new Dropdown(['A', 'B', 'C', 'D'], 'B');
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      arrow('End');
      expect(focused()).toBe('D');
      arrow('Home');
      expect(focused()).toBe('A');
    });

    it('wraps at both ends when there is no filter field', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'C');
      document.body.appendChild(dd.el);
      toggleOf(dd).click(); // on C, the last
      arrow('ArrowDown');
      expect(focused()).toBe('A');
      arrow('ArrowUp');
      expect(focused()).toBe('C');
    });

    it('preventDefaults so the menu cannot scroll out from under the focus move', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      toggleOf(dd).click();
      expect(arrow('ArrowDown')).toBe(false);
      expect(arrow('Home')).toBe(false);
    });

    it('stops Home from reaching the global shortcuts (regression)', () => {
      // installShortcuts listens on window and seeks the transport on Home
      // (transport-position.md REQ-home-and-shift-arrows-seek) — an open dropdown must not move the
      // playhead just because the user is walking a list.
      const onWindow = vi.fn();
      window.addEventListener('keydown', onWindow);
      try {
        dd = new Dropdown(['A', 'B', 'C'], 'B');
        document.body.appendChild(dd.el);
        toggleOf(dd).click();
        arrow('Home');
        expect(onWindow).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', onWindow);
      }
    });

    it('does nothing while the menu is closed', () => {
      const onWindow = vi.fn();
      window.addEventListener('keydown', onWindow);
      try {
        dd = new Dropdown(['A', 'B', 'C'], 'B');
        document.body.appendChild(dd.el);
        document.body.focus();
        arrow('ArrowDown');
        // Not swallowed: a closed dropdown's listener is inert, so the octave
        // shift and friends still work.
        expect(onWindow).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener('keydown', onWindow);
      }
    });

    describe('with a filter field', () => {
      const filterOf = (d: Dropdown) =>
        d.el.querySelector<HTMLInputElement>('[data-testid="dropdown-filter"]')!;
      const type = (d: Dropdown, q: string): void => {
        const input = filterOf(d);
        input.value = q;
        input.dispatchEvent(new Event('input'));
      };

      it('enters the list from the end the arrow points at', () => {
        dd = new Dropdown(['A', 'B', 'C'], 'A', { filter: true });
        document.body.appendChild(dd.el);
        toggleOf(dd).click(); // focus starts in the field
        expect(document.activeElement).toBe(filterOf(dd));
        arrow('ArrowDown');
        expect(focused()).toBe('A');

        filterOf(dd).focus();
        arrow('ArrowUp');
        expect(focused()).toBe('C');
      });

      it('skips options the filter hid', () => {
        dd = new Dropdown(['a.one', 'b.two', 'a.three'], 'a.one', { filter: true });
        document.body.appendChild(dd.el);
        toggleOf(dd).click();
        type(dd, 'a.'); // leaves a.one and a.three; b.two is hidden
        arrow('ArrowDown');
        expect(focused()).toBe('a.one');
        arrow('ArrowDown');
        expect(focused()).toBe('a.three'); // never lands on the hidden b.two
      });

      it('returns to the field past either end instead of wrapping', () => {
        dd = new Dropdown(['A', 'B'], 'A', { filter: true });
        document.body.appendChild(dd.el);
        toggleOf(dd).click();
        arrow('ArrowDown'); // A
        arrow('ArrowDown'); // B, the last
        expect(focused()).toBe('B');
        arrow('ArrowDown');
        expect(document.activeElement).toBe(filterOf(dd));

        // And symmetrically off the top.
        arrow('ArrowDown'); // back to A
        expect(focused()).toBe('A');
        arrow('ArrowUp');
        expect(document.activeElement).toBe(filterOf(dd));
      });

      it('Enter still takes the first match from the field', () => {
        dd = new Dropdown(['a.one', 'b.two'], 'a.one', { filter: true });
        document.body.appendChild(dd.el);
        const cb = vi.fn();
        dd.onChange(cb);
        toggleOf(dd).click();
        type(dd, 'two');
        filterOf(dd).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        );
        expect(dd.value).toBe('b.two');
        expect(cb).toHaveBeenCalledTimes(1);
      });
    });
  });
  describe('disabled options (v6, REQ-an-option-can-be-unselectable)', () => {
    const optionsOf = (d: Dropdown) => {
      openMenu(d);
      return [...d.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`)];
    };
    const optionOf = (d: Dropdown, label: string) =>
      optionsOf(d).find((o) => o.textContent === label)!;

    it('greys an option and still lists it', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      dd.setDisabledOptions(['B']);

      expect(optionOf(dd, 'B').disabled).toBe(true);
      expect(optionOf(dd, 'B').hidden).toBe(false);   // greyed, not gone
      expect(optionsOf(dd)).toHaveLength(3);
      expect(optionOf(dd, 'C').disabled).toBe(false);
    });

    it('never fires onChange for a disabled option', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      const cb = vi.fn();
      dd.onChange(cb);
      dd.setDisabledOptions(['B']);

      optionOf(dd, 'B').click();
      expect(cb).not.toHaveBeenCalled();
      expect(dd.value).toBe('A');
    });

    it('leaves the current value alone when it is the one disabled (edge)', () => {
      // The path a shrinking setOptions would silently rewrite.
      dd = new Dropdown(['A', 'B', 'C'], 'B');
      document.body.appendChild(dd.el);
      dd.setDisabledOptions(['B']);

      expect(dd.value).toBe('B');
      expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('B');
    });

    it('survives a later setOptions rebuilding the list (edge)', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      dd.setDisabledOptions(['C']);
      dd.setOptions(['A', 'B', 'C']);

      expect(optionOf(dd, 'C').disabled).toBe(true);
    });

    it('clears when called with nothing', () => {
      dd = new Dropdown(['A', 'B'], 'A');
      document.body.appendChild(dd.el);
      dd.setDisabledOptions(['B']);
      dd.setDisabledOptions([]);

      expect(optionOf(dd, 'B').disabled).toBe(false);
    });

    it('arrow keys step over a disabled option instead of stalling (REQ-arrow-keys-move-the-selection)', () => {
      dd = new Dropdown(['A', 'B', 'C'], 'A');
      document.body.appendChild(dd.el);
      dd.setDisabledOptions(['B']);
      // Opening lands on the current selection (REQ-the-selected-option-scrolls-into-view), so A already has focus.
      openMenu(dd);
      expect(document.activeElement).toBe(optionOf(dd, 'A'));

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      );
      // Straight past B: a disabled button cannot take focus, so leaving it in
      // the walk would strand the user on it.
      expect(document.activeElement).toBe(optionOf(dd, 'C'));
    });
  });

  // dropdown.md REQ-a-list-can-be-split-by-dividers — a group rule, so the preset selector can separate the
  // loaded song's pinned sound from the preset list (presets.md REQ-a-songs-sound-is-a-selectable-entry).
  describe('dividerAfter', () => {
    const optionsOf = (d: Dropdown) => {
      openMenu(d);
      return [...d.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`)];
    };

    it('marks the last option of the first group and no other', () => {
      dd = new Dropdown([]);
      document.body.appendChild(dd.el);
      dd.setOptions(['A Test Song', 'acid', 'bass'], { dividerAfter: 1 });

      const marked = optionsOf(dd).filter((o) => o.classList.contains(styles.divider!));
      expect(marked.map((o) => o.textContent)).toEqual(['A Test Song']);
    });

    it('draws nothing when omitted or zero — every existing call site is untouched', () => {
      dd = new Dropdown([]);
      document.body.appendChild(dd.el);

      dd.setOptions(['acid', 'bass']);
      expect(optionsOf(dd).some((o) => o.classList.contains(styles.divider!))).toBe(false);

      dd.setOptions(['acid', 'bass'], { dividerAfter: 0 });
      expect(optionsOf(dd).some((o) => o.classList.contains(styles.divider!))).toBe(false);
    });

    it('adds no extra element, so the arrow-key walk is unchanged (REQ-arrow-keys-move-the-selection)', () => {
      dd = new Dropdown([]);
      document.body.appendChild(dd.el);
      dd.setOptions(['A Test Song', 'acid'], { dividerAfter: 1 });

      expect(optionsOf(dd)).toHaveLength(2);
      expect(dd.el.querySelectorAll(`.${styles.list!} > *`)).toHaveLength(2);
    });
  });

  // dropdown.md REQ-set-options-never-strands-the-value — the regression behind presets.md REQ-rebuilding-options-never-relabels: a rebuild used
  // to repaint the header from a song's name to the first preset, silently.
  describe('setOptions and a value the list never held', () => {
    it('falls back to the first option, so the caller must re-assert setValue', () => {
      dd = new Dropdown([]);
      document.body.appendChild(dd.el);
      dd.setOptions(['A Test Song', 'acid'], { dividerAfter: 1 });
      dd.setValue('A Test Song *'); // dirty marker — not an option

      // The documented hazard, stated as a fact so a future change to the
      // fallback has to come past this test.
      dd.setOptions(['acid', 'bass']);
      expect(dd.value).toBe('acid');

      // …and the documented fix: re-assert afterwards, never before.
      dd.setValue('A Test Song *');
      expect(dd.value).toBe('A Test Song *');
      expect(dd.el.querySelector(`.${styles.label!}`)?.textContent).toBe('A Test Song *');
      expect(dd.el.querySelector(`.${styles.option!}.active`)).toBeNull();
    });
  });
});

// dropdown.md REQ-the-menu-closes-on-outside-click (v9) — the Escape that closes a menu used to
// bubble on to the window, where installShortcuts reads it as Panic.
describe('Dropdown Escape (v9)', () => {
  it('closes an open menu without the key reaching the window (regression)', () => {
    const dd = new Dropdown(['A', 'B', 'C'], 'B');
    document.body.appendChild(dd.el);
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    try {
      (dd.el.querySelector('button') as HTMLButtonElement).click(); // open
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onWindow).not.toHaveBeenCalled();
      // Closed now: the next Escape is the app's again.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onWindow).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', onWindow);
      dd.destroy();
      dd.el.remove();
    }
  });
});

describe('Dropdown legend (v16, REQ-a-toggle-can-carry-a-legend)', () => {
  it('sits above the value and survives a change; without one there is none', () => {
    const dd = new Dropdown(['DIGITAL', 'TAPE'], 'DIGITAL', { legend: 'Delay' });
    const plain = new Dropdown(['DIGITAL', 'TAPE'], 'DIGITAL');
    document.body.append(dd.el, plain.el);
    try {
      expect(dd.el.classList.contains(styles.titled!)).toBe(true);
      dd.el.querySelector<HTMLButtonElement>(`.${styles.toggle!}`)!.click(); // options are built on open
      [...dd.el.querySelectorAll<HTMLButtonElement>(`.${styles.option!}`)].find((o) => o.textContent === 'TAPE')!.click();
      const toggle = dd.el.querySelector(`.${styles.toggle!}`)!;
      expect(toggle.querySelector(`.${styles.legend!}`)?.textContent).toBe('Delay');
      expect(toggle.querySelector(`.${styles.label!}`)?.textContent).toBe('TAPE');
      expect(plain.el.querySelector(`.${styles.legend!}`)).toBeNull();
      expect(plain.el.classList.contains(styles.titled!)).toBe(false);
    } finally {
      dd.destroy();
      plain.destroy();
    }
  });
});
