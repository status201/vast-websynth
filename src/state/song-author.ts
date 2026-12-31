/**
 * The compact *authoring dialect* — an input-only song format
 * (`format: "websynth-song-author"`) that `Song.parse` expands into a
 * canonical `SongFile` — stamped with the lowest version (v3 up) that can hold
 * what was authored (REQ-the-emitted-version-is-the-lowest-that-fits) — before
 * `validateSongFile` runs. It exists so AI
 * agents (and terse humans) can author a working song in ~40 lines instead
 * of the 576+ literal grid cells the canonical format requires. Nothing ever
 * serializes this dialect — see specs/features/song-authoring-dialect.md and
 * ADR-013 (input-only).
 *
 * Pure: imports only modules that are pure themselves (and *type-only* `song.ts`), so
 * the MCP server's Node
 * bundle can include it without dragging in `song.ts`'s import.meta.glob
 * demo registration.
 */
import type { SongFile, ChainData } from './song';
import type { SeqStep, TriggerCell, SamplerStep, MotionStep, MotionAssign, MotionTrack } from './patterns';
import {
  MIN_BANK_COUNT,
  MAX_BANK_COUNT,
  BANK_LABELS,
  SEQ_LENGTH,
  SEQ_TRACK_COUNT,
  DRUM_TRACK_COUNT,
  SAMPLER_SLOT_COUNT,
  REST,
  TRIGGER_CELL_DEFAULTS,
  SAMPLER_STEP_DEFAULTS,
  MOTION_STEP_DEFAULTS,
  MOTION_TRACK_COUNT,
  MOTION_TRACK_LABELS,
  MIN_MOTION_TRACK_COUNT,
  motionTrackDepth,
  makeMotionTrack,
  highestChainBank,
} from './patterns';
import {
  validateSongFile, checkUnit, checkRatchet, checkMicro, checkBool, readBend, readSamplerLocks,
  type SongValidation,
} from './song-validate';
import { MAX_CHAIN_STEPS, MAX_CHAIN_DEPTH, MAX_CHAIN_TRANSPOSE } from './limits';
import {
  MAX_ERRORS, isObject, describeValue as describe, type AddError,
} from './validate-utils';

import { AUTHOR_FORMAT, AUTHOR_VERSION } from './song-author-format';
import { LEVEL_KEYS, upgradeChannelStrips } from './channel-strip';
import { BIPOLAR_SWING_VERSION, drivesSwing } from './swing-motion';
import { TRUE_PEAK_VERSION } from './limiter-ceiling';
import { USER_SCALES_VERSION, drivesScale } from './scale-motion';
import { USER_SCALE_IDS, userBankOf } from './user-scale';
import { USER_SCALE_COUNT } from '../utils/music';
// The routing test lives on the boot path; this module is the lazy expander
// (song-authoring-dialect.md REQ-the-expander-loads-with-the-first-author-file).
export { AUTHOR_FORMAT, AUTHOR_VERSION, isAuthorSong } from './song-author-format';

/**
 * The bank ceiling SongFile v8 shipped with (A..H). `MAX_BANK_COUNT` has since
 * moved on (v9: A..P), so the version ladder keeps the old number here: a song
 * within it stays a v8 file an older build can still open; one past it is v9
 * (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits).
 * Frozen history, not a tunable — never raise it.
 */
const V8_BANK_CEILING = 8;

/** Defaults for an authored seq step that is ON (off steps get the same + note 60). */
const SEQ_ON_DEFAULTS = { velocity: 0.85, gate: 0.5, prob: 1, ratchet: 1, tie: false, micro: 0 };

const ALLOWED_KEYS = new Set([
  'format', 'version', 'name', 'params',
  'seq', 'drums', 'sampler', 'motion',
  'seqChain', 'drumChain', 'samplerChain', 'motionChain', 'motionTracks',
  'seqTranspose', // v7 — the explicit form of seqChain's "A+5" suffix (REQ-motion-baselines-are-unchanged)
  'sampleNames', 'xy',
  'scaleNames', // v14 — the user scales' names
  '$schema', // tolerated so schema-aware editors/agents can self-reference
]);

/** Canonical grid keys — their presence means the agent mixed the two formats. */
const CANONICAL_KEYS = ['seqBanks', 'drumBanks', 'samplerBanks', 'motionBanks'] as const;

/** Normalized drum-track aliases → track index (kick/snare/hats/toms/clap). */
const DRUM_ALIASES: Record<string, number> = {
  kick: 0,
  snare: 1,
  chat: 2, hat: 2, hihat: 2, closedhat: 2,
  ohat: 3, openhat: 3,
  ltom: 4, lowtom: 4,
  mtom: 5, midtom: 5,
  htom: 6, hightom: 6,
  clap: 7,
};

const DRUM_KEY_HELP =
  'kick, snare, chat/hat/hihat/closedhat, ohat/openhat, ltom/lowtom, mtom/midtom, htom/hightom, clap, or "0".."7"';
const SAMPLER_KEY_HELP = 's1..s8 or "0".."7"';


/* ---------------- note parsing ---------------- */

