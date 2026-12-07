import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseDock, readDock, writeDock, DOCK_DEFAULTS, DOCK_KEY, dockKind, dockName, isDockId,
} from '../../src/state/dock';
import { DOCK_MAX_TILES, MAX_NAME_CHARS } from '../../src/state/limits';
import { installLocalStorageMock } from '../storage-mock';

/** shortcut-dock.md REQ-the-layout-is-stored-per-device, REQ-the-defaults-are-three-windows. */
describe('the dock layout', () => {
  beforeEach(() => { installLocalStorageMock(); });

  it('reads the three default windows when nothing is stored', () => {
    expect(readDock()).toEqual(['win:transport', 'win:mod', 'win:livefx']);
    expect(DOCK_DEFAULTS).toEqual(['win:transport', 'win:mod', 'win:livefx']);
  });

  it('drops unknown ids, duplicates and over-long names', () => {
    const long = `song:${'x'.repeat(MAX_NAME_CHARS + 10)}`;
    expect(parseDock(JSON.stringify(['win:mod', 'bogus', 'win:mod', 'song:A', long, 'win:nope', 7, 'sound: '])))
      .toEqual(['win:mod', 'song:A']);
  });

  it('reads bad JSON or a non-array as the defaults, and [] as an empty dock', () => {
    expect(parseDock('{oops')).toEqual(DOCK_DEFAULTS);
    expect(parseDock('{"a":1}')).toEqual(DOCK_DEFAULTS);
    expect(parseDock('[]')).toEqual([]);
  });

  it('cuts a stored layout at DOCK_MAX_TILES', () => {
    const many = Array.from({ length: DOCK_MAX_TILES + 5 }, (_, i) => `song:S${i}`);
    expect(parseDock(JSON.stringify(many))).toHaveLength(DOCK_MAX_TILES);
  });

  it('round-trips through storage', () => {
    writeDock(['act:play', 'sound:Bass: Deep']);
    expect(localStorage.getItem(DOCK_KEY)).toBe('["act:play","sound:Bass: Deep"]');
    expect(readDock()).toEqual(['act:play', 'sound:Bass: Deep']);
  });

  it('names a kind and a name, keeping a colon inside the name', () => {
    expect(dockKind('sound:Bass: Deep')).toBe('sound');
    expect(dockName('sound:Bass: Deep')).toBe('Bass: Deep');
    expect(isDockId('mute:drum')).toBe(true);
    expect(isDockId('mute:keys')).toBe(false);
  });
});

describe('storedDockCount', () => {
  beforeEach(() => { installLocalStorageMock(); });

  it('guesses the tile count for the boot-time column reserve (REQ-the-dock-sits-at-the-scope-rows-right-end)', async () => {
    const { storedDockCount, DOCK_KEY } = await import('../../src/state/dock');
    expect(storedDockCount()).toBe(3);
    localStorage.setItem(DOCK_KEY, '["win:mod","act:play","mute:seq","mute:drum"]');
    expect(storedDockCount()).toBe(4);
    localStorage.setItem(DOCK_KEY, '[]');
    expect(storedDockCount()).toBe(0);
    localStorage.setItem(DOCK_KEY, 'nope');
    expect(storedDockCount()).toBe(3);
    localStorage.setItem(DOCK_KEY, JSON.stringify(Array.from({ length: 99 }, (_, i) => `x${i}`)));
    expect(storedDockCount()).toBe(DOCK_MAX_TILES);
  });
});
