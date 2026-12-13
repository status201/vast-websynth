/**
 * The boot check for a song link (song-share-link.md
 * REQ-the-decoder-loads-only-for-a-song-link): alone and import-free, so
 * `main.ts` can ask whether the hash carries one without loading the codec,
 * which it then `import()`s only when it does. `song-link.ts` re-exports it.
 */

export type SongLink =
  | { kind: 'data'; payload: string }
  | { kind: 'url'; url: string };

/** Recognise a share link in a location hash; null when the hash carries none. */
export function parseSongLink(hash: string): SongLink | null {
  if (!hash) return null;
  const qs = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const payload = qs.get('song');
  if (payload) return { kind: 'data', payload };
  const url = qs.get('songUrl');
  // `https:` ONLY (untrusted-input.md REQ-a-link-may-not-fetch-silently). The original `https?` test also
  // accepted plain http, which made `#songUrl=http://192.168.1.1/…` a zero-click
  // probe of the visitor's own LAN from their browser. Everything else —
  // `javascript:`, `file://`, a protocol-relative `//host` — fails this too.
  if (url && /^https:\/\//i.test(url)) return { kind: 'url', url };
  return null;
}
