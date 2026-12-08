/**
 * Structural validation for imported `.websynth.json` song files.
 *
 * Hand-rolled and dependency-free (ADR-003 — no runtime deps). It mirrors the
 * *additive* loader contract (ADR-007): strict on types / structure / ranges /
 * dimensions, but lenient on the optional per-step fields, so legacy v1 files
 * that `PatternStore.restore` happily defaults still pass here.
 *
 * That leniency is about **shape, never magnitude** (ADR-015): a song is an
 * untrusted document (it arrives by link), and ADR-004 guarantees `PatternStore`
 * will not re-check a range below us — so every bound has to hold here. The
 * numbers live in `limits.ts`. Errors are
 * collected with a path prefix (e.g. `drumBanks[1][3][7].ratchet`) so the import
 * UI can tell the user *what* is wrong instead of a single generic message.
 *
 * The published JSON Schema at `public/schema/websynth-song.schema.json`
 * (served at `/schema/websynth-song.schema.json`) is the machine-readable mirror
 * of these same rules. This validator is the runtime source of truth; the schema
 * is documentation/tooling. Both are pinned to reality by the demo-conformance
 * tests (every demo must pass `validateSongFile`).
 */
import type { SongFile } from './song';
import type { SeqStep, SamplerStep, BendShape } from './patterns';
import { KNOWN_SONG_VERSIONS } from './song-version';
import {
  MIN_BANK_COUNT, MAX_BANK_COUNT, REST, SEQ_LENGTH, SEQ_TRACK_COUNT, DRUM_TRACK_COUNT,
  SAMPLER_SLOT_COUNT, MOTION_TRACK_COUNT, BEND_SHAPES,
} from './patterns';
import { paramIds } from './params';
import { MOTION_XY_LANE, motionTargetAllowed, motionTrackLane } from './motion-lanes';
import {
  MAX_ERRORS, isObject, describeValue as describe, type AddError, checkKeys,
} from './validate-utils';
import {
  MAX_CHAIN_STEPS, MAX_CHAIN_TRANSPOSE, MAX_PARAM_KEYS,
  MICRO_MAX, MIDI_NOTE_MIN, MIDI_NOTE_MAX, MAX_RATCHET, BEND_MAX, STEP_PITCH_MAX, SLICE_MAX} from './limits';

export type SongValidation =
  | { ok: true; file: SongFile; warnings?: string[] }
  | { ok: false; errors: string[] };

/**
 * Every automation target in a song that does not name a live parameter
 * (untrusted-input.md REQ-an-unresolvable-target-warns).
 *
 * `xy`, `motionAssigns` and `motionTracks[].param` are **pointers, not values**.
 * `MotionMachine.write` does `const def = this.bus.def(id); if (!def) return;`,
 * so an id this build does not register is a silent no-op and the lane it drives
 * is dead — one typo (`filter.cuttoff`) used to cost a whole automation lane with
 * no feedback at author time, at import, or anywhere in the UI.
 *
 * Advisory, never a refusal: rejecting would orphan a song authored on a newer
 * build against a parameter added after this one shipped, which is exactly the
 * failure [ADR-007] exists to prevent.
 *
 * Exported because both the validator (below) and the UI's apply path need the
 * same answer, and a second traversal would be a second thing to keep in step.
 * Shape is *not* checked here — a non-string id is the validator's error to
 * report, and reporting it twice in two registers would be noise.
 */
