import type { Snapshot } from '../../state/preset';

/**
 * What picking a name in the header's preset selector does (presets.md
 * REQ-the-factory-bank-loads-after-boot), apart from the header so it can be
 * tested without one.
 */
export interface PresetPickDeps {
  /** The pinned song sound, if a song is loaded (REQ-a-songs-sound-is-a-selectable-entry). */
  songSound(): { name: string; patch: Snapshot } | null;
  /** A stored or loaded snapshot, else null (`Presets.load`). */
  load(name: string): Snapshot | null;
  isFactory(name: string): boolean;
  /** Whether the factory bank has loaded (`Presets.bankLoaded`). */
  bankLoaded(): boolean;
  /** Load the factory bank; resolves null when it failed (and the failure was reported). */
  loadBank(retry: () => void): Promise<unknown>;
  /** Wait for the factory bank without reporting a failure; resolves null when it failed. */
  settleBank(): Promise<unknown>;
  /** `PresetSession.generation`: moves whenever any route makes a sound active. */
  generation(): number;
  apply(snap: Snapshot): void;
  setActive(name: string): void;
  /** Put the selector back on the active sound after a pick that did nothing. */
  restoreDisplay(): void;
}

/**
 * The pick handler. A user preset needs nothing loaded; a factory name waits for
 * the bank while it is loading, even when stored, because a stored slot may be
 * an older seed only the bank corrects. A waiting pick is dropped if another
 * pick came in, or if another route made a sound active (a song load, a Save),
 * so a slow bank can never overwrite the sound the player chose after it.
 */
export function createPresetPicker(d: PresetPickDeps): (name: string) => Promise<void> {
  let seq = 0;
  const pick = async (name: string): Promise<void> => {
    const mine = ++seq;
    const song = d.songSound();
    if (song && name === song.name) {
      d.apply(song.patch);
      d.setActive(name);
      return;
    }
    if (d.isFactory(name) && !d.bankLoaded()) {
      const gen = d.generation();
      // Something to fall back on if the bank fails (a stored slot, or the boot
      // patch for basic): then the wait is quiet. Otherwise the failure is reported.
      const readable = d.load(name) !== null;
      const bank = readable ? await d.settleBank() : await d.loadBank(() => void pick(name));
      if (mine !== seq || d.generation() !== gen) return;
      if (!bank && !readable) { d.restoreDisplay(); return; }
    }
    const snap = d.load(name);
    if (snap) d.apply(snap);
    d.setActive(name);
  };
  return pick;
}
