import styles from '../styles/strip.module.css';
import type { ParamBus } from '../../state/params';
import { dragStillHeld } from './pointer-drag';
import { localRect, toLocal } from '../ui-scale';

export interface StripOptions {
  bus: ParamBus;
  paramId: string;
  label: string;
  /** If true, value snaps back to default (zero) on release. */
  springBack?: boolean;
}

export class Strip {
  readonly el: HTMLElement;
  private readonly thumb: HTMLElement;
  private unsub: () => void = () => {};
  private dragging = false;
  /** runtime-performance REQ-a-drag-follows-only-its-own-pointer */
  private dragPointer = -1;
  /** Where that pointer was captured (see `dragStillHeld`). */
  private captureEl: Element | null = null;
  private lastValue = 0;
  private readonly ro: ResizeObserver;

  constructor(private readonly opts: StripOptions) {
    this.el = document.createElement('div');
    this.el.className = styles.root!;
    this.el.dataset.testid = `strip-${opts.paramId}`;

    this.thumb = document.createElement('div');
    this.thumb.className = styles.thumb!;
    this.el.appendChild(this.thumb);

    const label = document.createElement('div');
    label.className = styles.label!;
    label.textContent = opts.label;
    this.el.appendChild(label);

    // Drag-scoped window listeners (see specs/recipes/add-a-ui-component.md):
    // attached on pointerdown, removed on pointerup/destroy.
    this.el.addEventListener('pointerdown', this.onDown);

    this.unsub = opts.bus.subscribe(opts.paramId, (v) => {
      this.lastValue = v;
      this.render(v);
    });

    // Re-render once laid out (initial subscribe fires before DOM sizing)
    this.ro = new ResizeObserver(() => {
      if (this.el.clientHeight > 0) this.render(this.lastValue);
    });
    this.ro.observe(this.el);
  }

  private render(value: number): void {
    const def = this.opts.bus.def(this.opts.paramId);
    if (!def) return;
    const norm = (value - def.min) / (def.max - def.min);
    const h = this.el.clientHeight || 80;
    const top = (1 - norm) * (h - 22);
    this.thumb.style.top = `${top}px`;
  }

  private onDown = (e: PointerEvent): void => {
    if (this.dragging) {
      // A second finger on a strip already held.
      if (e.pointerId !== this.dragPointer && dragStillHeld(this.captureEl, this.dragPointer)) return;
      // Its pointerup was lost: this touch takes over. A mouse comes back under the same
      // id, and must not count as a second touch (param-holds.md).
      this.endDrag();
    }
    e.preventDefault();
    this.dragging = true;
    // The hand is heard over a motion lane until it lets go (param-holds.md).
    this.opts.bus.touch(this.opts.paramId);
    this.dragPointer = e.pointerId;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    this.captureEl = e.target as Element;
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.updateFromPointer(e.clientY);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.dragging || e.pointerId !== this.dragPointer) return;
    this.updateFromPointer(e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    if (this.dragging && e.pointerId !== this.dragPointer) return; // another finger lifted
    this.endDrag();
  };

  private endDrag(): void {
    this.detachDragListeners();
    if (!this.dragging) return;
    this.dragging = false;
    if (this.opts.springBack) {
      const def = this.opts.bus.def(this.opts.paramId);
      if (def) this.opts.bus.set(this.opts.paramId, def.default);
    }
    this.opts.bus.untouch(this.opts.paramId); // after the spring-back, which is the hand's
  }

  private detachDragListeners(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }

  private updateFromPointer(clientY: number): void {
    // Local px: the 22 px thumb is a CSS length the UI scale's zoom applies to
    // (ui-scale.md REQ-coordinates-are-converted-at-the-read).
    const rect = localRect(this.el.getBoundingClientRect());
    const rel = Math.max(0, Math.min(rect.height - 22, toLocal(clientY) - rect.top - 11));
    const norm = 1 - rel / (rect.height - 22);
    const def = this.opts.bus.def(this.opts.paramId);
    if (!def) return;
    let v = def.min + norm * (def.max - def.min);
    if (def.step) v = Math.round((v - def.min) / def.step) * def.step + def.min;
    this.opts.bus.set(this.opts.paramId, v);
  }

  destroy(): void {
    this.ro.disconnect();
    this.unsub();
    this.detachDragListeners();
    if (this.dragging) this.opts.bus.untouch(this.opts.paramId);
    this.dragging = false;
  }
}
