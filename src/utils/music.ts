// Music theory: scale tables, the quantize lookup, and diatonic chord building.
// Pure and dependency-free apart from the shared MIDI bounds — no AudioContext, no
// store, no DOM — so every rule here is unit-testable on its own.
// Spec: specs/features/scale-quantization.md, specs/features/chord-tools.md

import { MIDI_NOTE_MIN, MIDI_NOTE_MAX } from '../state/limits';

/** Pitch-class names, index 0 = C. Display only; the stored value is the index. */
export const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Scale degrees by semitone above the root, as chords are spelled: a minor triad is
 *  `1 b3 5`. Display only; flats are an ASCII `b`, as in `EXTRA_LABELS`. */
export const DEGREE_LABELS = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

const LETTERS = 'CDEFGAB';

/**
 * The flat that the note `step` semitones above `root` really is, where `NOTE_LABELS`
 * shows a sharp; `null` where the sharp is right, or the note is a white key. The degree
 * decides the letter: the b3 of C is some kind of E, so `D#` is `Eb`, while the 3 of A
 * is some kind of C, so `C#` stands (user-scales.md REQ-each-toggle-says-its-degree-and-note).
 */
export function flatName(root: number, step: number): string | null {
  const shown = NOTE_LABELS[(root + step) % 12]!;
  if (!shown.endsWith('#')) return null;
  const degree = Number(DEGREE_LABELS[step]!.slice(-1));
  const letter = LETTERS[(LETTERS.indexOf(NOTE_LABELS[root]![0]!) + degree - 1) % 7]!;
  return letter === shown[0] ? null : `${letter}b`;
}

/** A MIDI note's name with its octave — `60` → `C4` (scientific pitch, so `0` is C-1). Display only. */
export function noteName(midi: number): string {
  return `${NOTE_LABELS[((midi % 12) + 12) % 12]!}${Math.floor(midi / 12) - 1}`;
}

/**
 * Scale names, indexed by the `scale.type` param.
 *
 * **APPEND-ONLY.** A song stores the *index*, so inserting or reordering silently
 * re-keys every song that predates the change. Index 0 must stay `chromatic`: it is
 * the no-op default that keeps pre-feature presets and songs byte-identical
 * (ADR-006, scale-quantization.md REQ-the-key-is-two-inert-params). Appending is not
 * free either: motion stores a position along this list, so a longer one needs an
 * `autoMax` or a format rung (ADR-042).
 *
 * The last four are the player's own (user-scales.md): listed here, but their notes are
 * in the song, so they have no row in the tables below.
 */
export const SCALE_LABELS = [
  'chromatic', 'major', 'minor', 'dorian', 'mixolydian', 'phrygian',
  'lydian', 'harm minor', 'pent maj', 'pent min', 'blues',
  'UA', 'UB', 'UC', 'UD',
];

/** `SCALE_LABELS`' first user scale, and how many there are. */
export const FIRST_USER_SCALE = 11;
export const USER_SCALE_COUNT = 4;

/**
 * A scale as the functions below take it: a `SCALE_LABELS` index, or a user scale's own
 * semitone steps, ascending from the root (`scaleRef`, state/user-scale.ts). A user
 * scale's bare index has no steps and reads as inactive.
 */
export type ScaleRef = number | readonly number[];

/**
 * Semitone offsets from the root, parallel to `SCALE_LABELS`. `chromatic` is left
 * empty — it is never consulted, because index 0 short-circuits everywhere.
 */
const SCALE_STEPS: readonly (readonly number[])[] = [
  [],                            // chromatic (unused)
  [0, 2, 4, 5, 7, 9, 11],        // major
  [0, 2, 3, 5, 7, 8, 10],        // minor (natural)
  [0, 2, 3, 5, 7, 9, 10],        // dorian
  [0, 2, 4, 5, 7, 9, 10],        // mixolydian
  [0, 1, 3, 5, 7, 8, 10],        // phrygian
  [0, 2, 4, 6, 7, 9, 11],        // lydian
  [0, 2, 3, 5, 7, 8, 11],        // harmonic minor
  [0, 2, 4, 7, 9],               // pentatonic major
  [0, 3, 5, 7, 10],              // pentatonic minor
  [0, 3, 5, 6, 7, 10],           // blues
];