const NOTE_RE = /^([A-Ga-g])([#b]?)(-?\d+)$/;
const LETTER_SEMIS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/**
 * Note name → MIDI number with C4 = 60 (so C-1 = 0, G9 = 127).
 * Returns null when the string is not a note name at all.
 */
function noteNameToMidi(s: string): number | null {
  const m = NOTE_RE.exec(s);
  if (!m) return null;
  const semi = LETTER_SEMIS[m[1]!.toLowerCase()]!;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const octave = Number(m[3]);
  return (octave + 1) * 12 + semi + acc;
}

/** Parse a note value (number or name) into MIDI 0..127; adds an error and returns null when invalid. */
function parseNote(path: string, v: unknown, add: AddError): number | null {
  let midi: number | null = null;
  if (typeof v === 'number') {
    midi = v;
  } else if (typeof v === 'string') {
    midi = noteNameToMidi(v);
    if (midi === null) {
      add(`${path} must be a note name like "A2"/"C#4"/"Db3" or a MIDI number (got ${describe(v)})`);
      return null;
    }
  } else {
    add(`${path} must be a MIDI number 0..127 or a note name string (got ${describe(v)})`);
    return null;
  }
  if (!Number.isFinite(midi) || midi < 0 || midi > 127) {
    add(`${path} is out of MIDI range 0..127 (got ${describe(v)})`);
    return null;
  }
  return midi;
}

/* ---------------- per-step settings ---------------- */

// The field checks are the canonical validator's own (song-validate.ts):
// the dialect keeps what they return and drops what they report (ADR-013).

interface StepOverrides {
  velocity?: number;
  gate?: number;
  prob?: number;
  ratchet?: number;
  tie?: boolean;
  micro?: number;
}

/** The per-step settings a bank, a track or a step may carry — the keys
 *  {@link readOverrides} understands. One list, so the three "is that a bank
 *  field?" checks below cannot drift apart. */
const STEP_SETTING_KEYS = ['velocity', 'gate', 'prob', 'ratchet', 'tie', 'micro'] as const;
/** …plus the note list, for the `{notes: […], …}` bank-defaults form. */
const SEQ_NOTES_BANK_KEYS: readonly string[] = ['notes', ...STEP_SETTING_KEYS];
/** …plus the track list, for the `{tracks: […], …}` multi-track form (REQ-bank-settings-cascade-into-tracks). */
const SEQ_BANK_SETTING_KEYS: readonly string[] = ['tracks', ...STEP_SETTING_KEYS];

/** Pull the optional velocity/gate/prob/ratchet/tie/micro overrides off an object. */
function readOverrides(path: string, o: Record<string, unknown>, add: AddError): StepOverrides {
  const out: StepOverrides = {};
  const velocity = checkUnit(`${path}.velocity`, o.velocity, add);
  if (velocity !== undefined) out.velocity = velocity;
  const gate = checkUnit(`${path}.gate`, o.gate, add);
  if (gate !== undefined) out.gate = gate;
  const prob = checkUnit(`${path}.prob`, o.prob, add);
  if (prob !== undefined) out.prob = prob;
  const ratchet = checkRatchet(`${path}.ratchet`, o.ratchet, add);
  if (ratchet !== undefined) out.ratchet = ratchet;
  const tie = checkBool(`${path}.tie`, o.tie, add, true);
  if (tie !== undefined) out.tie = tie;
  const micro = checkMicro(`${path}.micro`, o.micro, add);
  if (micro !== undefined) out.micro = micro;
  return out;
}

/* ---------------- seq banks ---------------- */

function emptySeqStep(): SeqStep {
  return { on: false, note: 60, ...SEQ_ON_DEFAULTS, bend: 0, bendShape: 'scoop' };
}

function makeEmptySeqBank(): SeqStep[] {
  return Array.from({ length: SEQ_LENGTH }, emptySeqStep);
}

/** Expand one positional seq entry (null | midi | "A2" | {note, ...}) into a cell. */
function expandSeqEntry(
  path: string,
  entry: unknown,
  bankDefaults: StepOverrides,
  add: AddError,
): SeqStep {
  const cell = { ...emptySeqStep(), ...bankDefaults };
  if (entry === null || entry === undefined) return cell;
  if (typeof entry === 'number' || typeof entry === 'string') {
    const midi = parseNote(path, entry, add);
    if (midi === null) return cell;
    cell.on = true;
    cell.note = midi;
    return cell;
  }
  if (isObject(entry)) {
    if (entry.note === undefined) {
      add(`${path}.note is required in a step object (got ${describe(entry.note)})`);
      return cell;
    }
    const midi = parseNote(`${path}.note`, entry.note, add);
    Object.assign(cell, readOverrides(path, entry, add), readBend(path, entry, add));
    if (midi === null) return cell;
    cell.on = true;
    cell.note = midi;
    return cell;
  }
  add(`${path} must be null (rest), a MIDI number, a note name, or a step object (got ${describe(entry)})`);
  return cell;
}

/**
 * Expand one seq bank — positional array or the {notes, ...defaults} form.
 *
 * `inherited` carries the settings a surrounding `{tracks: […]}` bank set for
 * all of its tracks (REQ-bank-settings-cascade-into-tracks). Precedence runs outward-in, nearest wins:
 * bank → track → step.
 */
function expandSeqBank(
  path: string,
  bank: unknown,
  add: AddError,
  inherited: StepOverrides = {},
): SeqStep[] {
  let entries: unknown[];
  let bankDefaults: StepOverrides = inherited;
  if (Array.isArray(bank)) {
    entries = bank;
  } else if (isObject(bank)) {
    if (!Array.isArray(bank.notes)) {
      add(`${path}.notes must be an array of steps (got ${describe(bank.notes)})`);
      return makeEmptySeqBank();
    }
    for (const k of Object.keys(bank)) {
      if (!SEQ_NOTES_BANK_KEYS.includes(k)) {
        add(`${path}.${k} is not a bank field (allowed: ${SEQ_NOTES_BANK_KEYS.join(', ')})`);
      }
    }
    entries = bank.notes;
    // The track's own settings win over the ones it inherited from the bank.
    bankDefaults = { ...inherited, ...readOverrides(path, bank, add) };
  } else {
    add(`${path} must be an array of steps or a {notes: [...]} object (got ${describe(bank)})`);
    return makeEmptySeqBank();
  }
  if (entries.length > SEQ_LENGTH) {
    add(`${path} has ${entries.length} steps — a bank holds at most ${SEQ_LENGTH} (short banks are rest-padded)`);
  }
  const out = makeEmptySeqBank();
  for (let i = 0; i < Math.min(entries.length, SEQ_LENGTH); i++) {
    out[i] = expandSeqEntry(`${path}[${i}]`, entries[i], bankDefaults, add);
  }
  // Rest-padding still carries the bank defaults so gate/velocity stay uniform
  // if the user later toggles a padded step on in the UI.
  for (let i = entries.length; i < SEQ_LENGTH; i++) {
    out[i] = { ...emptySeqStep(), ...bankDefaults };
  }
  return out;
}

/**
 * One bank, four tracks (sequencer.md REQ-four-tracks-per-bank). A bank entry is either a plain
 * note list — the pre-v6 form, which lands on track 1 and keeps every existing
 * dialect song byte-identical — or `{ tracks: [list, list, …] }` for chords and
 * counter-lines.
 */
function expandSeqBankTracks(path: string, v: unknown, add: AddError): SeqStep[][] {
  const bank: SeqStep[][] = Array.from({ length: SEQ_TRACK_COUNT }, makeEmptySeqBank);
  if (v === undefined || v === null) return bank;
  // Only a `tracks` key means the multi-track form; every other object is the
  // pre-existing bank-defaults form ({ notes, gate, velocity, … }), which stays
  // exactly as it was and lands on track 1.
  if (isObject(v) && !Array.isArray(v) && v.tracks !== undefined) {
    // Bank-level step settings cascade into every track that does not set its
    // own (REQ-bank-settings-cascade-into-tracks). They used to be a hard error here, which cost the shorthand
    // exactly where a song gets musical: a three-track chord bank had to repeat
    // the same `gate` three times.
    for (const k of Object.keys(v)) {
      if (!SEQ_BANK_SETTING_KEYS.includes(k)) {
        add(`${path}.${k} is not a bank field (allowed: tracks, ${STEP_SETTING_KEYS.join(', ')})`);
      }
    }
    const inherited = readOverrides(path, v, add);
    const tracks = v.tracks;
    if (!Array.isArray(tracks)) {
      add(`${path}.tracks must be an array of up to ${SEQ_TRACK_COUNT} note lists (got ${describe(tracks)})`);
      return bank;
    }
    if (tracks.length > SEQ_TRACK_COUNT) {
      add(`${path}.tracks has ${tracks.length} tracks — the sequencer has ${SEQ_TRACK_COUNT}`);
    }
    for (let t = 0; t < Math.min(tracks.length, SEQ_TRACK_COUNT); t++) {
      bank[t] = expandSeqBank(`${path}.tracks[${t}]`, tracks[t], add, inherited);
    }
    return bank;
  }
  bank[0] = expandSeqBank(path, v, add);
  return bank;
}

function expandSeqBanks(v: unknown, add: AddError): SeqStep[][][] {
  const banks: SeqStep[][][] = Array.from({ length: MIN_BANK_COUNT },
    () => Array.from({ length: SEQ_TRACK_COUNT }, makeEmptySeqBank));
  if (v === undefined) return banks;
  if (!Array.isArray(v)) {
    add(`seq must be an array of up to ${MAX_BANK_COUNT} banks (got ${describe(v)})`);
    return banks;
  }
  if (v.length > MAX_BANK_COUNT) add(`seq has ${v.length} banks — the most is ${MAX_BANK_COUNT} (A..${BANK_LABELS[MAX_BANK_COUNT - 1]})`);
  for (let b = 0; b < Math.min(v.length, MAX_BANK_COUNT); b++) {
    banks[b] = expandSeqBankTracks(`seq[${b}]`, v[b], add);
  }
  return banks;
}

/* ---------------- drum / sampler hit banks ---------------- */

/** A blank grid of `rows` lanes, each cell a copy of `defaults` — the drums'
 *  `TRIGGER_CELL_DEFAULTS`, the sampler's `SAMPLER_STEP_DEFAULTS`. */
function makeTriggerGrid<T extends TriggerCell>(rows: number, defaults: T): T[][] {
  return Array.from({ length: rows }, () =>
    Array.from({ length: SEQ_LENGTH }, () => ({ ...defaults })),
  );
}

/** Resolve a drum track key (aliases) or sampler slot key (s1..s8) to a row index. */
function resolveRowKey(kind: 'drums' | 'sampler', key: string, rows: number): number | null {
  const norm = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^\d+$/.test(norm)) {
    const i = Number(norm);
    return i < rows ? i : null;
  }
  // hasOwn: "constructor" is on every object, and is no drum.
  if (kind === 'drums') return Object.hasOwn(DRUM_ALIASES, norm) ? DRUM_ALIASES[norm]! : null;
  const m = /^s([1-8])$/.exec(norm);
  return m ? Number(m[1]) - 1 : null;
}

/** Expand one hit-list bank ({kick:[0,4,8,12], ...}) onto a default trigger grid. */
function expandHitBank<T extends TriggerCell>(
  kind: 'drums' | 'sampler',
  path: string,
  bank: unknown,
  rows: number,
  defaults: T,
  add: AddError,
): T[][] {
  const grid = makeTriggerGrid(rows, defaults);
  if (!isObject(bank)) {
    add(`${path} must be an object mapping ${kind === 'drums' ? 'track names' : 'slots'} to hit lists (got ${describe(bank)})`);
    return grid;
  }
  const keyHelp = kind === 'drums' ? DRUM_KEY_HELP : SAMPLER_KEY_HELP;
  for (const [key, hits] of Object.entries(bank)) {
    const row = resolveRowKey(kind, key, rows);
    if (row === null) {
      add(`${path}.${key} is not a valid ${kind === 'drums' ? 'drum track' : 'sampler slot'} — use ${keyHelp}`);
      continue;
    }
    if (!Array.isArray(hits)) {
      add(`${path}.${key} must be an array of hits (got ${describe(hits)})`);
      continue;
    }
    hits.forEach((hit: unknown, h) => {
      const hitPath = `${path}.${key}[${h}]`;
      let step: unknown = hit;
      let overrides: StepOverrides & Partial<Pick<SamplerStep, 'pitch' | 'slice'>> = {};
      if (isObject(hit)) {
        step = hit.step;
        overrides = readOverrides(hitPath, hit, add);
        // The sampler's locks, on the hit only (sampler-step-locks.md
        // REQ-a-sampler-step-carries-two-locks). A drum hit's are ignored, as its
        // `bend` is: refusing would break a file that loaded before the locks.
        if (kind === 'sampler') Object.assign(overrides, readSamplerLocks(hitPath, hit, add));
      }
      if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step >= SEQ_LENGTH) {
        add(`${hitPath}${isObject(hit) ? '.step' : ''} must be an integer step 0..${SEQ_LENGTH - 1} (got ${describe(step)})`);
        return;
      }
      const cell = grid[row]?.[step];
      if (cell) Object.assign(cell, { on: true }, overrides);
    });
  }
  return grid;
}