export function unresolvedTargets(file: Pick<SongFile, 'xy' | 'motionAssigns' | 'motionTracks'>): string[] {
  const known = paramIds();
  const out: string[] = [];
  /** `lane` is the motion lane the target drives: a known id that lane may not
   *  target is as dead as an unknown one (motion-lane-mute.md REQ-a-lane-cannot-target-the-machine-or-itself). */
  const check = (path: string, id: unknown, lane: number): void => {
    if (typeof id !== 'string' || id.length === 0) return;
    if (!known.has(id)) out.push(`${path}: unknown parameter "${id}" — that lane will not move`);
    else if (!motionTargetAllowed(lane, id)) {
      out.push(`${path}: "${id}" is off limits to this lane (motion.on, motion.mute, its own mute and a drawn wave's points are) — it will not move`);
    }
  };

  if (file.xy) {
    check('xy.x', file.xy.x, MOTION_XY_LANE);
    check('xy.y', file.xy.y, MOTION_XY_LANE);
  }
  file.motionAssigns?.forEach((a, i) => {
    if (!a) return;
    check(`motionAssigns[${i}].x`, a.x, MOTION_XY_LANE);
    check(`motionAssigns[${i}].y`, a.y, MOTION_XY_LANE);
  });
  file.motionTracks?.forEach((bank, b) => {
    bank?.forEach((t, i) => {
      if (t) check(`motionTracks[${b}][${i}].param`, t.param, motionTrackLane(i));
    });
  });
  return out;
}
type CellValidator = (path: string, value: unknown, add: AddError) => void;


/*
 * The per-step field checks, shared with the authoring dialect (`song-author.ts`
 * imports them). Each reports a bad value and returns the good one. This
 * validator ignores the return and refuses on any report; the dialect keeps the
 * return and imports the rest of the song (ADR-013). Refuse-or-coerce is the
 * caller's decision, so the range and the message are written once
 * (shared-helpers.md).
 */

/** Optional number in [0,1] — absent is fine (loader defaults it), present is checked. */
export function checkUnit(path: string, v: unknown, add: AddError): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
    add(`${path} must be a number 0..1 (got ${describe(v)})`);
    return undefined;
  }
  return v;
}

export function checkRatchet(path: string, v: unknown, add: AddError): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_RATCHET) {
    add(`${path} must be an integer 1..${MAX_RATCHET} (got ${describe(v)})`);
    return undefined;
  }
  return v;
}

/** Signed integer notches, -MICRO_MAX..+MICRO_MAX (step-settings.md REQ-a-step-carries-a-micro-offset). */
export function checkMicro(path: string, v: unknown, add: AddError): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < -MICRO_MAX || v > MICRO_MAX) {
    add(`${path} must be an integer ${-MICRO_MAX}..${MICRO_MAX} (got ${describe(v)})`);
    return undefined;
  }
  return v;
}

/** Seq-only bend: integer semitones within ±BEND_MAX and a known shape
 *  (step-settings.md REQ-a-seq-step-carries-a-bend). Both optional on disk;
 *  returns the fields that passed. */
export function readBend(
  path: string, c: Record<string, unknown>, add: AddError,
): Partial<Pick<SeqStep, 'bend' | 'bendShape'>> {
  const out: Partial<Pick<SeqStep, 'bend' | 'bendShape'>> = {};
  const v = c.bend;
  if (v !== undefined) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < -BEND_MAX || v > BEND_MAX) {
      add(`${path}.bend must be an integer ${-BEND_MAX}..${BEND_MAX} (got ${describe(v)})`);
    } else {
      out.bend = v;
    }
  }
  const s = c.bendShape;
  if (s !== undefined) {
    if (typeof s === 'string' && (BEND_SHAPES as readonly string[]).includes(s)) out.bendShape = s as BendShape;
    else add(`${path}.bendShape must be one of ${BEND_SHAPES.join(', ')} (got ${describe(s)})`);
  }
  return out;
}

/** An optional integer in `min..max`; returns it when it passed. */
function checkIntIn(path: string, v: unknown, min: number, max: number, add: AddError): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    add(`${path} must be an integer ${min}..${max} (got ${describe(v)})`);
    return undefined;
  }
  return v;
}

/** A sampler step's two locks (sampler-step-locks.md REQ-a-sampler-step-carries-two-locks).
 *  Both optional on disk; returns the fields that passed. Shared with the dialect,
 *  which reads them off a sampler hit object, so the two cannot disagree on a bound. */
