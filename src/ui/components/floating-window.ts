import styles from '../styles/floating-window.module.css';
import iconButton from '../styles/icon-button.module.css';
import { clamp } from '../../utils/math';
import { UI_ICONS } from './ui-icons';
import { ResizeHandle } from './resize-handle';
import { dragStillHeld } from './pointer-drag';
import { toLocal, viewportWidth, viewportHeight } from '../ui-scale';

/**
 * Reusable **non-modal** floating window — a titled, draggable panel that hovers
 * over the synth with NO backdrop, so the instrument stays interactive while it
 * is open. Sibling of `Modal` (same fade lifecycle) but deliberately drops the
 * backdrop and the Escape binding (a non-modal tool must not steal the panic
 * key). Unlike single-use `Modal`, one instance re-opens: `open()` → `close()` →
 * `open()`. See `specs/features/floating-window.md`.
 */
export interface FloatingWindowOptions {
  title: string;
  /** data-testid on the root element. */
  testId?: string;
  /** Start position in px; defaults to near the top, horizontally centred-ish. */
  initial?: { left: number; top: number };
  /** Extra class on the root (a width/layout variant). */
  windowClass?: string;
  /** Caller-owned control inserted as the title bar's first child (left of the
   *  title). Its pointerdown is stopped so a window drag never starts from it. */
  leading?: HTMLElement;
  /** Called once per close transition (caller cleanup). */
  onClose?: () => void;
  /**
   * Asked before every close; resolving `false` **aborts** it — the window stays
   * open, `onClose` never fires and `isOpen` never flips (REQ-a-window-may-veto-its-close). Because the
   * check lives inside `close()`, it guards every door at once: the ✕, the
   * launcher's toggle, a keyboard shortcut. For a window holding unsaved work.
   */
  confirmClose?: () => Promise<boolean>;
  /** Opt-in resize grip (REQ-a-window-may-be-resizable). */
  resizable?: FloatingWindowResize;
}

/**
 * A resizable window's grip (REQ-a-window-may-be-resizable). The consumer owns
 * the limits, the storage and the reset; the window places the grip and caps
 * the size to the viewport where it stands.
 */
export interface FloatingWindowResize {
  /** `right`: a width, from the right edge. `down-right`: a square, from the corner. */
  direction: 'right' | 'down-right';
  /** Written on the window root; the consumer's CSS reads it. */
  cssVar: string;
  /** The consumer's limits, before the viewport cap. */
  bounds(): { min: number; max: number };
  /** The consumer's current size, in `cssVar`'s terms. */
  measure(): number;
  /** The stored preference; `null` = automatic. */
  initial: number | null;
  /** px per arrow key. */
  step: number;
  onCommit(px: number): void;
  onReset(): void;
  /** aria-label. */
  label: string;
  /** Names the gesture. */
  title: string;
}

export class FloatingWindow {
  /** Caller appends its content here. */
  readonly body: HTMLElement;

  private readonly root: HTMLElement;
  private readonly minBtn: HTMLButtonElement;
  private readonly onCloseCb?: () => void;
  private readonly confirmCloseCb?: () => Promise<boolean>;
  private readonly resizeOpts?: FloatingWindowResize;
  private readonly resizer?: ResizeHandle;
  private closeTimer: number | undefined;
  private _isOpen = false;
  private _collapsed = false;
  /** A confirm is on screen — further close() calls must not stack a second. */
  private confirming = false;

  // Drag state.
  private dragging = false;
  /** The pointer that owns the drag, and the element holding its capture. */
  private dragPointer = -1;
  private dragEl: Element | null = null;
  private startX = 0;
  private startY = 0;
  private startLeft = 0;
  private startTop = 0;
  private pos: { left: number; top: number };

  /** Expose class names for consistent markup / testing (parity with Modal). */
  static get rootClass(): string { return styles.root!; }
  static get titleBarClass(): string { return styles.titleBar!; }
  static get titleClass(): string { return styles.title!; }
  static get closeBtnClass(): string { return styles.closeBtn!; }
  static get minBtnClass(): string { return styles.minBtn!; }
  static get bodyClass(): string { return styles.body!; }