function expandHitBanks<T extends TriggerCell>(
  kind: 'drums' | 'sampler',
  v: unknown,
  rows: number,
  defaults: T,
  add: AddError,
): T[][][] {
  const banks: T[][][] = Array.from({ length: MIN_BANK_COUNT }, () => makeTriggerGrid(rows, defaults));
  if (v === undefined) return banks;
  if (!Array.isArray(v)) {
    add(`${kind} must be an array of up to ${MAX_BANK_COUNT} banks (got ${describe(v)})`);
    return banks;
  }
  if (v.length > MAX_BANK_COUNT) add(`${kind} has ${v.length} banks — the most is ${MAX_BANK_COUNT} (A..${BANK_LABELS[MAX_BANK_COUNT - 1]})`);
  for (let b = 0; b < Math.min(v.length, MAX_BANK_COUNT); b++) {
    banks[b] = expandHitBank(kind, `${kind}[${b}]`, v[b], rows, defaults, add);
  }
  return banks;
}

/* ---------------- motion banks ---------------- */

function makeEmptyMotionBank(): MotionStep[] {
  return Array.from({ length: SEQ_LENGTH }, () => ({ ...MOTION_STEP_DEFAULTS }));
}

/** Read an optional per-bank axis override ({x?, y?} of param-id strings). */
function readMotionAssign(path: string, v: unknown, add: AddError): MotionAssign | null {
  if (v === undefined) return null;
  if (!isObject(v)) {
    add(`${path} must be an object like {"x": "<param id>", "y": "<param id>"} (got ${describe(v)})`);
    return null;
  }
  const out: MotionAssign = {};
  for (const axis of ['x', 'y'] as const) {
    const id = v[axis];
    if (id === undefined) continue;
    if (typeof id !== 'string' || id.length === 0) {
      add(`${path}.${axis} must be a non-empty param id string (got ${describe(id)})`);
      continue;
    }
    out[axis] = id;
  }
  return out.x || out.y ? out : null;
}