export function readSamplerLocks(
  path: string, c: Record<string, unknown>, add: AddError,
): Partial<Pick<SamplerStep, 'pitch' | 'slice'>> {
  const out: Partial<Pick<SamplerStep, 'pitch' | 'slice'>> = {};
  const pitch = checkIntIn(`${path}.pitch`, c.pitch, -STEP_PITCH_MAX, STEP_PITCH_MAX, add);
  if (pitch !== undefined) out.pitch = pitch;
  const slice = checkIntIn(`${path}.slice`, c.slice, 0, SLICE_MAX, add);
  if (slice !== undefined) out.slice = slice;
  return out;
}

/** A boolean; with `optional`, absent is fine too. Returns it when it passed. */
export function checkBool(path: string, v: unknown, add: AddError, optional: boolean): boolean | undefined {
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'boolean') {
    add(`${path} must be a boolean (got ${describe(v)})`);
    return undefined;
  }
  return v;
}

/** Shared per-step settings — all optional on disk (additive versioning). */
function checkStepSettings(path: string, c: Record<string, unknown>, add: AddError): void {
  checkUnit(`${path}.velocity`, c.velocity, add);
  checkUnit(`${path}.gate`, c.gate, add);
  checkUnit(`${path}.prob`, c.prob, add);
  checkRatchet(`${path}.ratchet`, c.ratchet, add);
  checkBool(`${path}.tie`, c.tie, add, true);
  checkMicro(`${path}.micro`, c.micro, add);
}

/**
 * Refuse a payload object carrying `__proto__` / `constructor` / `prototype`
 * (untrusted-input.md REQ-reserved-keys-are-refused). Returns true when the object is clean.
 */
const validateSeqStep: CellValidator = (path, value, add) => {
  if (!isObject(value)) { add(`${path} must be an object (got ${describe(value)})`); return; }
  if (!checkKeys(path, value, add)) return;
  checkBool(`${path}.on`, value.on, add, false);
  // Bounded, not merely finite: midiToHz(1e6) is Infinity, and a non-finite
  // AudioParam write throws — which used to escape the clock's tick loop and
  // wedge the transport for good (ADR-015). The authoring dialect already
  // enforced 0..127; this is the canonical format catching up.
  if (typeof value.note !== 'number' || !Number.isInteger(value.note)
    || value.note < MIDI_NOTE_MIN || value.note > MIDI_NOTE_MAX) {
    add(`${path}.note must be an integer MIDI note ${MIDI_NOTE_MIN}..${MIDI_NOTE_MAX} (got ${describe(value.note)})`);
  }
  checkStepSettings(path, value, add);
  readBend(path, value, add);
};

const validateTriggerCell: CellValidator = (path, value, add) => {
  if (!isObject(value)) { add(`${path} must be an object (got ${describe(value)})`); return; }
  if (!checkKeys(path, value, add)) return;
  checkBool(`${path}.on`, value.on, add, false);
  checkStepSettings(path, value, add);
};

/** A trigger cell plus the sampler's locks. A DRUM cell carrying them is tolerated
 *  and never read (validateTriggerCell), the way a trigger cell's `bend` is. */
const validateSamplerStep: CellValidator = (path, value, add) => {
  validateTriggerCell(path, value, add);
  if (isObject(value)) readSamplerLocks(path, value, add);
};

/**
 * A bank array's length, checked as a RANGE rather than an exact count
 * (banks.md REQ-a-machine-owns-its-bank-count, ADR-022). Each machine carries
 * its own count as the length of its own array, so a file may hold anywhere
 * from MIN_BANK_COUNT to MAX_BANK_COUNT banks per machine. Every v1-v7 file has
 * exactly MIN_BANK_COUNT and still passes unchanged.
 */
function checkBankLength(path: string, len: number, add: AddError, noun = 'banks'): void {
  if (len < MIN_BANK_COUNT || len > MAX_BANK_COUNT) {
    add(`${path} must have ${MIN_BANK_COUNT}..${MAX_BANK_COUNT} ${noun} (got ${len})`);
  }
}

const BANKS_PHRASE = `${MIN_BANK_COUNT}..${MAX_BANK_COUNT} banks`;
/** `motionAssigns` is one entry per bank rather than a bank, so it keeps its noun. */
const ENTRIES_PHRASE = `${MIN_BANK_COUNT}..${MAX_BANK_COUNT} entries`;

