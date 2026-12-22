/**
 * The mod matrix's vocabulary and its one routing rule — mod-matrix.md REQ-label-arrays-are-append-only/REQ-per-voice-sources-cannot-drive-bus-destinations.
 *
 * Pure and DOM-free, and deliberately in `state/` rather than `audio/`: the param
 * registry names these labels, the panel greys options with this rule, and the audio
 * layer refuses the same combination. One definition, so the three cannot disagree.
 * (`src/state/lfo-routing.ts` held the exclusive-destination rule, superseded by lfo.md REQ-destinations-are-no-longer-exclusive, in exactly this shape.)
 */

/**
 * APPEND-ONLY. A saved route stores the **index**, so inserting or reordering silently
 * re-targets every preset and song that predates the change. Index 0 must stay `off` —
 * it is the no-op default that keeps pre-matrix sounds unchanged (ADR-006).
 */
export const MOD_SOURCE_LABELS = [
  'off', 'lfo 1', 'lfo 2', 'mod wheel', 'random', 'filter env', 'amp env', 'velocity', 'key',
  'pressure', 'macro a', 'macro b',
];

/** APPEND-ONLY, same reason. Index 0 must stay `none`. */
export const MOD_DEST_LABELS = [
  'none', 'cutoff', 'resonance', 'pitch', 'shape', 'amp', 'drive', 'pan', 'sync', 'fm',
  'morph 1', 'morph 2',
];

/** The six user-assignable rows. LFO 1/2 are rows 0-1 and keep their own params (REQ-eight-rows-two-grandfathered). */
export const MOD_ROWS = 6;

/** Source indices, named so the rules below read as prose. */
export const MOD_SRC = {
  off: 0, lfo1: 1, lfo2: 2, modWheel: 3, random: 4,
  filEnv: 5, ampEnv: 6, velocity: 7, key: 8, pressure: 9,
  macroA: 10, macroB: 11,
} as const;

/** Two values that do nothing until a route reads them: where the XY Pad and a motion
 *  lane enter the matrix (mod-matrix.md REQ-a-macro-is-a-value-with-no-target). */
export const MACRO_PARAMS = ['macro.a', 'macro.b'] as const;

/** The sources that are a `ParamBus` param, so the main thread knows where they are
 *  (mod-matrix.md REQ-a-known-source-shows-its-position). */
export const MOD_SRC_PARAM: Partial<Record<number, string>> = {
  [MOD_SRC.modWheel]: 'master.modWheel',
  [MOD_SRC.macroA]: MACRO_PARAMS[0],
  [MOD_SRC.macroB]: MACRO_PARAMS[1],
};

/** Destination indices. */
export const MOD_DST = {
  none: 0, cutoff: 1, resonance: 2, pitch: 3, shape: 4, amp: 5, drive: 6, pan: 7, sync: 8, fm: 9,
  morph1: 10, morph2: 11,
} as const;

/**
 * Full-scale depth per destination, in that destination's own unit (REQ-depth-is-in-the-destinations-unit).
 *
 * Lives here, with the vocabulary, because **two** things read it and they must not
 * drift: the audio layer scales a route's gain by it, and the faceplate draws its
 * range arc from it. A second copy would let the arc quietly lie about what is heard.
 *
 * This is also the single place ADR-005's rule is enforced — cutoff modulators emit
 * **semitones**, never Hz — rather than it being restated by every contributor.
 */
export const MOD_DEST_SCALE: Record<number, number> = {
  [MOD_DST.cutoff]: 48,        // semitones
  [MOD_DST.resonance]: 4.2,    // the worklet's own range
  [MOD_DST.pitch]: 2400,       // cents
  [MOD_DST.shape]: 1,
  [MOD_DST.amp]: 0.5,          // around the tremolo VCA's base 1.0
  [MOD_DST.drive]: 4,
  [MOD_DST.pan]: 1,
  [MOD_DST.sync]: 48,          // semitones of slave pitch (oscillator-sync.md REQ-sync-is-a-modulation-destination)
  [MOD_DST.fm]: 8,             // FM index, the knob's full range (cross-modulation.md REQ-fm-is-a-modulation-destination)
  [MOD_DST.morph1]: 1,         // custom-waves.md REQ-morph-is-a-modulation-destination
  [MOD_DST.morph2]: 1,
};

/** Sources that exist once per voice, so their route chain must be per-voice too. */
const PER_VOICE_SOURCES: ReadonlySet<number> = new Set([
  MOD_SRC.filEnv, MOD_SRC.ampEnv, MOD_SRC.velocity, MOD_SRC.key, MOD_SRC.pressure,
]);

/**
 * Sources that run 0..1, so a route from one pushes only the way its amount points.
 * The rest (the LFOs, random, key) swing -1..1 and push both ways whatever the sign
 * (mod-matrix.md REQ-a-modulated-knob-shows-its-reach).
 */
const ONE_WAY_SOURCES: ReadonlySet<number> = new Set([
  MOD_SRC.modWheel, MOD_SRC.filEnv, MOD_SRC.ampEnv, MOD_SRC.velocity, MOD_SRC.pressure,
  MOD_SRC.macroA, MOD_SRC.macroB,
]);

/** Destinations that exist once for the whole synth. */
const BUS_WIDE_DESTS: ReadonlySet<number> = new Set([MOD_DST.pan]);

export function isPerVoiceSource(src: number): boolean {
  return PER_VOICE_SOURCES.has(Math.round(src));
}

export function isOneWaySource(src: number): boolean {
  return ONE_WAY_SOURCES.has(Math.round(src));
}

export function isBusWideDest(dst: number): boolean {
  return BUS_WIDE_DESTS.has(Math.round(dst));
}

/**
 * Destination indices that must be greyed out for `src` (REQ-per-voice-sources-cannot-drive-bus-destinations).
 *
 * Eight voices' envelopes summing into one `StereoPannerNode` is mush, not modulation —
 * so a per-voice source may not drive a bus-wide destination. Greyed, never removed:
 * the list must not reflow, and the reason has to be readable without hover
 * (ADR-014 law 6).
 */
export function blockedDests(src: number): number[] {
  return isPerVoiceSource(src) ? [...BUS_WIDE_DESTS] : [];
}
