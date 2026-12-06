/**
 * Is the session in a saved song or an exported file? (unsaved-changes.md)
 *
 * A comparison, not an edit counter (REQ-unsaved-means-differs-from-the-last-saved-version):
 * the session's canonical compact JSON is hashed and compared with the hash
 * taken when it was last loaded, saved or exported. Playback, a motion lane's
 * sweep and an edit put back by hand therefore leave it saved, and nothing here
 * listens to a single change — the capture runs only when a door asks and when
 * the baseline moves.
 */
import { Song, type SongFile } from './song';
import { ListenerSet } from '../utils/listeners';

/** The name every fingerprint is captured under, so a name alone is never a difference. */
const FINGERPRINT_NAME = 'session';

/**
 * cyrb53: a fast 53-bit string hash. Not cryptographic — it only has to tell two
 * songs apart, and at 53 bits two different sessions colliding is not a case
 * worth designing for.
 */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The song's fingerprint: equal songs (whatever their name) give equal strings. */
export function songFingerprint(file: SongFile): string {
  return hash53(Song.toJSON({ ...file, name: FINGERPRINT_NAME }));
}

/**
 * The fingerprint of the last saved version of the session
 * (REQ-the-baseline-moves-on-load-save-and-export). `null` means it is not
 * known — a restored payload older than the field — and reads as unsaved
 * (REQ-the-baseline-survives-a-reload).
 */
export class SessionBaseline {
  private fp: string | null = null;
  private readonly listeners = new ListenerSet<[]>();

  constructor(private readonly capture: () => SongFile) {}

  get fingerprint(): string | null {
    return this.fp;
  }

  /** The session as it is now is the saved version. */
  mark(): void {
    this.set(songFingerprint(this.capture()));
  }

  /** Adopt a known baseline: Undo's stash, or the boot restore. */
  set(fingerprint: string | null): void {
    if (fingerprint === this.fp) return;
    this.fp = fingerprint;
    this.listeners.emit();
  }

  /** Does the session hold work that is in no saved song or exported file? Captures now. */
  isUnsaved(): boolean {
    return this.fp === null || songFingerprint(this.capture()) !== this.fp;
  }

  /** Told when the baseline moves — the autosave re-arms, so a reload keeps it. */
  onChange(fn: () => void): () => void {
    return this.listeners.add(fn);
  }
}
