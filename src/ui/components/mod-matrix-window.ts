import type { ParamBus } from '../../state/params';
import { FloatingWindow } from './floating-window';
import { loadSurface } from './lazy-load-toast';

/**
 * The mod matrix window: eight rows of source → destination → depth.
 *
 * A `FloatingWindow` because it is non-modal — you patch a route and watch the
 * faceplate knobs answer while it plays, which is the whole feedback loop. It is also
 * the use case `specs/features/floating-window.md` was factored out for.
 *
 * Rows 0–1 are the two LFOs and are **not** editable as sources: they keep
 * `lfo.dest` / `lfo.amount`, so every preset written before the matrix still means
 * what it meant (mod-matrix.md REQ-eight-rows-two-grandfathered).
 *
 * Spec: `specs/features/mod-matrix.md`.
 */
export interface ModMatrixWindowController {
  toggle(): Promise<void>;
  isOpen(): boolean;
  onChange(cb: (open: boolean) => void): () => void;
}

export function createModMatrixWindowController(bus: ParamBus): ModMatrixWindowController {
  let win: FloatingWindow | null = null;
  const listeners = new Set<(open: boolean) => void>();
  const emit = (open: boolean): void => { for (const l of listeners) l(open); };

  async function toggle(): Promise<void> {
    if (!win) {
      const m = await loadSurface('the mod matrix', () => import('./mod-matrix-table'), () => void toggle());
      if (!m) return;
      // A second tap during the import finds the window already built.
      if (!win) {
        win = new FloatingWindow({
          title: 'Mod Matrix',
          testId: 'mod-window',
          onClose: () => emit(false),
        });
        win.body.appendChild(m.buildMatrix(bus));
      }
    }
    if (win.isOpen) { win.close(); return; }
    win.open();
    emit(true);
  }

  return {
    toggle,
    isOpen(): boolean { return win?.isOpen ?? false; },
    onChange(cb): () => void {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

// The launcher lives in `live-fx.ts` beside `xyPadLaunchButton`, so both wear the
// same faceplate button and share the "one controller, many launchers" rule.
