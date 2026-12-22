import { savedParams, type ParamBus } from './params';
import { roundParams } from './serialize';
import { sameSnapshot } from './preset-compare';
import { SlotStore, type SlotKeys } from './slot-store';
import { RESERVED_KEYS } from './limits';
import { cleanName } from './names';
import { isPatchParam, patchSnapshot } from './preset-session';
import { BASIC_PRESET } from './preset-basic';
import { LEVEL_DB_MIN, LEVEL_DB_MAX } from './channel-strip';
import { DIRT_LEVEL_DB_MIN, DIRT_LEVEL_DB_MAX } from './dirt';

const store = new SlotStore('websynth.preset.');

export type Snapshot = Record<string, number>;

export interface FactoryBank {
  [name: string]: Snapshot;
}

/**
 * The factory bank's names, in bank order — on the boot path, so `list()`,
 * `isFactory()` and the header selector need nothing loaded (presets.md
 * REQ-the-factory-bank-loads-after-boot). The sounds are `factory-presets.ts`.
 */
export const FACTORY_NAMES: readonly string[] = [
  'basic',
  'bass',
  'lead',
  'pad',
  'pluck',
  'wobble',
  'upright',
  'pbass',
  'reese',
  'acid',
  'piano',
  'rhodes',
  'b3',
  'bells',
  'solina',
  'brass',
  'ember',
  'vellum',
  'hollow',
  'rasp',
  'squelch',
  'vox',
  'breath',
  'tank',
  'prism',
  'tines',
  'chime',
  'growl',
  'clang',
  'tear',
  'summer',
  'cascade',
  'frost',
  'aria',
  'pipes',
];

/** The factory sounds once loaded; `null` until `Presets.ready()` resolves. */
let FACTORY: FactoryBank | null = null;
let pending: Promise<FactoryBank> | null = null;


/**
 * Whether a stored factory slot is an earlier release's seed rather than an edit
 * (presets.md REQ-an-older-factory-seed-is-refreshed): every entry it holds equals
 * the current definition, and it lacks some of the current keys. A Save captures
 * every sound param, so a user's own copy is never such a subset; a slot that differs
 * on any value is kept, since an edit and a retuned factory value look alike.
 */
function isOlderSeed(raw: string, current: Snapshot): boolean {
  let stored: unknown;
  try { stored = JSON.parse(raw); } catch { return false; }
  return isOlderSeedValue(stored, current);
}

/**
 * {@link isOlderSeed} on an already-parsed slot. An entry that is no longer a sound
 * param (the `master.volume` seeds carried before it left the sound) is ignored:
 * `apply` would drop it anyway.
 */
function isOlderSeedValue(stored: unknown, current: Snapshot): boolean {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return false;
  const entries = Object.entries(stored as Record<string, unknown>).filter(([k]) => isPatchParam(k));
  if (entries.length >= Object.keys(current).length) return false;
  return entries.every(([k, v]) => Object.prototype.hasOwnProperty.call(current, k) && current[k] === v);
}

/** The volume a preset's own `master.volume` was relative to: the knob's default. */
const PRESET_VOLUME_REF = 0.8;

/** The factory sound called `name`, if there is one: `constructor` is not
 *  (untrusted-input.md REQ-a-name-finds-only-what-was-stored). */
const factorySound = (name: string): Snapshot | undefined =>
  FACTORY && Object.hasOwn(FACTORY, name) ? FACTORY[name] : undefined;

/** A stored slot as a sound, whatever it holds: `null` when it is not one. */
function readStored(name: string, raw: string): Snapshot | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const current = factorySound(name);
    if (current && isOlderSeedValue(parsed, current)) return current;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const snap: Snapshot = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (RESERVED_KEYS.includes(k)) continue;
      if (typeof v === 'number' && Number.isFinite(v)) snap[k] = v;
    }
    return snap;
  } catch { return null; }
}

