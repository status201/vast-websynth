/**
 * Shareable song links (specs/features/song-share-link.md): a song rides the
 * URL **hash** — `#song=<payload>` embeds the song itself (deflate-raw +
 * base64url), `#songUrl=<https url>` points at a hosted song/project file.
 * Both are untrusted (untrusted-input.md): the payload is size-capped here, and
 * the fetch is https-only, consent-gated and hardened by the boot hook in
 * `boot/shared-links.ts`.
 * Hash-based so payloads stay out of server logs and static hosts need no
 * route handling. Pure: no DOM beyond TextEncoder/TextDecoder + btoa/atob,
 * so it is unit-testable under jsdom and bundleable for Node (the MCP server
 * builds share links with node:zlib instead — same wire format).
 */
import { encodeLinkPayload, decodeLinkPayload } from './link-payload';
import { MAX_SONG_JSON_BYTES } from './limits';

// The boot check lives apart (song-share-link.md REQ-the-decoder-loads-only-for-a-song-link).
export { parseSongLink, type SongLink } from './song-link-hash';

/**
 * Encode song JSON into a URL-safe payload — the shared link codec
 * (link-payload.ts), kept under its song name for every existing caller.
 */
export function encodeSongPayload(json: string): Promise<string> {
  return encodeLinkPayload(json);
}

/** Invert {@link encodeSongPayload}, capped at `MAX_SONG_JSON_BYTES` (REQ-share-payload-is-capped). */
export function decodeSongPayload(payload: string): Promise<string> {
  return decodeLinkPayload(payload, MAX_SONG_JSON_BYTES, 'song');
}

/**
 * Read a fetched `#songUrl=` body, refusing anything over `cap` bytes
 * (untrusted-input.md REQ-a-link-may-not-fetch-silently). Resolves `null` when
 * the body is too large.
 *
 * `Content-Length` is advisory — a hostile server can omit it or understate it —
 * so the body is counted as it streams and the read is cancelled the moment it
 * crosses the cap. `arrayBuffer()` followed by a length check would buffer
 * whatever arrived before the timeout first.
 */
export async function readCappedBody(resp: Response, cap: number): Promise<Uint8Array | null> {
  const declared = Number(resp.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) return null;
  if (!resp.body) {
    // No stream to count (a body-less response, or a non-streaming fetch).
    const bytes = new Uint8Array(await resp.arrayBuffer());
    return bytes.length > cap ? null : bytes;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** `<origin>/#song=<payload>` — base64url payloads never need percent-encoding. */
export function buildShareUrl(origin: string, payload: string): string {
  return `${origin}/#song=${payload}`;
}
