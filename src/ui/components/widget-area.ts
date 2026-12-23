import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';
import {
  WIDGET_DEFAULTS, WIDGET_GAP, WIDGET_IDS, WIDGET_TITLES,
  isPlaylistWidget, playlistWidget, readWidgets, unitGrid, widgetSize, writeWidgets,
  type FixedWidgetId, type WidgetId,
} from '../../state/widgets';
import { TileBoard } from './tile-board';
import { Knob } from './knob';
import { buildLiveFxControls } from './live-fx';
import { buildTransportControls, bindSeekAvailability } from './transport-controls';
import { loadSurface } from './lazy-load-toast';
import { UI_ICONS, type IconName } from './ui-icons';
import { onPress } from '../press'; // touch-press.md
import { MAX_WIDGETS } from '../../state/limits';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/widget-area.module.css';

/**
 * The widget area (widget-area.md): the scope's panel given over to the floating
 * windows' contents, on a dense unit grid. Loaded the first time the Widgets toggle
 * is pressed — or after the first paint, on a device that left the widgets showing.
 *
 * A widget is a window's content, built by the window's own builder with a testid
 * prefix of its own (REQ-the-widget-catalogue), so the widget and the window can
 * both be open and never drift. Content is built once and kept
 * (REQ-a-widget-is-built-when-shown), as a window is kept across a close.
 */
export interface WidgetAreaDeps {
  engine: StudioApi;
  bus: ParamBus;
  bridge: UiBridge;
}

export const WIDGET_ICONS: Record<FixedWidgetId, IconName> = {
  play: 'play',
  transport: 'transport',
  livefx: 'bolt',
  mod: 'matrix',
};