/** Expand one motion anchor {step, x, y} onto the bank grid. */
function expandMotionAnchor(path: string, v: unknown, bank: MotionStep[], add: AddError): void {
  if (!isObject(v)) {
    add(`${path} must be an anchor object {"step": 0..${SEQ_LENGTH - 1}, "x": 0..1, "y": 0..1} (got ${describe(v)})`);
    return;
  }
  const step = v.step;
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step >= SEQ_LENGTH) {
    add(`${path}.step must be an integer 0..${SEQ_LENGTH - 1} (got ${describe(step)})`);
    return;
  }
  const x = checkUnit(`${path}.x`, v.x, add);
  const y = checkUnit(`${path}.y`, v.y, add);
  if (v.x === undefined) add(`${path}.x is required (0..1)`);
  if (v.y === undefined) add(`${path}.y is required (0..1)`);
  if (x === undefined || y === undefined) return;
  const cell = bank[step];
  if (cell) Object.assign(cell, { on: true, x, y });
}

/** Expand one motion bank — an anchor list, or {assign?, steps: [anchors]}. */
function expandMotionBank(
  path: string,
  v: unknown,
  add: AddError,
): { steps: MotionStep[]; assign: MotionAssign | null } {
  const bank = makeEmptyMotionBank();
  let anchors: unknown = v;
  let assign: MotionAssign | null = null;
  if (isObject(v)) {
    for (const k of Object.keys(v)) {
      if (!['assign', 'steps'].includes(k)) {
        add(`${path}.${k} is not a motion bank field (allowed: assign, steps)`);
      }
    }
    assign = readMotionAssign(`${path}.assign`, v.assign, add);
    anchors = v.steps;
  }
  if (anchors === undefined) return { steps: bank, assign };
  if (!Array.isArray(anchors)) {
    add(`${path} must be an array of anchors or {assign, steps: [...]} (got ${describe(anchors)})`);
    return { steps: bank, assign };
  }
  anchors.forEach((a: unknown, i) => expandMotionAnchor(`${path}[${i}]`, a, bank, add));
  return { steps: bank, assign };
}

/**
 * Expand one extra single-param track: `{ param, steps: [{step, v}, …] }` or
 * null. An unassigned/empty track expands to null so the canonical file stays
 * default-sparse (motion-sequencer.md REQ-song-file-v5-adds-motion-tracks).
 */
function expandMotionTrack(path: string, v: unknown, add: AddError): MotionTrack | null {
  if (v === null || v === undefined) return null;
  if (!isObject(v)) {
    add(`${path} must be null or {param, steps: [...]} (got ${describe(v)})`);
    return null;
  }
  for (const k of Object.keys(v)) {
    if (!['param', 'steps'].includes(k)) {
      add(`${path}.${k} is not a motion track field (allowed: param, steps)`);
    }
  }
  const track = makeMotionTrack();
  if (v.param !== undefined) {
    if (typeof v.param !== 'string' || v.param.length === 0) {
      add(`${path}.param must be a ParamBus id string (got ${describe(v.param)})`);
    } else {
      track.param = v.param;
    }
  }
  if (v.steps !== undefined) {
    if (!Array.isArray(v.steps)) {
      add(`${path}.steps must be an array of {step, v} anchors (got ${describe(v.steps)})`);
    } else {
      v.steps.forEach((a: unknown, i) => {
        const ap = `${path}.steps[${i}]`;
        if (!isObject(a)) { add(`${ap} must be an object {step, v} (got ${describe(a)})`); return; }
        const step = a.step;
        if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step >= SEQ_LENGTH) {
          add(`${ap}.step must be an integer 0..${SEQ_LENGTH - 1} (got ${describe(step)})`);
          return;
        }
        const value = a.v;
        if (typeof value !== 'number' || !(value >= 0 && value <= 1)) {
          add(`${ap}.v must be a number 0..1 (got ${describe(value)})`);
          return;
        }
        Object.assign(track.steps[step]!, { on: true, v: value });
      });
    }
  }
  if (!track.param && !track.steps.some((c) => c.on)) return null;
  return track;
}

