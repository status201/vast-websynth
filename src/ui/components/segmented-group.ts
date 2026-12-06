import styles from '../styles/segmented.module.css';
import { onPress } from '../press';

/** One segment of a `SegmentedGroup`. */
export interface SegmentOption<T> {
  value: T;
  /** The text — or, with `icon`, the tooltip and accessible name. */
  label: string;
  testId?: string;
  title?: string;
  /** Inline SVG markup (iconography.md); the row then takes the `.icons` metrics. */
  icon?: string;
}

export interface SegmentedGroupOptions<T> {
  options: readonly SegmentOption<T>[];
  /** Called after a press has lit its segment — also for the one already lit. */
  onSelect: (value: T, e: MouseEvent) => void;
  /** Lit at construction; none if omitted or matched by no option. */
  value?: T;
  /** Extra class(es) on the row, after `.root`. */
  className?: string;
  testId?: string;
  /** A page switch: role tablist / tab, `aria-selected` on the lit segment. */
  tablist?: boolean;
}

/**
 * A row of mutually exclusive choices in one well, one of them lit — the one
 * way to build a segmented row (segmented-group.md
 * REQ-one-primitive-builds-every-segmented-row). `Segmented` is one bound to a
 * param; every other row is driven by its caller.
 *
 * The group is a view (REQ-the-caller-owns-the-value): a press lights its
 * segment and reports it, and `set` is how the caller repaints from its own
 * state without being called back (REQ-a-press-lights-its-segment-then-reports).
 */
export class SegmentedGroup<T> {
  readonly el: HTMLElement;
  readonly buttons: readonly HTMLButtonElement[];
  private readonly values: readonly T[];
  private readonly tablist: boolean;
  private lit = -1;

  constructor(opts: SegmentedGroupOptions<T>) {
    const icons = opts.options.some((o) => o.icon);
    this.el = document.createElement('div');
    this.el.className = [styles.root!, icons ? styles.icons! : '', opts.className ?? '']
      .filter(Boolean).join(' ');
    if (opts.testId) this.el.dataset.testid = opts.testId;
    this.tablist = opts.tablist === true;
    if (this.tablist) this.el.setAttribute('role', 'tablist');

    this.values = opts.options.map((o) => o.value);
    this.buttons = opts.options.map((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      if (o.testId) b.dataset.testid = o.testId;
      if (o.icon) {
        b.innerHTML = o.icon;
        b.classList.add('icon');
        b.title = o.title ?? o.label;
        b.setAttribute('aria-label', o.label);
      } else {
        b.textContent = o.label;
        if (o.title) b.title = o.title;
      }
      if (this.tablist) b.setAttribute('role', 'tab');
      // REQ-a-segment-presses-through-on-press (touch-press.md).
      onPress(b, (e) => {
        this.set(o.value);
        opts.onSelect(o.value, e);
      });
      this.el.appendChild(b);
      return b;
    });

    this.paint(opts.value === undefined ? -1 : this.values.indexOf(opts.value));
  }

  /** The lit segment's value, or undefined while none is lit. */
  get value(): T | undefined {
    return this.lit < 0 ? undefined : this.values[this.lit];
  }

  /** Light the segment for `value` (none if no segment carries it). Never calls `onSelect`. */
  set(value: T): void {
    this.paint(this.values.indexOf(value));
  }

  /** The segment for `value`, for a caller's own per-segment decoration. */
  button(value: T): HTMLButtonElement | undefined {
    const i = this.values.indexOf(value);
    return i < 0 ? undefined : this.buttons[i];
  }

  private paint(idx: number): void {
    this.lit = idx;
    this.buttons.forEach((b, i) => {
      b.classList.toggle('active', i === idx);
      if (this.tablist) b.setAttribute('aria-selected', String(i === idx));
    });
  }
}
