import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';
import { createPlaylistStore, type PlaylistStore, type SongRef } from '../../state/playlists';
import { Song, isDemoName } from '../../state/song';
import { showToast } from '../components/toast';
import { createPlaylistPlayer, type PlaylistPlayer } from './playlist-player';

/**
 * The playlists' one store and one player, per app (playlist.md
 * REQ-one-store-every-view, playlist-playback.md REQ-one-playlist-is-engaged).
 * Made by the first surface that needs them — the window, a widget, a dock tile —
 * so nothing of it is read or subscribed at boot.
 */
export interface PlaylistRuntime {
  store: PlaylistStore;
  player: PlaylistPlayer;
  engine: StudioApi;
  bus: ParamBus;
  bridge: UiBridge;
}

export interface PlaylistRuntimeDeps {
  engine: StudioApi;
  bus: ParamBus;
  bridge: UiBridge;
}

let runtime: PlaylistRuntime | null = null;

export function playlistRuntime(deps: PlaylistRuntimeDeps): PlaylistRuntime {
  if (runtime) return runtime;
  const store = createPlaylistStore();
  const player = createPlaylistPlayer({
    engine: deps.engine,
    bus: deps.bus,
    bridge: deps.bridge,
    store,
    notify: (message) => showToast({ message, testId: 'playlist-toast' }),
  });
  runtime = { store, player, ...deps };
  return runtime;
}

/** Test seam: forget the app's runtime. */
export function resetPlaylistRuntime(): void {
  runtime = null;
}

/** Is the song still there to load (playlist.md REQ-a-dead-entry-is-dimmed-and-skipped)? */
export function songRefExists(ref: SongRef): boolean {
  return ref.kind === 'slot' ? Song.hasSlot(ref.name) : isDemoName(ref.name);
}
