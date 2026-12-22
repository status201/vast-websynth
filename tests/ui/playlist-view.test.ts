// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildPlaylistView } from '../../src/ui/playlist/playlist-view';
import type { PlaylistRuntime } from '../../src/ui/playlist/playlist-runtime';
import type { PlaylistPlayer } from '../../src/ui/playlist/playlist-player';
import { createPlaylistStore, newPlaylist, PLAYLISTS_KEY, type Playlist } from '../../src/state/playlists';
import { demoNames } from '../../src/state/song';
import type { StudioApi } from '../../src/ui/studio-api';
import styles from '../../src/ui/styles/playlist.module.css';
import { installLocalStorageMock } from '../storage-mock';

/** playlist.md — the window's and the widget's content, from the one store. */

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string): void => { q(id)!.click(); };

function mount(entries: Playlist['entries'] = []) {
  document.body.innerHTML = '';
  installLocalStorageMock();
  const store = createPlaylistStore();
  const p = { ...newPlaylist('Set', []), entries };
  store.add(p);
  const player = {
    engagedId: () => null, playingKey: () => null, passesLeft: () => null, nextKey: () => null,
    toggle: vi.fn(async () => {}), next: vi.fn(async () => {}), prev: vi.fn(async () => {}),
    playEntry: vi.fn(async () => {}), select: vi.fn(async () => {}), onChange: () => () => {}, onBar: () => () => {},
  } satisfies PlaylistPlayer;
  const engine = { clock: { playing: false, onStart: () => () => {}, onStop: () => () => {} } } as unknown as StudioApi;
  const rt = { store, player, engine } as unknown as PlaylistRuntime;
  const full = buildPlaylistView(rt, { id: p.id, testIdPrefix: 'playlist' });
  const widget = buildPlaylistView(rt, { id: p.id, compact: true, testIdPrefix: `playlistwd-${p.id}` });
  document.body.append(full.el, widget.el);
  return { store, id: p.id, player };
}

const demo = (name: string) => ({ ref: { kind: 'demo' as const, name }, passes: 1 });

/** Aim at `el` with a real move, then scroll one notch over it (wheel-steps.md). */
let x = 0;
function wheelOver(el: HTMLElement, deltaY: number): void {
  el.dispatchEvent(new MouseEvent('pointermove', { clientX: ++x, clientY: 5, bubbles: true }));
  el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
}

