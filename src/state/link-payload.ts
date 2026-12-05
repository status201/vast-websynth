/**
 * The wire format every share link uses (song-share-link.md
 * REQ-share-payload-is-deflated-and-encoded, preset-share-link.md
 * REQ-a-preset-link-carries-a-sparse-preset): deflate-raw → base64url, or the
 * `'j:'` + base64url(utf8) fallback where Compression Streams are missing. One
 * codec, so a song link and a sound link cannot drift apart.
 *
 * Pure: no DOM beyond TextEncoder/TextDecoder + btoa/atob. The MCP server writes
 * the same format with node:zlib.
 */
import { deflateRaw, inflateRaw, hasCompression } from '../utils/compression';
import { toBase64Url, fromBase64Url } from '../utils/base64url';

/**
 * Marker for the compression-free fallback payload (plain base64url of the
 * UTF-8 JSON). Unambiguous: base64url never contains ':'.
 */
const JSON_PREFIX = 'j:';

/** Encode JSON text into a URL-safe payload. */
export async function encodeLinkPayload(json: string): Promise<string> {
  const bytes = new TextEncoder().encode(json);
  if (!hasCompression()) return JSON_PREFIX + toBase64Url(bytes);
  return toBase64Url(await deflateRaw(bytes));
}

/**
 * Invert {@link encodeLinkPayload}. Throws on an undecodable payload, and on one
 * that expands past `cap` — deflate reaches ~1032:1, so a hash that fits in an
 * address bar can otherwise inflate to gigabytes (untrusted-input.md
 * REQ-bounds-in-the-validator-sizes-in-the-codec). The uncompressed `'j:'` form
 * is bounded by the URL itself, but is checked too so both branches carry the
 * same guarantee. `noun` names the link in the messages ("song", "sound").
 */
export async function decodeLinkPayload(payload: string, cap: number, noun: string): Promise<string> {
  if (payload.startsWith(JSON_PREFIX)) {
    const bytes = fromBase64Url(payload.slice(JSON_PREFIX.length));
    if (bytes.length > cap) {
      throw new Error(`This ${noun} link is larger than the ${cap} byte limit.`);
    }
    return new TextDecoder().decode(bytes);
  }
  if (!hasCompression()) {
    throw new Error(`This browser cannot decompress the ${noun} link.`);
  }
  return new TextDecoder().decode(await inflateRaw(fromBase64Url(payload), cap));
}
