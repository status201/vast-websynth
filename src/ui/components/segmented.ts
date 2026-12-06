import styles from '../styles/segmented.module.css';
import type { ParamBus } from '../../state/params';
import { SegmentedGroup } from './segmented-group';

/**
 * A `SegmentedGroup` bound to one param (segmented-group.md): segment `i` writes
 * `i`, and the bus — not the press — decides which segment is lit
 * (REQ-the-caller-owns-the-value).
 */
export class Segmented {
  readonly el: HTMLElement;
  private readonly group: SegmentedGroup<number>;
  private readonly buttons: readonly HTMLButtonElement[];
  private unsub: () => void = () => {};

  constructor(bus: ParamBus, paramId: string, labels: string[], icons?: string[]) {
    this.group = new SegmentedGroup<number>({
      testId: `seg-${paramId}`,
      options: labels.map((label, idx) => ({
        value: idx, label, testId: `seg-${paramId}-${idx}`, icon: icons?.[idx] || undefined,
      })),
      onSelect: (idx) => {
        bus.set(paramId, idx);
        // A clamped or refused write must not leave the pressed segment lit.
        this.group.set(Math.round(bus.get(paramId)));
      },
    });
    this.el = this.group.el;
    // The row keeps the icon metrics when any segment was given a glyph slot.
    if (icons) this.el.classList.add(styles.icons!);
    this.buttons = this.group.buttons;

    this.unsub = bus.subscribe(paramId, (v) => this.group.set(Math.round(v)));
  }

  /**
   * Dim the switch and refuse input, keeping its place and its value — the
   * `Knob.setDisabled` look (voicing.md REQ-the-trigger-switches-dim-in-poly). The
   * native `disabled` blocks the click and the keyboard alike; `why` becomes the
   * tooltip while dimmed, so the control says what would bring it back.
   */
  setDisabled(on: boolean, why?: string): void {
    this.el.classList.toggle(styles.disabled!, on);
    this.el.setAttribute('aria-disabled', String(on));
    for (const b of this.buttons) b.disabled = on;
    if (on && why) this.el.title = why;
    else this.el.removeAttribute('title');
  }

  /**
   * Show only the segments at `indices` (null = all), keeping every button and
   * its index testid (filter-models.md REQ-the-model-switch-shows-the-category).
   * A lone segment reads as a static label — no well around a choice of one.
   */
  showOnly(indices: readonly number[] | null): void {
    const show = indices ? new Set(indices) : null;
    let shown = 0;
    this.buttons.forEach((b, i) => {
      const on = !show || show.has(i);
      b.hidden = !on;
      if (on) shown++;
    });
    this.el.classList.toggle(styles.single!, shown === 1);
  }

  destroy(): void {
    this.unsub();
  }
}
