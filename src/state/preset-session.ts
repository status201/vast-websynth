import type { ParamId } from './params';
import type { Snapshot } from './preset';
import { cleanName } from './names';

/** The sound a loaded song brought with it, kept selectable (presets.md REQ-a-songs-sound-is-a-selectable-entry). */
export interface SongSound {
  /** The song's name — the label of the pinned dropdown entry. */
  name: string;
  /** Its patch params only, as `patchSnapshot` defines them. */
  patch: Snapshot;
}

/**
 * Tracks the *active sound* shown in the header preset selector: a label
 * (preset or song name) plus a dirty flag set once the user edits the synth
 * patch away from it. Pure + DOM-free so the UI can subscribe and the logic
 * stays unit-testable. UI and audio are unaffected — this only drives the
 * selector's displayed text.
 *
 * Since presets.md REQ-a-songs-sound-is-a-selectable-entry it also holds the loaded song's **sound**, so the
 * selector can offer it as an option instead of only naming it: auditioning a
 * preset against a demo used to destroy the demo's patch with no way back.
 */
export class PresetSession {
  private _label = '';
  private _dirty = false;
  private _songSound: SongSound | null = null;
  private _generation = 0;
  private readonly listeners = new Set<() => void>();

  get label(): string {
    return this._label;
  }

  get dirty(): boolean {
    return this._dirty;
  }

  /**
   * Bumped by every {@link setActive}, so a header pick that waited for the
   * factory bank can tell another route made a sound active meanwhile (presets.md
   * REQ-the-factory-bank-loads-after-boot). An edit (`markDirty`) leaves it alone.
   */
  get generation(): number {
    return this._generation;
  }

  /** Text for the selector: the label, with a `*` marker once edited. */
  get display(): string {
    return this._dirty && this._label ? `${this._label} *` : this._label;
  }

  /**
   * A preset/song became active (selected, saved, loaded, or boot). Clean.
   *
   * Deliberately leaves `songSound` alone: picking a preset is exactly the act
   * presets.md REQ-a-songs-sound-is-a-selectable-entry exists to make survivable, so it must not unpin the sound being
   * compared against. Only {@link setActiveSong} replaces it.
   */
  setActive(name: string): void {
    // The display backstop (untrusted-input.md REQ-names-are-capped): an
    // autosave restore or a legacy stored name still shows at most 50.
    this._label = cleanName(name);
    this._dirty = false;
    this._generation++;
    this.emit();
  }

  /**
   * A song/demo became active: label it *and* pin its patch so the selector can
   * offer it as an option (presets.md REQ-a-songs-sound-is-a-selectable-entry). One slot — the next song load
   * replaces it, and nothing is persisted (the autosaved song re-pins on
   * restore).
   */
  setActiveSong(name: string, patch: Snapshot): void {
    // Cleaned like the label, or the pinned option and the label would name
    // the same song differently.
    this._songSound = { name: cleanName(name), patch };
    this.setActive(name);
  }

  /** The pinned song sound, or `null` when no song has been loaded. */
  get songSound(): SongSound | null {
    return this._songSound;
  }

  /** The user edited the patch. Idempotent — only the first call emits. */
  markDirty(): void {
    if (this._dirty) return;
    this._dirty = true;
    this.emit();
  }

  /** Subscribe to display changes; fires immediately. Returns unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    listener();
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.listeners.forEach((l) => l());
  }
}

/**
 * Whether a param is part of a *sound* (presets.md REQ-a-preset-is-only-a-sound):
 * what a preset Save keeps and a load applies, what marks the selector dirty,
 * what the song pin holds and what the catalogue and guide call a sound. Patch =
 * the synth voice + synth FX + arpeggiator, with the sound's own LEVEL
 * (`mixer.level`); the song-level machines, the key, the master volume, the
 * master compressor and transient performance params are
 * excluded so that starting the sequencer, nudging the BPM, or a tape-stop pitch
 * sweep don't masquerade as a sound edit. New osc/filter/FX params count
 * automatically. The arp is a sound's own (arpeggiator.md REQ-the-arp-is-part-of-the-sound),
 * so a preset can ship with it armed.
 */
const NON_PATCH_PREFIXES = [
  'transport.', 'seq.', 'drum.', 'sampler.', 'fx.drum.', 'fx.sampler.',
  // `motion.` was missing (meter.md REQ-motion-joins-the-non-patch-prefixes): the motion sequencer is a song-level
  // machine exactly like seq/drum/sampler, but `motion.on` / `.mute` / `.slide`
  // were being captured into presets and reapplied on load — so auditioning a
  // sound silently switched a song's automation off. That is the defect this
  // predicate exists to prevent, not an exception to it.
  'motion.',
  // The key belongs to the song played over a sound, and the master compressor
  // masters everything (presets.md REQ-loading-a-preset-starts-from-the-default-sound):
  // neither is a preset's, and no factory preset sets either.
  'scale.', 'chord.', 'fx.master.',
  // Where a macro stands is the performance's, like the mod wheel; the routes that
  // read it are the sound's (mod-matrix.md REQ-a-macro-is-a-value-with-no-target).
  'macro.',
];
const NON_PATCH_IDS = new Set<ParamId>([
  'master.pitchBend', 'master.modWheel', 'master.expression', 'fx.djfilter', 'keyboard.transpose',
  // The player's volume, not the sound's: a preset picked mid-song must not move
  // it (presets.md REQ-a-preset-is-only-a-sound). A sound's level is mixer.level.
  'master.volume',
]);

export function isPatchParam(id: ParamId): boolean {
  if (NON_PATCH_IDS.has(id)) return false;
  return !NON_PATCH_PREFIXES.some((p) => id.startsWith(p));
}

/**
 * Pin the song just applied (presets.md REQ-a-songs-sound-is-a-selectable-entry). The one place the
 * rule lives that three call sites used to restate: the pin is read from the
 * **bus after `Song.apply`**, never from `file.params`. `apply` resets every param
 * to its default first, so this is the *effective* patch — an id the file omits
 * is pinned at its default, and re-selecting the song can never leak the
 * previous song's value for it.
 */
export function pinAppliedSong(
  session: PresetSession,
  name: string,
  bus: { snapshot(): Snapshot },
): void {
  session.setActiveSong(name, patchSnapshot(bus.snapshot()));
}

/**
 * The patch half of a snapshot — what the selector calls "the sound"
 * (presets.md REQ-a-songs-sound-is-a-selectable-entry).
 *
 * Same predicate the dirty marker uses, so the `*` and the pinned entry can
 * never disagree about what a sound *is*. Restoring only these ids is the point:
 * returning to a demo's sound must not undo a BPM tweak or a drum edit made
 * since it loaded — the song's arrangement is what loading the song is for.
 */
export function patchSnapshot(snap: Snapshot): Snapshot {
  const out: Snapshot = {};
  for (const [id, v] of Object.entries(snap)) {
    if (isPatchParam(id)) out[id] = v;
  }
  return out;
}
