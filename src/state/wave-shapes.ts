import { fftInPlace } from '../audio/recorder/fft';
import { FIRST_CUSTOM_WAVE, SHAPE_POINTS } from './osc-waves';

/**
 * The shape maths and the built-in recipes (custom-waves.md). Pure, and loaded with
 * the first custom wave (REQ-shapes-load-on-first-use).
 */

/** One cycle as `Σ re[k]·cos(2πkt) + im[k]·sin(2πkt)`; index 0 (DC) stays 0. */
export interface Harmonics {
  re: Float32Array;
  im: Float32Array;
}

/** Partials kept, as many as the pulse-width bank keeps and for the same reason. */
export const PARTIALS = 512;

/** The native saw's RMS on both engines (-6.2 dBFS), which every shape matches (REQ-every-shape-is-levelled). */
export const SHAPE_RMS = 0.49;
/** The loudest peak a shape may have; a spiky one stays quieter than the saw instead. */
export const SHAPE_PEAK = 1.2;

/** Table length for measuring a peak and drawing a glyph: twice past the top partial. */
const TABLE = 2048;

const EDGE_SMOOTH = 0;
const EDGE_LINE = 1;
const EDGE_STEP = 2;

/** How flat a drawing must be to count as empty (REQ-a-drawing-is-never-silent). */
const SILENT_RMS = 1e-3;

const empty = (): Harmonics => ({ re: new Float32Array(PARTIALS + 1), im: new Float32Array(PARTIALS + 1) });

/** One cycle of `h`, sampled at `n` points (a power of two above twice its partials). */
export function synthesize(h: Harmonics, n = TABLE, partials = PARTIALS): Float32Array {
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const top = Math.min(partials, h.re.length - 1, n / 2 - 1);
  for (let k = 1; k <= top; k++) {
    re[k] = h.re[k]! * n;
    im[k] = -h.im[k]! * n;
  }
  fftInPlace(re, im, true);
  return re;
}

function rms(h: Harmonics): number {
  let e = 0;
  for (let k = 1; k < h.re.length; k++) e += h.re[k]! ** 2 + h.im[k]! ** 2;
  return Math.sqrt(e / 2);
}

/** Scale to the saw's RMS, or to `SHAPE_PEAK` where that comes first. A silent shape becomes a sine. */
function levelled(h: Harmonics): Harmonics {
  const r = rms(h);
  if (!(r > SILENT_RMS)) {
    const sine = empty();
    sine.im[1] = SHAPE_RMS * Math.SQRT2;
    return sine;
  }
  let peak = 0;
  for (const v of synthesize(h)) peak = Math.max(peak, Math.abs(v));
  const g = Math.min(SHAPE_RMS / r, SHAPE_PEAK / peak);
  for (let k = 1; k < h.re.length; k++) { h.re[k]! *= g; h.im[k]! *= g; }
  return h;
}

const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

/**
 * The harmonics of a drawn cycle (REQ-a-shape-is-points-and-an-edge). Each point sits
 * at the centre of its column. Partial `k` is the points' own DFT at `k`, which
 * repeats every `SHAPE_POINTS`, weighted by what the edge does between the points.
 */
function rawHarmonics(points: ArrayLike<number>, edge: number): Harmonics {
  const N = SHAPE_POINTS;
  const h = empty();
  const top = edge === EDGE_SMOOTH ? N / 2 - 1 : PARTIALS;
  for (let k = 1; k <= top; k++) {
    let c = 0;
    let s = 0;
    for (let i = 0; i < N; i++) {
      const p = points[i] ?? 0;
      const v = Number.isFinite(p) ? p : 0;
      const a = (2 * Math.PI * k * (i + 0.5)) / N;
      c += v * Math.cos(a);
      s += v * Math.sin(a);
    }
    const x = sinc(k / N);
    const w = (2 / N) * (edge === EDGE_SMOOTH ? 1 : edge === EDGE_STEP ? x : x * x);
    h.re[k] = c * w;
    h.im[k] = s * w;
  }
  return h;
}

export function pointsToHarmonics(points: ArrayLike<number>, edge: number): Harmonics {
  return levelled(rawHarmonics(points, edge));
}

/** Sine partials by number and amplitude. */
const partials = (amps: Record<number, number>) => (): Harmonics => {
  const h = empty();
  for (const [k, a] of Object.entries(amps)) h.im[Number(k)] = a;
  return h;
};

/** Every partial up to `top`, from a rule. */
const series = (top: number, amp: (k: number) => number, phase: (k: number) => number = () => 0) => (): Harmonics => {
  const h = empty();
  for (let k = 1; k <= top; k++) {
    h.im[k] = amp(k) * Math.cos(phase(k));
    h.re[k] = amp(k) * Math.sin(phase(k));
  }
  return h;
};