  constructor(opts: FloatingWindowOptions) {
    this.onCloseCb = opts.onClose;
    this.confirmCloseCb = opts.confirmClose;
    this.pos = opts.initial ?? {
      left: Math.max(24, Math.round((typeof window !== 'undefined' ? viewportWidth() : 800) / 2 - 150)),
      top: 96,
    };

    this.root = document.createElement('div');
    this.root.className = opts.windowClass ? `${styles.root!} ${opts.windowClass} hidden` : `${styles.root!} hidden`;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', opts.title);
    if (opts.testId) this.root.dataset.testid = opts.testId;
    this.root.style.left = `${this.pos.left}px`;
    this.root.style.top = `${this.pos.top}px`;

    const bar = document.createElement('div');
    bar.className = styles.titleBar!;
    bar.addEventListener('pointerdown', this.onDragStart);

    // Built-in minimise/restore button — far-left of the title bar, before any
    // caller `leading` control. Collapses the body to leave just the toolbar.
    this.minBtn = document.createElement('button');
    this.minBtn.type = 'button';
    this.minBtn.className = `${iconButton.root!} ${styles.minBtn!}`;
    // Stop the pointerdown so the title-bar drag never starts from the − button.
    this.minBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.minBtn.addEventListener('click', () => this.toggleCollapsed());
    this.syncMinBtn();

    const title = document.createElement('div');
    title.className = styles.title!;
    title.textContent = opts.title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = `${iconButton.root!} ${styles.closeBtn!}`;
    closeBtn.innerHTML = UI_ICONS.close;
    closeBtn.setAttribute('aria-label', 'Close');
    // Stop the pointerdown so the title-bar drag never starts from the × button.
    closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    closeBtn.addEventListener('click', () => this.close());

    bar.appendChild(this.minBtn);
    if (opts.leading) {
      // Stop the pointerdown so the title-bar drag never starts from the control.
      opts.leading.addEventListener('pointerdown', (e) => e.stopPropagation());
      bar.appendChild(opts.leading);
    }
    bar.appendChild(title);
    bar.appendChild(closeBtn);

    this.body = document.createElement('div');
    this.body.className = styles.body!;

    this.root.appendChild(bar);
    this.root.appendChild(this.body);

    // Inside the body, so it starts below the title bar (which stays the drag
    // area) and goes with the body when the window is minimised.
    if (opts.resizable) {
      const r = opts.resizable;
      this.resizeOpts = r;
      this.resizer = new ResizeHandle({
        target: this.root,
        cssVar: r.cssVar,
        // Live bounds take over once mounted; these only seed the ARIA range.
        min: 0,
        max: 0,
        initial: r.initial,
        defaultValue: 0, // unused: onReset clears to the consumer's automatic size
        step: r.step,
        onCommit: (px) => r.onCommit(px),
        onReset: () => { r.onReset(); this.refreshSize(); },
        testId: `${opts.testId ?? 'floating-window'}-resize`,
        label: r.label,
        title: r.title,
        direction: r.direction,
        measure: () => r.measure(),
        bounds: this.resizeBounds,
        className: r.direction === 'right' ? styles.resizeRight! : styles.resizeCorner!,
      });
      this.body.appendChild(this.resizer.el);
    }
  }

  /**
   * Re-check the window's room — the consumer calls it when its content's size
   * changes; the window calls it on open, a viewport change and a restore. A
   * resizable window's clamped size is not committed, so the stored one returns
   * when there is room (REQ-a-window-may-be-resizable).
   */
  refreshSize(): void {
    if (!this._isOpen) return;
    this.resizer?.refresh();
    this.clampIntoView();
  }

  /** The consumer's bounds, with `max` capped to what fits right of (and, for a
   *  square, below) where the window stands — so a drag never pushes the window
   *  off screen, and the window never moves under the pointer. */
  private readonly resizeBounds = (): { min: number; max: number } => {
    const r = this.resizeOpts!;
    const b = r.bounds();
    const size = r.measure();
    let max = Math.min(b.max, viewportWidth() - this.pos.left - (this.root.offsetWidth - size));
    if (r.direction === 'down-right') {
      max = Math.min(max, viewportHeight() - this.pos.top - (this.root.offsetHeight - size));
    }
    return { min: b.min, max };
  };

  get isOpen(): boolean { return this._isOpen; }

  get isCollapsed(): boolean { return this._collapsed; }

  open(): void {
    if (this._isOpen) return;
    this._isOpen = true;
    // Always reveal expanded — collapse state is ephemeral, so a re-open of an
    // instance kept alive across closes is predictable (body visible).
    this.setCollapsed(false);
    window.clearTimeout(this.closeTimer);
    if (!this.root.isConnected) document.body.appendChild(this.root);
    // Force reflow so the opacity transition runs from the .hidden state.
    void this.root.offsetWidth;
    this.root.classList.remove('hidden');
    // Re-clamp a possibly stale position into the current viewport, then keep it
    // there across resize/orientation changes while open (REQ-window-stays-inside-the-viewport).
    this.clampIntoView();
    this.refreshSize();
    window.addEventListener('resize', this.onViewportResize);
    window.addEventListener('orientationchange', this.onViewportResize);
  }