/**
 * Made or changed by the user: a name that is not a factory name, or a factory
 * sound that differs from its definition. Without the bank a factory slot cannot be
 * compared, so it never counts: never a false "modified"
 * (presets.md REQ-the-factory-bank-loads-after-boot).
 */
function isModified(name: string, stored: Snapshot): boolean {
  if (!Presets.isFactory(name)) return true;
  const factory = factorySound(name);
  return factory ? !sameSnapshot(factory, stored) : false;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * A preset saved while `master.volume` was part of the sound (presets.md
 * REQ-an-older-preset-keeps-its-level): its volume becomes the sound's level,
 * relative to the volume's default, so the user's presets keep their balance.
 * Through Dirt's output LEVEL when its Dirt is on, so the drive is untouched; into
 * `mixer.level` otherwise. A preset that already names either level is returned
 * as-is, and so is one without a volume.
 */
export function upgradePresetVolume(snap: Snapshot): Snapshot {
  const vol = snap['master.volume'];
  if (vol === undefined || !Number.isFinite(vol)) return snap;
  if ('mixer.level' in snap || 'fx.dist.level' in snap) return snap;
  // The knob's law is volume², so a volume ratio r is 40·log10(r) dB.
  const db = Math.round(40 * Math.log10(Math.max(vol, 1e-6) / PRESET_VOLUME_REF) * 10) / 10;
  if (db === 0) return snap;
  return (snap['fx.dist.on'] ?? 0) >= 0.5
    ? { ...snap, 'fx.dist.level': clamp(db, DIRT_LEVEL_DB_MIN, DIRT_LEVEL_DB_MAX) }
    : { ...snap, 'mixer.level': clamp(db, LEVEL_DB_MIN, LEVEL_DB_MAX) };
}

export const Presets = {
  /** Which stored keys are sounds (workspace.md). */
  slotKeys: store as SlotKeys,

  /**
   * Load the factory sounds (presets.md REQ-the-factory-bank-loads-after-boot):
   * one `import()`, shared by every caller. A failed load is forgotten, so the
   * next call retries.
   */
  ready(): Promise<FactoryBank> {
    pending ??= import('./factory-presets').then(
      (m) => (FACTORY = m.FACTORY),
      (e: unknown) => { pending = null; throw e; },
    );
    return pending;
  },

  /** Whether `ready()` has resolved, so `factory()` and `load()` know every factory sound. */
  bankLoaded(): boolean {
    return FACTORY !== null;
  },

  /** The factory sounds. Only after `ready()` has resolved — before that it is a bug, and throws. */
  factory(): FactoryBank {
    if (!FACTORY) throw new Error('Presets.factory() before the bank loaded: await Presets.ready()');
    return FACTORY;
  },

  list(): string[] {
    return [...new Set([...FACTORY_NAMES, ...store.readIndex()])].sort();
  },

  /**
   * Seed (or refresh) the factory slots once the bank has loaded. Started at
   * boot and never rejects (storage-failures.md REQ-seeding-never-fails-the-boot):
   * a bank that fails to load seeds nothing, a write the storage refuses is
   * skipped, and `load()` falls back to `FACTORY`.
   */
  async ensureFactoryPresets(): Promise<void> {
    let bank: FactoryBank;
    try {
      bank = await Presets.ready();
    } catch {
      return; // the next boot tries again
    }
    for (const [name, snap] of Object.entries(bank)) {
      const raw = store.readRaw(name);
      if (raw && !isOlderSeed(raw, snap)) continue;
      try {
        store.writeRaw(name, JSON.stringify(snap));
      } catch {
        // full or blocked: the built-in bank still plays
      }
    }
    const ix = store.readIndex();
    let changed = false;
    for (const n of FACTORY_NAMES) {
      if (!ix.includes(n)) { ix.push(n); changed = true; }
    }
    try {
      if (changed) store.writeIndex(ix);
    } catch {
      // full or blocked: list() merges the factory names anyway
    }
  },

  /**
   * A stored snapshot, else the factory one of that name — once the bank has
   * loaded; before that, the boot patch for `basic` and `null` for the rest
   * (presets.md REQ-the-factory-bank-loads-after-boot). Once the bank is in, an
   * older factory seed gives way to the current definition, whether or not the
   * refresh has written it yet (REQ-an-older-factory-seed-is-refreshed).
   *
   * Validated, not cast (untrusted-input.md REQ-deserialized-state-is-validated-never-cast). The *import* path already
   * validates, so this only guards tampered/corrupt storage — but a string value
   * here survives `clamp` (`'abc' < 30` is false) and reaches an `AudioParam` as
   * `NaN`, which throws. Non-numeric entries are dropped rather than failing the
   * whole preset: a partially-readable sound still loads, and every id the bus
   * knows has a default underneath it (ADR-006).
   */
  load(name: string): Snapshot | null {
    const raw = store.readRaw(name);
    if (!raw) return factorySound(name) ?? (name === 'basic' ? BASIC_PRESET : null);
    return readStored(name, raw);
  },

  save(rawName: string, snap: Snapshot): void {
    // The store's own backstop (untrusted-input.md REQ-names-are-capped): every
    // caller already cleans, but no key over the cap can be written.
    const name = cleanName(rawName);
    // Round at the serialization boundary (same helper as song export) — clean
    // JSON, no audible change. capture() keeps live state full-precision.
    store.save(name, JSON.stringify(roundParams(snap)));
  },

  /**
   * Drop a stored preset (presets.md REQ-a-stored-preset-can-be-deleted). For a
   * user preset that is a delete; for an edited factory one it is a revert —
   * `load()` falls back to `FACTORY` once the slot is gone, and `list()` keeps
   * the factory name.
   */
  remove(name: string): void {
    store.remove(name);
  },

  /** Whether `name` is a factory preset (so removing it reverts, not deletes). */
  isFactory(name: string): boolean {
    return FACTORY_NAMES.includes(name);
  },

  capture(bus: ParamBus): Snapshot {
    // The sound only (presets.md REQ-a-preset-is-only-a-sound), and never the
    // performer's hands (midi-input.md REQ-cc11-is-expression).
    return patchSnapshot(savedParams(bus.snapshot()));
  },

  /**
   * Every sound param the preset omits goes to its default first, then the preset
   * — one bulk apply (REQ-loading-a-preset-starts-from-the-default-sound). A preset saved before a param
   * existed does not mention it, and every default is a no-op (ADR-006), so this is
   * what makes it sound as it did when saved instead of inheriting the last patch.
   */
  apply(bus: ParamBus, snap: Snapshot): void {
    const start: Snapshot = {};
    for (const id of bus.ids()) {
      const def = bus.def(id);
      if (def && isPatchParam(id)) start[id] = def.default;
    }
    // A file saved before REQ-a-preset-is-only-a-sound, or written by hand, may
    // carry the tempo, a machine's state or the key: they stay in the file, unapplied.
    bus.restore({ ...start, ...patchSnapshot(upgradePresetVolume(snap)) });
  },

  /**
   * Every preset the user actually made or changed — presets.md REQ-modified-is-computed-not-tracked. Derived,
   * never tracked: a name absent from `FACTORY` is user-made, and a factory name
   * counts when its stored snapshot differs from the factory definition. No
   * dirty flag is persisted, so this can never go stale or need migrating.
   */
  modified(): string[] {
    return Presets.list().filter((name) => {
      const stored = Presets.load(name);
      return stored !== null && isModified(name, stored);
    });
  },

  /** The same question of one stored string, wherever it is from: a workspace file (workspace.md). */
  isOwnSound(name: string, raw: string): boolean {
    const stored = readStored(name, raw);
    return stored !== null && isModified(name, stored);
  },

  /** Snapshots for a list of names, skipping any that fail to load. */
  entries(names: readonly string[]): Record<string, Snapshot> {
    const out: Record<string, Snapshot> = {};
    for (const n of names) {
      const snap = Presets.load(n);
      if (snap) out[n] = snap;
    }
    return out;
  },
};
