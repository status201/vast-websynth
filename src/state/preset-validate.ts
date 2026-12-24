import type { ParamBus } from './params';
import type { Snapshot } from './preset';
import { isPatchParam } from './preset-session';
import { isObject } from './validate-utils';
import { cleanName } from './names';
import { checkSnapshot, checkSnapshots, fileName, findings, type SnapshotRules } from './snapshot-validate';

/**
 * The preset/bank **file format** and its validator —
 * `specs/features/preset-authoring.md`. Sibling of `song-validate.ts`, and pure
 * for the same reasons: no `localStorage`, no DOM, so the MCP server's Node
 * bundle can serve it (mcp-server.md REQ-song-core-entry-exports-only-pure-code) and every rule is unit-testable.
 *
 * Two layers, and the difference matters:
 *
 * - **Structural** (no `bus`) — shape only, which is all the *app's* file import
 *   may demand. An id this build has never heard of might simply come from a
 *   newer version, and `ParamBus.restore` ignores it; rejecting the file would
 *   break forward compatibility for no gain.
 * - **Semantic** (with a `bus`) — additionally checks ids against the live
 *   registry and values against each `ParamDef`'s range. This is the *authoring*
 *   contract: an agent writing a sound wants "osc1.shape is not a parameter"
 *   now, not a silently-clamped patch later.
 *
 * Both callers pass a bus, and they want opposite severities (preset-authoring.md REQ-semantic-severity-is-the-callers-choice): the MCP
 * tools take the semantic findings as **errors** — an author wants the file
 * refused until it says what they meant — while `parsePresetPayload`
 * (preset-file.ts) asks for **warnings**, because the importer already has the
 * file and wants it to load. `ParamBus.set` clamps a range and stores an unknown
 * id inertly, so those cost the sound fidelity and nothing else; refusing a whole
 * bank over one is a regression, and forward compatibility depends on not doing
 * it. `ok` is decided by the structural layer either way.
 */

export const PRESET_FORMAT = 'websynth-preset';
export const BANK_FORMAT = 'websynth-preset-bank';
/** The file versions these build (param-catalogue.md — named, like `SONG_VERSION`). */
export const PRESET_VERSION = 1;
export const BANK_VERSION = 1;

export interface PresetFile {
  format: typeof PRESET_FORMAT;
  version: typeof PRESET_VERSION;
  name: string;
  params: Snapshot;
}

export interface PresetBankFile {
  format: typeof BANK_FORMAT;
  version: typeof BANK_VERSION;
  name: string;
  presets: Record<string, Snapshot>;
}

/** A parsed payload, collapsed to one shape: a preset is a one-entry bank. */
export type PresetParse =
  | {
      ok: true;
      kind: 'preset' | 'bank';
      name: string;
      presets: Record<string, Snapshot>;
      /** Non-fatal authoring notes (semantic layer only). */
      warnings?: string[];
    }
  | { ok: false; errors: string[] };

/** How a caller wants the findings that need the registry reported (REQ-semantic-severity-is-the-callers-choice). */
export interface PresetValidateOptions {
  /**
   * An unknown id, an out-of-range value, a fractional choice index.
   * `'error'` (default) refuses the file — the authoring contract the MCP tools
   * hold agents to. `'warning'` accepts it and says what will not survive — what
   * the app's importer wants, since the bus clamps and ignores rather than
   * throwing.
   */
  semantics?: 'error' | 'warning';
}

/** What belongs in a sound, for the shared checks (snapshot-validate.ts). */
const SOUND: SnapshotRules = {
  belongs: isPatchParam,
  // Legal, but loading ignores it (presets.md REQ-a-preset-is-only-a-sound),
  // so whoever wrote it is told rather than left wondering.
  otherwise: 'is not part of a sound (a song setting, the key or the master compressor) — loading this preset ignores it',
};

/**
 * Validate a parsed preset or bank payload. Errors say what was *expected*
 * rather than "invalid" (presets.md REQ-a-malformed-preset-is-refused-with-a-reason) — these files share the
 * `.websynth.json` tail with songs, so a wrong-door mistake is the likely cause
 * and the message should say so.
 */
export function validatePresetPayload(
  value: unknown,
  bus?: ParamBus,
  opts?: PresetValidateOptions,
): PresetParse {
  if (!isObject(value)) {
    return { ok: false, errors: ['File is not a preset or bank (expected a JSON object).'] };
  }
  // The one place severity is decided (REQ-semantic-severity-is-the-callers-choice); below here nothing asks again.
  const { errors, warnings, sinks } = findings(opts?.semantics ?? 'error');

  const format = value['format'];

  if (format === PRESET_FORMAT) {
    const name = fileName(value['name'], 'preset');
    const snap = checkSnapshot('params', value['params'], bus, sinks, SOUND);
    if (!snap) {
      // Keep the pre-existing one-liner for the "no params at all" case, but
      // only when nothing more specific was said: a refusal for a reserved key
      // or an over-limit map explains itself, and replacing it with "no valid
      // params map" tells the user to fix the wrong thing.
      return {
        ok: false,
        errors: errors.length > 0 ? errors : ['Preset file has no valid `params` map of numbers.'],
      };
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, kind: 'preset', name, presets: { [name]: snap }, ...(warnings.length ? { warnings } : {}) };
  }

  if (format === BANK_FORMAT) {
    const name = fileName(value['name'], 'bank');
    const raw = value['presets'];
    if (!isObject(raw)) return { ok: false, errors: ['Bank file has no `presets` map.'] };
    const presets = checkSnapshots('presets', raw, bus, sinks, {
      ...SOUND, noun: 'preset', container: 'bank', nameOf: cleanName,
    });
    if (Object.keys(presets).length === 0 && errors.length === 0) {
      return { ok: false, errors: ['Bank file contains no presets.'] };
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, kind: 'bank', name, presets, ...(warnings.length ? { warnings } : {}) };
  }

  // The most common wrong-door case gets its own sentence.
  if (format === 'websynth-song' || format === 'websynth-song-author') {
    return { ok: false, errors: ['That is a song file — load it from the Song tab’s Import instead.'] };
  }
  return {
    ok: false,
    errors: [`Not a preset or bank file (expected "format": "${PRESET_FORMAT}" or "${BANK_FORMAT}").`],
  };
}

/**
 * Every parameter of a sound at its registered default — the blank canvas a
 * sound is authored over. Deliberately not the whole bus: `transport.bpm`,
 * `seq.on` or the key are not part of a preset, and loading would ignore them
 * (see `isPatchParam`).
 */
export function defaultPatchParams(bus: ParamBus): Snapshot {
  const out: Snapshot = {};
  for (const id of bus.ids()) {
    if (!isPatchParam(id)) continue;
    const def = bus.def(id);
    if (def) out[id] = def.default;
  }
  return out;
}

/**
 * A sparse authored sound → the **complete** patch it means. Without this, a
 * 10-line authored preset would leave every unmentioned parameter at whatever
 * the previously loaded patch left behind — the same non-determinism the
 * factory presets avoid by always setting the full sound (presets.md REQ-a-factory-preset-sets-the-full-sound).
 */
export function expandPresetParams(bus: ParamBus, params: Snapshot): Snapshot {
  return { ...defaultPatchParams(bus), ...params };
}
