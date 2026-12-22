/**
 * localStorage-backed named slots with a name index — the storage shape both
 * presets (`websynth.preset.*`) and saved songs (`websynth.song.*`) use. Each
 * store owns one prefix; its index lives at `<prefix>index` (both callers'
 * index keys are literally that, so one param suffices).
 *
 * Values are opaque JSON strings: serialization stays with the caller (presets
 * round params, songs go through the canonical compact form), so this class
 * never needs to know either schema. Reads are defensive — a corrupt or absent
 * index reads as empty rather than throwing, matching the previous behaviour.
 */
/**
 * How much of `localStorage` this app is using, by key prefix — the Debug
 * panel's storage row (debug-panel.md). `bytes` counts key + value characters,
 * which is what browsers bill against the ~5 MB origin quota.
 */
export function storageUsage(prefix = STORAGE_PREFIX): { keys: number; bytes: number } {
  let keys = 0;
  let bytes = 0;
  try {
    for (const [key, value] of storedEntries(prefix)) {
      keys++;
      bytes += key.length + value.length;
    }
  } catch {
    // storage unavailable — report nothing rather than throwing in a readout
  }
  return { keys, bytes };
}

/** What every key of ours starts with (storage-keys.md). */
export const STORAGE_PREFIX = 'websynth.';

/** Every stored key under `prefix`, with its string. Throws where storage is unavailable. */
export function* storedEntries(prefix = STORAGE_PREFIX): Generator<[key: string, value: string]> {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key === null || !key.startsWith(prefix)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) yield [key, value];
  }
}

/** Reading a store's keys without the store: all a workspace needs of one (workspace.md). */
export interface SlotKeys {
  /** Is this one of the store's keys, its name index included? */
  owns(key: string): boolean;
  /** The name of the slot `key` holds, or null when it is not a slot. */
  nameOf(key: string): string | null;
}

export class SlotStore implements SlotKeys {
  private readonly indexKey: string;

  constructor(private readonly prefix: string) {
    this.indexKey = prefix + 'index';
  }

  /** The slot names, in insertion order. Empty when absent or corrupt.
   *
   *  Validated, not cast (untrusted-input.md REQ-deserialized-state-is-validated-never-cast): the parsed value only has
   *  to be *JSON* to get here, and a non-array — or an array of non-strings —
   *  would reach every caller as a slot name and break the dropdown. Non-string
   *  entries are dropped rather than failing the whole index, so one bad row
   *  cannot hide the user's other songs. */
  readIndex(): string[] {
    try {
      const raw = localStorage.getItem(this.indexKey);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((n): n is string => typeof n === 'string');
    } catch { return []; }
  }

  writeIndex(ix: string[]): void {
    localStorage.setItem(this.indexKey, JSON.stringify(ix));
  }

  /** Append `name` unless it is already indexed. */
  addToIndex(name: string): void {
    const ix = this.readIndex();
    if (!ix.includes(name)) { ix.push(name); this.writeIndex(ix); }
  }

  removeFromIndex(name: string): void {
    this.writeIndex(this.readIndex().filter((n) => n !== name));
  }

  /**
   * The storage key for a slot. The **one** place a name becomes a key.
   *
   * `index` would otherwise address the name index itself (`<prefix>index`), so
   * a song or preset called "index" overwrote the list of every saved name —
   * silently, because `readIndex` reads a non-array as empty and the next
   * `addToIndex` then rewrote the list as `['index']`
   * (untrusted-input.md REQ-a-slot-name-cannot-reach-the-index). The name is
   * user-chosen on the Save dialog and payload-chosen on every import surface.
   *
   * Escaped rather than refused — "index" is a fair name for a song — and the
   * escape is injective, so no two names can collide: `index` → `_index`,
   * `_index` → `__index`, and anything else is left alone. Re-namespacing the
   * slot keys instead would strand everything already saved under the old one.
   *
   * Public because a saved song's sampler clips are filed under this key
   * (sample-persistence.md REQ-a-saved-song-owns-its-clips).
   */
  keyOf(name: string): string {
    return this.prefix + (/^_*index$/.test(name) ? `_${name}` : name);
  }

  owns(key: string): boolean {
    return key.startsWith(this.prefix);
  }

  /** The inverse of `keyOf`, its escape included. */
  nameOf(key: string): string | null {
    if (!this.owns(key) || key === this.indexKey) return null;
    const name = key.slice(this.prefix.length);
    return /^_+index$/.test(name) ? name.slice(1) : name;
  }

  /** The stored JSON for `name`, or null when the slot is empty — or when the
   *  storage cannot be read at all (storage-failures.md REQ-a-slot-read-never-throws). */
  readRaw(name: string): string | null {
    try {
      return localStorage.getItem(this.keyOf(name));
    } catch {
      return null;
    }
  }

  /** Write the slot value only — the index is the caller's concern. Throws when
   *  the browser refuses it, for the caller to report (storage-failures.md REQ-a-failed-save-says-so). */
  writeRaw(name: string, json: string): void {
    localStorage.setItem(this.keyOf(name), json);
  }

  /**
   * Write the slot and index it, or neither (storage-failures.md
   * REQ-a-failed-save-says-so): when the index write is refused after the slot
   * landed, the slot is taken back out — restored to what it held — so "not
   * saved" is true, not a slot that exists but is missing from the list.
   */
  save(name: string, json: string): void {
    const before = this.readRaw(name);
    this.writeRaw(name, json);
    try {
      this.addToIndex(name);
    } catch (e) {
      try {
        if (before === null) localStorage.removeItem(this.keyOf(name));
        else localStorage.setItem(this.keyOf(name), before);
      } catch {
        // nothing more can be done; the error below still reaches the caller
      }
      throw e;
    }
  }

  /** Drop the slot and its index entry. */
  remove(name: string): void {
    localStorage.removeItem(this.keyOf(name));
    this.removeFromIndex(name);
  }
}