/** A cycle given as points. */
const drawn = (edge: number, f: (i: number) => number) => (): Harmonics =>
  rawHarmonics(Array.from({ length: SHAPE_POINTS }, (_, i) => f(i)), edge);

const bump = (k: number, at: number, width: number): number => Math.exp(-(((k - at) / width) ** 2));
/** A fixed pseudo-random cycle: the same 32 values forever, since they are the sound. */
const NOISE = [5, -7, 2, 8, -3, -8, 6, 1, -5, 7, -1, 4, -6, 8, -2, 3, -8, 5, 0, -4, 7, -7, 2, 6, -5, -1, 8, -3, 4, -8, 1, -2];

/** One recipe per built-in wave, in `OSC_WAVE_LABELS` order after `draw`. */
const RECIPES: ReadonlyArray<() => Harmonics> = [
  /* vowel  */ series(40, (k) => 0.35 / k + 0.6 * bump(k, 4, 1.2) + 0.35 * bump(k, 11, 1.8) + 0.15 * bump(k, 20, 2)),
  /* bell   */ partials({ 1: 1, 4: 0.6, 7: 0.5, 10: 0.35, 13: 0.3, 17: 0.2 }),
  /* half   */ drawn(EDGE_LINE, (i) => Math.sin((Math.PI * (i + 0.5)) / 32)),
  /* hollow */ series(64, (k) => (k % 2 ? (k === 3 || k === 5 ? 0.05 : 1) / k : 0)),
  /* stair  */ drawn(EDGE_STEP, (i) => Math.round(2 * Math.sin((2 * Math.PI * (Math.floor(i / 2) + 0.5)) / 16)) / 2),
  /* grit   */ drawn(EDGE_STEP, (i) => NOISE[i]! / 8 + 1.2 * Math.sin((2 * Math.PI * i) / 32)),
  /* buzz   */ series(24, () => 1, (k) => (Math.PI * k * k) / 24),
  /* twin   */ series(PARTIALS, (k) => 1 / k + (k % 3 ? 0 : 2.4 / k)),
];

/** The levelled harmonics of built-in wave `wave` (an `OSC_WAVE_LABELS` index); `null` if it has no recipe. */
export function builtInShape(wave: number): Harmonics | null {
  const recipe = RECIPES[wave - FIRST_CUSTOM_WAVE - 1];
  return recipe ? levelled(recipe()) : null;
}

/** Entries per table, and the partials each one keeps: √2 apart, so a pitch always has a full-sounding one. */
const TABLE_N = 2048;
const TABLE_TOPS = [512, 362, 256, 181, 128, 90, 64, 45, 32, 23, 16, 11, 8, 6, 4, 3, 2, 1];

export interface ShapeTables {
  tops: number[];
  /** `tops.length` tables of `TABLE_N` entries, each with its first one repeated at the end. */
  data: Float32Array;
  /** Morph's 0%: a sine as loud as the shape, in its fundamental's phase (cos, sin). */
  sine: [number, number];
  /** What the midpoint between that sine and the shape needs to keep its level, as `gain - 1`. */
  lift: number;
}

/** The shape as the sync pair reads it (REQ-the-pair-reads-band-limited-tables). */
export function shapeTables(h: Harmonics): ShapeTables {
  const data = new Float32Array(TABLE_TOPS.length * (TABLE_N + 1));
  TABLE_TOPS.forEach((top, i) => {
    const t = synthesize(h, TABLE_N, top);
    const at = i * (TABLE_N + 1);
    data.set(t, at);
    data[at + TABLE_N] = t[0]!;
  });
  const amp = rms(h) * Math.SQRT2;
  const a1 = Math.hypot(h.re[1]!, h.im[1]!);
  const sine: [number, number] = a1 > amp * 1e-3 ? [(h.re[1]! * amp) / a1, (h.im[1]! * amp) / a1] : [0, amp];
  // Two equally loud waves that correlate by a1 / amp, summed at a half each.
  return { tops: TABLE_TOPS, data, sine, lift: Math.sqrt(2 / (1 + a1 / amp)) - 1 };
}

/** How many harmonics a glyph shows, and the range its bars cover, dB. */
const ICON_BARS = 8;
const ICON_RANGE_DB = 30;

/**
 * The shape's first harmonics as bars, an SVG path in `wave-icons`' 28x16 viewBox. A
 * drawn cycle of these is indistinct fuzz at 22 px, where the bars still differ.
 */
export function shapeIconPath(h: Harmonics): string {
  const db = Array.from({ length: ICON_BARS }, (_, i) => 20 * Math.log10(Math.hypot(h.re[i + 1]!, h.im[i + 1]!) + 1e-9));
  const top = Math.max(...db);
  let d = '';
  db.forEach((v, i) => {
    const len = 12 * (1 + (v - top) / ICON_RANGE_DB);
    if (len >= 1) d += `M${3.5 + i * 3} 14V${Number((14 - len).toFixed(1))}`;
  });
  return d;
}
