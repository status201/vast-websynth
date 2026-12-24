/**
 * The player's saved drum kits (drum-kits.md), kept as presets are: one slot each,
 * `websynth.drumkit.<name>`, and a name index. A slot holds the kit's param values;
 * what they mean, and what a missing one falls back to, is `drum-kits.ts`.
 */
import { DRUM_KITS, KIT_CUSTOM } from './drum-kits';
import { freeName } from './import-plan';
import { cleanName } from './names';
import type { Snapshot } from './preset';
import { roundParams } from './serialize';
import { SlotStore, type SlotKeys } from './slot-store';
import { readSnapshot } from './snapshot';

const store = new SlotStore('websynth.drumkit.');

/** Names the picker already uses for something that is not the player's. */
const TAKEN: ReadonlySet<string> = new Set([...Object.keys(DRUM_KITS), KIT_CUSTOM]);

/**
 * The name a kit is stored under: cleaned, and numbered when it is a factory kit's
 * or `Custom` (REQ-a-saved-kit-never-takes-a-factory-name). '' for a blank one.
 */
export function ownKitName(raw: string): string {
  const name = cleanName(raw);
  return TAKEN.has(name) ? freeName(name, TAKEN) : name;
}

export const DrumKits = {
  /** Which stored keys are saved kits (workspace.md). */
  slotKeys: store as SlotKeys,

  /** The saved kits' names, in name order. */
  list(): string[] {
    return store.readIndex().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  },

  /** Null when there is none, or when the slot cannot be read. */
  load(name: string): Snapshot | null {
    return readSnapshot(store.readRaw(name));
  },

  /** Store a kit and return the name it got. Throws when the browser refuses the write. */
  save(rawName: string, kit: Snapshot): string {
    const name = ownKitName(rawName);
    store.save(name, JSON.stringify(roundParams(kit)));
    return name;
  },

  remove(name: string): void {
    store.remove(name);
  },

  /** The kits behind `names`, without any that cannot be read. */
  entries(names: readonly string[]): Record<string, Snapshot> {
    const out: Record<string, Snapshot> = {};
    for (const n of names) {
      const kit = DrumKits.load(n);
      if (kit) out[n] = kit;
    }
    return out;
  },
};
