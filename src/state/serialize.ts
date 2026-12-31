/**
 * Export-precision + default-sparse serialization for songs and presets.
 *
 * Pure and dependency-free. Optimization happens **only here**, at the
 * serialization boundary — live `ParamBus` / `PatternStore` state stays
 * full-precision (rounding `bus.set` would change the live instrument for zero
 * benefit; DSP cost is independent of a float's mantissa). See
 * `specs/decisions/adr-011-export-precision-and-default-sparse-serialization.md`.
 *
 * The transforms, applied by `compactSongForExport` (1 and 3 alone, as
 * `compactParams`, for presets):
 *   1. Round every number to {@link EXPORT_SIG_FIGS} significant figures —
 *      inaudible (the UI shows ~2), but kills needless digits. Sig-figs, not
 *      fixed decimals, so tiny exp-taper values survive (attack 0.00003025, not 0).
 *   2. Drop step-cell fields equal to their *restore* default, so a dead drum cell
 *      collapses to `{ on: false }`. The asymmetry below is dictated by how
 *      `PatternStore.restore` re-expands each machine.
 *   3. Leave out an oscillator's drawing when every point is 0
 *      (custom-waves.md REQ-an-empty-drawing-is-not-saved), and a user scale
 *      without notes (user-scales.md REQ-an-empty-user-scale-is-not-saved).
 *
 * The output is the *canonical compact* form: `fromJSON(toJSON(x))` deep-equals
 * `compactSongForExport(x)` (not raw `x`); full fidelity is restored by
 * `apply()` / `restore` spreading defaults back under the sparse cells. The
 * compaction is idempotent, so re-exporting an already-compact file is a no-op.
 */
import type { SongFile, ChainData } from './song';
import type { SeqStep, TriggerCell, SamplerStep, MotionStep, MotionTrackStep } from './patterns';
import {
  TRIGGER_CELL_DEFAULTS, SAMPLER_STEP_DEFAULTS, SEQ_EXTRA_DEFAULTS, motionTrackDepth, motionTrackIsEmpty,
} from './patterns';
import { DRAW_OSCS, SHAPE_POINTS, drawPointId } from './osc-waves';
import { USER_SCALE_IDS } from './user-scale';

/** Significant figures kept for every exported number. */
export const EXPORT_SIG_FIGS = 4;

/** Round to {@link EXPORT_SIG_FIGS} sig-figs; pass non-finite values through. */
export function roundNum(n: number): number {
  return Number.isFinite(n) ? Number(n.toPrecision(EXPORT_SIG_FIGS)) : n;
}

/** Round every value of a param snapshot, keeping every key. */
export function roundParams(params: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(params)) out[k] = roundNum(v);
  return out;
}

/**
 * A song's or preset's params as they are written: rounded, without the 32 points
 * of an oscillator nobody drew on. Any point off 0 keeps that whole drawing,
 * whichever wave is selected (custom-waves.md REQ-an-empty-drawing-is-not-saved).
 * An empty user scale goes the same way.
 */
export function compactParams(params: Record<string, number>): Record<string, number> {
  const out = roundParams(params);
  for (const osc of DRAW_OSCS) {
    const ids = Array.from({ length: SHAPE_POINTS }, (_, i) => drawPointId(osc, i));
    if (ids.some((id) => (out[id] ?? 0) !== 0)) continue;
    for (const id of ids) delete out[id];
  }
  for (const id of USER_SCALE_IDS) if (out[id] === 0) delete out[id];
  return out;
}

/**
 * Seq step → sparse object. `restore` spreads only `SEQ_EXTRA_DEFAULTS`
 * (prob/ratchet/tie/micro/bend/bendShape) and `apply` does not reset the store
 * first, so on/note/velocity/gate are **always** kept; only the extras drop when
 * default.
 */
