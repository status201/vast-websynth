import styles from '../styles/modal.module.css';
import iconButton from '../styles/icon-button.module.css';
import { pushModal, removeModal, isTopModal, anyModalOpen } from '../modal-stack';
import { UI_ICONS } from './ui-icons';

/**
 * Reusable modal dialog — the backdrop / card / title / Escape /
 * backdrop-click / fade lifecycle, written once so no dialog hand-rolls it.
 * Single-use: construct, `open()`, `close()` (a fresh instance
 * per appearance, which is how the record-sound modal is used).
 *
 * Pass `cardClass` for a width/layout variant.
 */
export interface ModalOptions {
  title: string;
  /** Extra class on the card (e.g. 'rec-modal' for a wider variant). */
  cardClass?: string;
  /** Called exactly once when the modal closes (for caller cleanup). */
  onClose?: () => void;
  /**
   * Whether a click on the backdrop closes the modal. Default `true`. Set
   * `false` for multi-step flows where a stray outside click would discard
   * progress (e.g. the WiFi pair wizard) — pair it with an explicit Close
   * button; Escape still closes.
   */
  dismissOnBackdrop?: boolean;
  /**
   * A guard asked before Escape, the ✕ or `requestClose()` close the modal;
   * `false` (or a promise of it) keeps it open. `close()` never asks — a flow
   * that has just saved its work closes unconditionally
   * (add-a-modal-dialog.md, sample-recorder.md REQ-nothing-closes-the-studio-by-accident).
   */
  beforeClose?: () => boolean | Promise<boolean>;
  /** Draw a ✕ at the title's right edge that closes like Escape (guarded). */
  closeButton?: boolean;
  /** `data-testid` for that ✕. */
  closeTestId?: string;
}

/**
 * Modals that have been closed but are still playing their fade-out, each
 * mapped to the function that ends it early.
 *
 * `close()` hides the backdrop immediately but leaves the node mounted for the
 * transition, and `dialog.ts` settles its promise *before* calling `close()` —
 * so a caller can be off doing the next thing while the answered dialog is
 * still in the document. When that next thing is another dialog, both were
 * mounted at once and every element inside them existed twice.
 *
 * A modal that is mid-close is on its way out by definition, so anything that
 * opens after it collects it first. Deliberately not a one-modal-at-a-time
 * rule: dialogs legitimately stack on modals that are genuinely still open (a
 * confirm raised from the preset manager), and only the dying are reaped.
 * See specs/recipes/add-a-modal-dialog.md.
 */
const fading = new Set<() => void>();


export class Modal {
  /** Caller appends its content here. */
  readonly body: HTMLElement;

  private readonly backdrop: HTMLElement;
  private readonly onCloseCb?: () => void;
  private readonly guard?: () => boolean | Promise<boolean>;
  /** A guard is being answered; a second Escape must not stack a second ask. */
  private asking = false;
  private closeTimer: number | undefined;
  private opened = false;
  private closed = false;

  /** Expose class names so about.ts etc. can build consistent markup. */
  static get backdropClass(): string { return styles.backdrop!; }
  static get cardClass(): string { return styles.card!; }
  static get cardWideClass(): string { return styles.cardWide!; }
  static get titleClass(): string { return styles.title!; }
  static get bodyClass(): string { return styles.body!; }
  static get tagClass(): string { return styles.tag!; }
  static get metaClass(): string { return styles.meta!; }
  static get secClass(): string { return styles.sec!; }
  static get keysClass(): string { return styles.keys!; }
  static get keyClass(): string { return styles.key!; }
  static get actClass(): string { return styles.act!; }
  static get closeBtnClass(): string { return styles.closeBtn!; }

  /** Whether any modal is open — what the global shortcuts ask before acting
   *  (input-control.md REQ-shortcuts-yield-to-an-open-modal). One still fading out is closed already. */
  static anyOpen(): boolean { return anyModalOpen(); }

  constructor(opts: ModalOptions) {
    this.onCloseCb = opts.onClose;
    this.guard = opts.beforeClose;

    this.backdrop = document.createElement('div');
    this.backdrop.className = `${styles.backdrop!} hidden`;
    if (opts.dismissOnBackdrop !== false) {
      this.backdrop.addEventListener('pointerdown', (e) => {
        if (e.target === this.backdrop) void this.requestClose();
      });
    }

    const card = document.createElement('div');
    card.className = opts.cardClass ? `${styles.card!} ${opts.cardClass}` : styles.card!;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', opts.title);

    const title = document.createElement('div');
    title.className = styles.title!;
    if (opts.closeButton) {
      // Text in its own span so the ✕ can sit at the far right of the row.
      title.classList.add(styles.titleBar!);
      const text = document.createElement('span');
      text.textContent = opts.title;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = `${iconButton.root!} ${styles.titleClose!}`;
      x.innerHTML = UI_ICONS.close;
      x.title = 'Close';
      x.setAttribute('aria-label', 'Close');
      if (opts.closeTestId) x.dataset.testid = opts.closeTestId;
      x.addEventListener('click', () => { void this.requestClose(); });
      title.append(text, x);
    } else {
      title.textContent = opts.title;
    }

    this.body = document.createElement('div');
    this.body.className = styles.body!;

    card.appendChild(title);
    card.appendChild(this.body);
    this.backdrop.appendChild(card);
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      // Only the top modal closes; the ones beneath let the key pass on to it.
      // Each modal's capture listener sits on `window`, and listeners on one
      // target run in the order they were added — so without this the OLDEST
      // modal saw Escape first and closed itself from under a confirm raised on
      // it (specs/recipes/add-a-modal-dialog.md v5).
      if (!isTopModal(this)) return;
      // Beat the global Escape→panic handler in shortcuts.ts.
      e.preventDefault();
      e.stopImmediatePropagation();
      void this.requestClose();
    }
  };

  /**
   * Close the way a user does — through `beforeClose` when there is one.
   * Resolves `true` when the modal closed.
   */
  async requestClose(): Promise<boolean> {
    if (this.closed) return true;
    if (!this.guard) { this.close(); return true; }
    if (this.asking) return false;
    let answer: boolean | Promise<boolean>;
    try {
      answer = this.guard();
    } catch {
      return false;
    }
    // A guard with nothing to ask answers at once, and the modal closes in the
    // same turn as the key press — exactly as an unguarded one does.
    if (typeof answer === 'boolean') {
      if (answer) this.close();
      return answer;
    }
    this.asking = true;
    let ok = false;
    try {
      ok = await answer;
    } catch {
      ok = false;
    } finally {
      this.asking = false;
    }
    if (ok) this.close();
    return ok;
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    // Before mounting: clear out anything still fading, so this modal is never
    // in the document alongside one that has already been dismissed.
    for (const reap of [...fading]) reap();
    document.body.appendChild(this.backdrop);
    // Force reflow so the opacity transition runs from the .hidden state.
    void this.backdrop.offsetWidth;
    this.backdrop.classList.remove('hidden');
    pushModal(this);
    window.addEventListener('keydown', this.onKey, true);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    removeModal(this);
    window.removeEventListener('keydown', this.onKey, true);
    this.backdrop.classList.add('hidden');
    const el = this.backdrop;
    // Idempotent, and the single path out of `fading` — whether the fade runs
    // to completion or another modal cuts it short.
    const reap = (): void => {
      if (this.closeTimer !== undefined) {
        window.clearTimeout(this.closeTimer);
        this.closeTimer = undefined;
      }
      fading.delete(reap);
      el.remove();
    };
    fading.add(reap);
    this.closeTimer = window.setTimeout(reap, 200);
    this.onCloseCb?.();
  }
}