/** 2-D bank grid: `banks × steps` of cells (the sequencer). */
function check2D(path: string, v: unknown, steps: number, cell: CellValidator, add: AddError): void {
  if (!Array.isArray(v)) { add(`${path} must be an array of ${BANKS_PHRASE} (got ${describe(v)})`); return; }
  checkBankLength(path, v.length, add);
  v.forEach((bank: unknown, b) => {
    if (!Array.isArray(bank)) { add(`${path}[${b}] must be an array of ${steps} steps (got ${describe(bank)})`); return; }
    if (bank.length !== steps) add(`${path}[${b}] must have ${steps} steps (got ${bank.length})`);
    bank.forEach((c: unknown, s) => cell(`${path}[${b}][${s}]`, c, add));
  });
}

/** 3-D bank grid: `banks × rows × steps` of cells (drum + sampler). */
function check3D(path: string, v: unknown, rows: number, steps: number, cell: CellValidator, add: AddError): void {
  if (!Array.isArray(v)) { add(`${path} must be an array of ${BANKS_PHRASE} (got ${describe(v)})`); return; }
  checkBankLength(path, v.length, add);
  v.forEach((bank: unknown, b) => {
    if (!Array.isArray(bank)) { add(`${path}[${b}] must be an array of ${rows} rows (got ${describe(bank)})`); return; }
    if (bank.length !== rows) add(`${path}[${b}] must have ${rows} rows (got ${bank.length})`);
    bank.forEach((row: unknown, t) => {
      if (!Array.isArray(row)) { add(`${path}[${b}][${t}] must be an array of ${steps} steps (got ${describe(row)})`); return; }
      if (row.length !== steps) add(`${path}[${b}][${t}] must have ${steps} steps (got ${row.length})`);
      row.forEach((c: unknown, s) => cell(`${path}[${b}][${t}][${s}]`, c, add));
    });
  });
}

function checkParams(v: unknown, add: AddError): void {
  if (!isObject(v)) { add(`params must be an object of name -> number (got ${describe(v)})`); return; }
  if (!checkKeys('params', v, add)) return;
  const keys = Object.keys(v);
  // Unknown ids stay accepted (ADR-007: a file from a newer build still loads),
  // but the COUNT is bounded — ParamBus keeps unregistered ids in its snapshot,
  // so a payload full of junk keys would otherwise persist through every save.
  if (keys.length > MAX_PARAM_KEYS) {
    add(`params has ${keys.length} entries — the limit is ${MAX_PARAM_KEYS}`);
    return;
  }
  for (const k of keys) {
    const val = v[k];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      add(`params.${k} must be a finite number (got ${describe(val)})`);
    }
  }
}

function checkChain(path: string, v: unknown, optional: boolean, add: AddError): void {
  if (v === undefined) { if (!optional) add(`${path} is required`); return; }
  if (!isObject(v)) { add(`${path} must be an object (got ${describe(v)})`); return; }
  if (!checkKeys(path, v, add)) return;
  checkBool(`${path}.enabled`, v.enabled, add, false);
  const steps = v.steps;
  if (!Array.isArray(steps)) { add(`${path}.steps must be an array (got ${describe(steps)})`); return; }
  if (steps.length < 1) add(`${path}.steps must have at least 1 entry`);
  // Upper bound too: the chain length becomes Arrangement.songBars(), which the
  // transport scrubber turns into one button + listener PER BAR on import — and
  // an array of zeros compresses ~1000:1, so a share link can carry millions.
  if (steps.length > MAX_CHAIN_STEPS) {
    add(`${path}.steps has ${steps.length} entries — the limit is ${MAX_CHAIN_STEPS}`);
    return;
  }
  steps.forEach((s: unknown, i) => {
    // A step is a bank index or the REST sentinel (an empty bar). The bound is
    // the CEILING, not the sibling array's length, on purpose: a chain naming a
    // bank the arrays omit is legal and grows the machine at apply time
    // (banks.md REQ-a-chain-reference-grows-the-machine). It also keeps this
    // check identical to the published JSON schema's, which cannot express
    // "<= the length of a sibling array" at all (ADR-022).
    const ok = typeof s === 'number' && Number.isInteger(s)
      && (s === REST || (s >= 0 && s <= MAX_BANK_COUNT - 1));
    if (!ok) {
      add(`${path}.steps[${i}] must be an integer 0..${MAX_BANK_COUNT - 1} or ${REST} (rest) (got ${describe(s)})`);
    }
  });
}

