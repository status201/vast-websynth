/**
 * The checks every file of param values goes through: a preset, a bank and a drum-kit
 * file (preset-authoring.md, drum-kits.md REQ-a-kit-file-holds-one-or-many). Pure, so
 * the MCP server's Node bundle can carry it (mcp-server.md REQ-song-core-entry-exports-only-pure-code).
 */
import type { ParamBus } from './params';
import type { Snapshot } from './preset';
import { MAX_ERRORS, isObject, describeValue, type AddError, checkKeys } from './validate-utils';
import { MAX_PARAM_KEYS, RESERVED_KEYS } from './limits';
import { cleanName } from './names';

/**
 * Where a finding goes. `structural` always refuses the file; `outside`
 * always only warns; `semantic` is whichever of the two the caller asked for
 * (preset-authoring.md REQ-semantic-severity-is-the-callers-choice) — which is the only knob, so it is resolved once, by the entry point.
 */
export interface Sinks {
  structural: AddError;
  semantic: AddError;
  outside: AddError;
}

/** A validator's two lists, capped at `MAX_ERRORS` each, and the sinks that fill them. */
export function findings(semantics: 'error' | 'warning'): { errors: string[]; warnings: string[]; sinks: Sinks } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const add: AddError = (msg) => { if (errors.length < MAX_ERRORS) errors.push(msg); };
  const warn: AddError = (msg) => { if (warnings.length < MAX_ERRORS) warnings.push(msg); };
  return {
    errors,
    warnings,
    sinks: { structural: add, semantic: semantics === 'warning' ? warn : add, outside: warn },
  };
}

/** Which params the file is about. */
export interface SnapshotRules {
  belongs(id: string): boolean;
  /** Said of a param that does not belong: `<path> <otherwise>.` */
  otherwise: string;
}

/**
 * One `{id: number}` map. Returns the snapshot, or null when the value is not
 * even a map. `bus` turns on the semantic layer.
 */
export function checkSnapshot(
  path: string,
  raw: unknown,
  bus: ParamBus | undefined,
  sinks: Sinks,
  rules: SnapshotRules,
): Snapshot | null {
  if (!isObject(raw)) {
    sinks.structural(`${path} must be a map of parameter id -> number (got ${describeValue(raw)}).`);
    return null;
  }
  // The same two guards the song validator puts on its `params` map
  // (untrusted-input.md REQ-reserved-keys-are-refused / REQ-payload-values-are-bounded). These values
  // reach the bus the same way a song's params do, and the bus KEEPS unregistered
  // ids in its snapshot — so an unbounded junk map would ride into every later save.
  // The authless MCP `validate_preset` endpoint runs this too.
  if (!checkKeys(path, raw, sinks.structural)) return null;
  const entries = Object.entries(raw);
  if (entries.length > MAX_PARAM_KEYS) {
    sinks.structural(`${path} has ${entries.length} parameters — the limit is ${MAX_PARAM_KEYS}.`);
    return null;
  }
  const snap: Snapshot = {};
  for (const [id, value] of entries) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      sinks.structural(`${path}."${id}" must be a finite number (got ${describeValue(value)}).`);
      continue;
    }
    snap[id] = value;
    if (!bus) continue;

    const def = bus.def(id);
    if (!def) {
      sinks.semantic(`${path}."${id}" is not a parameter of this synth.`);
      continue;
    }
    if (value < def.min || value > def.max) {
      sinks.semantic(`${path}."${id}" must be ${def.min}..${def.max} (got ${value}).`);
    } else if (def.labels && def.labels.length > 0 && !Number.isInteger(value)) {
      // A choice parameter's value IS the index into its label list; a fraction
      // lands between two settings and behaves like neither.
      const map = def.labels.map((l, i) => `${i}=${l}`).join(' ');
      sinks.semantic(`${path}."${id}" is a choice parameter — use an integer index (${map}).`);
    }
    if (!rules.belongs(id)) sinks.outside(`${path}."${id}" ${rules.otherwise}.`);
  }
  return snap;
}

export interface NamedSnapshotRules extends SnapshotRules {
  /** One entry and the file that holds them, in the messages. */
  noun: string;
  container: string;
  /** The name an entry is stored under, or '' when its key makes none. */
  nameOf(key: string): string;
}

/** A `{name: {id: number}}` map: a bank's presets, or a kit file's kits. */
export function checkSnapshots(
  path: string,
  raw: Record<string, unknown>,
  bus: ParamBus | undefined,
  sinks: Sinks,
  rules: NamedSnapshotRules,
): Record<string, Snapshot> {
  const out: Record<string, Snapshot> = {};
  // `out[n] = …` is a [[Set]] on a key straight out of `JSON.parse`, so a
  // `__proto__` entry re-points this map's prototype (REQ-reserved-keys-are-refused).
  if (!checkKeys(path, raw, sinks.structural)) return out;
  let refused = 0;
  for (const [key, snap] of Object.entries(raw)) {
    const checked = checkSnapshot(`${path}["${key}"]`, snap, bus, sinks, rules);
    if (!checked) {
      // Each refusal was reported, so past the cap no further one would be.
      if (++refused >= MAX_ERRORS) break;
      continue;
    }
    // Each key is a name, so it is cleaned like one (REQ-names-are-capped).
    // Cleaning can trim its way INTO a reserved key (" __proto__ "), which
    // checkKeys saw only raw — so the refusal is asked again here.
    const n = rules.nameOf(key);
    if (!n || RESERVED_KEYS.includes(n)) {
      sinks.structural(`${path}["${key}"]: not a usable ${rules.noun} name`);
      continue;
    }
    // Two names can become one once cleaned: the first keeps it.
    if (Object.prototype.hasOwnProperty.call(out, n)) {
      sinks.outside(`${path}["${key}"]: shortened to "${n}", which an earlier ${rules.noun} in this ${rules.container} already uses — skipped`);
      continue;
    }
    out[n] = checked;
  }
  return out;
}

/**
 * A file's `name`, shortened rather than refused (untrusted-input.md
 * REQ-names-are-capped); `fallback` when it is missing or blank.
 */
export function fileName(value: unknown, fallback: string): string {
  return (typeof value === 'string' && cleanName(value)) || fallback;
}
