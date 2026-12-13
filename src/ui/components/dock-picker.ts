import type { TileBoard } from './tile-board';
import { Modal } from './modal';
import { SegmentedGroup } from './segmented-group';
import { confirmDialog } from './dialog';
import { UI_ICONS, type IconName } from './ui-icons';
import { onPress } from '../press'; // touch-press.md
import { DOCK_FIXED, playlistShortcut, songShortcut, soundShortcut, type DockId } from '../../state/dock';
import { Song, demoNames } from '../../state/song';
import { Presets } from '../../state/preset';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/dock-picker.module.css';

/**
 * The "Add" dialog a board's + opens — the dock's shortcuts and the widget area's
 * widgets (shortcut-dock.md REQ-the-add-dialog-lists-the-catalogue, widget-area.md
 * REQ-the-widget-header-holds-add-and-edit). Loaded on the first +, never at boot.
 *
 * A row already on the board is checked and disabled; any other row adds itself
 * and checks, and the dialog stays open so several can be added in one visit. A
 * removed default is just an unchecked row — that is how it comes back.
 */
export interface PickerRow { id: string; label: string; icon: IconName }
export interface PickerGroup { heading?: string; rows: PickerRow[] }
export interface PickerTab { label: string; groups: PickerGroup[] }

export interface BoardPickerOptions<Id extends string> {
  title: string;
  /** testid prefix: `${p}-picker`, `${p}-pick-<id>`, `${p}-tab-<n>`, `${p}-reset`. */
  testIdPrefix: string;
  tabs: PickerTab[];
  board: TileBoard<Id>;
  /** What Reset puts back; without it the dialog has no Reset (a playlist's Add songs). */
  defaults?: readonly Id[];
  /** What Reset puts back, in words: "the dock", "the widgets". */
  place: string;
}

export function openBoardPicker<Id extends string>(opts: BoardPickerOptions<Id>): void {
  const { board, testIdPrefix: p } = opts;
  const modal = new Modal({ title: opts.title, closeButton: true, closeTestId: `${p}-picker-close` });
  modal.body.dataset.testid = `${p}-picker`;

  const rowButtons = new Map<string, HTMLButtonElement>();
  const full = document.createElement('p');
  full.className = styles.empty!;
  full.textContent = `${opts.place[0]!.toUpperCase()}${opts.place.slice(1)} is full — remove something first.`;
  const sync = (): void => {
    full.hidden = !board.isFull;
    for (const [id, b] of rowButtons) {
      const on = board.has(id as Id);
      b.disabled = on || board.isFull;
      b.classList.toggle(styles.added!, on);
      b.setAttribute('aria-pressed', String(on));
    }
  };

  const list = document.createElement('div');
  list.className = styles.list!;

  const showTab = (n: number): void => {
    list.replaceChildren();
    rowButtons.clear();
    for (const g of opts.tabs[n]?.groups ?? []) {
      if (g.rows.length === 0) continue;
      if (g.heading) {
        const h = document.createElement('div');
        h.className = styles.heading!;
        h.textContent = g.heading;
        list.appendChild(h);
      }
      for (const r of g.rows) list.appendChild(row(r));
    }
    if (rowButtons.size === 0) {
      const empty = document.createElement('p');
      empty.className = styles.empty!;
      empty.textContent = 'Nothing to add here yet.';
      list.appendChild(empty);
    }
    sync();
    list.scrollTop = 0;
  };

  const row = (r: PickerRow): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = styles.row!;
    b.dataset.testid = `${p}-pick-${r.id}`;
    const icon = document.createElement('span');
    icon.className = styles.icon!;
    icon.innerHTML = UI_ICONS[r.icon];
    const label = document.createElement('span');
    label.className = styles.label!;
    label.textContent = r.label;
    const mark = document.createElement('span');
    mark.className = styles.mark!;
    mark.innerHTML = UI_ICONS.check;
    b.append(icon, label, mark);
    b.title = `Add ${r.label}`;
    onPress(b, () => { board.add(r.id as Id); sync(); });
    rowButtons.set(r.id, b);
    return b;
  };

  if (opts.tabs.length > 1) {
    const tabs = new SegmentedGroup<number>({
      options: opts.tabs.map((t, i) => ({ value: i, label: t.label, testId: `${p}-tab-${i}` })),
      value: 0,
      tablist: true,
      className: styles.tabs!,
      onSelect: (n) => showTab(n),
    });
    modal.body.appendChild(tabs.el);
  }
  modal.body.appendChild(list);
  modal.body.appendChild(full);

  const actions = document.createElement('div');
  actions.className = styles.actions!;
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = switchStyles.root!;
  reset.dataset.testid = `${p}-reset`;
  reset.textContent = 'Reset';
  reset.title = `Put back the defaults of ${opts.place}`;
  const defaults = opts.defaults;
  onPress(reset, () => void (async () => {
    if (!defaults) return;
    const ok = await confirmDialog({
      title: `Reset ${opts.place}?`,
      message: `This replaces ${opts.place} with the defaults.`,
      confirmLabel: 'Reset',
      danger: true,
    });
    if (!ok) return;
    board.replace(defaults);
    sync();
  })());
  const done = document.createElement('button');
  done.type = 'button';
  done.className = switchStyles.root!;
  done.dataset.testid = `${p}-picker-done`;
  done.textContent = 'Done';
  onPress(done, () => modal.close());
  if (defaults) actions.append(reset);
  actions.append(done);
  modal.body.appendChild(actions);

  showTab(0);
  modal.open();
}