function checkSampleNames(v: unknown, add: AddError): void {
  if (!Array.isArray(v)) { add(`sampleNames must be an array of ${SAMPLER_SLOT_COUNT} entries (got ${describe(v)})`); return; }
  if (v.length !== SAMPLER_SLOT_COUNT) add(`sampleNames must have ${SAMPLER_SLOT_COUNT} entries (got ${v.length})`);
  v.forEach((n: unknown, i) => {
    if (n !== null && typeof n !== 'string') add(`sampleNames[${i}] must be a string or null (got ${describe(n)})`);
  });
}

/** v3 XY Pad axis assignment — each axis is a non-empty ParamBus id string. */
function checkXy(v: unknown, add: AddError): void {
  if (!isObject(v)) { add(`xy must be an object (got ${describe(v)})`); return; }
  if (!checkKeys('xy', v, add)) return;
  for (const axis of ['x', 'y'] as const) {
    const id = v[axis];
    if (typeof id !== 'string' || id.length === 0) {
      add(`xy.${axis} must be a non-empty string (got ${describe(id)})`);
    }
  }
}

/** v4 motion step — an optional XY anchor; x/y checked only when present. */
const validateMotionStep: CellValidator = (path, value, add) => {
  if (!isObject(value)) { add(`${path} must be an object (got ${describe(value)})`); return; }
  // A motion cell reaches `Object.assign(cell, MOTION_STEP_DEFAULTS, parsed)`
  // exactly like a seq step does (REQ-reserved-keys-are-refused).
  if (!checkKeys(path, value, add)) return;
  checkBool(`${path}.on`, value.on, add, false);
  checkUnit(`${path}.x`, value.x, add);
  checkUnit(`${path}.y`, value.y, add);
};

/**
 * v6 sequencer tracks — MIN_BANK_COUNT..MAX_BANK_COUNT banks × SEQ_TRACK_COUNT entries, each null or
 * 16 SeqSteps. Index 0 must be null: track 1 lives in `seqBanks`, and accepting
 * it here would create two sources of truth for the same notes.
 */
function checkSeqTracks(v: unknown, add: AddError): void {
  if (!Array.isArray(v)) { add(`seqTracks must be an array of ${BANKS_PHRASE} (got ${describe(v)})`); return; }
  checkBankLength('seqTracks', v.length, add);
  v.forEach((bank: unknown, b) => {
    if (bank === null || bank === undefined) return;
    if (!Array.isArray(bank)) { add(`seqTracks[${b}] must be an array (got ${describe(bank)})`); return; }
    if (bank.length > SEQ_TRACK_COUNT) {
      add(`seqTracks[${b}] has ${bank.length} tracks — the sequencer has ${SEQ_TRACK_COUNT}`);
    }
    bank.forEach((track: unknown, t) => {
      if (track === null || track === undefined) return;
      if (t === 0) { add('seqTracks[…][0] must be null — track 1 lives in seqBanks'); return; }
      const path = `seqTracks[${b}][${t}]`;
      if (!Array.isArray(track)) { add(`${path} must be null or an array of steps (got ${describe(track)})`); return; }
      if (track.length !== SEQ_LENGTH) add(`${path} must have ${SEQ_LENGTH} steps (got ${track.length})`);
      track.forEach((cell: unknown, i) => validateSeqStep(`${path}[${i}]`, cell, add));
    });
  });
}

/** v5 extra motion tracks — MIN_BANK_COUNT..MAX_BANK_COUNT banks × up to MOTION_TRACK_COUNT, each null or
 *  { param?, steps: 16 × {on, v?} }. A bank may be SHORT (every v5-v7 file
 *  carries two), which `restore` pads; it may not be long. */
