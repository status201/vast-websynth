import styles from '../styles/keyboard.module.css';
import { type KeyState, keyRole } from '../key-roles';
import type { NoteSource, ParamBus } from '../../state/params';
import { type KeyboardRange, WHITES_PER_OCTAVE } from '../keyboard-range';

/** One note source per finger or mouse (input-control.md REQ-all-input-goes-through-the-bus). */
const pointerSource = (pointerId: number): string => `pointer:${pointerId}`;

const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11];          // C D E F G A B
const BLACK_OFFSETS: Array<{ semi: number; whiteIdx: number }> = [
  { semi: 1, whiteIdx: 0 }, // C#
  { semi: 3, whiteIdx: 1 }, // D#
  { semi: 6, whiteIdx: 3 }, // F#
  { semi: 8, whiteIdx: 4 }, // G#
  { semi: 10, whiteIdx: 5 }, // A#
];

/** The drawn range defaults to C3–B5 (3 octaves from octave 3). */
export interface KeyboardOptions extends Partial<KeyboardRange> {
  bus: ParamBus;
}

/** A key currently carrying one of the lit classes, remembered as the ELEMENT it
 *  was resolved to (input-control.md REQ-a-lit-key-is-remembered-as-an-element), or
 *  none while the drawn board has no key for the note — `count` because two of the
 *  four sequencer tracks can sound the same note with different gates. */
interface LitKey {
  el: HTMLElement | undefined;
  count: number;
}

export class Keyboard {
  readonly el: HTMLElement;
  private readonly keys: Map<number, HTMLElement> = new Map(); // midi → element
  /** pointerId → the element's own note and the (transposed) note it sounded.
   *  Both, because OCT may move between press and release (REQ-a-note-off-names-the-pressed-note). */
  private readonly activeByPointer: Map<number, { key: number; sounding: number }> = new Map();
  private readonly litActive: Map<number, LitKey> = new Map();
  private readonly litSeq: Map<number, LitKey> = new Map();
  private readonly bus: ParamBus;
  private _transpose = 0;
  private labelKeys: HTMLElement[] = [];
  private range: KeyboardRange;
  /** The last `setKeyRoles` state, re-applied when a rebuild replaces the keys
   *  (keyboard-range.md REQ-a-rebuild-strands-nothing). */
  private roles: KeyState | null = null;

  constructor(opts: KeyboardOptions) {
    this.bus = opts.bus;
    this.range = { startOctave: opts.startOctave ?? 3, octaves: opts.octaves ?? 3 };

    this.el = document.createElement('div');
    this.el.className = styles.root!;
    this.build();

    this.el.addEventListener('pointerdown', this.onPointerDown);
    this.el.addEventListener('pointermove', this.onPointerMove);
    this.el.addEventListener('pointerup', this.onPointerUp);
    this.el.addEventListener('pointercancel', this.onPointerUp);
    this.el.addEventListener('pointerleave', this.onPointerUp);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());

