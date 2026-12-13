// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { createPlaylistDoors } from '../../src/ui/playlist/playlist-doors';
import { resetPlaylistRuntime } from '../../src/ui/playlist/playlist-runtime';
import { PLAYLISTS_KEY } from '../../src/state/playlists';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { UiBridge } from '../../src/ui/ui-bridge';
import type { StudioApi } from '../../src/ui/studio-api';
import { installLocalStorageMock } from '../storage-mock';

/** playlist.md REQ-the-doors-onto-a-playlist — a dock shortcut's "show this playlist". */

export function fakeEngine(): StudioApi {
  return {
    clock: {
      playing: false, step: 0,
      onStart: () => () => {}, onStop: () => () => {}, onTick: () => () => {}, onSeek: () => () => {},
    },
    barTicks: 16,
    canSeek: () => true,
    stepRouterSlot: () => () => {},
    arrangement: { songBars: () => 1 },
    loop: { engaged: false },
  } as unknown as StudioApi;
}

const shownName = (): string | undefined =>
  document.querySelector('[data-testid="playlist-pick"]')?.textContent ?? undefined;

describe('the playlist doors', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    installLocalStorageMock();
    resetPlaylistRuntime();
    localStorage.setItem(PLAYLISTS_KEY, JSON.stringify([{ id: 'one', name: 'First' }, { id: 'two', name: 'Second' }]));
  });

  it('a shortcut opens on its playlist, switches, then closes', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const doors = createPlaylistDoors({ engine: fakeEngine(), bus, bridge: new UiBridge() });
    await doors.show('two');
    expect(doors.win.isOpen()).toBe(true);
    expect(doors.shownId()).toBe('two');
    expect(shownName()).toContain('Second');
    await doors.show('one');
    expect(doors.win.isOpen()).toBe(true);
    expect(doors.shownId()).toBe('one');
    expect(shownName()).toContain('First');
    await doors.show('one');
    expect(doors.win.isOpen()).toBe(false);
  });
});
