/**
 * The drum-kit **file** (drum-kits.md REQ-a-kit-file-holds-one-or-many): one format
 * for one kit or a set. No `localStorage` and no DOM. The param checks are the preset
 * files' own (`snapshot-validate.ts`), and what an import would do is `planImport`.
 */
import { safeFilename } from '../utils/download';
import { isKitParam, ownKitName } from './drum-kits';
import { KITS_FORMAT, wrongDoor } from './file-formats';
import { cleanName } from './names';
import type { ParamBus } from './params';
import type { Snapshot } from './preset';
import { roundParams } from './serialize';
import { checkSnapshots, fileName, findings } from './snapshot-validate';
import { isObject } from './validate-utils';

const KITS_VERSION = 1;

export interface KitsFile {
  format: typeof KITS_FORMAT;
  version: typeof KITS_VERSION;
  name: string;
  kits: Record<string, Snapshot>;
}

export type KitsParse =
  | { ok: true; name: string; kits: Record<string, Snapshot>; warnings?: string[] }
  | { ok: false; errors: string[] };

export function buildKitsFile(name: string, kits: Record<string, Snapshot>): KitsFile {
  const out: Record<string, Snapshot> = {};
  for (const [n, kit] of Object.entries(kits)) out[n] = roundParams(kit);
  return { format: KITS_FORMAT, version: KITS_VERSION, name, kits: out };
}

export function kitsFilename(name: string): string {
  return `${safeFilename(name, 'kit')}.kits.websynth.json`;
}

/**
 * Read a kit file at the app's door. The shape decides whether it loads; what only
 * `bus` can tell (an unknown id, a value out of range) warns, since the bus clamps and
 * ignores (preset-authoring.md REQ-semantic-severity-is-the-callers-choice).
 */
export function parseKitsPayload(text: string, bus?: ParamBus): KitsParse {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: ['File is not valid JSON: ' + (e as Error).message] };
  }
  return validateKitsPayload(value, bus, { semantics: 'warning' });
}

/**
 * Check a parsed kit file (drum-kit-authoring.md
 * REQ-a-kit-is-checked-strictly-for-its-author). A param that is no kit param is
 * dropped, so a kit can never bring along a song's tempo.
 */
export function validateKitsPayload(
  value: unknown,
  bus?: ParamBus,
  opts?: { semantics?: 'error' | 'warning' },
): KitsParse {
  if (!isObject(value) || value['format'] !== KITS_FORMAT) {
    return { ok: false, errors: [wrongDoor(value) ?? `Not a drum-kit file (expected "format": "${KITS_FORMAT}").`] };
  }
  const raw = value['kits'];
  if (!isObject(raw)) return { ok: false, errors: ['Drum-kit file has no `kits` map.'] };

  const { errors, warnings, sinks } = findings(opts?.semantics ?? 'error');
  // A factory name gets a number, and that must not be a name the file also holds, or
  // one of the two kits is lost. Looked up once per name: the search walks the file's.
  const inFile = new Set(Object.keys(raw).map((key) => cleanName(key)));
  const own = new Map<string, string>();
  for (const name of inFile) own.set(name, ownKitName(name, inFile));
  const checked = checkSnapshots('kits', raw, bus, sinks, {
    belongs: isKitParam,
    otherwise: 'is not part of a drum kit — it is left out',
    noun: 'kit',
    container: 'file',
    nameOf: (key) => own.get(cleanName(key)) ?? '',
  });
  const kits: Record<string, Snapshot> = {};
  for (const [name, kit] of Object.entries(checked)) {
    kits[name] = Object.fromEntries(Object.entries(kit).filter(([id]) => isKitParam(id)));
  }
  if (errors.length === 0 && Object.keys(kits).length === 0) errors.push('Drum-kit file contains no kits.');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, name: fileName(value['name'], 'kits'), kits, ...(warnings.length ? { warnings } : {}) };
}
