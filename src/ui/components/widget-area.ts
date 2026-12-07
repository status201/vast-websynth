import type { ParamBus } from '../../state/params';
import type { XyPadStore } from '../../state/xy-pad';
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';
import type { EffectiveXy } from '../../state/xy-effective';
import {
  WIDGET_DEFAULTS, WIDGET_GAP, WIDGET_IDS, WIDGET_SIZES, WIDGET_TITLES,
  readWidgets, unitGrid, writeWidgets, type WidgetId,
} from '../../state/widgets';
import { TileBoard } from './tile-board';
import { Knob } from './knob';
import { buildLiveFxControls } from './live-fx';
import { buildTransportControls, bindSeekAvailability } from './transport-controls';
import { loadSurface } from './lazy-load-toast';
import { UI_ICONS, type IconName } from './ui-icons';
import { onPress } from '../press'; // touch-press.md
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
  xy: XyPadStore;
  /** The app's one effective-axes view, shared with the XY Pad window. */
  effectiveXy: EffectiveXy;
}

export const WIDGET_ICONS: Record<WidgetId, IconName> = {
  play: 'play',
  transport: 'transport',
  livefx: 'bolt',
  xypad: 'crosshair',
  mod: 'matrix',
};

export function createWidgetArea(deps: WidgetAreaDeps): { el: HTMLElement; hidden(): void } {
  const { engine, bus, bridge, xy, effectiveXy } = deps;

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

  /** Content behind the window's own lazy module; a failed load is reported and retried like every surface. */
  const lazy = <M>(what: string, load: () => Promise<M>, fill: (m: M) => void): void => {
    const go = async (): Promise<void> => {
      const m = await loadSurface(what, load, () => void go());
      if (m) fill(m);
    };
    void go();
  };

  /**
   * Ends the XY Pad widget's live gesture. A wheel nudge ends on `pointerleave`,
   * which a hidden or detached pad never fires, so everything that takes the pad
   * off screen calls this (REQ-a-widget-is-built-when-shown).
   */
  let endPadGesture = (): void => {};

  /** Anything a widget puts in its card's title bar (the XY Pad's gear), kept with the content. */
  const titleExtras = new Map<WidgetId, HTMLElement>();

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
    } else if (id === 'livefx') {
      body.appendChild(new Knob({ bus, paramId: 'fx.djfilter', label: 'DJ FLT', size: 36 }).el);
      for (const c of buildLiveFxControls(engine, { testIdPrefix: 'livefxwd' })) body.appendChild(c);
    } else if (id === 'xypad') {
      lazy('the XY Pad', () => import('./xy-pad'), (m) => {
        const pad = m.createXyPad(bus, xy, effectiveXy, { testIdPrefix: 'xypadwd' });
        // HOLD beside the pad rather than under it, and the hint left to the window:
        // a row of the area is too short for a square pad with a footer below it.
        pad.el.classList.add(styles.xyRoot!);
        pad.el.querySelector<HTMLElement>('[data-testid="xypadwd-surface"]')?.classList.add(styles.xySurface!);
        const hint = pad.el.querySelector<HTMLElement>('[data-testid="xypadwd-hint"]');
        if (hint) hint.hidden = true;
        body.append(pad.el);
        endPadGesture = () => pad.endGesture();
        titleExtras.set('xypad', pad.gear);
        cards.get('xypad')?.firstElementChild?.appendChild(pad.gear);
        fitPad(body);
      });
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
    card.setAttribute('aria-label', WIDGET_TITLES[id]);
    const title = document.createElement('div');
    title.className = styles.title!;
    title.textContent = WIDGET_TITLES[id];
    const body = content(id);
    const extra = titleExtras.get(id);
    if (extra) title.appendChild(extra);
    // In edit mode nothing in a card can be played by a stray touch (REQ-widget-edit-mode-moves-and-removes).
    body.inert = editing;
    card.append(title, body);
    cards.set(id, card);
    // The content outlives the card: a widget removed and added back is the same one.
    return {
      el: card,
      destroy: () => {
        if (id === 'xypad') endPadGesture();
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
      const size = WIDGET_SIZES[id];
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
    label: (id) => WIDGET_TITLES[id],
    testIdPrefix: 'widget',
    place: 'the widgets',
    onRender: applySpans,
    onEditing: (on) => {
      editing = on;
      if (on) endPadGesture(); // the content goes inert under the pointer
      for (const body of contents.values()) body.inert = on;
      editBtn.innerHTML = on ? UI_ICONS.check : UI_ICONS.edit;
      editBtn.classList.toggle('on', on);
      editBtn.setAttribute('aria-pressed', String(on));
      editBtn.title = on ? 'Done arranging' : 'Arrange widgets — move or remove them';
    },
  });
  onPress(editBtn, () => board.setEditing(!board.isEditing));
  onPress(addBtn, () => void (async () => {
    const m = await loadSurface('the widget list', () => import('./dock-picker'), () => addBtn.click());
    if (!m) return;
    m.openBoardPicker<WidgetId>({
      title: 'Add a widget',
      testIdPrefix: 'widget',
      board,
      defaults: WIDGET_DEFAULTS,
      place: 'the widgets',
      tabs: [{
        label: 'Widgets',
        groups: [{ rows: WIDGET_IDS.map((id) => ({ id, label: WIDGET_TITLES[id], icon: WIDGET_ICONS[id] })) }],
      }],
    });
  })());

  return { el, hidden: () => endPadGesture() };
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

/** The pad is square: as large as the card's body allows (`--xy-size`, xy-pad.md). */
function fitPad(body: HTMLElement): void {
  if (typeof ResizeObserver === 'undefined') return;
  let last = '';
  new ResizeObserver((entries) => {
    const box = entries[entries.length - 1]!.contentRect;
    if (box.width <= 0 || box.height <= 0) return;
    // HOLD takes ~60 px beside the pad.
    const side = `${Math.max(48, Math.floor(Math.min(box.width - 64, box.height)))}px`;
    if (side !== last) body.style.setProperty('--xy-size', (last = side));
  }).observe(body);
}
