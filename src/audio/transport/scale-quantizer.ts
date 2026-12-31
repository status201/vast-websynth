import {
  USER_SCALE_COUNT, buildQuantizeTable, chordDegrees, degreeOf, diatonicChord, type ScaleRef,
} from '../../utils/music';
import { scaleRef, userBankOf } from '../../state/user-scale';

/**
 * The live key: holds the quantize lookup and the chord-memory voicing, and hands both
 * to every note source. Built alongside `Arrangement` and injected by reference, so the
 * sequencer, the arpeggiator and the engine's keyboard passthrough all read one key.
 *
 * Spec: `specs/features/scale-quantization.md`, `specs/features/chord-tools.md`.
 *
 * Nothing here allocates on the note path except `chord()`, which runs per note-on
 * rather than per sample (scale-quantization.md REQ-the-scale-mapping-is-a-lookup-table).
 */
export class ScaleQuantizer {
  private root = 0;
  /** `scale.type`, and what it stands for: a user bank's steps, or an index. */
  private type = 0;
  private scale: ScaleRef = 0;
  private readonly masks: number[] = Array(USER_SCALE_COUNT).fill(0);
  /** `scale.extra` — admitted by the table, never a degree, so `chord()` ignores it. */
  private extra = 0;
  /** `null` while chromatic — the no-op default, and the early-return path. */
  private table: Uint8Array | null = null;
  private degrees: readonly number[] = [];
  private poly = true;

  /** True when a real scale is chosen. The UI gates the chord tools on this. */
  get active(): boolean { return this.table !== null; }

  /** True when chord memory would actually expand a note (chord-tools.md REQ-mono-gates-the-live-chord-path). */
  get chordActive(): boolean {
    return this.table !== null && this.degrees.length > 0 && this.poly;
  }

  setRoot(root: number): void { this.root = root; this.rebuild(); }
  setScale(type: number): void { this.type = type; this.rebuild(); }
  /** A user scale's notes; only the one playing costs a rebuild
   *  (user-scales.md REQ-an-edited-scale-is-heard-at-once). */
  setUserScale(bank: number, mask: number): void {
    this.masks[bank] = mask;
    if (userBankOf(this.type) === bank) this.rebuild();
  }
  setExtra(extra: number): void { this.extra = extra; this.rebuild(); }
  setChord(voicing: number): void { this.degrees = chordDegrees(voicing); }

  /** Mono suppresses chord expansion: four notes into one voice sound only the last. */
  setPoly(poly: boolean): void { this.poly = poly; }

  private rebuild(): void {
    this.scale = scaleRef(this.type, (bank) => this.masks[bank]!);
    this.table = buildQuantizeTable(this.root, this.scale, this.extra);
  }

  /**
   * Snap a note to the key. The hot path: one array index, or an early return while
   * chromatic — mirroring `transposeNote`'s `if (semitones === 0) return note`.
   *
   * Out-of-range input passes through untouched rather than reading past the table;
   * callers clamp before this (`transposeNote` already does).
   */
  get(note: number): number {
    const t = this.table;
    if (t === null) return note;
    return t[note] ?? note;
  }

  /**
   * Expand one played note into a chord rooted on it, or `[note]` when chord memory is
   * off, mono, or the note is not in the scale — which includes the extra note: a
   * passing tone has no chord of its own (scale-quantization.md REQ-an-extra-note-is-admitted-not-a-degree).
   *
   * The result is diatonic by construction, so passing it back through `get()` is a
   * no-op (scale-quantization.md REQ-quantization-is-idempotent-and-bounded) — which is why the two features compose
   * without an ordering rule.
   */
  chord(note: number): number[] {
    const q = this.get(note);
    if (!this.chordActive) return [q];
    const deg = degreeOf(q, this.root, this.scale);
    if (deg < 0) return [q];
    const notes = diatonicChord(q, this.root, this.scale, this.degrees, deg);
    return notes.length > 0 ? notes : [q];
  }
}