function compactSeqStep(s: SeqStep): Record<string, unknown> {
  const out: Record<string, unknown> = {
    on: s.on,
    note: s.note,
    velocity: roundNum(s.velocity),
    gate: roundNum(s.gate),
  };
  const prob = roundNum(s.prob ?? SEQ_EXTRA_DEFAULTS.prob);
  if (prob !== SEQ_EXTRA_DEFAULTS.prob) out.prob = prob;
  const ratchet = s.ratchet ?? SEQ_EXTRA_DEFAULTS.ratchet;
  if (ratchet !== SEQ_EXTRA_DEFAULTS.ratchet) out.ratchet = ratchet;
  const tie = s.tie ?? SEQ_EXTRA_DEFAULTS.tie;
  if (tie !== SEQ_EXTRA_DEFAULTS.tie) out.tie = tie;
  // An integer notch count, so no roundNum: micro must survive EXPORT_SIG_FIGS
  // exactly (step-settings.md REQ-a-step-carries-a-micro-offset).
  const micro = s.micro ?? SEQ_EXTRA_DEFAULTS.micro;
  if (micro !== SEQ_EXTRA_DEFAULTS.micro) out.micro = micro;
  // Integer semitones and a word — neither is rounded, and both drop at their
  // default so a pre-bend file re-exports byte-identical
  // (step-settings.md REQ-a-seq-step-carries-a-bend).
  const bend = s.bend ?? SEQ_EXTRA_DEFAULTS.bend;
  if (bend !== SEQ_EXTRA_DEFAULTS.bend) out.bend = bend;
  const bendShape = s.bendShape ?? SEQ_EXTRA_DEFAULTS.bendShape;
  if (bendShape !== SEQ_EXTRA_DEFAULTS.bendShape) out.bendShape = bendShape;
  return out;
}

/**
 * Drum/sampler cell → sparse object. `restore` spreads the full
 * `TRIGGER_CELL_DEFAULTS`, so keep `on` and drop every other default field —
 * a dead cell becomes `{ on: false }`.
 */
function compactTriggerCell(c: TriggerCell): Record<string, unknown> {
  const out: Record<string, unknown> = { on: c.on };
  const velocity = roundNum(c.velocity ?? TRIGGER_CELL_DEFAULTS.velocity);
  if (velocity !== TRIGGER_CELL_DEFAULTS.velocity) out.velocity = velocity;
  const gate = roundNum(c.gate ?? TRIGGER_CELL_DEFAULTS.gate);
  if (gate !== TRIGGER_CELL_DEFAULTS.gate) out.gate = gate;
  const prob = roundNum(c.prob ?? TRIGGER_CELL_DEFAULTS.prob);
  if (prob !== TRIGGER_CELL_DEFAULTS.prob) out.prob = prob;
  const ratchet = c.ratchet ?? TRIGGER_CELL_DEFAULTS.ratchet;
  if (ratchet !== TRIGGER_CELL_DEFAULTS.ratchet) out.ratchet = ratchet;
  const tie = c.tie ?? TRIGGER_CELL_DEFAULTS.tie;
  if (tie !== TRIGGER_CELL_DEFAULTS.tie) out.tie = tie;
  // Integer notches — deliberately not rounded (step-settings.md REQ-a-step-carries-a-micro-offset).
  const micro = c.micro ?? TRIGGER_CELL_DEFAULTS.micro;
  if (micro !== TRIGGER_CELL_DEFAULTS.micro) out.micro = micro;
  return out;
}

/**
 * Sampler step → the trigger cell's sparse object plus its two locks, each
 * dropped at 0 (sampler-step-locks.md REQ-a-sampler-step-carries-two-locks).
 * Integers, so not rounded. A drum cell goes through {@link compactTriggerCell}
 * and so never writes a lock it cannot play.
 */
function compactSamplerStep(c: SamplerStep): Record<string, unknown> {
  const out = compactTriggerCell(c);
  const pitch = c.pitch ?? SAMPLER_STEP_DEFAULTS.pitch;
  if (pitch !== SAMPLER_STEP_DEFAULTS.pitch) out.pitch = pitch;
  const slice = c.slice ?? SAMPLER_STEP_DEFAULTS.slice;
  if (slice !== SAMPLER_STEP_DEFAULTS.slice) out.slice = slice;
  return out;
}