/**
 * Extra-note names, indexed by the `scale.extra` param: one pitch class the key admits
 * on top of the scale without making it a degree (scale-quantization.md
 * REQ-an-extra-note-is-admitted-not-a-degree).
 *
 * **APPEND-ONLY**, for the same reason as `SCALE_LABELS`. Index 0 `none` is the no-op
 * default. Flats are an ASCII `b`, as sharps are `#` in `NOTE_LABELS`.
 */
export const EXTRA_LABELS = ['none', 'blue b5', 'blue b3', 'b7', 'maj 7', 'bebop'];

/** Semitones over the root for the fixed extra notes, parallel to `EXTRA_LABELS`;
 *  `null` for `none`, and for `bebop`, which depends on the scale (`BEBOP_TONE`). */
const EXTRA_OFFSETS: readonly (number | null)[] = [null, 6, 3, 10, 11, null];
const EXTRA_BEBOP = EXTRA_LABELS.indexOf('bebop');

/**
 * The passing tone that makes each scale its eight-note bebop scale, parallel to
 * `SCALE_STEPS`; `null` where there is none (chromatic, and the gapped scales — a bebop
 * scale is built on a seven-note one). After David Baker; the choices that are ours
 * (dorian's maj 3, phrygian's, lydian's) are argued in
 * scale-quantization.md REQ-bebop-is-relative-to-the-mode.
 */
const BEBOP_TONE: readonly (number | null)[] = [
  null, // chromatic
  8,    // major       -> major bebop (#5)
  11,   // minor       -> harmonic-minor bebop (maj 7)
  4,    // dorian      -> dorian bebop (maj 3)
  11,   // mixolydian  -> dominant bebop (maj 7)
  4,    // phrygian    -> both thirds
  8,    // lydian      -> #5, by analogy with major
  10,   // harm minor  -> harmonic-minor bebop (b7)
  null, // pent maj
  null, // pent min
  null, // blues
];

/** The scale's semitone steps, built-in or the player's. */
function stepsOf(scale: ScaleRef): readonly number[] {
  return typeof scale === 'number' ? SCALE_STEPS[scale] ?? [] : scale;
}

/** True when it is a real scale (i.e. anything but `chromatic`, or a scale without notes). */
export function isScaleActive(scale: ScaleRef): boolean {
  return stepsOf(scale).length > 0;
}

/** How many tones the scale has — the modulus for degree arithmetic. */
export function scaleSize(scale: ScaleRef): number {
  return stepsOf(scale).length;
}

/**
 * The scale's pitch classes (0..11), ascending from `root`.
 * Returns `[]` for chromatic — callers gate on `isScaleActive` first.
 */
export function scaleTones(root: number, scale: ScaleRef): number[] {
  const r = ((root % 12) + 12) % 12;
  return stepsOf(scale).map((s) => (r + s) % 12);
}

/**
 * The extra note's pitch class, or `null` when there is none to add: `none`, an
 * inactive scale, a scale with no bebop tone (every user scale: user-scales.md
 * REQ-bebop-needs-a-built-in-scale), or a note the scale already holds.
 * Never part of `scaleTones` — it is admitted, not a degree
 * (scale-quantization.md REQ-an-extra-note-is-admitted-not-a-degree).
 */
export function extraTone(root: number, scale: ScaleRef, extra: number): number | null {
  if (!isScaleActive(scale)) return null;
  const bebop = typeof scale === 'number' ? BEBOP_TONE[scale] : null;
  const offset = extra === EXTRA_BEBOP ? bebop : EXTRA_OFFSETS[extra];
  if (offset === null || offset === undefined) return null;
  const r = ((root % 12) + 12) % 12;
  const pc = (r + offset) % 12;
  return scaleTones(root, scale).includes(pc) ? null : pc;
}

