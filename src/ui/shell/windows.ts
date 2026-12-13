import type { ShellDeps } from './deps';
import type { WindowController } from '../components/window-controller';
import { createEffectiveXy } from '../../state/xy-effective';
import { createXyPadWindowController } from '../components/xy-pad-window';
import { createModMatrixWindowController } from '../components/mod-matrix-window';
import { createLiveFxWindowController } from '../components/live-fx';
import { createTransportWindowController } from '../components/transport-controls';
import { createPlaylistDoors, type PlaylistDoors } from '../playlist/playlist-doors';

/**
 * The app's five shared floating windows, one controller each
 * (floating-window.md REQ-one-controller-many-doors). Built once, before any
 * region, so every door — the Song panel's launchers, the LIVE FX window's XY Pad
 * button, the Motion panel's, a shortcut on the dock — toggles the same window.
 * Nothing is built until a door is pressed.
 */
export interface AppWindows {
  transport: WindowController;
  liveFx: WindowController;
  xyPad: WindowController;
  mod: WindowController;
  /** The PLAYLIST window, and the dock shortcut's "show this playlist" (playlist.md). */
  playlist: PlaylistDoors;
}

export function createAppWindows(
  { engine, bus, bridge, xy }: Pick<ShellDeps, 'engine' | 'bus' | 'bridge' | 'xy'>,
): AppWindows {
  // The pad's axes follow the *effective* assignment (a motion play bank's
  // override wins while motion is on), so its labels stay truthful per bar.
  const effectiveXy = createEffectiveXy(xy, engine.patterns, engine.arrangement, bus);
  const xyPad = createXyPadWindowController(bus, xy, effectiveXy);
  return {
    transport: createTransportWindowController(engine, bridge),
    liveFx: createLiveFxWindowController(engine, bus, xyPad),
    xyPad,
    mod: createModMatrixWindowController(bus),
    playlist: createPlaylistDoors({ engine, bus, bridge }),
  };
}
