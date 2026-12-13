import type { ParamBus } from '../../state/params';
import { loadFloatingWindow } from './floating-window-load';
import { loadSurface } from './lazy-load-toast';
import { createWindowController, type WindowController } from './window-controller';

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
export type ModMatrixWindowController = WindowController;

export function createModMatrixWindowController(bus: ParamBus): ModMatrixWindowController {
  const ctl: WindowController = createWindowController(async (closed) => {
    const loaded = await loadSurface('the mod matrix',
      () => Promise.all([import('./mod-matrix-table'), loadFloatingWindow()]), () => void ctl.toggle());
    if (!loaded) return null;
    const [m, { FloatingWindow }] = loaded;
    const win = new FloatingWindow({
      title: 'Mod Matrix',
      testId: 'mod-window',
      onClose: closed,
    });
    win.body.appendChild(m.buildMatrix(bus));
    return win;
  });
  return ctl;
}

// The launcher lives in `live-fx.ts` beside `xyPadLaunchButton`, so both wear the
// same faceplate button and share the "one controller, many launchers" rule.
