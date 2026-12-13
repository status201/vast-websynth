import type { PlaylistRuntimeDeps } from './playlist-runtime';
import type { PlaylistView } from './playlist-view';
import { loadFloatingWindow } from '../components/floating-window-load';
import { loadSurface } from '../components/lazy-load-toast';
import { createWindowController, type WindowController } from '../components/window-controller';

/**
 * The PLAYLIST window's one controller and its doors (playlist.md
 * REQ-the-doors-onto-a-playlist; floating-window.md REQ-one-controller-many-doors).
 * At boot, and nothing more: the store, the view and the player load with the
 * first press.
 */
export interface PlaylistDoors {
  win: WindowController;
  /**
   * A dock shortcut's press: closed, open on `id`; open on another playlist,
   * switch to it; open on it, close.
   */
  show(id: string): Promise<void>;
  /** The playlist the window shows, or will show when it first opens. */
  shownId(): string | null;
}

export function createPlaylistDoors(deps: PlaylistRuntimeDeps): PlaylistDoors {
  let view: PlaylistView | null = null;
  let want: string | null = null;
  const win: WindowController = createWindowController(async (closed) => {
    const loaded = await loadSurface('the playlist',
      () => Promise.all([import('./playlist-window'), loadFloatingWindow()]), () => void win.toggle());
    if (!loaded) return null;
    const [m, { FloatingWindow }] = loaded;
    const built = m.buildPlaylistWindow(deps, FloatingWindow, closed, want);
    view = built.view;
    return built.win;
  });
  return {
    win,
    async show(id) {
      want = id;
      if (win.isOpen() && view && view.shownId() !== id) {
        view.select(id);
        return;
      }
      if (!win.isOpen()) view?.select(id);
      await win.toggle();
    },
    shownId: () => view?.shownId() ?? want,
  };
}
