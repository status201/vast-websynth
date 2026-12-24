import { roundParams } from './serialize';
import type { Snapshot } from './preset';
import type { ParamBus } from './params';
import { PRESET_FORMAT, BANK_FORMAT, PRESET_VERSION, BANK_VERSION, validatePresetPayload } from './preset-validate';
import type { PresetFile, PresetBankFile, PresetParse } from './preset-validate';
import { safeFilename } from '../utils/download';

/**
 * Preset / bank **files** — presets.md REQ-two-preset-file-shapes through
 * presets.md REQ-a-malformed-preset-is-refused-with-a-reason.
 *
 * Deliberately pure: no `localStorage`, no DOM, no `ParamBus`. What an import would
 * do is `planImport` (`import-plan.ts`, shared with the drum kits).
 *
 * The *format* itself (tags, file shapes, validation) lives one module down in
 * `preset-validate.ts`, which the authoring tools also need with a `ParamBus` in
 * hand — see `specs/features/preset-authoring.md`. It is re-exported here so
 * this module stays the one door for preset files.
 *
 * Vintage naming (REQ-two-preset-file-shapes): a **preset** is one sound, a **bank** is a collection.
 * That is Roland (PATCH/BANK) and Yamaha (VOICE/32-VOICE BANK) usage; "patch"
 * is never used here for a collection.
 */

export { PRESET_FORMAT, BANK_FORMAT, validatePresetPayload } from './preset-validate';
export { sameSnapshot } from './snapshot';
export { planImport } from './import-plan';
export type { ImportPlan, ImportPolicy, ImportStatus, ImportWrite } from './import-plan';
export type {
  PresetFile, PresetBankFile, PresetParse, PresetValidateOptions,
} from './preset-validate';

export function buildPresetFile(name: string, snap: Snapshot): PresetFile {
  return { format: PRESET_FORMAT, version: PRESET_VERSION, name, params: roundParams(snap) };
}

export function buildBankFile(name: string, entries: Record<string, Snapshot>): PresetBankFile {
  const presets: Record<string, Snapshot> = {};
  for (const [n, snap] of Object.entries(entries)) presets[n] = roundParams(snap);
  return { format: BANK_FORMAT, version: BANK_VERSION, name, presets };
}

export function presetFilename(name: string): string {
  return `${safeFilename(name, 'preset')}.preset.websynth.json`;
}

export function bankFilename(name: string): string {
  return `${safeFilename(name, 'bank')}.bank.websynth.json`;
}

/**
 * Parse a preset or bank **file**: JSON-decode, then validate. No `ParamBus` is
 * passed, so this is the *structural* layer only — a file written by a newer
 * build may carry ids this one has never seen, and `restore` ignores them
 * (see preset-validate.ts).
 */
/**
 * The app's door onto the validator (preset-authoring.md REQ-semantic-severity-is-the-callers-choice). Given a `bus`
 * it runs the registry checks too, but asks for them as **warnings**: the bus
 * clamps an out-of-range value and ignores an unknown id, so the sound still
 * loads and refusing the file would be a regression. `ok` is decided by the
 * structural layer, with or without the bus.
 */
export function parsePresetPayload(text: string, bus?: ParamBus): PresetParse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: ['File is not valid JSON: ' + (e as Error).message] };
  }
  return validatePresetPayload(parsed, bus, { semantics: 'warning' });
}

/** Is this payload a preset/bank file? Used by the *song* importer to hand the
 *  user a pointer instead of a generic parse failure (REQ-a-malformed-preset-is-refused-with-a-reason). */
export function describePresetPayload(text: string): 'preset' | 'bank' | null {
  try {
    const f = (JSON.parse(text) as { format?: unknown })?.format;
    if (f === PRESET_FORMAT) return 'preset';
    if (f === BANK_FORMAT) return 'bank';
  } catch { /* not JSON — not our problem */ }
  return null;
}