function checkMotionTracks(v: unknown, add: AddError): void {
  if (!Array.isArray(v)) { add(`motionTracks must be an array of ${BANKS_PHRASE} (got ${describe(v)})`); return; }
  checkBankLength('motionTracks', v.length, add);
  v.forEach((bank: unknown, b) => {
    if (bank === null || bank === undefined) return;
    if (!Array.isArray(bank)) { add(`motionTracks[${b}] must be an array (got ${describe(bank)})`); return; }
    // The bound its sibling checkSeqTracks always had. Without it an over-long
    // bank validated clean and was then silently truncated by `restore`, which
    // reads as data loss rather than as a rejected file
    // (motion-sequencer.md REQ-the-motion-track-array-length-is-the-count).
    if (bank.length > MOTION_TRACK_COUNT) {
      add(`motionTracks[${b}] has ${bank.length} tracks — motion has ${MOTION_TRACK_COUNT}`);
    }
    bank.forEach((t: unknown, i) => {
      if (t === null) return;
      const path = `motionTracks[${b}][${i}]`;
      if (!isObject(t)) { add(`${path} must be null or an object (got ${describe(t)})`); return; }
      if (!checkKeys(path, t, add)) return;
      if (t.param !== undefined && (typeof t.param !== 'string' || t.param.length === 0)) {
        add(`${path}.param must be a non-empty string (got ${describe(t.param)})`);
      }
      if (!Array.isArray(t.steps)) { add(`${path}.steps must be an array (got ${describe(t.steps)})`); return; }
      if (t.steps.length !== SEQ_LENGTH) add(`${path}.steps must have ${SEQ_LENGTH} entries (got ${t.steps.length})`);
      t.steps.forEach((cell: unknown, si) => {
        if (!isObject(cell)) { add(`${path}.steps[${si}] must be an object (got ${describe(cell)})`); return; }
        if (!checkKeys(`${path}.steps[${si}]`, cell, add)) return;
        checkBool(`${path}.steps[${si}].on`, cell.on, add, false);
        checkUnit(`${path}.steps[${si}].v`, cell.v, add);
      });
    });
  });
}

/**
 * v7 per-slot transpose — integers in ±MAX_CHAIN_TRANSPOSE, parallel to
 * `seqChain.steps` (arrangement.md REQ-a-seq-slot-carries-a-transpose).
 *
 * A length mismatch is **not** an error: `fitTranspose` pads and truncates on
 * load, so a short or long array is well-defined rather than broken, and
 * refusing it would reject a song a future build might legitimately write.
 * It is bounded here because ADR-004 guarantees nothing below re-checks it, and
 * an unbounded offset reaches `midiToHz` (untrusted-input.md REQ-bounds-in-the-validator-sizes-in-the-codec/REQ-payload-values-are-bounded).
 */
function checkSeqTranspose(v: unknown, add: AddError): void {
  if (!Array.isArray(v)) { add(`seqTranspose must be an array (got ${describe(v)})`); return; }
  // Bounded by the chain limit for the same reason `steps` is: it is sized by
  // the same payload and a million entries is a million entries.
  if (v.length > MAX_CHAIN_STEPS) {
    add(`seqTranspose has ${v.length} entries — the limit is ${MAX_CHAIN_STEPS}`);
    return;
  }
  v.forEach((t: unknown, i) => {
    const ok = typeof t === 'number' && Number.isInteger(t)
      && t >= -MAX_CHAIN_TRANSPOSE && t <= MAX_CHAIN_TRANSPOSE;
    if (!ok) {
      add(`seqTranspose[${i}] must be an integer ${-MAX_CHAIN_TRANSPOSE}..${MAX_CHAIN_TRANSPOSE} semitones (got ${describe(t)})`);
    }
  });
}

