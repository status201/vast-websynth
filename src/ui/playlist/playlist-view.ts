import {
  entryKey, newPlaylist, playlistColorVar, PLAYLIST_COLORS, REPEAT_MODES, TRANSITION_BARS, TRANSITION_KINDS,
  type Playlist, type PlaylistEntry, type RepeatMode, type SongRef, type TransitionKind,
} from '../../state/playlists';
import { MAX_PLAYLIST_ENTRIES, MAX_PLAYLIST_PASSES } from '../../state/limits';
import { Song, demoNames } from '../../state/song';
import { Dropdown } from '../components/dropdown';
import { SegmentedGroup } from '../components/segmented-group';
import { TileBoard } from '../components/tile-board';
import { confirmDialog, promptName } from '../components/dialog';
import { showToast } from '../components/toast';
import { loadSurface } from '../components/lazy-load-toast';
import { UI_ICONS, type IconName } from '../components/ui-icons';
import { attachWheelSteps } from '../wheel-steps';
import { onPress } from '../press'; // touch-press.md — REQ-every-playlist-control-presses-under-a-chord
import { songRefExists, type PlaylistRuntime } from './playlist-runtime';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/playlist.module.css';

/**
 * A playlist's content (playlist.md REQ-the-playlist-window,
 * REQ-a-playlist-shortcut-and-widget): built once for the window, which shows any
 * playlist, and once per widget, compact and fixed to one. Every copy reads the
 * one store and repaints from it (REQ-one-store-every-view).
 */
export interface PlaylistViewOptions {
  /** The widget's: one playlist, no picker, no arranging. */
  compact?: boolean;
  /** The playlist to show first (the widget's only one). */
  id: string | null;
  /** Namespaces every testid: `playlist` in the window, `playlistwd-<id>` in a widget. */
  testIdPrefix: string;
}

export interface PlaylistView {
  el: HTMLElement;
  /** Show playlist `id` (the window's doors; REQ-the-doors-onto-a-playlist). */
  select(id: string): void;
  shownId(): string | null;
}

const REPEAT_LABELS: Record<RepeatMode, string> = { off: 'Off', all: 'All', one: 'One' };
const TRANSITION_LABELS: Record<TransitionKind, string> = { cut: 'Cut', sweep: 'Sweep', fade: 'Fade' };
const TRANSITION_TITLES: Record<TransitionKind, string> = {
  cut: 'Change song on the bar line, nothing ramps',
  sweep: 'Move the tempo to the next song’s over the last bars',
  fade: 'Fade out over the last bars, and the next song back in',
};

