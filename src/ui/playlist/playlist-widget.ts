import { playlistColorVar } from '../../state/playlists';
import { buildPlaylistView } from './playlist-view';
import { playlistRuntime, type PlaylistRuntimeDeps } from './playlist-runtime';

/** What the widget area lets a playlist widget set on its card. */
export interface PlaylistCard {
  setTitle(title: string): void;
  /** A CSS colour for the card's bed, or null for a deleted playlist. */
  setColor(color: string | null): void;
}

/**
 * One playlist as a widget (playlist.md REQ-a-playlist-shortcut-and-widget): the
 * compact view, fixed to its playlist, its card named and coloured from the store.
 * Loaded by the widget area the first time such a widget shows.
 */
export function buildPlaylistWidget(deps: PlaylistRuntimeDeps, id: string, card: PlaylistCard): HTMLElement {
  const rt = playlistRuntime(deps);
  const view = buildPlaylistView(rt, { id, compact: true, testIdPrefix: `playlistwd-${id}` });
  const dress = (): void => {
    const p = rt.store.get(id);
    card.setTitle(p?.name ?? 'Playlist');
    card.setColor(p ? playlistColorVar(p.color) : null);
  };
  rt.store.onChange(dress);
  dress();
  return view.el;
}