    // Moving OCT re-points the note→element mapping under everything currently
    // lit or held. A pressed key stays: its light remembers the element and its hold
    // the note it sounded (REQ-a-lit-key-is-remembered-as-an-element/REQ-a-note-off-names-the-pressed-note), so every
    // pending release still lands on what it took. The sequencer's lights move with
    // their notes (REQ-a-sequenced-light-follows-its-note), and so do the labels.
    opts.bus.subscribe('keyboard.transpose', (v) => {
      this._transpose = Math.round(v);
      this.relight(this.litSeq, 'seq');
      this.updateLabels();
    });
  }

  /**
   * Redraw the keys for another octave range — the width-driven range of
   * keyboard-range.md. A no-op when the range is unchanged
   * (REQ-a-resize-rebuilds-only-on-a-change), and it strands nothing
   * (REQ-a-rebuild-strands-nothing): pointer holds are released while their
   * element still exists, lit keys move onto the element that now sounds their
   * note, and roles + labels are re-applied.
   */
  setRange(range: KeyboardRange): void {
    if (range.startOctave === this.range.startOctave && range.octaves === this.range.octaves) return;
    this.bus.noteBatch(() => { for (const id of [...this.activeByPointer.keys()]) this.releasePointer(id); });
    this.range = { ...range };
    this.build();
    this.relight(this.litActive, 'active');
    this.relight(this.litSeq, 'seq');
    if (this.roles) this.setKeyRoles(this.roles);
    this.updateLabels();
  }

  /** (Re)create every key for `this.range`, replacing whatever was drawn. */
  private build(): void {
    const { startOctave: startOct, octaves } = this.range;
    this.el.replaceChildren();
    this.keys.clear();
    this.labelKeys = [];

    const totalWhites = octaves * WHITES_PER_OCTAVE;

    // White keys
    for (let i = 0; i < totalWhites; i++) {
      const oct = startOct + Math.floor(i / WHITES_PER_OCTAVE);
      const wIdxInOct = i % WHITES_PER_OCTAVE;
      const midi = (oct + 1) * 12 + (WHITE_OFFSETS[wIdxInOct] ?? 0);
      const key = document.createElement('div');
      key.className = `${styles.key!} ${styles.white!}`;
      key.dataset.note = String(midi);
      if (wIdxInOct === 0) {
        key.textContent = `C${oct}`;
        this.labelKeys.push(key);
      }
      this.keys.set(midi, key);
      this.el.appendChild(key);
    }

    // Black keys (absolutely positioned via JS so they align across responsive widths)
    const blackOverlay = document.createElement('div');
    blackOverlay.className = styles.blackRow!;
    this.el.appendChild(blackOverlay);

    for (let o = 0; o < octaves; o++) {
      for (const { semi, whiteIdx } of BLACK_OFFSETS) {
        const oct = startOct + o;
        const midi = (oct + 1) * 12 + semi;
        const key = document.createElement('div');
        key.className = `${styles.key!} ${styles.black!}`;
        key.dataset.note = String(midi);
        key.style.pointerEvents = 'auto';
        // Position: place over the right edge of white key at column (o*7 + whiteIdx)
        const col = o * WHITES_PER_OCTAVE + whiteIdx;
        const widthPct = 100 / totalWhites;
        key.style.left = `calc(${(col + 1) * widthPct}% - ${(widthPct * 0.6) / 2}%)`;
        key.style.width = `${widthPct * 0.6}%`;
        this.keys.set(midi, key);
        blackOverlay.appendChild(key);
      }
    }
  }

  private tr(note: number): number {
    return note + this._transpose * 12;
  }

  /**
   * The key that *sounds* `note` — the one resolver behind both highlight APIs
   * (input-control.md REQ-a-lit-key-is-remembered-as-an-element). An element sounds `note + transpose * 12`, so the
   * inverse is the lookup. Callers must resolve **once**, when lighting up, and
   * remember the element: OCT is free to move before the light-off is due.
   */
  private keyFor(note: number): HTMLElement | undefined {
    return this.keys.get(note - this._transpose * 12);
  }

  /** Move every light in `lit` to the key that sounds its note now. Darkens all of
   *  them first: one note's new key can be another's old one. */
  private relight(lit: Map<number, LitKey>, cls: string): void {
    for (const { el } of lit.values()) el?.classList.remove(cls);
    for (const [note, held] of lit) {
      held.el = this.keyFor(note);
      held.el?.classList.add(cls);
    }
  }

  /** Add/remove a lit class, bookkeeping the resolved element in `lit`. */
  private setLit(lit: Map<number, LitKey>, cls: string, note: number, on: boolean): void {
    const held = lit.get(note);
    if (on) {
      if (held) { held.count++; return; }
      const el = this.keyFor(note);  // none outside the drawn range: remembered, not lit
      el?.classList.add(cls);
      lit.set(note, { el, count: 1 });
      return;
    }
    if (!held) return;
    if (--held.count > 0) return;    // another voice still holds this note
    held.el?.classList.remove(cls);
    lit.delete(note);
  }

  private updateLabels(): void {
    for (const key of this.labelKeys) {
      const midi = Number(key.dataset.note);
      const oct = Math.floor(midi / 12) - 1 + this._transpose;
      key.textContent = `C${oct}`;
    }
  }

  private noteAt(x: number, y: number): number | null {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el) return null;
    if (!el.classList.contains(styles.key!)) return null;
    const raw = el.dataset.note;
    return raw ? Number(raw) : null;
  }

  /** Press the key element `note`, remembering the note it actually sounded so the
   *  release names that one even if OCT moved meanwhile (REQ-a-note-off-names-the-pressed-note). */
  private pressKey(pointerId: number, note: number): void {
    const sounding = this.tr(note);
    this.activeByPointer.set(pointerId, { key: note, sounding });
    // Through the same lit bookkeeping the computer keyboard uses, so a key held
    // by both a finger and a computer key stays lit until the last one lets go.
    this.setLit(this.litActive, 'active', sounding, true);
    // Each finger is a source of its own, so two on one key sound until both
    // lift — the way the key stays lit (voicing.md REQ-a-note-sounds-while-any-source-holds-it).
    this.bus.noteOn(sounding, undefined, pointerSource(pointerId));
  }

  private releasePointer(pointerId: number): void {
    const held = this.activeByPointer.get(pointerId);
    if (!held) return;
    this.activeByPointer.delete(pointerId);
    this.setLit(this.litActive, 'active', held.sounding, false);
    this.bus.noteOff(held.sounding, pointerSource(pointerId));
  }

  private onPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    const note = this.noteAt(e.clientX, e.clientY);
    if (note === null) return;
    this.pressKey(e.pointerId, note);
  };

  private onPointerMove = (e: PointerEvent): void => {
    const held = this.activeByPointer.get(e.pointerId);
    if (!held) return;
    const note = this.noteAt(e.clientX, e.clientY);
    if (note === null || note === held.key) return;
    this.releasePointer(e.pointerId);
    this.pressKey(e.pointerId, note);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.releasePointer(e.pointerId);
  };

  /**
   * Visual-only key highlight — the target of `UiBridge.pressKey/releaseKey`, so
   * the on-screen keyboard repaints in lock-step with computer-keyboard input, and
   * of `showNotesFrom` for MIDI and peer notes. It must NOT touch the bus: the
   * note-on/off itself is owned by the input source (`installShortcuts` for the
   * computer keyboard), so highlighting here would double-fire the note funnel.
   * See input-control.md REQ-a-key-emits-exactly-one-note-on.
   */
  highlight(note: number, on: boolean): void {
    this.setLit(this.litActive, 'active', note, on);
  }

  /**
   * Light the keys that `sources` play, for as long as each note sounds, read off
   * the note funnel (input-control.md REQ-midi-and-peer-notes-light-their-keys).
   * One held set per source: within a source a repeated note-on adds no hold
   * (voicing.md REQ-a-note-sounds-while-any-source-holds-it), so it must add no
   * light, or the one note-off that ends the note would leave the key lit. Never
   * pass a source that lights its own keys (`pointer:<id>`, `keys`). Returns the
   * unsubscribe.
   */
  showNotesFrom(sources: readonly NoteSource[]): () => void {
    const held = new Map<NoteSource, Set<number>>();
    return this.bus.onNote((on, note, _velocity, source) => {
      if (!sources.includes(source)) return;
      let notes = held.get(source);
      if (!notes) held.set(source, (notes = new Set()));
      // A retrigger adds no light; an off for a note never lit takes none away.
      if (on === notes.has(note)) return;
      if (on) notes.add(note);
      else notes.delete(note);
      this.highlight(note, on);
    });
  }

  /**
   * Keep a latched key lit (note-latch.md REQ-a-latched-key-stays-lit). A finger and
   * a computer key put out their own light as they let go, so a latched note of
   * theirs gets one more. `funnelLit` names the sources `showNotesFrom` already
   * keeps lit until their note-off arrives.
   */
  showLatchedNotes(funnelLit: readonly NoteSource[]): () => void {
    return this.bus.onLatchedNote((latched, note, source) => {
      if (!funnelLit.includes(source)) this.highlight(note, latched);
    });
  }

  /**
   * Sequencer-playback highlight — a distinct class from the user-pressed
   * `.active` so the two never clobber each other's state. A note outside the
   * visible range lights once its key is drawn.
   */
  seqHighlight(note: number, on: boolean): void {
    this.setLit(this.litSeq, 'seq', note, on);
  }

  clearSeqHighlights(): void {
    for (const { el } of this.litSeq.values()) el?.classList.remove('seq');
    this.litSeq.clear();
  }

  /**
   * Mark every key with the musical role its pitch class plays in the current key —
   * the third highlight layer, and the only *static* one (input-control.md REQ-a-third-highlight-layer,
   * scale-quantization.md REQ-the-key-is-shown-where-you-play). `null` clears, which is what chromatic gets.
   *
   * Deliberately **not** routed through `setLit`: the two lit states are transient and
   * refcounted and must remember the element they lit (REQ-a-lit-key-is-remembered-as-an-element/REQ-a-note-off-names-the-pressed-note), while a role is
   * a standing property that is rewritten wholesale. Separate channels — an attribute
   * here, classes there — so a sweep of the board can never strand a held note's light.
   *
   * Keyed by the element's own pitch class, and `_transpose` moves in whole octaves, so
   * that IS its sounding pitch class: an OCT change needs no repaint at all.
   */
  setKeyRoles(state: KeyState | null): void {
    this.roles = state;
    for (const [midi, el] of this.keys) {
      const role = state ? keyRole(midi % 12, state) : 'out';
      // `out` is written as *no* attribute, where the KEY tab's map draws it as a
      // fourth state. On a keyboard you can press, an out-of-scale key is not out of
      // play — it still sounds, quantized onto the nearest tone — so marking it would
      // claim otherwise (REQ-a-lit-key-is-remembered-as-an-element).
      const next = role === 'out' ? '' : role;
      // Guard each write on what is already rendered (runtime-performance.md REQ-dom-writes-are-guarded-on-what-is-rendered).
      if ((el.dataset.role ?? '') === next) continue;
      if (next) el.dataset.role = next;
      else delete el.dataset.role;
    }
  }
}