/**
 * Motion step → sparse object. `restore` spreads `MOTION_STEP_DEFAULTS`, so a
 * dead step collapses to `{ on: false }` (its parked x/y are cosmetic and not
 * worth the bytes); a live anchor keeps on/x/y rounded.
 */
function compactMotionStep(s: MotionStep): Record<string, unknown> {
  if (!s.on) return { on: false };
  return { on: true, x: roundNum(s.x), y: roundNum(s.y) };
}

/** Chain lane — bank indices are integers; just clone (no rounding needed). */
function cloneChain(c: ChainData): ChainData {
  return { enabled: c.enabled, steps: [...c.steps] };
}

/**
 * The canonical compact form of a song, ready for `JSON.stringify`. Rounds
 * params, sparsifies every bank cell, and preserves the optional v2 fields'
 * presence (so a v1 file does not grow sampler keys).
 */
export function compactSongForExport(file: SongFile): Record<string, unknown> {
  const out: Record<string, unknown> = {
    format: file.format,
    version: file.version,
    name: file.name,
    params: compactParams(file.params),
    seqBanks: file.seqBanks.map((bank) => bank.map(compactSeqStep)),
    drumBanks: file.drumBanks.map((bank) => bank.map((row) => row.map(compactTriggerCell))),
    seqChain: cloneChain(file.seqChain),
    drumChain: cloneChain(file.drumChain),
  };
  if (file.seqTracks !== undefined) {
    // Tracks 2-4 (index 0 is null — track 1 is seqBanks). An empty track stays
    // null, so a one-track song adds nothing but four nulls per bank.
    out.seqTracks = file.seqTracks.map((bank) =>
      (bank ?? []).map((row) => (row ? row.map(compactSeqStep) : null)));
  }
  if (file.samplerBanks !== undefined) {
    out.samplerBanks = file.samplerBanks.map((bank) => bank.map((row) => row.map(compactSamplerStep)));
  }
  if (file.samplerChain !== undefined) out.samplerChain = cloneChain(file.samplerChain);
  if (file.sampleNames !== undefined) out.sampleNames = [...file.sampleNames];
  // v14, and only when a user scale has a name (user-scales.md REQ-scale-names-belong-to-the-song).
  if (file.scaleNames?.some((n) => n)) out.scaleNames = [...file.scaleNames];
  if (file.xy !== undefined) out.xy = { x: file.xy.x, y: file.xy.y };
  if (file.motionBanks !== undefined) {
    out.motionBanks = file.motionBanks.map((bank) => bank.map(compactMotionStep));
  }
  if (file.motionAssigns !== undefined) {
    out.motionAssigns = file.motionAssigns.map((a) => (a ? { ...a } : null));
  }
  if (file.motionChain !== undefined) out.motionChain = cloneChain(file.motionChain);
  if (file.motionTracks !== undefined) {
    // Two trims, both ADR-011 default-sparse. Within a bank, a track that is
    // unassigned AND empty writes as null rather than 16 dead cells. Across the
    // bank, the trailing nulls go entirely: the array's LENGTH is how many lanes
    // the bank carries (motion-sequencer.md REQ-the-motion-track-array-length-is-the-count), floored at
    // two so that every song written before there were four still exports
    // byte-for-byte — which is what keeps the committed demos from churning.
    out.motionTracks = file.motionTracks.map((bank) =>
      (bank ?? []).slice(0, motionTrackDepth(bank)).map((t) => {
        if (motionTrackIsEmpty(t)) return null;
        const cells = t!.steps.map((s: MotionTrackStep) => (s.on ? { on: true, v: roundNum(s.v) } : { on: false }));
        return t!.param ? { param: t!.param, steps: cells } : { steps: cells };
      }));
  }
  // v7 — and only when it carries information. An all-zero array is what every
  // pre-v7 song has, so dropping it is what keeps those files byte-identical
  // through this function (song-file.md REQ-song-file-v7-adds-slot-transpose, ADR-011 default-sparse).
  if (file.seqTranspose?.some((t) => t !== 0)) out.seqTranspose = [...file.seqTranspose];
  return out;
}
