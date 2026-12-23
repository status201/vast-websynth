import type { NoteSource } from './note-source';

/** One note as one source holds it. */
export interface HeldNote { note: number; source: NoteSource }

/**
 * Latch (note-latch.md): which keys are down, and which were let go while it was on
 * and so still sound. Pure, like `SustainPedal`: it is told of every press and lift
 * and answers what to let go of; `ParamBus` sends the events.
 *
 * Keys are tracked with Latch off too, so switching it on catches a chord that is
 * already held.
 */
export class NoteLatch {
  private _on = false;
  private down: HeldNote[] = [];
  private latched: HeldNote[] = [];

  get on(): boolean { return this._on; }

  /** A key went down. Returns the latched notes to let go of first: all of them when
   *  no other key is down (REQ-a-new-chord-replaces-the-latched-one). */
  press(note: number, source: NoteSource): HeldNote[] {
    const first = this.down.length === 0;
    if (!has(this.down, note, source)) this.down.push({ note, source });
    return first ? this.release() : [];
  }

  /** A pressed key that was latched is a held key again
   *  (REQ-a-latched-key-pressed-again-is-live). True when it was. */
  unlatch(note: number, source: NoteSource): boolean {
    return remove(this.latched, note, source);
  }

  /** A key came up. False when its note-off is held back: it is latched now, or was. */
  lift(note: number, source: NoteSource): boolean {
    const wasDown = remove(this.down, note, source);
    if (!this._on) return true;
    if (wasDown) {
      this.latched.push({ note, source });
      return false;
    }
    return !has(this.latched, note, source);
  }

  setOn(on: boolean): HeldNote[] {
    this._on = on;
    return on ? [] : this.release();
  }

  /** The latched notes, of one source or of all, which are latched no longer. */
  release(source?: NoteSource): HeldNote[] {
    if (this.latched.length === 0) return [];
    const out = source === undefined ? this.latched : this.latched.filter((h) => h.source === source);
    this.latched = source === undefined ? [] : this.latched.filter((h) => h.source !== source);
    return out;
  }

  isLatched(note: number, source: NoteSource): boolean {
    return has(this.latched, note, source);
  }

  /** The keys that are down were silenced: letting them go latches nothing
   *  (REQ-silenced-notes-are-not-latched). */
  forget(): void { this.down = []; }
}

const has = (list: readonly HeldNote[], note: number, source: NoteSource): boolean =>
  list.some((h) => h.note === note && h.source === source);

function remove(list: HeldNote[], note: number, source: NoteSource): boolean {
  const i = list.findIndex((h) => h.note === note && h.source === source);
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}