export function buildPlaylistView(rt: PlaylistRuntime, opts: PlaylistViewOptions): PlaylistView {
  const { store, player, engine } = rt;
  const p = opts.testIdPrefix;
  const compact = opts.compact === true;
  let shown: string | null = opts.id ?? store.all()[0]?.id ?? null;
  const current = (): Playlist | undefined => (shown ? store.get(shown) : undefined);

  const el = document.createElement('div');
  el.className = `${styles.view!} ${compact ? styles.compact! : ''}`;
  el.dataset.testid = `${p}-view`;

  const button = (testId: string, label: string, icon?: IconName): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `${switchStyles.root!} ${styles.btn!}`;
    b.dataset.testid = `${p}-${testId}`;
    if (icon) {
      b.innerHTML = UI_ICONS[icon];
      b.setAttribute('aria-label', label);
      b.title = label;
    } else {
      b.textContent = label;
    }
    return b;
  };
  const row = (cls: string | undefined, ...kids: HTMLElement[]): HTMLElement => {
    const r = document.createElement('div');
    r.className = cls ?? styles.row!;
    r.append(...kids);
    return r;
  };

  // ---- the top row: which playlist, and naming it (window only) ----
  const picker = new Dropdown([], '', { filter: false });
  picker.el.dataset.testid = `${p}-pick`;
  const names = (): string[] => store.all().map((q) => q.name);
  /** The picker chooses by name, so two playlists never share one ("Set", "Set 2"). */
  const uniqueName = (name: string, except: string | null): string => {
    const taken = new Set(store.all().filter((q) => q.id !== except).map((q) => q.name));
    let n = 1;
    let out = name;
    while (taken.has(out)) out = `${name} ${++n}`;
    return out;
  };
  let pickerNames = '';
  picker.onChange((name) => {
    const q = store.all().find((x) => x.name === name);
    if (q) { shown = q.id; paint(true); }
  });
  const newBtn = button('new', 'New');
  newBtn.title = 'Start a new playlist';
  const renameBtn = button('rename', 'Rename');
  const deleteBtn = button('delete', 'Delete');
  const swatches = new SegmentedGroup<number>({
    options: [...Array(PLAYLIST_COLORS).keys()].map((c) => ({
      value: c,
      label: `Colour ${c + 1}`,
      testId: `${p}-color-${c}`,
      title: `Colour ${c + 1}`,
    })),
    className: styles.swatches!,
    onSelect: (c) => { if (shown) store.update(shown, (q) => ({ ...q, color: c })); },
  });
  [...Array(PLAYLIST_COLORS).keys()].forEach((c) => {
    const b = swatches.button(c);
    if (!b) return;
    b.textContent = '';
    b.setAttribute('aria-label', `Colour ${c + 1}`);
    b.classList.add(styles.swatch!);
    b.style.setProperty('--swatch', playlistColorVar(c));
  });

  const create = async (): Promise<void> => {
    const name = await promptName({ title: 'New playlist', message: 'Playlist name:', defaultValue: 'My set', confirmLabel: 'Create' });
    if (!name) return;
    const q = newPlaylist(uniqueName(name, null), store.all());
    if (!store.add(q)) {
      showToast({ message: 'There are as many playlists as this device keeps — delete one first.', testId: 'playlist-toast' });
      return;
    }
    shown = q.id;
    paint(true);
  };
  onPress(newBtn, () => void create());
  onPress(renameBtn, () => void (async () => {
    const q = current();
    if (!q) return;
    const name = await promptName({ title: 'Rename playlist', message: 'Playlist name:', defaultValue: q.name, confirmLabel: 'Rename' });
    if (name) store.update(q.id, (x) => ({ ...x, name: uniqueName(name, x.id) }));
  })());
  onPress(deleteBtn, () => void (async () => {
    const q = current();
    if (!q) return;
    const ok = await confirmDialog({
      title: `Delete “${q.name}”?`,
      message: 'The songs stay saved; only this list of them goes.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const at = store.all().findIndex((x) => x.id === q.id);
    store.remove(q.id);
    shown = store.all()[0]?.id ?? null;
    paint(true);
    showToast({
      message: `Deleted the playlist “${q.name}”`,
      actionLabel: 'Undo',
      testId: 'playlist-toast',
      onAction: () => { store.restore(q, at); shown = q.id; paint(true); },
    });
  })());

  // ---- the transport row ----
  const prevBtn = button('prev', 'Previous song', 'skipBack');
  const playBtn = button('play', 'Play', 'play');
  const nextBtn = button('next', 'Next song', 'skipForward');
  onPress(prevBtn, () => { if (shown) void player.prev(shown); });
  onPress(playBtn, () => { if (shown) void player.toggle(shown); });
  onPress(nextBtn, () => { if (shown) void player.next(shown); });
  const shuffleBtn = button('shuffle', 'Shuffle', 'shuffle');
  onPress(shuffleBtn, () => { if (shown) store.update(shown, (q) => ({ ...q, shuffle: !q.shuffle })); });
  const repeat = new SegmentedGroup<RepeatMode>({
    options: REPEAT_MODES.map((m) => ({ value: m, label: REPEAT_LABELS[m], testId: `${p}-repeat-${m}`, title: `Repeat: ${REPEAT_LABELS[m]}` })),
    className: styles.segment!,
    onSelect: (m) => { if (shown) store.update(shown, (q) => ({ ...q, repeat: m })); },
  });
  const repeatIcon = document.createElement('span');
  repeatIcon.className = styles.legend!;
  repeatIcon.innerHTML = UI_ICONS.repeat;
  repeatIcon.title = 'Repeat';

  // ---- the transition row (window only) ----
  const transition = new SegmentedGroup<TransitionKind>({
    options: TRANSITION_KINDS.map((k) => ({ value: k, label: TRANSITION_LABELS[k], testId: `${p}-transition-${k}`, title: TRANSITION_TITLES[k] })),
    className: styles.segment!,
    onSelect: (kind) => { if (shown) store.update(shown, (q) => ({ ...q, transition: { ...q.transition, kind } })); },
  });
  const bars = new SegmentedGroup<number>({
    options: TRANSITION_BARS.map((b) => ({ value: b, label: String(b), testId: `${p}-bars-${b}`, title: `${b} bar${b > 1 ? 's' : ''}` })),
    className: styles.segment!,
    onSelect: (b) => { if (shown) store.update(shown, (q) => ({ ...q, transition: { ...q.transition, bars: b } })); },
  });
  const barsLabel = document.createElement('span');
  barsLabel.className = styles.label!;
  barsLabel.textContent = 'bars';

  // ---- now playing (widget) ----
  const nowPlaying = document.createElement('div');
  nowPlaying.className = styles.now!;
  nowPlaying.dataset.testid = `${p}-now`;

  // ---- the list ----
  const list = document.createElement('div');
  list.className = styles.list!;
  list.dataset.testid = `${p}-list`;
  const empty = document.createElement('div');
  empty.className = styles.empty!;
  empty.dataset.testid = `${p}-empty`;

  interface Row { row: HTMLElement; number: HTMLElement; passes: HTMLElement; left: HTMLElement; name: HTMLButtonElement }
  const rows = new Map<string, Row>();
  const setPasses = (key: string, n: number): void => {
    if (!shown) return;
    const clamped = Math.max(1, Math.min(MAX_PLAYLIST_PASSES, n));
    store.update(shown, (q) => ({
      ...q,
      entries: q.entries.map((e) => (entryKey(e.ref) === key ? { ...e, passes: clamped } : e)),
    }));
  };
  const entryFor = (key: string): PlaylistEntry | undefined => current()?.entries.find((e) => entryKey(e.ref) === key);

  const buildRow = (key: string): { el: HTMLElement; focus: HTMLElement; destroy(): void } => {
    const entry = entryFor(key);
    const r = document.createElement('div');
    r.className = styles.entry!;
    r.dataset.testid = `${p}-row-${key}`;
    // Its place in the list, which is the MIDI program that selects it (midi-program-change.md).
    const number = document.createElement('span');
    number.className = styles.number!;
    number.dataset.testid = `${p}-number-${key}`;
    r.appendChild(number);
    const name = document.createElement('button');
    name.type = 'button';
    name.className = styles.name!;
    name.textContent = entry?.ref.name ?? key;
    onPress(name, () => {
      if (board?.isEditing || !shown) return;
      void player.playEntry(shown, key);
    });
    r.appendChild(name);
    if (entry?.ref.kind === 'demo') {
      const tag = document.createElement('span');
      tag.className = styles.tag!;
      tag.textContent = 'demo';
      r.appendChild(tag);
    }
    const left = document.createElement('span');
    left.className = styles.left!;
    left.dataset.testid = `${p}-left-${key}`;
    r.appendChild(left);
    const passes = document.createElement('span');
    passes.className = styles.passes!;
    passes.dataset.testid = `${p}-passes-${key}`;
    if (!compact) {
      const dec = button(`passes-${key}-dec`, 'One pass fewer', 'minus');
      const inc = button(`passes-${key}-inc`, 'One pass more', 'plus');
      dec.classList.add(styles.step!);
      inc.classList.add(styles.step!);
      onPress(dec, () => setPasses(key, (entryFor(key)?.passes ?? 1) - 1));
      onPress(inc, () => setPasses(key, (entryFor(key)?.passes ?? 1) + 1));
      // wheel-steps.md: aimed at, then by distance.
      attachWheelSteps(passes, (dir) => setPasses(key, (entryFor(key)?.passes ?? 1) + dir));
      passes.title = 'How many times it plays before the next song — scroll or press − / +';
      r.append(dec, passes, inc);
    } else {
      r.appendChild(passes);
    }
    const built: Row = { row: r, number, passes, left, name };
    rows.set(key, built);
    // The board writes the store, and so repaints, before it builds a row it was just given.
    paintRow(key, built);
    return { el: r, focus: name, destroy: () => { rows.delete(key); } };
  };

  /** The list: a tile board in the window (REQ-the-list-is-a-tile-board), plain rows in a widget. */
  let board: TileBoard<string> | null = null;
  let boardFor: string | null = null;
  const editBtn = button('edit', 'Arrange the list — move or remove songs', 'edit');
  editBtn.setAttribute('aria-pressed', 'false');
  onPress(editBtn, () => board?.setEditing(!board.isEditing));
  const keysOf = (q: Playlist | undefined): string[] => q?.entries.map((e) => entryKey(e.ref)) ?? [];

  const rebuildList = (): void => {
    board?.destroy();
    board = null;
    for (const { row: r } of rows.values()) r.remove();
    rows.clear();
    list.replaceChildren();
    boardFor = shown;
    const q = current();
    if (!q) return;
    if (compact) {
      for (const key of keysOf(q)) list.appendChild(buildRow(key).el);
      return;
    }
    // This board's playlist, never whichever is shown when a late Undo lands, and
    // what it removed, so that Undo brings an entry back whole (REQ-the-list-is-a-tile-board).
    const listId = q.id;
    const removed = new Map<string, PlaylistEntry>();
    board = new TileBoard<string>({
      container: list,
      axis: 'y',
      initial: keysOf(q),
      write: (ids, restored) => {
        store.update(listId, (x) => {
          const byKey = new Map(x.entries.map((e) => [entryKey(e.ref), e] as const));
          const keep = new Set(ids);
          for (const [k, e] of byKey) if (!keep.has(k)) removed.set(k, e);
          const back = (k: string): PlaylistEntry | undefined => (k === restored ? removed.get(k) : undefined);
          return { ...x, entries: ids.map((k) => byKey.get(k) ?? back(k) ?? refEntry(k)).filter((e): e is PlaylistEntry => !!e) };
        });
      },
      build: buildRow,
      label: (key) => `“${entryFor(key)?.ref.name ?? key}”`,
      testIdPrefix: p,
      place: 'the playlist',
      max: MAX_PLAYLIST_ENTRIES,
      onEditing: (on) => {
        editBtn.innerHTML = on ? UI_ICONS.check : UI_ICONS.edit;
        editBtn.classList.toggle('on', on);
        editBtn.setAttribute('aria-pressed', String(on));
      },
    });
  };

  // ---- the footer (window only) ----
  const addBtn = button('add', 'Add songs');
  addBtn.title = 'Add saved songs and demos to this playlist';
  onPress(addBtn, () => void (async () => {
    const m = await loadSurface('the song list', () => import('../components/dock-picker'), () => addBtn.click());
    if (!m || !board) return;
    const own = Song.list().filter((n) => Song.hasSlot(n));
    const rowOf = (ref: SongRef) => ({ id: entryKey(ref), label: ref.name, icon: 'note' as const });
    m.openBoardPicker<string>({
      title: 'Add songs',
      testIdPrefix: `${p}-add`,
      board,
      place: 'the playlist',
      tabs: [{
        label: 'Songs',
        groups: [
          { heading: 'Your songs', rows: own.map((name) => rowOf({ kind: 'slot', name })) },
          { heading: 'Demos', rows: demoNames().map((name) => rowOf({ kind: 'demo', name })) },
        ],
      }],
    });
  })());
  const clearBtn = button('clear', 'Clear');
  clearBtn.title = 'Remove every song from this playlist';
  onPress(clearBtn, () => void (async () => {
    const q = current();
    if (!q || q.entries.length === 0) return;
    const ok = await confirmDialog({
      title: `Clear “${q.name}”?`,
      message: 'Every song leaves the list. The songs themselves stay saved.',
      confirmLabel: 'Clear',
      danger: true,
    });
    if (!ok) return;
    const before = q.entries;
    store.update(q.id, (x) => ({ ...x, entries: [] }));
    showToast({
      message: `Cleared “${q.name}”`,
      actionLabel: 'Undo',
      testId: 'playlist-toast',
      onAction: () => store.update(q.id, (x) => ({ ...x, entries: before })),
    });
  })());
  const startBtn = button('start', 'New playlist');
  onPress(startBtn, () => void create());

  // ---- layout ----
  const top = row(undefined, picker.el, newBtn, renameBtn, deleteBtn);
  const colours = row(undefined, swatches.el);
  const transport = row(styles.transport, prevBtn, playBtn, nextBtn, shuffleBtn, repeatIcon, repeat.el);
  const trans = row(undefined, transition.el, bars.el, barsLabel);
  const footer = row(styles.footer, addBtn, editBtn, clearBtn);
  if (compact) {
    transport.replaceChildren(prevBtn, playBtn, nextBtn);
    el.append(nowPlaying, transport, list, empty);
  } else {
    el.append(top, colours, transport, trans, list, empty, footer);
  }

  // ---- paint: every view from the store and the player (REQ-one-store-every-view) ----
  const paint = (structure = false): void => {
    const q = current();
    if (!q && !compact && store.all().length > 0) { shown = store.all()[0]!.id; return paint(true); }
    if (structure || boardFor !== shown) rebuildList();
    else if (board && q && board.ids.join('\n') !== keysOf(q).join('\n')) board.replace(keysOf(q));
    else if (compact && q && [...rows.keys()].join('\n') !== keysOf(q).join('\n')) rebuildList();

    const all = names();
    if (all.join('\n') !== pickerNames) {
      pickerNames = all.join('\n');
      picker.setOptions(all);
    }
    if (q && picker.value !== q.name) picker.setValue(q.name);
    const has = q !== undefined;
    for (const b of [renameBtn, deleteBtn, prevBtn, playBtn, nextBtn, shuffleBtn, addBtn, clearBtn, editBtn]) b.disabled = !has;
    picker.el.hidden = !has;
    swatches.el.hidden = !has;
    el.style.setProperty('--playlist-color', playlistColorVar(q?.color ?? 0));
    if (q) {
      swatches.set(q.color);
      repeat.set(q.repeat);
      transition.set(q.transition.kind);
      bars.set(q.transition.bars);
      bars.el.hidden = barsLabel.hidden = q.transition.kind === 'cut';
      shuffleBtn.classList.toggle('on', q.shuffle);
      shuffleBtn.setAttribute('aria-pressed', String(q.shuffle));
    }
    empty.hidden = has && q.entries.length > 0;
    empty.replaceChildren();
    if (!has) {
      empty.append(compact ? 'This playlist was deleted.' : 'No playlists yet.');
      if (!compact) empty.appendChild(startBtn);
    } else if (q.entries.length === 0) {
      empty.append(compact ? 'No songs yet — add them in the Playlist window.' : 'No songs yet — press Add songs.');
    }

    const engaged = q !== undefined && player.engagedId() === q.id;
    const playing = engaged && engine.clock.playing;
    playBtn.innerHTML = playing ? UI_ICONS.stop : UI_ICONS.play;
    playBtn.classList.toggle('on', playing);
    playBtn.setAttribute('aria-label', playing ? 'Stop' : 'Play');
    playBtn.title = playing ? 'Stop' : 'Play';
    for (const [key, r] of rows) paintRow(key, r);
    paintLeft();
  };

  const paintRow = (key: string, r: Row): void => {
    const q = current();
    const at = keysOf(q).indexOf(key);
    const entry = q?.entries[at];
    const engaged = q !== undefined && player.engagedId() === q.id;
    const on = engaged && key === player.playingKey();
    const isNext = engaged && key === player.nextKey() && !on;
    const place = at < 0 ? '' : String(at + 1);
    if (r.number.textContent !== place) r.number.textContent = place;
    r.row.classList.toggle(styles.playing!, on);
    r.row.classList.toggle(styles.next!, isNext);
    // The row's role for assistive tech, and a stable hook for tests (testids.md).
    if (on) r.row.setAttribute('aria-current', 'true'); else r.row.removeAttribute('aria-current');
    r.row.dataset.state = on ? 'playing' : isNext ? 'next' : '';
    const dead = entry ? !songRefExists(entry.ref) : true;
    r.row.classList.toggle(styles.dead!, dead);
    r.name.title = dead ? `“${entry?.ref.name ?? key}” is no longer there — it is skipped` : 'Play this song';
    const passes = `× ${entry?.passes ?? 1}`;
    if (r.passes.textContent !== passes) r.passes.textContent = passes;
  };

  /**
   * The passes-left count alone — what changes on a bar line. A full paint reads
   * every slot row's storage (`songRefExists`); this reads nothing, so the per-bar
   * repaint stays cheap however long the list.
   */
  const paintLeft = (): void => {
    const p = current();
    const engaged = p !== undefined && player.engagedId() === p.id;
    const playingKey = engaged ? player.playingKey() : null;
    const left = engaged ? player.passesLeft() : null;
    for (const [key, r] of rows) {
      const l = key === playingKey && left !== null ? `${left} left` : '';
      if (r.left.textContent !== l) r.left.textContent = l;
    }
    const name = playingKey ? entryFor(playingKey)?.ref.name ?? '' : '';
    const now = name ? `${name}${left !== null ? ` · ${left} left` : ''}` : (p ? p.name : '');
    if (nowPlaying.textContent !== now) nowPlaying.textContent = now;
  };

  store.onChange(() => paint());
  player.onChange(() => paint());
  player.onBar(paintLeft);
  engine.clock.onStart(() => paint());
  engine.clock.onStop(() => paint());
  paint(true);

  return {
    el,
    select(id) {
      if (shown === id) return;
      shown = id;
      paint(true);
    },
    shownId: () => shown,
  };
}

/** A key the Add dialog hands the board back as an entry with one pass. */
function refEntry(key: string): PlaylistEntry | undefined {
  const at = key.indexOf(':');
  const kind = key.slice(0, at);
  const name = key.slice(at + 1);
  if ((kind !== 'slot' && kind !== 'demo') || !name) return undefined;
  return { ref: { kind, name }, passes: 1 };
}
