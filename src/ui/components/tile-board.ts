import { attachChipReorder } from './chip-reorder';
import { showToast } from './toast';
import { UI_ICONS } from './ui-icons';
import { onPress } from '../press'; // touch-press.md
import styles from '../styles/tile-board.module.css';

/**
 * An ordered, player-arranged set of tiles with an edit mode — what the shortcut
 * dock and the widget area share (shortcut-dock.md REQ-edit-mode-moves-and-removes,
 * REQ-a-removal-can-be-undone; widget-area.md REQ-widget-edit-mode-moves-and-removes).
 *
 * The board owns the order, the edit mode and its affordances (dashed outline, ✕,
 * drag, the keys), and the Undo toast. The owner owns what a tile *is*: `build`
 * makes one, and the board keeps it across renders — a reorder moves the same
 * element, so a widget's live state survives it — and calls `destroy` only when
 * the tile leaves the board.
 */
export interface BoardTile {
  /** The tile; it becomes the drag handle in edit mode. */
  el: HTMLElement;
  /** What takes keyboard focus (a tile's button). Defaults to `el`. */
  focus?: HTMLElement;
  destroy?(): void;
}

export interface TileBoardOptions<Id extends string> {
  /** The tiles' parent. */
  container: HTMLElement;
  /** `y` for a grid filled column by column, `x` for one filled row by row. */
  axis: 'x' | 'y';
  initial: readonly Id[];
  /**
   * Persist an order — called after every change, never during a drag. `restored`
   * is the tile a removal's Undo put back (shortcut-dock.md REQ-a-removal-can-be-undone).
   */
  write(ids: readonly Id[], restored?: Id): void;
  build(id: Id): BoardTile;
  /** The tile's name, for the ✕'s label and the toast. */
  label(id: Id): string;
  /** testid prefix: the ✕ is `${prefix}-remove-<id>`, the toast `${prefix}-toast`. */
  testIdPrefix: string;
  /** Where the toast says the tile was removed from: "the dock". */
  place: string;
  /** After every render — the owner repaints state that depends on which tiles exist. */
  onRender?(): void;
  /** Edit mode turned on or off. */
  onEditing?(on: boolean): void;
  /** The most tiles the board holds; `add` refuses past it. */
  max?: number;
}