/**
 * A 128-entry map from input note → nearest scale tone, or `null` for chromatic so
 * the caller can skip the lookup entirely.
 *
 * Built once per (root, scale) change and then indexed per note, which is what keeps
 * the tick path allocation-free (runtime-performance.md REQ-no-allocation-in-a-hot-loop). `Uint8Array`, not
 * `Int8Array`: 127 is exactly `Int8Array`'s ceiling, so it would work today and
 * silently wrap the day MIDI_NOTE_MAX moved.
 *
 * **Ties break downward** (scale-quantization.md REQ-nearest-tone-ties-break-downward). C# in C major is 1 semitone
 * from both C and D; we take C. That is a deliberate musical choice — it matches the
 * convention on hardware quantizers and favours the more stable tone — so the search
 * below walks outward and tests the *lower* candidate first at each distance.
 *
 * Worth knowing: in **any 7-note scale** (major, the modes, harmonic minor) every step
 * is 1 or 2 semitones, so every out-of-scale note is equidistant and the tie rule
 * decides *all* of them — quantizing to major always flattens. Genuine nearest-tone
 * choices only arise in the gapped scales (pentatonic, blues).
 *
 * Notes near the MIDI extremes are clamped into range rather than dropped: the search
 * simply never accepts an out-of-range candidate, so it keeps widening until it finds
 * an in-range tone (scale-quantization.md REQ-quantization-is-idempotent-and-bounded).
 *
 * `extra` admits one more pitch class (`extraTone`) — it plays as written, and its
 * neighbours may snap onto it like onto any scale tone.
 */
export function buildQuantizeTable(root: number, scale: ScaleRef, extra = 0): Uint8Array | null {
  if (!isScaleActive(scale)) return null;
  const tones = scaleTones(root, scale);
  const inScale = new Array<boolean>(12).fill(false);
  for (const t of tones) inScale[t] = true;
  const added = extraTone(root, scale, extra);
  if (added !== null) inScale[added] = true;

  const table = new Uint8Array(128);
  for (let n = MIDI_NOTE_MIN; n <= MIDI_NOTE_MAX; n++) {
    table[n] = n; // overwritten below unless the note is already in the scale
    if (inScale[n % 12]) continue;
    // Walk outward from the note. `d` is the distance; the lower candidate is tested
    // first so an exact tie resolves flat.
    for (let d = 1; d <= 12; d++) {
      const down = n - d;
      if (down >= MIDI_NOTE_MIN && inScale[((down % 12) + 12) % 12]) { table[n] = down; break; }
      const up = n + d;
      if (up <= MIDI_NOTE_MAX && inScale[up % 12]) { table[n] = up; break; }
    }
  }
  return table;
}

/**
 * Chord sizes in **scale degrees** from the chord root, indexed by `chord.voicing`.
 *
 * Stacking degrees rather than semitones is what makes the quality come out right for
 * free — in a major scale `ii` lands minor and `V` major because the scale's own
 * interval pattern produces them, with no chord-quality table anywhere
 * (chord-tools.md REQ-chords-are-stacked-scale-degrees).
 */
export const CHORD_LABELS = ['off', 'triad', '7th', 'sus4', 'power', 'sus2', '6th', 'add9', '9th'];
/** APPEND-ONLY (a song stores the index), and never more than four degrees: the writer
 *  has four tracks and the passthrough holds four notes a key
 *  (chord-tools.md REQ-a-voicing-is-at-most-four-notes). */
const CHORD_DEGREES: readonly (readonly number[])[] = [
  [],              // off
  [0, 2, 4],       // triad
  [0, 2, 4, 6],    // 7th
  [0, 3, 4],       // sus4 — root, 4th, 5th
  [0, 4],          // power — root + 5th degree
  [0, 1, 4],       // sus2 — root, 2nd, 5th
  [0, 2, 4, 5],    // 6th — triad + 6th
  [0, 2, 4, 8],    // add9 — triad + 9th, no 7th
  [0, 2, 6, 8],    // 9th — 1-3-7-9: the 5th is the tone a four-note 9th drops
];

/** Degree offsets for a `chord.voicing` index; `[]` when off or out of range. */
export function chordDegrees(voicing: number): readonly number[] {
  return CHORD_DEGREES[voicing] ?? [];
}

/**
 * The absolute MIDI note for scale `degree`, in the octave that contains `anchor`.
 *
 * Degrees beyond the scale size wrap and carry an octave, which is what lets
 * `diatonicChord` stack `[0, 2, 4, 6]` without special-casing the wrap.
 */
