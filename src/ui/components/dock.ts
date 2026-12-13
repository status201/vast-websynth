import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';
import type { AppWindows } from '../shell/windows';
import type { WindowController } from './window-controller';
import {
  DOCK_DEFAULTS, dockKind, dockName, readDock, writeDock, type DockId,
} from '../../state/dock';
import { DOCK_MAX_TILES } from '../../state/limits';
import { playlistColorVar } from '../../state/playlists';
import { playlistRuntime, type PlaylistRuntime } from '../playlist/playlist-runtime';
import { TileBoard } from './tile-board';
import { UI_ICONS, type IconName } from './ui-icons';
import { confirmDialog } from './dialog';
import { loadSurface } from './lazy-load-toast';
import { onPress } from '../press'; // touch-press.md — REQ-a-shortcut-presses-under-a-held-chord
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/dock.module.css';

/**
 * The shortcut dock (shortcut-dock.md): one-tap doors onto the app's windows,
 * actions, lane mutes, songs, sounds and playlists, at the scope row's right end.
 *
 * Every tile is a door, never a copy: a window tile toggles the app's one
 * controller, a song loads through the Song panel, a sound through the header's
 * picker. The dock's own state is the order of its ids, and the TileBoard keeps it.
 */
export interface DockDeps {
  bus: ParamBus;
  engine: StudioApi;
  bridge: UiBridge;
  windows: AppWindows;
  songExists(name: string): boolean;
  soundExists(name: string): boolean;
}

export interface Dock {
  el: HTMLElement;
  board: TileBoard<DockId>;
}

const FIXED_LABELS: Record<string, string> = {
  'win:transport': 'Transport',
  'win:mod': 'Mod',
  'win:livefx': 'Live FX',
  'win:xypad': 'XY Pad',
  'act:record': 'Record',
  'act:play': 'Play',
  'mute:seq': 'Seq',
  'mute:drum': 'Drums',
  'mute:sampler': 'Sampler',
  'mute:motion': 'Motion',
};

const FIXED_ICONS: Record<string, IconName> = {
  'win:transport': 'transport',
  'win:mod': 'matrix',
  'win:livefx': 'bolt',
  'win:xypad': 'crosshair',
  'act:record': 'record',
  'act:play': 'play',
};

/** The tile's name (REQ-the-catalogue): the catalogue's, or the song/sound's own. */
export function dockLabel(id: DockId): string {
  return FIXED_LABELS[id] ?? dockName(id);
}

/** The tile's icon (REQ-tiles-fill-three-rows-column-by-column: every tile shows one). */
export function dockIcon(id: DockId): IconName {
  const kind = dockKind(id);
  if (kind === 'mute') return 'muted';
  if (kind === 'song') return 'note';
  if (kind === 'sound') return 'waveBurst';
  if (kind === 'list') return 'playlist';
  return FIXED_ICONS[id] ?? 'popOut';
}

/** What a press does in words — the tile's title. */
function verb(id: DockId): string {
  switch (dockKind(id)) {
    case 'win': return `Open or close the ${dockLabel(id)} window`;
    case 'mute': return `Mute or unmute the ${dockLabel(id)} lane`;
    case 'song': return `Load the song “${dockName(id)}”`;
    case 'sound': return `Load the sound “${dockName(id)}”`;
    case 'list': return 'Open or close this playlist';
    default: return id === 'act:play' ? 'Play or stop' : 'Open or close the Record window';
  }
}