  /**
   * Idempotent. With a `confirmClose` (REQ-a-window-may-veto-its-close) this defers to it and does nothing
   * at all when it resolves `false` — so a vetoed close leaves the window
   * byte-for-byte as it was. Stays `void`-returning: every caller fires and
   * forgets, and the veto is the window's business, not theirs.
   */
  close(): void {
    if (!this._isOpen || this.confirming) return;
    if (this.confirmCloseCb) {
      this.confirming = true;
      void this.confirmCloseCb().then((ok) => {
        this.confirming = false;
        if (ok) this.doClose();
      });
      return;
    }
    this.doClose();
  }

  private doClose(): void {
    if (!this._isOpen) return;
    this._isOpen = false;
    this.endDrag();
    window.removeEventListener('resize', this.onViewportResize);
    window.removeEventListener('orientationchange', this.onViewportResize);
    this.root.classList.add('hidden');
    const el = this.root;
    this.closeTimer = window.setTimeout(() => el.remove(), 200);
    this.onCloseCb?.();
  }

  private toggleCollapsed(): void {
    this.setCollapsed(!this._collapsed);
    // Restoring re-grows the body (offsetHeight), which could push it past the
    // bottom edge — re-clamp so a restored window stays in view (REQ-window-stays-inside-the-viewport).
    if (this._isOpen) {
      this.clampIntoView();
      if (!this._collapsed) this.refreshSize();
    }
  }

  private setCollapsed(collapsed: boolean): void {
    this._collapsed = collapsed;
    this.root.classList.toggle('collapsed', collapsed);
    // Inline, not a stylesheet rule: consumers lay their content out with a class
    // on `body`, and in a later cascade layer that class's `display` would outrank
    // any rule of ours (REQ-a-collapsed-body-stays-hidden).
    this.body.style.display = collapsed ? 'none' : '';
    this.syncMinBtn();
  }

  /** Reflect the current collapse state on the minimise button (glyph + a11y). */
  private syncMinBtn(): void {
    // Inline SVG, never a typed −/+ (floating-window.md REQ-every-window-can-minimise).
    this.minBtn.innerHTML = this._collapsed ? UI_ICONS.plus : UI_ICONS.minus;
    this.minBtn.setAttribute('aria-expanded', String(!this._collapsed));
    this.minBtn.setAttribute('aria-label', this._collapsed ? 'Restore' : 'Minimise');
  }

  private readonly onDragStart = (e: PointerEvent): void => {
    e.preventDefault();
    // One pointer owns the drag (runtime-performance.md REQ-a-drag-follows-only-its-own-pointer).
    if (this.dragging && e.pointerId !== this.dragPointer && dragStillHeld(this.dragEl, this.dragPointer)) return;
    this.dragPointer = e.pointerId;
    this.dragEl = e.target as Element;
    this.dragEl.setPointerCapture?.(e.pointerId);
    this.dragging = true;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.startLeft = this.pos.left;
    this.startTop = this.pos.top;
    window.addEventListener('pointermove', this.onDragMove);
    window.addEventListener('pointerup', this.onDragEnd);
    window.addEventListener('pointercancel', this.onDragEnd);
  };

  private readonly onDragMove = (e: PointerEvent): void => {
    if (!this.dragging || e.pointerId !== this.dragPointer) return;
    // The pointer moves in viewport px, the window in local px (ui-scale.md
    // REQ-coordinates-are-converted-at-the-read): 1:1 under the finger at any scale.
    this.applyClampedPos(
      this.startLeft + toLocal(e.clientX - this.startX),
      this.startTop + toLocal(e.clientY - this.startY),
    );
  };

  /** Store `left`/`top` clamped to the current viewport and write them to the
   *  root. Shared by drag and by the open/resize re-clamp (REQ-window-stays-inside-the-viewport) so the bounds
   *  are identical. */
  private applyClampedPos(left: number, top: number): void {
    const maxLeft = Math.max(0, viewportWidth() - this.root.offsetWidth);
    const maxTop = Math.max(0, viewportHeight() - this.root.offsetHeight);
    this.pos.left = clamp(left, 0, maxLeft);
    this.pos.top = clamp(top, 0, maxTop);
    this.root.style.left = `${this.pos.left}px`;
    this.root.style.top = `${this.pos.top}px`;
  }

  /** Re-clamp the current position against the live viewport (REQ-window-stays-inside-the-viewport). */
  private clampIntoView(): void {
    this.applyClampedPos(this.pos.left, this.pos.top);
  }

  private readonly onViewportResize = (): void => {
    if (!this._isOpen) return;
    this.clampIntoView();
    this.refreshSize();
  };

  private readonly onDragEnd = (e: PointerEvent): void => {
    if (e.pointerId === this.dragPointer) this.endDrag();
  };

  private endDrag(): void {
    if (!this.dragging) return;
    this.dragging = false;
    window.removeEventListener('pointermove', this.onDragMove);
    window.removeEventListener('pointerup', this.onDragEnd);
    window.removeEventListener('pointercancel', this.onDragEnd);
  }
}