function expandMotionTracks(v: unknown, add: AddError): (MotionTrack | null)[][] | undefined {
  if (v === undefined) return undefined;
  const blankBank = (): (MotionTrack | null)[] =>
    Array<MotionTrack | null>(MOTION_TRACK_COUNT).fill(null);
  const out: (MotionTrack | null)[][] = Array.from({ length: MIN_BANK_COUNT }, blankBank);
  if (!Array.isArray(v)) {
    add(`motionTracks must be an array of up to ${MAX_BANK_COUNT} banks (got ${describe(v)})`);
    return out;
  }
  if (v.length > MAX_BANK_COUNT) add(`motionTracks has ${v.length} banks — the most is ${MAX_BANK_COUNT} (A..${BANK_LABELS[MAX_BANK_COUNT - 1]})`);
  for (let b = 0; b < Math.min(v.length, MAX_BANK_COUNT); b++) {
    const bank = v[b];
    if (bank === null || bank === undefined) continue;
    if (!Array.isArray(bank)) {
      add(`motionTracks[${b}] must be an array of up to ${MOTION_TRACK_COUNT} tracks (got ${describe(bank)})`);
      continue;
    }
    if (bank.length > MOTION_TRACK_COUNT) {
      add(`motionTracks[${b}] has ${bank.length} tracks — motion has ${MOTION_TRACK_COUNT}`
        + ` (${MOTION_TRACK_LABELS.join(', ')})`);
    }
    // Grow FIRST: `out` is pre-sized to the floor, so a fifth authored bank would
    // otherwise be an indexed write into an element that does not exist. The sibling
    // expanders escape this only because they assign whole banks, which auto-extends.
    while (out.length <= b) out.push(blankBank());
    for (let t = 0; t < Math.min(bank.length, MOTION_TRACK_COUNT); t++) {
      out[b]![t] = expandMotionTrack(`motionTracks[${b}][${t}]`, bank[t], add);
    }
  }
  // Trim each bank to its lane depth, exactly as the exporter does
  // (motion-sequencer.md REQ-the-motion-track-array-length-is-the-count). `blankBank` pads to the
  // machine's width so the indexed writes above are safe; emitting that width
  // would make every dialect song that uses only A and B expand to a file two
  // nulls wider than the one it expanded to before there were four lanes.
  return out.map((bank) => bank.slice(0, motionTrackDepth(bank)));
}

function expandMotionBanks(
  v: unknown,
  add: AddError,
): { banks: MotionStep[][]; assigns: (MotionAssign | null)[] } {
  const banks: MotionStep[][] = Array.from({ length: MIN_BANK_COUNT }, makeEmptyMotionBank);
  const assigns: (MotionAssign | null)[] = Array(MIN_BANK_COUNT).fill(null);
  if (v === undefined) return { banks, assigns };
  if (!Array.isArray(v)) {
    add(`motion must be an array of up to ${MAX_BANK_COUNT} banks (got ${describe(v)})`);
    return { banks, assigns };
  }
  if (v.length > MAX_BANK_COUNT) add(`motion has ${v.length} banks — the most is ${MAX_BANK_COUNT} (A..${BANK_LABELS[MAX_BANK_COUNT - 1]})`);
  for (let b = 0; b < Math.min(v.length, MAX_BANK_COUNT); b++) {
    const r = expandMotionBank(`motion[${b}]`, v[b], add);
    banks[b] = r.steps;
    assigns[b] = r.assign;
  }
  return { banks, assigns };
}

/* ---------------- chains ---------------- */

const CHAIN_HELP =
  `a string of bank letters A..${BANK_LABELS[MAX_BANK_COUNT - 1]} ("." or "-" = rest), an array of bank indices (-1 = rest), or {enabled, steps}`;

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';

/**
 * Scan a chain string into slots and their transposes
 * (song-authoring-dialect.md REQ-a-chain-letter-may-carry-a-transpose): `"A A+5 A+7 A+3"`.
 *
 * A **scanner**, not a per-character loop, because `+`/`-` and the digits after
 * a letter belong to that letter — and whitespace stays insignificant, so
 * `"A+5A+7"` must parse the same as `"A+5 A+7"`.
 *
 * The one genuine ambiguity is `-`, which is both the rest character and a
 * minus sign. It is resolved by lookahead: a sign is only a sign when a **digit
 * follows it**. So `"A-3"` is A down three semitones, while `"A-"` is A then a
 * rest — and neither reading can be reached by accident.
 */
function scanChainString(
  path: string,
  raw: string,
  add: AddError,
  allowTranspose: boolean,
): { steps: number[]; transpose: number[] } {
  const src = raw.replace(/\s+/g, '');
  const steps: number[] = [];
  const transpose: number[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    i++;
    let slot: number;
    if (ch === '.' || ch === '-') {
      slot = REST;
    } else {
      const idx = ch.toUpperCase().charCodeAt(0) - 65; // 'A' -> 0
      if (idx < 0 || idx >= MAX_BANK_COUNT) {
        add(`${path} has an invalid bank letter "${ch}" — use A..${BANK_LABELS[MAX_BANK_COUNT - 1]}, "." or "-" for a rest`);
        continue;
      }
      slot = idx;
    }

    let semis = 0;
    const sign = src[i];
    if ((sign === '+' || sign === '-') && isDigit(src[i + 1])) {
      let j = i + 1;
      while (isDigit(src[j])) j++;
      const magnitude = Number(src.slice(i + 1, j));
      i = j;
      if (!allowTranspose) {
        // Named, not silently dropped: a transpose that parses and then does
        // nothing is exactly the failure this whole change set exists to remove.
        add(`${path} cannot carry a transpose ("${sign}${magnitude}") — only seqChain is pitched`);
      } else if (slot === REST) {
        add(`${path} has a transpose on a rest ("${ch}${sign}${magnitude}") — a rest has no note to shift`);
      } else if (magnitude > MAX_CHAIN_TRANSPOSE) {
        add(`${path} transpose ${sign}${magnitude} is out of range — at most ${MAX_CHAIN_TRANSPOSE} semitones`);
      } else {
        semis = sign === '-' ? -magnitude : magnitude;
      }
    }
    steps.push(slot);
    transpose.push(semis);
  }
  return { steps, transpose };
}

