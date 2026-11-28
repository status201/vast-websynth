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
  /** Load the factory bank; resolves null when it failed (and the failure was reported). */
  loadBank(retry: () => void): Promise<unknown>;
  apply(snap: Snapshot): void;
  setActive(name: string): void;
  /** Put the selector back on the active sound after a pick that did nothing. */
  restoreDisplay(): void;
}

/**
 * The pick handler. A stored slot needs nothing loaded; only an unstored factory
 * name waits for the bank. The latest pick wins: one that waited is dropped if
 * another came in meanwhile, so a slow bank can never overwrite the sound the
 * player chose after it.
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
    let snap = d.load(name);
    if (!snap && d.isFactory(name)) {
      const bank = await d.loadBank(() => void pick(name));
      if (mine !== seq) return;
      if (!bank) { d.restoreDisplay(); return; }
      snap = d.load(name);
    }
    if (snap) d.apply(snap);
    d.setActive(name);
  };
  return pick;
}
