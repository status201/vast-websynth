// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { TileBoard } from '../../src/ui/components/tile-board';
import styles from '../../src/ui/styles/tile-board.module.css';

/** shortcut-dock.md — the board the dock, the widget area and the playlist list share. */

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function mount() {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  const writes: { ids: readonly string[]; restored?: string }[] = [];
  const editing: boolean[] = [];
  let built = 0;
  const board = new TileBoard<string>({
    container,
    axis: 'x',
    initial: ['a', 'b', 'c'],
    write: (ids, restored) => { writes.push({ ids, restored }); },
    build: (id) => {
      built++;
      const el = document.createElement('div');
      el.textContent = id;
      return { el };
    },
    label: (id) => id,
    testIdPrefix: 'tb',
    place: 'the board',
    onEditing: (on) => editing.push(on),
  });
  return { board, container, writes, editing, built: () => built };
}

describe('TileBoard', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  // REQ-a-removal-can-be-undone
  it('an Undo writes the order back naming the tile it restored', () => {
    const { board, writes } = mount();
    board.setEditing(true);
    q('tb-remove-b')!.click();
    expect(writes.at(-1)).toEqual({ ids: ['a', 'c'], restored: undefined });
    q('toast-action')!.click();
    expect(writes.at(-1)).toEqual({ ids: ['a', 'b', 'c'], restored: 'b' });
  });

  // REQ-a-board-taken-down-leaves-nothing-behind (regression: the playlist window
  // rebuilt its board mid-arrange, and a late Undo built rows into the new one's list)
  it('taken down, it ends edit mode, and a late Undo writes but builds nothing', () => {
    const { board, container, writes, editing, built } = mount();
    board.setEditing(true);
    q('tb-remove-b')!.click();
    board.destroy();
    expect(editing).toEqual([true, false]);
    expect(container.classList.contains(styles.editing!)).toBe(false);

    container.replaceChildren(); // the owner's next board takes the container
    const before = built();
    q('toast-action')!.click();
    expect(writes.at(-1)).toEqual({ ids: ['a', 'b', 'c'], restored: 'b' });
    expect(built()).toBe(before);
    expect(container.childElementCount).toBe(0);
  });
});