/**
 * A `seqChain` plus its per-slot transposes (song-authoring-dialect.md REQ-a-chain-letter-may-carry-a-transpose). Only the string form
 * carries the `+n` suffix; the array and object forms are numbers, so they take
 * a parallel `seqTranspose` key at the top level instead.
 */
function expandSeqChain(
  v: unknown,
  topTranspose: unknown,
  add: AddError,
): { chain: ChainData; transpose: number[] } {
  let chainOk = true;
  const chain = expandChain('seqChain', v, (m) => { chainOk = false; add(m); }, 0, true);
  let transpose = chainTransposeOf(chain);
  if (topTranspose !== undefined) {
    if (!Array.isArray(topTranspose)) {
      add(`seqTranspose must be an array of semitone offsets (got ${describe(topTranspose)})`);
    } else if (topTranspose.length > chain.steps.length) {
      // Extra offsets have no slot to go to. A chain already refused has no real
      // slot count to compare with, so it is reported alone.
      if (chainOk) {
        add(`seqTranspose has ${topTranspose.length} entries but `
          + (v === undefined ? 'there is no seqChain — add one with a slot per entry'
            : `seqChain has ${chain.steps.length} — one offset per slot`));
      }
    } else {
      // An explicit key wins over anything a string suffix produced; mixing the
      // two is not an error, it just has an obvious precedence.
      transpose = chain.steps.map((_, i) => {
        const t = topTranspose[i];
        if (t === undefined) return 0;
        const ok = typeof t === 'number' && Number.isInteger(t)
          && t >= -MAX_CHAIN_TRANSPOSE && t <= MAX_CHAIN_TRANSPOSE;
        if (!ok) {
          add(`seqTranspose[${i}] must be an integer ${-MAX_CHAIN_TRANSPOSE}..${MAX_CHAIN_TRANSPOSE} (got ${describe(t)})`);
          return 0;
        }
        return t;
      });
    }
  }
  return { chain, transpose };
}

/** The transposes `scanChainString` stashed on a chain, sized to its steps. */
function chainTransposeOf(chain: ChainData): number[] {
  const src = chainTranspose.get(chain) ?? [];
  return chain.steps.map((_, i) => src[i] ?? 0);
}

/**
 * Side-channel for the transposes a chain string carried.
 *
 * `expandChain` returns `ChainData`, which is the *canonical* shape and must not
 * grow a field the format does not have (`seqTranspose` is a sibling of
 * `seqChain`, never a member — song-file.md REQ-song-file-v7-adds-slot-transpose). A `WeakMap` keyed on the
 * returned object keeps the parse result reachable without widening that type or
 * threading an out-parameter through the recursive `{steps: {...}}` form.
 */
const chainTranspose = new WeakMap<ChainData, number[]>();

function expandChain(
  path: string,
  v: unknown,
  add: AddError,
  depth = 0,
  allowTranspose = false,
): ChainData {
  if (v === undefined) return { enabled: false, steps: [0] };
  // `{steps: {steps: {…}}}` recurses through the isObject branch below, so a
  // deeply nested payload would blow the stack before any length check ran.
  if (depth > MAX_CHAIN_DEPTH) {
    add(`${path} is nested more than ${MAX_CHAIN_DEPTH} levels deep`);
    return { enabled: false, steps: [0] };
  }
  if (typeof v === 'string') {
    const compact = v.replace(/\s+/g, '');
    if (compact.length === 0) {
      add(`${path} must not be an empty string — ${CHAIN_HELP}`);
      return { enabled: false, steps: [0] };
    }
    // Bound the *input* before scanning, not the slot count after: a transpose
    // suffix makes a slot several characters wide, so the character length is
    // the only pre-scan bound, and it is the one that caps the work done.
    if (compact.length > MAX_CHAIN_STEPS) {
      add(`${path} has ${compact.length} characters — the limit is ${MAX_CHAIN_STEPS}`);
      return { enabled: false, steps: [0] };
    }
    const { steps, transpose } = scanChainString(path, compact, add, allowTranspose);
    const chain: ChainData = { enabled: true, steps: steps.length > 0 ? steps : [0] };
    if (transpose.some((t) => t !== 0)) chainTranspose.set(chain, transpose);
    return chain;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) {
      add(`${path} must have at least 1 entry`);
      return { enabled: false, steps: [0] };
    }
    if (v.length > MAX_CHAIN_STEPS) {
      add(`${path} has ${v.length} entries — the limit is ${MAX_CHAIN_STEPS}`);
      return { enabled: false, steps: [0] };
    }
    const steps: number[] = [];
    v.forEach((s: unknown, i) => {
      const ok = typeof s === 'number' && Number.isInteger(s) && (s === REST || (s >= 0 && s <= MAX_BANK_COUNT - 1));
      if (!ok) {
        add(`${path}[${i}] must be an integer 0..${MAX_BANK_COUNT - 1} or ${REST} (rest) (got ${describe(s)})`);
        return;
      }
      steps.push(s);
    });
    return { enabled: true, steps: steps.length > 0 ? steps : [0] };
  }
  if (isObject(v)) {
    if (typeof v.enabled !== 'boolean') add(`${path}.enabled must be a boolean (got ${describe(v.enabled)})`);
    const inner = expandChain(path + '.steps', v.steps === undefined ? [0] : v.steps, add, depth + 1, allowTranspose);
    const chain: ChainData = { enabled: v.enabled === true, steps: inner.steps };
    // The object form wraps a string form, so carry any suffixes it parsed
    // through the rebuild — `{enabled: true, steps: "A+5 A+7"}` is legal.
    const inherited = chainTranspose.get(inner);
    if (inherited) chainTranspose.set(chain, inherited);
    return chain;
  }
  add(`${path} must be ${CHAIN_HELP} (got ${describe(v)})`);
  return { enabled: false, steps: [0] };
}

/* ---------------- top level ---------------- */

function expandParams(v: unknown, add: AddError): Record<string, number> {
  if (v === undefined) return {};
  if (!isObject(v)) {
    add(`params must be an object of param id -> number (got ${describe(v)})`);
    return {};
  }
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      add(`params.${k} must be a finite number (got ${describe(val)})`);
      continue;
    }
    out[k] = val;
  }
  return out;
}

