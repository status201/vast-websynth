import { loadSurface } from '../components/lazy-load-toast';
import type { GatedPanel } from './step-panel-scaffold';

export interface DeferredPanel<P extends GatedPanel> {
  /** Stands where the panel will: the panel takes its place in the page. */
  readonly el: HTMLElement;
  /** The panel, once it is built. */
  readonly panel: P | null;
  /** Whether the panel's tab is on screen. Showing it before it is built builds it. */
  readonly gate: { set(visible: boolean): void };
  /** Build it now, for a gesture that needs it. A failed load is reported, `retry`
   *  re-running the gesture, and resolves null. */
  build(retry: () => void): Promise<P | null>;
  /** Build it ahead of its first showing. Silent: not a gesture. */
  warm(): void;
}

/**
 * A machine panel whose code loads after boot (runtime-performance.md
 * REQ-a-hidden-panel-is-built-after-boot). `load` fetches the module and returns its
 * builder; the builder runs once, whichever of `warm` and the first showing comes first.
 */
export function deferPanel<P extends GatedPanel>(
  surface: string, load: () => Promise<() => P>,
): DeferredPanel<P> {
  const el = document.createElement('div');
  let panel: P | null = null;
  let visible = false;

  const mount = (build: (() => P) | null): void => {
    if (!build || panel) return; // it did not load, or both ways in got here
    panel = build();
    panel.gate.set(visible);
    el.replaceWith(panel.el);
  };
  const build = async (retry: () => void): Promise<P | null> => {
    if (!panel) mount(await loadSurface(surface, load, retry));
    return panel;
  };
  const show = (): void => void build(show);

  return {
    el,
    get panel() { return panel; },
    gate: {
      set(v) {
        visible = v;
        panel?.gate.set(v);
        if (v) show();
      },
    },
    build,
    warm: () => void load().catch(() => null).then(mount),
  };
}
