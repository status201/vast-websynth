/**
 * Shareable sound links (specs/features/preset-share-link.md): a preset rides
 * the URL hash as `#preset=<payload>`, in the song links' wire format
 * (link-payload.ts). The link carries only what differs from the default sound
 * (REQ-a-preset-link-carries-a-sparse-preset); reading one expands it back, so
 * what the import wizard stores is the complete sound.
 *
 * Untrusted (untrusted-input.md): the payload is capped at
 * `MAX_PRESET_JSON_BYTES` as it inflates (REQ-a-preset-link-is-bounded), and the
 * text then goes through the same validator as a preset file.
 *
 * Pure (no DOM, no storage), so the MCP server builds the same sparse file
 * (`sparsePresetLinkFile`) and deflates it with node:zlib
 * (REQ-an-agent-can-share-a-sound).
 */
import type { ParamBus } from './params';
import type { Snapshot } from './preset';
import { encodeLinkPayload, decodeLinkPayload } from './link-payload';
import { MAX_PRESET_JSON_BYTES } from './limits';
import {
  buildPresetFile, buildBankFile, parsePresetPayload,
  type PresetFile, type PresetBankFile, type PresetParse,
} from './preset-file';
import { expandPresetParams } from './preset-validate';

/** Recognise a sound link in a location hash; null when the hash carries none. */
export function parsePresetLink(hash: string): { payload: string } | null {
  if (!hash) return null;
  const qs = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const payload = qs.get('preset');
  return payload ? { payload } : null;
}

/** Every registered param still at its default goes; an id this build does not know stays. */
function dropDefaults(bus: ParamBus, params: Snapshot): Snapshot {
  const out: Snapshot = {};
  for (const [id, v] of Object.entries(params)) {
    if (bus.def(id)?.default === v) continue;
    out[id] = v;
  }
  return out;
}

/**
 * The file a link carries: a preset file (one sound) or a bank file (many),
 * rounded like an export, each sound without its default-valued params
 * (REQ-a-preset-link-carries-a-sparse-preset). Rounding comes first, so a value
 * that rounds onto its default is dropped too.
 */
export function sparsePresetLinkFile(
  bus: ParamBus,
  name: string,
  presets: Record<string, Snapshot>,
): PresetFile | PresetBankFile {
  const names = Object.keys(presets);
  if (names.length === 1) {
    const file = buildPresetFile(name, presets[names[0]!]!);
    return { ...file, params: dropDefaults(bus, file.params) };
  }
  const bank = buildBankFile(name, presets);
  const sparse: Record<string, Snapshot> = {};
  for (const [n, snap] of Object.entries(bank.presets)) sparse[n] = dropDefaults(bus, snap);
  return { ...bank, presets: sparse };
}

/** The payload for one sound: what Export preset would write, sparse, encoded. */
export function encodePresetLink(bus: ParamBus, name: string, snap: Snapshot): Promise<string> {
  return encodeLinkPayload(JSON.stringify(sparsePresetLinkFile(bus, name, { [name]: snap })));
}

/** Invert {@link encodePresetLink} to JSON text, capped at `MAX_PRESET_JSON_BYTES` (REQ-a-preset-link-is-bounded). */
export function decodePresetLink(payload: string): Promise<string> {
  return decodeLinkPayload(payload, MAX_PRESET_JSON_BYTES, 'sound');
}

/**
 * A decoded link → what the import wizard reviews: the preset-file door
 * (`parsePresetPayload`, registry findings as warnings) with every sound
 * expanded to the complete patch, so a stored sound's own link reads `identical`
 * (REQ-a-preset-link-opens-the-import-wizard).
 */
export function readPresetLink(text: string, bus: ParamBus): PresetParse {
  const parse = parsePresetPayload(text, bus);
  if (!parse.ok) return parse;
  const presets: Record<string, Snapshot> = {};
  for (const [n, snap] of Object.entries(parse.presets)) presets[n] = expandPresetParams(bus, snap);
  return { ...parse, presets };
}

/** `<origin>/#preset=<payload>` — base64url payloads never need percent-encoding. */
export function buildPresetShareUrl(origin: string, payload: string): string {
  return `${origin}/#preset=${payload}`;
}