/** `sampleNames` or `scaleNames`, padded to `count`; `room` says what holds that many. */
function expandNames(
  key: string, v: unknown, count: number, room: string, add: AddError,
): (string | null)[] {
  const out: (string | null)[] = Array(count).fill(null);
  if (v === undefined) return out;
  if (!Array.isArray(v)) {
    add(`${key} must be an array of up to ${count} entries (got ${describe(v)})`);
    return out;
  }
  if (v.length > count) add(`${key} has ${v.length} entries — ${room}`);
  for (let i = 0; i < Math.min(v.length, count); i++) {
    const n: unknown = v[i];
    if (n !== null && typeof n !== 'string') {
      add(`${key}[${i}] must be a string or null (got ${describe(n)})`);
      continue;
    }
    out[i] = n as string | null;
  }
  return out;
}

/**
 * Expand an authoring-dialect value into a canonical `SongFile`, stamped with the
 * lowest version (v3..v9) that can hold it.
 * Validates in authoring terms first (path-prefixed, capped errors), expands,
 * then runs `validateSongFile` as the final gate. Input-only: nothing ever
 * serializes the dialect back out (ADR-013).
 */
export function expandAuthorSong(value: unknown): SongValidation {
  if (!isObject(value)) return { ok: false, errors: ['Author song must be a JSON object.'] };

  const errors: string[] = [];
  const add: AddError = (msg) => { if (errors.length < MAX_ERRORS) errors.push(msg); };
  const o = value;

  if (o.format !== AUTHOR_FORMAT) add(`format must be "${AUTHOR_FORMAT}" (got ${describe(o.format)})`);
  if (o.version !== AUTHOR_VERSION) add(`version must be ${AUTHOR_VERSION} (got ${describe(o.version)})`);
  if (typeof o.name !== 'string') add(`name must be a string (got ${describe(o.name)})`);

  // Form-mixing is the likeliest agent failure: canonical grids in an author
  // file get a pointed redirect, not a generic unknown-key error.
  for (const k of CANONICAL_KEYS) {
    if (k in o) {
      add(`"${k}" is a full-form websynth-song field. The author dialect uses "seq"/"drums"/"sampler" hit lists — or set format to "websynth-song" for a full-form file.`);
    }
  }
  for (const k of Object.keys(o)) {
    if (!ALLOWED_KEYS.has(k) && !(CANONICAL_KEYS as readonly string[]).includes(k)) {
      add(`unknown field "${k}" (allowed: ${[...ALLOWED_KEYS].filter((a) => a !== '$schema').join(', ')})`);
    }
  }

  const params = expandParams(o.params, add);
  const seqBanks = expandSeqBanks(o.seq, add);
  const drumBanks = expandHitBanks('drums', o.drums, DRUM_TRACK_COUNT, TRIGGER_CELL_DEFAULTS, add);
  const { chain: seqChain, transpose: seqTranspose } =
    expandSeqChain(o.seqChain, o.seqTranspose, add);
  const drumChain = expandChain('drumChain', o.drumChain, add);

  // Sampler fields are emitted only when the author supplied sampler content,
  // mirroring how a v1/v2 canonical file simply lacks them.
  const hasSampler = o.sampler !== undefined || o.samplerChain !== undefined || o.sampleNames !== undefined;
  const samplerBanks = hasSampler ? expandHitBanks('sampler', o.sampler, SAMPLER_SLOT_COUNT, SAMPLER_STEP_DEFAULTS, add) : undefined;
  const samplerChain = hasSampler ? expandChain('samplerChain', o.samplerChain, add) : undefined;
  const sampleNames = hasSampler
    ? expandNames('sampleNames', o.sampleNames, SAMPLER_SLOT_COUNT, `the sampler has ${SAMPLER_SLOT_COUNT} slots`, add)
    : undefined;
  const scaleNames = expandNames('scaleNames', o.scaleNames, USER_SCALE_COUNT, `there are ${USER_SCALE_COUNT} user scales`, add);

  // Motion fields likewise appear only when the author supplied motion content.
  const hasMotion = o.motion !== undefined || o.motionChain !== undefined
    || o.motionTracks !== undefined;
  const motion = hasMotion ? expandMotionBanks(o.motion, add) : undefined;
  const motionChain = hasMotion ? expandChain('motionChain', o.motionChain, add) : undefined;
  const motionTracks = expandMotionTracks(o.motionTracks, add);

  // xy passes through; validated lightly here so the error names the author file.
  if (o.xy !== undefined) {
    if (!isObject(o.xy)) {
      add(`xy must be an object like {"x": "<param id>", "y": "<param id>"} (got ${describe(o.xy)})`);
    } else {
      for (const axis of ['x', 'y'] as const) {
        const id = o.xy[axis];
        if (typeof id !== 'string' || id.length === 0) {
          add(`xy.${axis} must be a non-empty param id string (got ${describe(id)})`);
        }
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  // song-authoring-dialect.md REQ-machines-with-content-auto-enable: a machine whose banks carry hits auto-enables, unless the author
  // set its on/off param explicitly — seq.on/drum.on/sampler.on default to 0
  // and Song.apply resets params first, so the song would import silent.
  const hasHits = (banks: { on: boolean }[][]): boolean =>
    banks.some((row) => row.some((step) => step.on));
  const autoEnable = (id: string, on: boolean) => {
    if (params[id] === undefined && on) params[id] = 1;
  };
  autoEnable('seq.on', hasHits(seqBanks.flat()));
  autoEnable('drum.on', hasHits(drumBanks.flat()));
  if (samplerBanks) autoEnable('sampler.on', hasHits(samplerBanks.flat()));
  const trackHasAnchors = (motionTracks ?? []).some((bank) =>
    bank.some((t) => t?.param && t.steps.some((c) => c.on)));
  if (motion) autoEnable('motion.on', hasHits([motion.banks.flat()]) || trackHasAnchors);

  // v8/v9: does any machine need more than `ceiling` banks? A machine needs them
  // when it CARRIES them — only the count matters, not whether the extra banks
  // hold anything; an author who wrote five banks gets five back (banks.md
  // REQ-a-machine-owns-its-bank-count) — or when a chain NAMES one, even with the
  // arrays stopping short: that reference is legal and grows the machine on load
  // (banks.md REQ-a-chain-reference-grows-the-machine), so it is grown content with
  // no array length to give it away. Stamped lower, the file meets an older build
  // as "steps[i] must be an integer 0..3" (or 0..7) — the corrupt-looking error each
  // bump exists to replace (ADR-022).
  const bankCounts = [
    seqBanks.length, drumBanks.length, samplerBanks?.length ?? 0,
    motion?.banks.length ?? 0, motionTracks?.length ?? 0,
  ];
  const chains = [seqChain, drumChain, samplerChain, motionChain];
  const needsMoreBanksThan = (ceiling: number): boolean =>
    bankCounts.some((n) => n > ceiling)
    || chains.some((c) => highestChainBank(c?.steps) >= ceiling);
  // v8 grew a machine past the floor; v9 past v8's own ceiling.
  const anyMachineGrown = needsMoreBanksThan(MIN_BANK_COUNT);
  const anyMachinePastV8 = needsMoreBanksThan(V8_BANK_CEILING);
  // ...and the same shape one level in: a motion bank using a lane past the
  // serialized floor. The expander pads every bank to MOTION_TRACK_COUNT, so the
  // array's own length says nothing — the DEPTH is what carries the fact
  // (motion-sequencer.md REQ-the-motion-track-array-length-is-the-count). Stamped v5, a song using
  // lane C would be ACCEPTED by a build that only knows two lanes, which would
  // then drop it in silence; v8 is refused outright, which is the whole point of
  // the rung (ADR-022).
  const anyMotionTrackGrown = (motionTracks ?? [])
    .some((bank) => motionTrackDepth(bank) > MIN_MOTION_TRACK_COUNT);
  // v10: a sampler step carrying a lock. An older build would drop it and play the
  // whole slot on every step (song-file.md REQ-song-file-v10-adds-sampler-step-locks).
  const anySamplerLock = (samplerBanks ?? [])
    .some((bank) => bank.some((row) => row.some((c) => c.pitch !== 0 || c.slice !== 0)));

  const file: SongFile = {
    format: 'websynth-song',
    // The lowest version that can hold what was authored — so a simple song
    // still expands to the same v3 file it always did (ADR-007). Each bump adds a
    // NEW TOP rung; replacing an existing one with SONG_VERSION would make every
    // simple song jump version (recipes/evolve-the-song-format.md).
    // v11: a song that names a LEVEL key speaks the channel strip's current
    // meaning and must not be upgraded; one naming only a <lane>.master stays
    // below, so a file authored before the split keeps its meaning (channel-strip.md
    // REQ-the-upgrade-runs-at-every-door).
    version: LEVEL_KEYS.some((k) => Object.prototype.hasOwnProperty.call(params, k))
      ? 11
      : anySamplerLock
      ? 10
      : anyMachinePastV8
      ? 9
      : anyMachineGrown || anyMotionTrackGrown
      ? 8
      : seqTranspose.some((t) => t !== 0)
        ? 7
        : seqBanks.some((bank) => bank.slice(1).some((row) => row.some((st) => st.on)))
          ? 6 : motionTracks ? 5 : motion ? 4 : 3,
    name: o.name as string,
    params,
    // Track 1 in the v1-v5 field; 2-4 only when used (sequencer.md REQ-song-file-v6-adds-seq-tracks).
    seqBanks: seqBanks.map((bank) => bank[0]!),
    ...(seqBanks.some((bank) => bank.slice(1).some((row) => row.some((st) => st.on)))
      ? {
        seqTracks: seqBanks.map((bank) =>
          bank.map((row, t) => (t === 0 || !row.some((st) => st.on) ? null : row))),
      }
      : {}),
    drumBanks,
    seqChain,
    drumChain,
  };
  if (samplerBanks && samplerChain && sampleNames) {
    file.samplerBanks = samplerBanks;
    file.samplerChain = samplerChain;
    file.sampleNames = sampleNames;
  }
  if (o.xy !== undefined) file.xy = o.xy as SongFile['xy'];
  if (motion && motionChain) {
    file.motionBanks = motion.banks;
    file.motionAssigns = motion.assigns;
    file.motionChain = motionChain;
  }
  if (motionTracks) file.motionTracks = motionTracks;
  // Only when it says something, matching capture()/compactSongForExport — an
  // all-zero array would push every song to v7 for no behaviour (REQ-motion-baselines-are-unchanged).
  if (seqTranspose.some((t) => t !== 0)) file.seqTranspose = seqTranspose;
  if (scaleNames.some((n) => n)) file.scaleNames = scaleNames;

  // The top rungs (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits,
  // REQ-a-top-rung-speaks-every-current-meaning).
  // v14: a user scale is one an older build cannot hold, and an author reads scale
  // motion across the whole list, so either is stamped where it is not rescaled on load.
  // v13: an author's limiter ceiling is in dBTP, so naming one is stamped where an
  // authored 0 is not moved to -1 on load. v12: an author reads swing on the
  // bipolar range, so a negative swing or any swing motion is stamped where it is
  // not rescaled on load. Any stamp speaks the current meaning of all. A file
  // still below v11 is moved onto the channel strip first, as its load would have
  // done, so no stamp skips that upgrade.
  const names = (id: string): boolean => Object.prototype.hasOwnProperty.call(params, id);
  const usesUserScale = userBankOf(Math.round(params['scale.type'] ?? 0)) >= 0
    || USER_SCALE_IDS.some((id) => (params[id] ?? 0) !== 0) || file.scaleNames !== undefined;
  const stamp = usesUserScale || drivesScale(file)
    ? USER_SCALES_VERSION
    : names('fx.master.limit.ceiling')
    ? TRUE_PEAK_VERSION
    : (params['transport.swing'] ?? 0) < 0 || drivesSwing(file)
      ? BIPOLAR_SWING_VERSION
      : 0;
  const out = stamp
    ? { ...upgradeChannelStrips(file), version: stamp as SongFile['version'] }
    : file;

  // Final gate: the expansion must yield a file the canonical validator accepts.
  return validateSongFile(out);
}