export function createDock(deps: DockDeps): Dock {
  const { bus, engine, bridge, windows } = deps;
  const win: Record<string, WindowController> = {
    'win:transport': windows.transport,
    'win:mod': windows.mod,
    'win:livefx': windows.liveFx,
    'win:xypad': windows.xyPad,
  };

  const el = document.createElement('div');
  el.className = styles.dock!;
  el.dataset.testid = 'dock';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Shortcuts');

  // ---- the header: + and edit (REQ-the-dock-header-holds-add-and-edit) ----
  const header = document.createElement('div');
  header.className = styles.header!;
  const addBtn = headerButton('dock-add', UI_ICONS.plus, 'Add a shortcut');
  const editBtn = headerButton('dock-edit', UI_ICONS.edit, 'Arrange shortcuts');
  header.append(addBtn, editBtn);

  const tiles = document.createElement('div');
  tiles.className = styles.tiles!;
  tiles.dataset.testid = 'dock-tiles';
  el.append(header, tiles);

  const presses = new Map<DockId, HTMLButtonElement>();

  // The playlists, made when the first playlist tile is (playlist.md
  // REQ-a-playlist-shortcut-and-widget): a tile's name and colour are the store's,
  // and it is lit while the player has that playlist engaged.
  let rt: PlaylistRuntime | null = null;
  const runtime = (): PlaylistRuntime => {
    if (!rt) {
      rt = playlistRuntime({ engine, bus, bridge });
      rt.store.onChange(() => { for (const [id, b] of presses) dress(id, b); paint(); });
      rt.player.onChange(paint);
    }
    return rt;
  };

  /** The tile's name: the catalogue's, the song/sound's own, or the playlist's. */
  const labelOf = (id: DockId): string =>
    dockKind(id) === 'list' ? runtime().store.get(dockName(id))?.name ?? 'Playlist' : dockLabel(id);

  const isDead = (id: DockId): boolean => {
    const kind = dockKind(id);
    if (kind === 'song') return !deps.songExists(dockName(id));
    if (kind === 'sound') return !deps.soundExists(dockName(id));
    if (kind === 'list') return !runtime().store.get(dockName(id));
    return false;
  };

  const markDead = (id: DockId, b: HTMLButtonElement): boolean => {
    const dead = isDead(id);
    b.classList.toggle(styles.dead!, dead);
    const gone = dockKind(id) === 'list'
      ? 'This playlist was deleted — press to remove this shortcut'
      : `“${dockName(id)}” is no longer saved — press to remove this shortcut`;
    b.title = dead ? gone : verb(id);
    return dead;
  };

  /** A playlist tile's name and colour, from the store. */
  const dress = (id: DockId, b: HTMLButtonElement): void => {
    if (dockKind(id) !== 'list') return;
    const list = runtime().store.get(dockName(id));
    const name = labelOf(id);
    b.setAttribute('aria-label', name);
    const label = b.querySelector<HTMLElement>(`.${styles.label!}`);
    if (label && label.textContent !== name) label.textContent = name;
    b.classList.add(styles.playlist!);
    b.style.setProperty('--playlist-color', playlistColorVar(list?.color ?? 0));
    markDead(id, b);
  };

  // REQ-the-catalogue's "Lit while" column. One subscription per source, made
  // once below; this repaints whichever tiles are on the board.
  const lit = (id: DockId): boolean | null => {
    const kind = dockKind(id);
    if (kind === 'win') return win[id]?.isOpen() ?? false;
    if (kind === 'mute') return bus.get(`${dockName(id)}.mute`) >= 0.5;
    if (id === 'act:play') return engine.clock.playing;
    if (id === 'act:record') return engine.recorder.isCapturing() && !engine.recorder.isExporting();
    if (kind === 'list') return runtime().player.engagedId() === dockName(id);
    return null;
  };
  const paint = (): void => {
    for (const [id, b] of presses) {
      const on = lit(id);
      if (on === null) continue;
      if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
      if (dockKind(id) === 'mute') b.setAttribute('aria-pressed', String(on));
    }
  };

  // REQ-a-dead-shortcut-offers-its-removal: nothing loads; the fix is offered.
  const offerRemoval = async (id: DockId): Promise<void> => {
    const what = dockKind(id) === 'song' ? 'songs' : 'sounds';
    const ok = await confirmDialog({
      title: 'Shortcut not found',
      message: dockKind(id) === 'list'
        ? 'This playlist was deleted. Remove this shortcut?'
        : `“${dockName(id)}” is no longer among your ${what}. Remove this shortcut?`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep',
    });
    if (ok) board.remove(id);
  };

  const press = (id: DockId, b: HTMLButtonElement): void => {
    if (board.isEditing) return; // REQ-edit-mode-moves-and-removes
    if (markDead(id, b)) { void offerRemoval(id); return; }
    const kind = dockKind(id);
    if (kind === 'win') { void win[id]?.toggle(); return; }
    if (kind === 'mute') {
      // REQ-a-mute-shortcut-is-tap-only: a plain switch, no hold-to-drop-out.
      const param = `${dockName(id)}.mute`;
      bus.set(param, bus.get(param) >= 0.5 ? 0 : 1);
      return;
    }
    if (kind === 'song') { void bridge.loadSong(dockName(id)); return; }
    if (kind === 'sound') { bridge.pickPreset(dockName(id)); return; }
    if (kind === 'list') { void windows.playlist.show(dockName(id)); return; }
    if (id === 'act:play') bridge.toggleTransport();
    else bridge.toggleRecordWindow();
  };

  const build = (id: DockId): { el: HTMLElement; focus: HTMLElement; destroy(): void } => {
    const tile = document.createElement('div');
    tile.className = styles.tile!;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `${switchStyles.root!} ${styles.press!}`;
    b.dataset.testid = `dock-tile-${id}`;
    b.dataset.kind = dockKind(id);
    b.setAttribute('aria-label', labelOf(id));
    const icon = document.createElement('span');
    icon.className = styles.icon!;
    icon.innerHTML = UI_ICONS[dockIcon(id)];
    const label = document.createElement('span');
    label.className = styles.label!;
    label.textContent = labelOf(id);
    b.append(icon, label);
    markDead(id, b);
    dress(id, b);
    onPress(b, () => press(id, b));
    tile.appendChild(b);
    presses.set(id, b);
    return { el: tile, focus: b, destroy: () => { presses.delete(id); } };
  };

  const board: TileBoard<DockId> = new TileBoard<DockId>({
    container: tiles,
    axis: 'y',
    initial: readDock(),
    write: writeDock,
    build,
    label: labelOf,
    testIdPrefix: 'dock',
    place: 'the dock',
    max: DOCK_MAX_TILES,
    onRender: paint,
    onEditing: (on) => {
      editBtn.innerHTML = on ? UI_ICONS.check : UI_ICONS.edit;
      editBtn.classList.toggle('on', on);
      editBtn.setAttribute('aria-pressed', String(on));
      editBtn.setAttribute('aria-label', on ? 'Done arranging' : 'Arrange shortcuts');
      editBtn.title = on ? 'Done arranging' : 'Arrange shortcuts — move or remove them';
    },
  });
  editBtn.setAttribute('aria-pressed', 'false');
  editBtn.title = 'Arrange shortcuts — move or remove them';
  onPress(editBtn, () => board.setEditing(!board.isEditing));

  // REQ-the-add-dialog-lists-the-catalogue — loaded on first use, never at boot.
  addBtn.title = 'Add a shortcut';
  onPress(addBtn, () => void (async () => {
    const m = await loadSurface('the shortcut list', () => import('./dock-picker'), () => addBtn.click());
    if (!m) return;
    m.openDockPicker({
      board,
      defaults: DOCK_DEFAULTS,
      label: labelOf,
      icon: dockIcon,
      playlists: runtime().store.all().map((p) => p.id),
    });
  })());

  // ---- lit state: one subscription per source (shortcut-dock.md "Layer touchpoints") ----
  for (const w of Object.values(win)) w.onChange(paint);
  engine.clock.onStart(paint);
  engine.clock.onStop(paint);
  engine.recorder.onPhase(paint);
  for (const lane of ['seq', 'drum', 'sampler', 'motion']) bus.subscribe(`${lane}.mute`, paint);

  return { el, board };
}

function headerButton(testId: string, svg: string, label: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = styles.headerBtn!;
  b.dataset.testid = testId;
  b.innerHTML = svg;
  b.setAttribute('aria-label', label);
  return b;
}