function degreeToNote(anchor: number, root: number, scale: ScaleRef, degree: number): number {
  const steps = stepsOf(scale);
  const size = steps.length;
  if (size === 0) return anchor;
  const octave = Math.floor(degree / size);
  const within = ((degree % size) + size) % size;
  const r = ((root % 12) + 12) % 12;
  // The C-relative pitch of the scale's own root, in the octave containing `anchor`.
  const base = Math.floor((anchor - r) / 12) * 12 + r;
  return base + steps[within]! + octave * 12;
}

/**
 * Which scale degree `note` is, or `-1` when its pitch class is not in the scale.
 * Chord memory needs this to build a chord *rooted on the key the player pressed*.
 */
export function degreeOf(note: number, root: number, scale: ScaleRef): number {
  const r = ((root % 12) + 12) % 12;
  const rel = ((note - r) % 12 + 12) % 12;
  return stepsOf(scale).indexOf(rel);
}

/**
 * Build a chord by stacking scale degrees from `base`, anchored so the chord's root
 * lands in the octave of `anchor` — writing a chord should not jump the line an octave
 * (chord-tools.md REQ-a-chord-lands-in-the-edited-register).
 *
 * `base` shifts every degree, so the caller can reuse one shared `degrees` array
 * (`[0,2,4]`) for any chord root without allocating a shifted copy per note.
 *
 * Returns notes ascending, clamped into the MIDI range and de-duplicated (clamping at
 * the ceiling can collapse two tones onto one; emitting the same note twice would make
 * two tracks fight over one voice).
 */
export function diatonicChord(
  anchor: number, root: number, scale: ScaleRef, degrees: readonly number[], base = 0,
): number[] {
  if (!isScaleActive(scale) || degrees.length === 0) return [];
  const out: number[] = [];
  for (const d of degrees) {
    const n = degreeToNote(anchor, root, scale, d + base);
    const c = n < MIDI_NOTE_MIN ? MIDI_NOTE_MIN : n > MIDI_NOTE_MAX ? MIDI_NOTE_MAX : n;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * An inversion of an ascending chord: its lowest `inversion` tones raised an
 * octave (chord-tools.md REQ-the-writer-can-invert). Clamped to the chord's own
 * size (a triad has no 3rd inversion), clamped into the MIDI range and
 * de-duplicated, returned ascending. `0` returns the chord unchanged.
 */
export function invertChord(notes: readonly number[], inversion: number): number[] {
  const k = Math.max(0, Math.min(Math.round(inversion), notes.length - 1));
  const out: number[] = [];
  notes.forEach((n, i) => {
    const raised = i < k ? Math.min(MIDI_NOTE_MAX, n + 12) : n;
    if (!out.includes(raised)) out.push(raised);
  });
  return out.sort((a, b) => a - b);
}

/** The inversion picker's labels, indexed by inversion (REQ-the-writer-can-invert). */
export const INVERSION_LABELS = ['Root', '1st', '2nd', '3rd'];

/** To XI: the most degrees a user scale has, so no two share a numeral. */
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];

/**
 * A degree's label for the writer's menu — e.g. `ii — Dm`, `V — G`, `vii° — B°`.
 *
 * Case and the `°` are **derived from the intervals the stacking actually produced**
 * (a 3-semitone third is minor, a 6-semitone fifth diminished), not stored per scale,
 * so a scale appended to `SCALE_LABELS` labels itself correctly with no new data
 * (chord-tools.md REQ-degree-labels-show-real-quality).
 */
export function degreeLabel(root: number, scale: ScaleRef, degree: number): string {
  const notes = diatonicChord(60, root, scale, [degree, degree + 2, degree + 4]);
  const tonic = notes[0];
  if (tonic === undefined) return '';
  const name = NOTE_LABELS[tonic % 12]!;
  const third = notes[1] === undefined ? -1 : notes[1] - tonic;
  const fifth = notes[2] === undefined ? -1 : notes[2] - tonic;
  const minor = third === 3;
  const dim = fifth === 6;
  const aug = fifth === 8;
  const numeral = ROMAN[degree] ?? '';
  const roman = minor || dim ? numeral.toLowerCase() : numeral;
  const mark = dim ? '°' : aug ? '+' : '';
  const quality = dim ? '°' : aug ? '+' : minor ? 'm' : '';
  return `${roman}${mark} — ${name}${quality}`;
}
