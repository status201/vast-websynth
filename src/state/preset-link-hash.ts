/**
 * The boot check for a sound link (preset-share-link.md
 * REQ-the-decoder-loads-only-for-a-sound-link): alone and import-free, so
 * `main.ts` can ask whether the hash carries one without loading the decoder,
 * which it then `import()`s only when it does. `preset-link.ts` re-exports it.
 */

/** Recognise a sound link in a location hash; null when the hash carries none. */
export function parsePresetLink(hash: string): { payload: string } | null {
  if (!hash) return null;
  const qs = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const payload = qs.get('preset');
  return payload ? { payload } : null;
}