/** One of a board's own buttons (+, edit): the shared look, and the board's `className` for its size. */
export function boardButton(testId: string, svg: string, label: string, className: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${styles.toolBtn!} ${className}`;
  b.dataset.testid = testId;
  b.innerHTML = svg;
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

export class TileBoard<Id extends string> {
  private order: Id[];
  private readonly tiles = new Map<Id, BoardTile>();
  private editing = false;
  private detachReorder: (() => void) | null = null;
  /** Taken down: an Undo still writes, but builds nothing (REQ-a-board-taken-down-leaves-nothing-behind). */
  private destroyed = false;

  constructor(private readonly opts: TileBoardOptions<Id>) {
    this.order = [...opts.initial];
    opts.container.classList.add(opts.axis === 'y' ? styles.axisY! : styles.axisX!);
    this.render();
  }

  get ids(): readonly Id[] { return this.order; }
  get isEditing(): boolean { return this.editing; }
  has(id: Id): boolean { return this.order.includes(id); }
  tile(id: Id): BoardTile | undefined { return this.tiles.get(id); }

  setEditing(on: boolean): void {
    if (on === this.editing || this.destroyed) return;
    this.editing = on;
    this.opts.container.classList.toggle(styles.editing!, on);
    for (const [id, t] of this.tiles) this.decorate(id, t);
    this.wireReorder();
    this.opts.onEditing?.(on);
  }

  get isFull(): boolean {
    return this.opts.max !== undefined && this.order.length >= this.opts.max;
  }

  /** Append `id`; false when it is already there or the board is full. */
  add(id: Id): boolean {
    if (this.has(id) || this.isFull) return false;
    this.commit([...this.order, id]);
    return true;
  }

  /** Replace the whole order (the Add dialog's Reset). */
  replace(ids: readonly Id[]): void {
    this.commit([...ids]);
  }

  remove(id: Id): void {
    const at = this.order.indexOf(id);
    if (at < 0) return;
    const label = this.opts.label(id);
    this.commit(this.order.filter((x) => x !== id));
    showToast({
      message: `Removed ${label} from ${this.opts.place}`,
      actionLabel: 'Undo',
      testId: `${this.opts.testIdPrefix}-toast`,
      onAction: () => {
        if (this.has(id)) return;
        // Filled in the meantime: putting it back would show a tile the stored
        // layout drops (shortcut-dock.md REQ-a-removal-can-be-undone).
        if (this.isFull) {
          showToast({ message: `${this.opts.place.charAt(0).toUpperCase()}${this.opts.place.slice(1)} is full — remove something first.`, testId: `${this.opts.testIdPrefix}-toast` });
          return;
        }
        const next = [...this.order];
        next.splice(Math.min(at, next.length), 0, id);
        this.commit(next, id);
      },
    });
  }

  /** Move `id` by `delta` places, clamped to the ends. */
  move(id: Id, delta: number): void {
    const from = this.order.indexOf(id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(this.order.length - 1, from + delta));
    if (to === from) return;
    const next = [...this.order];
    next.splice(from, 1);
    next.splice(to, 0, id);
    this.commit(next);
    (this.tiles.get(id)?.focus ?? this.tiles.get(id)?.el)?.focus();
  }

  /** Take the board down (shortcut-dock.md REQ-a-board-taken-down-leaves-nothing-behind). */
  destroy(): void {
    this.setEditing(false);
    this.destroyed = true;
    for (const t of this.tiles.values()) t.destroy?.();
    this.tiles.clear();
  }

  private commit(next: Id[], restored?: Id): void {
    this.order = next;
    this.opts.write(next, restored);
    if (!this.destroyed) this.render();
  }

  /** Reuse every tile still on the board, build the new, destroy the gone. */
  private render(): void {
    const keep = new Set(this.order);
    for (const [id, t] of this.tiles) {
      if (keep.has(id)) continue;
      t.destroy?.();
      t.el.remove();
      this.tiles.delete(id);
    }
    const els: HTMLElement[] = [];
    for (const id of this.order) {
      let t = this.tiles.get(id);
      if (!t) {
        t = this.opts.build(id);
        this.tiles.set(id, t);
        this.decorate(id, t);
      }
      els.push(t.el);
    }
    // Append in order: an element already in the container moves, it is not rebuilt.
    for (const el of els) this.opts.container.appendChild(el);
    this.wireReorder();
    this.opts.onRender?.();
  }

  /** The edit-mode affordances on one tile: its ✕ and its keys. */
  private decorate(id: Id, t: BoardTile): void {
    t.el.classList.add(styles.tile!);
    let x = t.el.querySelector<HTMLButtonElement>(`:scope > .${styles.remove!}`);
    if (this.editing && !x) {
      x = document.createElement('button');
      x.type = 'button';
      x.className = styles.remove!;
      x.innerHTML = UI_ICONS.close;
      x.dataset.testid = `${this.opts.testIdPrefix}-remove-${id}`;
      x.setAttribute('aria-label', `Remove ${this.opts.label(id)}`);
      x.title = `Remove ${this.opts.label(id)}`;
      // Never the start of a drag: the board's reorder listens on the tile.
      x.addEventListener('pointerdown', (e) => e.stopPropagation());
      onPress(x, () => this.remove(id));
      t.el.appendChild(x);
    } else if (!this.editing && x) {
      x.remove();
    }
    const focus = t.focus ?? t.el;
    if (focus.dataset.boardKeys !== 'on') {
      focus.dataset.boardKeys = 'on';
      focus.addEventListener('keydown', (e) => this.onKey(id, e));
    }
  }

  /** A focused tile consumes only the keys it handles, and only in edit mode. */
  private onKey(id: Id, e: KeyboardEvent): void {
    if (!this.editing) return;
    let handled = true;
    if (e.key === 'Delete' || e.key === 'Backspace') this.remove(id);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') this.move(id, -1);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') this.move(id, 1);
    else handled = false;
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
  }

  private wireReorder(): void {
    this.detachReorder?.();
    this.detachReorder = null;
    if (!this.editing) return;
    const ids = [...this.order];
    this.detachReorder = attachChipReorder({
      container: this.opts.container,
      chips: ids.map((id) => this.tiles.get(id)!.el),
      axis: this.opts.axis,
      onReorder: (from, to) => {
        const next = [...ids];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        this.commit(next);
      },
    });
  }
}
