import { noteName } from '../utils/music';

/**
 * The filter models as the player sees them (filter-models.md): the categories
 * they are grouped in and what each FILTER knob means under each model. UI-only
 * (REQ-categories-are-a-ui-table) — no file stores a category, and the sound is
 * `filter.model` alone, so a preset load moves the display with no extra state.
 *
 * Indices are `FILTER_MODEL_LABELS`' (append-only, permanent). A category may
 * name an index that is not registered yet; it is simply not offered until it is.
 */

export interface FilterCategory {
  /** Shown as the FILTER title's value. */
  readonly name: string;
  /** Its models, in switch order. */
  readonly models: readonly number[];
}

/** Category order is menu order (filter-models.md "The model table"). */
export const FILTER_CATEGORIES: readonly FilterCategory[] = [
  { name: 'LADDER', models: [0, 1, 4] },
  { name: '2-POLE', models: [2, 3] },
  { name: 'SPECIAL', models: [5, 6, 7] },
];

/** The category a model belongs to. */
export function categoryOf(model: number): FilterCategory | undefined {
  return FILTER_CATEGORIES.find((c) => c.models.includes(model));
}

/** The categories that have a registered model, each listing only those (`count` = registered models). */
export function offeredCategories(count: number): FilterCategory[] {
  return FILTER_CATEGORIES
    .map((c) => ({ name: c.name, models: c.models.filter((m) => m < count) }))
    .filter((c) => c.models.length > 0);
}

/** One knob under one model (REQ-each-model-has-a-knob-face). Omitted = the knob as registered. */
export interface KnobFace {
  label?: string;
  format?: (v: number) => string;
  /** The model ignores this knob: dimmed, never hidden. */
  unused?: boolean;
}

/** The six FILTER knobs, by param id. */
export const FILTER_KNOB_IDS = [
  'filter.cutoff', 'filter.resonance', 'filter.shape', 'filter.drive', 'filter.envAmount', 'filter.keytrack',
] as const;
export type FilterKnobId = (typeof FILTER_KNOB_IDS)[number];

/**
 * FORMANT's SHIFT readout (formant-filter.md REQ-formant-cutoff-shifts): the
 * interval in whole semitones, signed after rounding, so 89.6 and 90.4 both read
 * `0 st` rather than one of them `+0 st`.
 */
function fmtShift(v: number): string {
  const st = Math.round(v - 90) || 0; // never -0
  return `${st > 0 ? '+' : ''}${st} st`;
}

/** Per model, the knobs whose face differs from the registered knob (filter-models.md "Knob faces"). */
export const FILTER_FACES: Readonly<Record<number, Partial<Record<FilterKnobId, KnobFace>>>> = {
  // GROWL: SHAPE belongs to SCREAM (REQ-shape-is-scream-only).
  0: { 'filter.shape': { unused: true } },
  // SCREAM: every knob as registered — fmtFilterShape already names its anchors.
  1: {},
  // SEM: SHAPE is the LP -> NOTCH -> HP mode morph (svf-filter.md REQ-sem-shape-is-a-mode-morph).
  2: { 'filter.shape': { label: 'MODE', format: (v) => (v < 0.25 ? 'LP' : v < 0.75 ? 'NOTCH' : 'HP') } },
  // MS-20: SHAPE is the serial high-pass, off to band-pass (ms20-filter.md REQ-ms20-shape-is-a-serial-highpass).
  3: { 'filter.shape': { label: 'HPF', format: (v) => (v < 0.005 ? 'OFF' : v > 0.995 ? 'BP' : `${Math.round(v * 100)}%`) } },
  // DIODE: a fixed low-pass (diode-filter.md REQ-diode-shape-is-unused).
  4: { 'filter.shape': { unused: true } },
  // FORMANT: CUTOFF shifts the vowel, RESO sharpens it, SHAPE picks it (formant-filter.md).
  5: {
    'filter.cutoff': { label: 'SHIFT', format: fmtShift },
    'filter.resonance': { label: 'Q' },
    'filter.shape': { label: 'VOWEL', format: (v) => VOWELS[Math.min(4, Math.max(0, Math.round(v * 4)))]! },
  },
  // COMB: CUTOFF is the pitch it rings at, RESO its feedback, SHAPE the loop's damping (comb-filter.md).
  6: {
    'filter.cutoff': { label: 'PITCH', format: (v) => noteName(Math.round(v)) },
    'filter.resonance': { label: 'FDBK', format: (v) => `${Math.round(combFeedback(v) * 100)}%` },
    'filter.shape': { label: 'DAMP', format: (v) => `${Math.round(v * 100)}%` },
  },
  // SHERMAN: SHAPE morphs the two filters' routing; `-` serial, `+` parallel (svf-filter.md).
  7: { 'filter.shape': { label: 'ROUTE', format: (v) => ROUTES[Math.min(3, Math.max(0, Math.round(v * 3)))]! } },
};

/** SHERMAN's routing anchors, in SHAPE order (svf-filter.md REQ-sherman-shape-morphs-the-routing). */
const ROUTES = ['LP-LP', 'LP-BP', 'BP+BP', 'LP+HP'];

/**
 * COMB's feedback for a RESO value — the worklet's `combFb` (comb-filter.md
 * REQ-comb-reso-is-feedback), restated because a worklet cannot be imported;
 * tests/audio/comb-filter-worklet.test.ts pins the two equal.
 */
export function combFeedback(res: number): number {
  const r = res <= 0 ? 0 : res >= 4.2 ? 1 : res / 4.2;
  return 0.98 * Math.sqrt(r);
}

/** FORMANT's vowels, in SHAPE order (formant-filter.md REQ-formant-vowel-morph). */
const VOWELS = ['A', 'E', 'I', 'O', 'U'];

/** The face of `knob` under `model`. */
export function faceOf(model: number, knob: FilterKnobId): KnobFace {
  return FILTER_FACES[model]?.[knob] ?? {};
}