describe('the playlist view', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  // REQ-one-store-every-view
  it('a second view repaints from the store', () => {
    const { store, id } = mount();
    store.update(id, (p) => ({ ...p, name: 'Friday', color: 3 }));
    expect(q(`playlistwd-${id}-now`)!.textContent).toBe('Friday');
    expect(q('playlist-color-3')!.classList.contains('active')).toBe(true);
  });

  // REQ-add-songs-lists-songs-and-demos
  it('Add songs appends demos with one pass and keeps them', async () => {
    const { store, id } = mount();
    const [a, b] = demoNames();
    press('playlist-add');
    // The dialog is a lazy import: under a loaded full run it takes longer than a few ticks.
    await vi.waitFor(() => expect(q(`playlist-add-pick-demo:${a}`)).not.toBeNull(), { timeout: 5000 });
    press(`playlist-add-pick-demo:${a}`);
    press(`playlist-add-pick-demo:${b}`);
    expect((q(`playlist-add-pick-demo:${a}`) as HTMLButtonElement).disabled).toBe(true);
    expect(store.get(id)!.entries).toEqual([demo(a!), demo(b!)]);
    expect(JSON.parse(localStorage.getItem(PLAYLISTS_KEY)!)[0].entries).toHaveLength(2);
    expect(q(`playlist-row-demo:${a}`)).not.toBeNull();
    // Regression: the new row was built after the repaint its own add caused, so it
    // showed neither its passes nor its number until something else repainted.
    expect(q(`playlist-passes-demo:${b}`)!.textContent).toBe('× 1');
    expect(q(`playlist-number-demo:${b}`)!.textContent).toBe('2');
    expect(q(`playlistwd-${id}-row-demo:${b}`)).not.toBeNull();
  });

  // REQ-the-list-is-a-tile-board
  it('reorders and removes like the dock, with Undo', () => {
    const { store, id } = mount([demo('A'), demo('B'), demo('C')]);
    press('playlist-edit');
    const nameA = q('playlist-row-demo:A')!.querySelector('button')!;
    nameA.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    q('playlist-row-demo:A')!.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    press('playlist-remove-demo:B');
    expect(store.get(id)!.entries.map((e) => e.ref.name)).toEqual(['C', 'A']);
    press('toast-action');
    expect(store.get(id)!.entries.map((e) => e.ref.name).sort()).toEqual(['A', 'B', 'C']);
  });

  // REQ-the-list-is-a-tile-board (regression): Undo rebuilt the entry with one pass,
  // and once the window showed another playlist it wrote the old list into that one.
  it('Undo puts a removed entry back whole, into the playlist it left', () => {
    const { store, id } = mount([demo('A'), { ...demo('B'), passes: 3 }, demo('C')]);
    const other = { ...newPlaylist('Other', store.all()), entries: [demo('Z')] };
    store.add(other);
    press('playlist-edit');
    press('playlist-remove-demo:B');
    expect(store.get(id)!.entries.map((e) => e.ref.name)).toEqual(['A', 'C']);

    // Show the other playlist: the list is rebuilt, and edit mode ends with it.
    const picker = q('playlist-pick')!;
    picker.querySelector('button')!.click();
    [...picker.querySelectorAll('button')].find((b) => b.textContent === 'Other')!.click();
    expect(q('playlist-row-demo:Z')).not.toBeNull();
    expect(q('playlist-edit')!.getAttribute('aria-pressed')).toBe('false');
    expect(q('playlist-remove-demo:Z')).toBeNull();

    press('toast-action');
    expect(store.get(id)!.entries).toEqual([demo('A'), { ...demo('B'), passes: 3 }, demo('C')]);
    expect(store.get(other.id)!.entries).toEqual([demo('Z')]);
    expect(q('playlist-row-demo:B')).toBeNull(); // nothing built into Other's list
  });

  // Regression #258: up took a pass away, the only wheel in the app that did.
  it('scrolling up over the passes adds one, down takes one away', () => {
    const { store, id } = mount([{ ...demo('A'), passes: 3 }]);
    wheelOver(q('playlist-passes-demo:A')!, -100);
    expect(store.get(id)!.entries[0]!.passes).toBe(4);
    wheelOver(q('playlist-passes-demo:A')!, 100);
    expect(store.get(id)!.entries[0]!.passes).toBe(3);
  });

  it('passes step with − and +, within 1..16', () => {
    const { store, id } = mount([demo('A')]);
    press('playlist-passes-demo:A-dec');
    expect(store.get(id)!.entries[0]!.passes).toBe(1);
    press('playlist-passes-demo:A-inc');
    press('playlist-passes-demo:A-inc');
    expect(store.get(id)!.entries[0]!.passes).toBe(3);
    expect(q('playlist-passes-demo:A')!.textContent).toBe('× 3');
  });

  // REQ-a-dead-entry-is-dimmed-and-skipped
  it('dims an entry whose slot is gone', () => {
    mount([{ ref: { kind: 'slot', name: 'Deleted song' }, passes: 1 }]);
    const row = q('playlist-row-slot:Deleted song')!;
    expect(row.classList.contains(styles.dead!)).toBe(true);
  });

  it('a row tap plays that entry', () => {
    const { id, player } = mount([demo('A'), demo('B')]);
    q('playlist-row-demo:B')!.querySelector('button')!.click();
    expect(player.playEntry).toHaveBeenCalledWith(id, 'demo:B');
  });

  it('Clear asks, empties, and Undo brings the list back', async () => {
    const { store, id } = mount([demo('A'), demo('B')]);
    press('playlist-clear');
    await vi.waitFor(() => expect(q('dialog-confirm')).not.toBeNull(), { timeout: 5000 });
    press('dialog-confirm');
    await vi.waitFor(() => expect(store.get(id)!.entries).toEqual([]), { timeout: 5000 });
    press('toast-action');
    expect(store.get(id)!.entries).toHaveLength(2);
  });

  // REQ-the-playlist-window: the number is the MIDI program that selects the row
  it('numbers the rows, and keeps the numbers true after a move', () => {
    const { store, id } = mount([demo('A'), demo('B'), demo('C')]);
    const numbers = (prefix: string): string[] =>
      ['A', 'B', 'C'].map((n) => q(`${prefix}-number-demo:${n}`)!.textContent!);
    expect(numbers('playlist')).toEqual(['1', '2', '3']);
    store.update(id, (p) => ({ ...p, entries: [p.entries[1]!, p.entries[2]!, p.entries[0]!] }));
    expect(numbers('playlist')).toEqual(['3', '1', '2']);
    expect(numbers(`playlistwd-${id}`)).toEqual(['3', '1', '2']);
  });
});