/** The dock's catalogue as the dialog's three tabs (shortcut-dock.md REQ-the-add-dialog-lists-the-catalogue). */
export function openDockPicker(o: {
  board: TileBoard<DockId>;
  defaults: readonly DockId[];
  label(id: DockId): string;
  icon(id: DockId): IconName;
  /** The stored playlists' ids, in order (playlist.md REQ-a-playlist-shortcut-and-widget). */
  playlists: readonly string[];
}): void {
  const rowOf = (id: DockId): PickerRow => ({ id, label: o.label(id), icon: o.icon(id) });
  const fixed = (prefix: string): PickerRow[] =>
    DOCK_FIXED.filter((id) => id.startsWith(prefix)).map(rowOf);

  // Song.list() also carries the demos; a stored slot is what makes a song yours.
  const ownSongs = Song.list().filter((n) => Song.hasSlot(n));
  const own = new Set(ownSongs);
  const demos = demoNames().filter((n) => !own.has(n));
  const sounds = Presets.list();

  openBoardPicker<DockId>({
    title: 'Add a shortcut',
    testIdPrefix: 'dock',
    board: o.board,
    defaults: o.defaults,
    place: 'the dock',
    tabs: [
      {
        label: 'Controls',
        groups: [
          { heading: 'Windows', rows: fixed('win:') },
          { heading: 'Actions', rows: fixed('act:') },
          { heading: 'Mutes', rows: fixed('mute:') },
        ],
      },
      {
        label: 'Songs',
        groups: [
          { heading: 'Your songs', rows: ownSongs.map((n) => rowOf(songShortcut(n))) },
          { heading: 'Demos', rows: demos.map((n) => rowOf(songShortcut(n))) },
        ],
      },
      {
        label: 'Sounds',
        groups: [
          { heading: 'Your sounds', rows: sounds.filter((n) => !Presets.isFactory(n)).map((n) => rowOf(soundShortcut(n))) },
          { heading: 'Factory', rows: sounds.filter((n) => Presets.isFactory(n)).map((n) => rowOf(soundShortcut(n))) },
        ],
      },
      {
        label: 'Playlists',
        groups: [{ rows: o.playlists.map((id) => rowOf(playlistShortcut(id))) }],
      },
    ],
  });
}
