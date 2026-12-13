// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createDock, type Dock } from '../../src/ui/components/dock';
import { createWindowController, windowDoor, type WindowController } from '../../src/ui/components/window-controller';
import { FloatingWindow } from '../../src/ui/components/floating-window';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { UiBridge } from '../../src/ui/ui-bridge';
import { DOCK_KEY } from '../../src/state/dock';
import { DOCK_MAX_TILES } from '../../src/state/limits';
import type { StudioApi } from '../../src/ui/studio-api';
import type { AppWindows } from '../../src/ui/shell/windows';
import { installLocalStorageMock } from '../storage-mock';
import { PLAYLISTS_KEY } from '../../src/state/playlists';
import { resetPlaylistRuntime } from '../../src/ui/playlist/playlist-runtime';

/** specs/features/shortcut-dock.md — the tiles, their lit state, edit mode, removal, dead tiles. */

const winOf = (testId: string): WindowController =>
  createWindowController((closed) => new FloatingWindow({ title: testId, testId, onClose: closed }));

function mount(stored?: string[], opts: { songs?: string[]; playlists?: unknown[] } = {}) {
  document.body.innerHTML = '';
  installLocalStorageMock();
  resetPlaylistRuntime();
  if (opts.playlists) localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(opts.playlists));
  if (stored) localStorage.setItem(DOCK_KEY, JSON.stringify(stored));
  const bus = new ParamBus();
  registerDefaults(bus);
  const starts: (() => void)[] = [];
  const engine = {
    clock: {
      playing: false, step: 0,
      onStart: (f: () => void) => { starts.push(f); return () => {}; },
      onStop: () => () => {}, onTick: () => () => {},
    },
    barTicks: 16,
    canSeek: () => true,
    stepRouterSlot: () => () => {},
    arrangement: { songBars: () => 1 },
    loop: { engaged: false },
    recorder: { isCapturing: () => false, isExporting: () => false, onPhase: () => () => {} },
  } as unknown as StudioApi;
  const bridge = new UiBridge();
  bridge.loadSong = vi.fn(async () => {});
  bridge.pickPreset = vi.fn();
  bridge.toggleTransport = vi.fn();
  const windows: AppWindows = {
    transport: winOf('transport-window'), liveFx: winOf('livefx-window'),
    xyPad: winOf('xypad-window'), mod: winOf('mod-window'),
    playlist: { win: winOf('playlist-window'), show: vi.fn(async () => {}), shownId: () => null },
  };
  const songs = new Set(opts.songs ?? []);
  const dock: Dock = createDock({
    bus, engine, bridge, windows,
    songExists: (n) => songs.has(n),
    soundExists: () => true,
  });
  document.body.appendChild(dock.el);
  return { dock, bus, bridge, windows, engine, songs, starts };
}

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tile = (id: string) => q(`dock-tile-${id}`) as HTMLButtonElement;
const tileIds = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="dock-tile-"]')]
  .map((b) => b.dataset.testid!.slice('dock-tile-'.length));

