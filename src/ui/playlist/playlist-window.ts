import type { FloatingWindow as FloatingWindowClass } from '../components/floating-window';
import { buildPlaylistView, type PlaylistView } from './playlist-view';
import { playlistRuntime, type PlaylistRuntimeDeps } from './playlist-runtime';

/**
 * The PLAYLIST floating window (playlist.md REQ-the-playlist-window). Built by the
 * doors' controller on the first press (playlist-doors.ts), kept across closes.
 */
export function buildPlaylistWindow(
  deps: PlaylistRuntimeDeps,
  FloatingWindow: typeof FloatingWindowClass,
  closed: () => void,
  initialId: string | null,
): { win: FloatingWindowClass; view: PlaylistView } {
  const view = buildPlaylistView(playlistRuntime(deps), { id: initialId, testIdPrefix: 'playlist' });
  const win = new FloatingWindow({
    title: 'Playlist',
    testId: 'playlist-window',
    onClose: closed,
  });
  win.body.appendChild(view.el);
  return { win, view };
}
