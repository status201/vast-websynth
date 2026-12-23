// The open song, and the autosaves' stop, for the few places that read or replace
// a whole store (workspace.md, factory-reset.md REQ-the-reset-stops-the-autosaves-first).
//
// `boot/autosaves.ts` owns both autosaves and binds them here. A leaf with no imports, for the
// reason `debug-sources.ts` is one: the readers are lazy surfaces, and the boot path
// must not reach them through this.

/** The song in memory, as a workspace export takes it (REQ-the-open-song-is-exported-as-it-is-now). */
export interface OpenSong {
  /** The string the session autosave would store now. */
  payload(): string;
  /** The sampler's clips, by slot. */
  readonly buffers: readonly (AudioBuffer | null)[];
  /** Does it hold work that is in no saved song or file (unsaved-changes.md)? */
  unsaved(): boolean;
}

export interface AutosaveControl {
  /** Stops every write before it returns; resolves, to "resume", when none is in flight. */
  suspend(): Promise<() => void>;
  openSong: OpenSong;
}

let control: AutosaveControl | null = null;

/** Called once, by `boot/autosaves.ts`. Never in a boot that could not read its stored session. */
export function bindAutosaves(c: AutosaveControl | null): void {
  control = c;
}

/** `null` while no autosave runs: the song in memory is then not the player's stored one. */
export function openSong(): OpenSong | null {
  return control?.openSong ?? null;
}

/**
 * Stop both autosaves (REQ-the-autosaves-stop-before-a-store-is-replaced). The stop
 * is synchronous, so a caller that cannot wait may ignore the promise.
 */
export function suspendAutosaves(): Promise<() => void> {
  return control?.suspend() ?? Promise.resolve(() => {});
}