describe('the shortcut dock', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('shows the three default shortcuts, each with an icon (REQ-the-defaults-are-three-windows)', () => {
    mount();
    expect(tileIds()).toEqual(['win:transport', 'win:mod', 'win:livefx']);
    for (const id of tileIds()) expect(tile(id).querySelector('svg.ui-icon')).not.toBeNull();
    expect(q('dock-add')).not.toBeNull();
    expect(q('dock-edit')).not.toBeNull();
  });

  it('toggles the same window as the Song panel launcher, and both light (REQ-the-catalogue)', () => {
    const { windows } = mount();
    const launcher = windowDoor(windows.transport, document.createElement('button'));
    tile('win:transport').click();
    expect(windows.transport.isOpen()).toBe(true);
    expect(document.querySelectorAll('[data-testid="transport-window"]')).toHaveLength(1);
    expect(tile('win:transport').classList.contains('on')).toBe(true);
    expect(launcher.classList.contains('on')).toBe(true);
    launcher.click();
    expect(windows.transport.isOpen()).toBe(false);
    expect(tile('win:transport').classList.contains('on')).toBe(false);
  });

  it('a mute is a plain switch that lights while muted (REQ-a-mute-shortcut-is-tap-only)', () => {
    const { bus } = mount(['mute:drum']);
    const b = tile('mute:drum');
    b.click();
    expect(bus.get('drum.mute')).toBe(1);
    expect(b.classList.contains('on')).toBe(true);
    expect(b.getAttribute('aria-pressed')).toBe('true');
    bus.set('drum.mute', 0); // muted elsewhere (a lane card): the tile follows
    expect(b.classList.contains('on')).toBe(false);
  });

  it('Play goes through the header toggle and lights on start', () => {
    const { bridge, engine, starts } = mount(['act:play']);
    tile('act:play').click();
    expect(bridge.toggleTransport).toHaveBeenCalledOnce();
    (engine.clock as { playing: boolean }).playing = true;
    for (const f of starts) f();
    expect(tile('act:play').classList.contains('on')).toBe(true);
  });

  it('a song shortcut loads through the Song panel, a sound through the picker (REQ-the-catalogue)', () => {
    const { bridge } = mount(['song:Night Drive', 'sound:Warm Pad'], { songs: ['Night Drive'] });
    tile('song:Night Drive').click();
    expect(bridge.loadSong).toHaveBeenCalledWith('Night Drive');
    tile('sound:Warm Pad').click();
    expect(bridge.pickPreset).toHaveBeenCalledWith('Warm Pad');
  });

  it('edit mode: a press does nothing, the pencil lights, every tile has a ✕ (REQ-edit-mode-moves-and-removes)', () => {
    const { windows } = mount();
    q('dock-edit')!.click();
    expect(q('dock-edit')!.classList.contains('on')).toBe(true);
    expect(q('dock-edit')!.getAttribute('aria-pressed')).toBe('true');
    tile('win:transport').click();
    expect(windows.transport.isOpen()).toBe(false);
    for (const id of tileIds()) expect(q(`dock-remove-${id}`)).not.toBeNull();
    q('dock-edit')!.click();
    expect(q('dock-remove-win:mod')).toBeNull();
  });

  it('edit mode: a drag moves a tile, column-major (REQ-edit-mode-moves-and-removes)', () => {
    mount();
    q('dock-edit')!.click();
    const from = tile('win:transport').parentElement!;
    const over = tile('win:livefx').parentElement!;
    from.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true, button: 0 }));
    // jsdom has no layout: the hit falls back to the event target, whose box is all
    // zeros — so any positive Y is its lower half, the slot after it.
    over.dispatchEvent(new MouseEvent('pointermove', { clientX: 0, clientY: 20, bubbles: true }));
    over.dispatchEvent(new MouseEvent('pointerup', { clientX: 0, clientY: 20, bubbles: true }));
    expect(tileIds()).toEqual(['win:mod', 'win:livefx', 'win:transport']);
    expect(JSON.parse(localStorage.getItem(DOCK_KEY)!)).toEqual(['win:mod', 'win:livefx', 'win:transport']);
  });

  it('edit mode: arrows move and Delete removes a focused tile, consuming only those keys', () => {
    mount();
    q('dock-edit')!.click();
    const key = (id: string, k: string) => {
      const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      tile(id).dispatchEvent(e);
      return e;
    };
    expect(key('win:transport', 'ArrowDown').defaultPrevented).toBe(true);
    expect(tileIds()).toEqual(['win:mod', 'win:transport', 'win:livefx']);
    expect(key('win:transport', 'a').defaultPrevented).toBe(false);
    key('win:livefx', 'Delete');
    expect(tileIds()).toEqual(['win:mod', 'win:transport']);
  });

  it('an Undo into a dock filled meanwhile puts nothing back (REQ-a-removal-can-be-undone, regression)', () => {
    const full = Array.from({ length: DOCK_MAX_TILES }, (_, i) => `song:s${i}`);
    const { dock } = mount(full);
    q('dock-edit')!.click();
    q('dock-remove-song:s3')!.click();
    expect(dock.board.add('win:xypad')).toBe(true);    // the space is taken
    q('toast-action')!.click();                         // Undo
    expect(tileIds()).toHaveLength(DOCK_MAX_TILES);
    expect(tileIds()).not.toContain('song:s3');
    expect(JSON.parse(localStorage.getItem(DOCK_KEY)!)).toHaveLength(DOCK_MAX_TILES);
    expect(q('dock-toast')!.textContent).toContain('is full');
  });

  it('a removal is undone from its toast (REQ-a-removal-can-be-undone)', () => {
    mount();
    q('dock-edit')!.click();
    q('dock-remove-win:mod')!.click();
    expect(tileIds()).toEqual(['win:transport', 'win:livefx']);
    expect(q('dock-toast')!.textContent).toContain('Mod');
    q('toast-action')!.click();
    expect(tileIds()).toEqual(['win:transport', 'win:mod', 'win:livefx']);
  });

  it('a dead song shortcut is dimmed and offers its removal (REQ-a-dead-shortcut-offers-its-removal)', async () => {
    const { bridge } = mount(['song:Gone']);
    const b = tile('song:Gone');
    expect(b.title).toContain('no longer saved');
    b.click();
    expect(bridge.loadSong).not.toHaveBeenCalled();
    q('dialog-confirm')!.click();
    await Promise.resolve();
    expect(tileIds()).toEqual([]);
    expect(q('dock-toast')).not.toBeNull();
  });

  it('a song deleted after the render is caught at the press', () => {
    const { bridge, songs } = mount(['song:Soon Gone'], { songs: ['Soon Gone'] });
    songs.delete('Soon Gone');
    tile('song:Soon Gone').click();
    expect(bridge.loadSong).not.toHaveBeenCalled();
    expect(q('dialog-confirm')).not.toBeNull();
  });

  // playlist.md REQ-a-playlist-shortcut-and-widget, REQ-the-doors-onto-a-playlist
  it('a playlist tile wears its name and colour, and shows its playlist', () => {
    const { windows } = mount(['list:abc'], { playlists: [{ id: 'abc', name: 'Friday', color: 2 }] });
    const b = tile('list:abc');
    expect(b.textContent).toContain('Friday');
    expect(b.style.getPropertyValue('--playlist-color')).toBe('var(--playlist-3)');
    b.click();
    expect(windows.playlist.show).toHaveBeenCalledWith('abc');
  });

  it('a deleted playlist leaves a dead tile that offers its removal', () => {
    const { windows } = mount(['list:gone'], { playlists: [] });
    tile('list:gone').click();
    expect(windows.playlist.show).not.toHaveBeenCalled();
    expect(q('dialog-confirm')).not.toBeNull();
  });
});
