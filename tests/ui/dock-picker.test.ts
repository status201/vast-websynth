// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { openDockPicker } from '../../src/ui/components/dock-picker';
import { TileBoard } from '../../src/ui/components/tile-board';
import { dockLabel, dockIcon } from '../../src/ui/components/dock';
import { DOCK_DEFAULTS, type DockId } from '../../src/state/dock';
import { DOCK_MAX_TILES } from '../../src/state/limits';
import { installLocalStorageMock } from '../storage-mock';

/** shortcut-dock.md REQ-the-add-dialog-lists-the-catalogue. */

const q = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

function setup(initial: DockId[], max?: number) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const written: DockId[][] = [];
  const board = new TileBoard<DockId>({
    container, axis: 'y', initial, max,
    write: (ids) => written.push([...ids]),
    build: () => ({ el: document.createElement('div') }),
    label: dockLabel, testIdPrefix: 'dock', place: 'the dock',
  });
  openDockPicker({ board, defaults: DOCK_DEFAULTS, label: dockLabel, icon: dockIcon });
  return { board, written };
}

describe('the Add a shortcut dialog', () => {
  beforeEach(() => { document.body.innerHTML = ''; installLocalStorageMock(); });

  it('checks what is on the dock and adds what is not, staying open', () => {
    const { board } = setup([...DOCK_DEFAULTS]);
    expect(q('dock-pick-win:transport')!.disabled).toBe(true);
    const xy = q('dock-pick-win:xypad')!;
    expect(xy.disabled).toBe(false);
    xy.click();
    expect(board.ids.at(-1)).toBe('win:xypad');
    expect(xy.disabled).toBe(true);
    expect(xy.getAttribute('aria-pressed')).toBe('true');
    expect(q('dock-picker')).not.toBeNull(); // still open
  });

  it('restores a removed default as an unchecked row', () => {
    const { board } = setup(['win:transport', 'win:livefx']);
    q('dock-pick-win:mod')!.click();
    expect(board.ids).toEqual(['win:transport', 'win:livefx', 'win:mod']);
  });

  it('lists your songs on the Songs tab', () => {
    localStorage.setItem('websynth.song.Night Drive', '{}');
    localStorage.setItem('websynth.song.index', '["Night Drive"]');
    setup([]);
    q('dock-tab-1')!.click();
    expect(q('dock-pick-song:Night Drive')).not.toBeNull();
    expect(document.body.textContent).toContain('Your songs');
    expect(q('dock-pick-win:mod')).toBeNull();
  });

  it('lists the factory sounds on the Sounds tab', () => {
    setup([]);
    q('dock-tab-2')!.click();
    expect(document.querySelectorAll('[data-testid^="dock-pick-sound:"]').length).toBeGreaterThan(0);
  });

  it('Reset puts back the defaults after asking', async () => {
    const { board } = setup(['act:play']);
    q('dock-reset')!.click();
    await Promise.resolve();
    q('dialog-confirm')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(board.ids).toEqual([...DOCK_DEFAULTS]);
  });

  it('a full dock disables every row and says so', () => {
    const full = Array.from({ length: DOCK_MAX_TILES }, (_, i) => `song:S${i}` as DockId);
    setup(full, DOCK_MAX_TILES);
    expect(q('dock-pick-win:mod')!.disabled).toBe(true);
    expect(document.body.textContent).toContain('The dock is full');
  });
});