export function createWidgetArea(deps: WidgetAreaDeps): { el: HTMLElement } {
  const { engine, bus, bridge } = deps;

  const el = document.createElement('div');
  el.className = styles.area!;
  el.dataset.testid = 'widget-area';

  const grid = document.createElement('div');
  grid.className = styles.grid!;
  grid.dataset.testid = 'widget-grid';

  // ---- the column down the right edge (REQ-the-widget-header-holds-add-and-edit) ----
  const bar = document.createElement('div');
  bar.className = styles.bar!;
  const addBtn = barButton('widget-add', UI_ICONS.plus, 'Add a widget');
  const editBtn = barButton('widget-edit', UI_ICONS.edit, 'Arrange widgets — move or remove them');
  editBtn.setAttribute('aria-pressed', 'false');
  bar.append(addBtn, editBtn);
  el.append(grid, bar);

  // ---- content, built once per widget and kept ----
  const contents = new Map<WidgetId, HTMLElement>();
  /** A playlist widget's name and colour are its playlist's (playlist.md REQ-a-playlist-shortcut-and-widget). */
  const listTitles = new Map<WidgetId, string>();
  const listColors = new Map<WidgetId, string | null>();
  const titleOf = (id: WidgetId): string =>
    isPlaylistWidget(id) ? listTitles.get(id) ?? 'Playlist' : WIDGET_TITLES[id];
  const dressCard = (id: WidgetId): void => {
    const card = cards.get(id);
    if (!card || !isPlaylistWidget(id)) return;
    const title = card.querySelector<HTMLElement>(`.${styles.title!}`);
    if (title) title.textContent = titleOf(id);
    card.setAttribute('aria-label', titleOf(id));
    const color = listColors.get(id);
    card.classList.add(styles.playlist!);
    if (color) card.style.setProperty('--playlist-color', color);
    card.classList.toggle(styles.dead!, color === null);
  };

  /** Content behind the window's own lazy module; a failed load is reported and retried like every surface. */
  const lazy = <M>(what: string, load: () => Promise<M>, fill: (m: M) => void): void => {
    const go = async (): Promise<void> => {
      const m = await loadSurface(what, load, () => void go());
      if (m) fill(m);
    };
    void go();
  };

  const content = (id: WidgetId): HTMLElement => {
    const have = contents.get(id);
    if (have) return have;
    const body = document.createElement('div');
    body.className = `${styles.content!} ${styles[id] ?? ''}`;
    if (id === 'play') {
      body.appendChild(playButton(engine, bridge));
    } else if (id === 'transport') {
      for (const c of buildTransportControls(engine, bridge, { testIdPrefix: 'transportwd' })) body.appendChild(c);
      bindSeekAvailability(engine, body);
    } else if (isPlaylistWidget(id)) {
      lazy('the playlist', () => import('../playlist/playlist-widget'), (m) => {
        body.appendChild(m.buildPlaylistWidget({ engine, bus, bridge }, id.slice('list:'.length), {
          setTitle: (t) => { listTitles.set(id, t); dressCard(id); },
          setColor: (c) => { listColors.set(id, c); dressCard(id); },
        }));
      });
    } else if (id === 'livefx') {
      body.appendChild(new Knob({ bus, paramId: 'fx.djfilter', label: 'DJ FLT', size: 36 }).el);
      for (const c of buildLiveFxControls(engine, { testIdPrefix: 'livefxwd' })) body.appendChild(c);
    } else {
      lazy('the mod matrix', () => import('./mod-matrix-table'), (m) => {
        body.appendChild(m.buildMatrix(bus, { testIdPrefix: 'modwd' }));
      });
    }
    contents.set(id, body);
    return body;
  };

  let editing = false;
  const cards = new Map<WidgetId, HTMLElement>();
  const build = (id: WidgetId): { el: HTMLElement; destroy(): void } => {
    const card = document.createElement('div');
    card.className = styles.card!;
    card.dataset.testid = `widget-${id}`;
    card.tabIndex = 0;
    card.setAttribute('aria-label', titleOf(id));
    const title = document.createElement('div');
    title.className = styles.title!;
    title.textContent = titleOf(id);
    const body = content(id);
    // In edit mode nothing in a card can be played by a stray touch (REQ-widget-edit-mode-moves-and-removes).
    body.inert = editing;
    card.append(title, body);
    cards.set(id, card);
    dressCard(id);
    // The content outlives the card: a widget removed and added back is the same one.
    return {
      el: card,
      destroy: () => {
        cards.delete(id);
        body.remove();
      },
    };
  };

  // ---- the unit grid (REQ-widgets-pack-on-a-unit-grid) ----
  let cols = 0;
  let rows = 0;
  const applySpans = (): void => {
    if (!cols) return;
    for (const [id, card] of cards) {
      const size = widgetSize(id);
      const c = `span ${Math.min(size.cols, cols)}`;
      const r = `span ${Math.min(size.rows, rows)}`;
      if (card.style.gridColumn !== c) card.style.gridColumn = c;
      if (card.style.gridRow !== r) card.style.gridRow = r;
    }
  };
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]!.contentRect;
      if (box.width <= 0 || box.height <= 0) return; // hidden: keep the last grid
      const next = unitGrid(box.width, box.height);
      const rowH = Math.floor((box.height - WIDGET_GAP * (next.rows - 1)) / next.rows);
      if (next.cols !== cols || next.rows !== rows) {
        cols = next.cols;
        rows = next.rows;
        grid.style.setProperty('--wcols', String(cols));
        applySpans();
      }
      const h = `${rowH}px`;
      if (grid.style.getPropertyValue('--wrow-h') !== h) grid.style.setProperty('--wrow-h', h);
    }).observe(grid);
  }

  const board: TileBoard<WidgetId> = new TileBoard<WidgetId>({
    container: grid,
    axis: 'x',
    initial: readWidgets(),
    write: writeWidgets,
    build,
    label: titleOf,
    testIdPrefix: 'widget',
    place: 'the widget area',
    max: MAX_WIDGETS,
    onRender: applySpans,
    onEditing: (on) => {
      editing = on;
      for (const body of contents.values()) body.inert = on;
      editBtn.innerHTML = on ? UI_ICONS.check : UI_ICONS.edit;
      editBtn.classList.toggle('on', on);
      editBtn.setAttribute('aria-pressed', String(on));
      editBtn.title = on ? 'Done arranging' : 'Arrange widgets — move or remove them';
    },
  });
  onPress(editBtn, () => board.setEditing(!board.isEditing));
  onPress(addBtn, () => void (async () => {
    const loaded = await loadSurface('the widget list',
      () => Promise.all([import('./dock-picker'), import('../playlist/playlist-runtime')]), () => addBtn.click());
    if (!loaded) return;
    const [m, pl] = loaded;
    // The playlist is chosen here, before it is added (playlist.md REQ-a-playlist-shortcut-and-widget).
    const lists = pl.playlistRuntime({ engine, bus, bridge }).store.all();
    m.openBoardPicker<WidgetId>({
      title: 'Add a widget',
      testIdPrefix: 'widget',
      board,
      defaults: WIDGET_DEFAULTS,
      place: 'the widget area',
      tabs: [{
        label: 'Widgets',
        groups: [
          { rows: WIDGET_IDS.map((id) => ({ id, label: WIDGET_TITLES[id], icon: WIDGET_ICONS[id] })) },
          { heading: 'Playlists', rows: lists.map((p) => ({ id: playlistWidget(p.id), label: p.name, icon: 'playlist' as const })) },
        ],
      }],
    });
  })());

  return { el };
}

function barButton(testId: string, svg: string, label: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = styles.barBtn!;
  b.dataset.testid = testId;
  b.innerHTML = svg;
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

/** The Play widget: the header's Play/Stop, lit while the transport runs. */
function playButton(engine: StudioApi, bridge: UiBridge): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${switchStyles.root!} ${styles.play!}`;
  b.dataset.testid = 'widget-play-toggle';
  const paint = (): void => {
    const on = engine.clock.playing;
    b.classList.toggle('on', on);
    b.innerHTML = on ? UI_ICONS.stop : UI_ICONS.play;
    b.setAttribute('aria-label', on ? 'Stop' : 'Play');
    b.title = on ? 'Stop' : 'Play';
  };
  onPress(b, () => bridge.toggleTransport());
  engine.clock.onStart(paint);
  engine.clock.onStop(paint);
  paint();
  return b;
}