/** v4 per-bank axis overrides — MIN_BANK_COUNT..MAX_BANK_COUNT entries, each null or {x?, y?} of ids. */
function checkMotionAssigns(v: unknown, add: AddError): void {
  if (!Array.isArray(v)) { add(`motionAssigns must be an array of ${ENTRIES_PHRASE} (got ${describe(v)})`); return; }
  checkBankLength('motionAssigns', v.length, add, 'entries');
  v.forEach((a: unknown, i) => {
    if (a === null) return;
    if (!isObject(a)) { add(`motionAssigns[${i}] must be null or an object (got ${describe(a)})`); return; }
    if (!checkKeys(`motionAssigns[${i}]`, a, add)) return;
    for (const axis of ['x', 'y'] as const) {
      const id = a[axis];
      if (id !== undefined && (typeof id !== 'string' || id.length === 0)) {
        add(`motionAssigns[${i}].${axis} must be a non-empty string (got ${describe(id)})`);
      }
    }
  });
}

/**
 * Validate a parsed value as a `SongFile`. Returns the (unchanged) value typed
 * as `SongFile` on success, or the list of human-readable errors on failure.
 */
export function validateSongFile(value: unknown): SongValidation {
  if (!isObject(value)) return { ok: false, errors: ['Song must be a JSON object.'] };

  const errors: string[] = [];
  const add: AddError = (msg) => { if (errors.length < MAX_ERRORS) errors.push(msg); };
  const o = value;

  if (o.format !== 'websynth-song') add(`format must be "websynth-song" (got ${describe(o.format)})`);
  if (!KNOWN_SONG_VERSIONS.includes(o.version as number)) {
    add(`version must be one of ${KNOWN_SONG_VERSIONS.join(', ')} (got ${describe(o.version)})`);
  }
  if (typeof o.name !== 'string') add(`name must be a string (got ${describe(o.name)})`);

  checkParams(o.params, add);
  check2D('seqBanks', o.seqBanks, SEQ_LENGTH, validateSeqStep, add);
  check3D('drumBanks', o.drumBanks, DRUM_TRACK_COUNT, SEQ_LENGTH, validateTriggerCell, add);
  checkChain('seqChain', o.seqChain, false, add);
  checkChain('drumChain', o.drumChain, false, add);

  // v2 (optional) — only validated when present, so v1 files still pass.
  if (o.samplerBanks !== undefined) check3D('samplerBanks', o.samplerBanks, SAMPLER_SLOT_COUNT, SEQ_LENGTH, validateSamplerStep, add);
  if (o.samplerChain !== undefined) checkChain('samplerChain', o.samplerChain, true, add);
  if (o.sampleNames !== undefined) checkSampleNames(o.sampleNames, add);

  // v3 (optional) — XY Pad axis assignment; only validated when present.
  if (o.xy !== undefined) checkXy(o.xy, add);

  // v4 (optional) — motion sequencer; only validated when present.
  if (o.motionBanks !== undefined) check2D('motionBanks', o.motionBanks, SEQ_LENGTH, validateMotionStep, add);
  if (o.motionAssigns !== undefined) checkMotionAssigns(o.motionAssigns, add);
  if (o.motionChain !== undefined) checkChain('motionChain', o.motionChain, true, add);
  // v5 (optional) — the extra single-param motion tracks.
  if (o.motionTracks !== undefined) checkMotionTracks(o.motionTracks, add);
  // v6 (optional) — sequencer tracks 2-4 (index 0 is null: track 1 is seqBanks).
  if (o.seqTracks !== undefined) checkSeqTracks(o.seqTracks, add);
  // v7 (optional) — per-slot transpose, parallel to seqChain.steps.
  if (o.seqTranspose !== undefined) checkSeqTranspose(o.seqTranspose, add);

  if (errors.length > 0) return { ok: false, errors };

  // untrusted-input.md REQ-an-unresolvable-target-warns — advisory, and only once the shape is known good, so the traversal
  // can trust the fields it walks. `warnings` is omitted rather than empty when
  // there is nothing to say, so a clean song's result stays deep-equal to its
  // pre-REQ-an-unresolvable-target-warns shape and nothing downstream can start depending on the key.
  const file = value as unknown as SongFile;
  const warnings = unresolvedTargets(file);
  return warnings.length > 0 ? { ok: true, file, warnings } : { ok: true, file };
}
