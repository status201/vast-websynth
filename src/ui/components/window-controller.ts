import type { FloatingWindow } from './floating-window';
import { onPress } from '../press'; // touch-press.md

/**
 * One owner per floating window, any number of doors onto it
 * (floating-window.md REQ-one-controller-many-doors).
 *
 * The window is built on the first `toggle()` and kept alive across closes, so a
 * door never spawns a second copy and the content's live state survives a close.
 * Every door lights itself from `onChange`, so a door added later — a shortcut on
 * the dock — knows the open state without the others knowing it exists.
 */
export interface WindowController {
  /** Builds on the first call, then opens or closes. Resolves once settled — or
   *  once a failed lazy build has been reported. */
  toggle(): Promise<void>;
  isOpen(): boolean;
  /** Subscribe to open-state changes; returns an unsubscribe. */
  onChange(cb: (open: boolean) => void): () => void;
}

/** What `build` may return: the window, `null` (failed and reported), or a promise
 *  of either for content behind a lazy `import()`. */
type Built = FloatingWindow | null;

/**
 * `build(closed)` must wire `closed` into the window's `onClose`, so every close —
 * the ✕, a door, a confirmed veto — reports `false` exactly once.
 */
export function createWindowController(
  build: (closed: () => void) => Built | Promise<Built>,
): WindowController {
  let win: FloatingWindow | null = null;
  let pending: Promise<Built> | null = null;
  const listeners = new Set<(open: boolean) => void>();
  const emit = (open: boolean): void => { for (const l of listeners) l(open); };
  const closed = (): void => emit(false);

  const flip = (w: FloatingWindow): void => {
    if (w.isOpen) { w.close(); return; } // close() -> onClose -> closed()
    w.open();
    emit(true);
  };

  function toggle(): Promise<void> {
    if (win) { flip(win); return Promise.resolve(); }
    if (!pending) {
      const made = build(closed);
      // A synchronous build opens on the same tick as the press.
      if (!(made instanceof Promise)) {
        if (made) { win = made; flip(made); }
        return Promise.resolve();
      }
      pending = made.finally(() => { pending = null; });
    }
    // A second toggle while the import is in flight waits for the same build,
    // then toggles the window the first call opened.
    return pending.then((w) => {
      if (!w) return;
      win = w;
      flip(w);
    });
  }

  return {
    toggle,
    isOpen: () => win?.isOpen ?? false,
    onChange(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

/** Wire `button` as a door onto `win`: a press toggles it, `.on` mirrors it. */
export function windowDoor(win: WindowController, button: HTMLButtonElement): HTMLButtonElement {
  onPress(button, () => void win.toggle());
  win.onChange((open) => button.classList.toggle('on', open));
  button.classList.toggle('on', win.isOpen());
  return button;
}
