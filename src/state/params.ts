import { DRUM_TRACK_COUNT, DRUM_TRACKS, SEQ_TRACK_COUNT, MOTION_TRACK_COUNT, SAMPLER_SLOT_COUNT, SLICE_COUNTS, SLICE_LABELS } from './patterns';
import { MOTION_LANE_COUNT, motionLaneMuteId } from './motion-lanes';
import {
  GRID_CELLS, LEN_FOLLOW, LANE_RATE_LABELS, DEFAULT_LANE_RATE,
  BEAT_UNIT_LABELS, MIN_BEATS, MAX_BEATS, DEFAULT_BEATS, DEFAULT_BEAT_UNIT,
} from './meter';
import { ParamHolds, type HoldLayer } from './param-holds';
import { clamp, midiToHz } from '../utils/math';
import { signed } from '../utils/format';
import { masterLevel } from './master-level';
import { LEVEL_DB_MIN, LEVEL_DB_MAX } from './channel-strip';
import { SYNC_LABELS } from '../utils/tempo';
import { NOTE_LABELS, SCALE_LABELS, EXTRA_LABELS, CHORD_LABELS } from '../utils/music';
import { USER_SCALE_IDS, USER_SCALE_MASK_MAX } from './user-scale';
import { MOD_ROWS, MOD_SOURCE_LABELS, MOD_DEST_LABELS, MOD_SRC, MOD_DST, MACRO_PARAMS } from './mod-routing';
// One table for MODE's labels and values (chorus.md REQ-the-chorus-mode-overrides-rate-and-depth).
import { CHORUS_MODE_LABELS } from './chorus';
import { DEFAULT_NOTE_SOURCE, PEER_NOTE_SOURCE, type NoteSource } from './note-source';
import { NoteLatch, type HeldNote } from './note-latch';
// One table for TYPE's labels (delay-types.md REQ-the-delay-type-is-one-append-only-table).
import { DELAY_TYPE_LABELS } from './delay';
import { DIRT_TYPE_LABELS, DIRT_LEVEL_DB_MIN, DIRT_LEVEL_DB_MAX } from './dirt';
import { OSC_WAVE_LABELS, DRAW_EDGE_LABELS, FIRST_CUSTOM_WAVE, SHAPE_POINTS, drawPointId, type DrawOsc } from './osc-waves';
// `eq.ts` imports only the `ParamBus` *type* back from here, so this pair is a
// type-only cycle and erases at compile time — no runtime import loop.
import {
  EQ_BAND_COUNT, EQ_GAIN_MAX, EQ_HP_REF, EQ_LP_REF, EQ_WIDTH_DEFAULT,
} from './eq';

export type ParamId = string;

export type Taper = 'linear' | 'exp' | 'power' | 'discrete';

export interface ParamDef {
  id: ParamId;
  min: number;
  max: number;
  default: number;
  step?: number;
  taper?: Taper;
  curve?: number; // exponent for the 'power' taper (curve < 1 = finer near max)
  unit?: string;
  format?: (v: number) => string;
  labels?: string[]; // for discrete taper
  /** What a motion lane and the XY pad span instead of `max`: the end of the list as it
   *  was when songs stored positions on it (custom-waves.md REQ-automation-keeps-its-range). */
  autoMax?: number;
  /** The maximum is where this param does nothing, so its knob's arc grows leftwards
   *  from there (knob-arc-origin.md REQ-a-param-can-rest-at-its-maximum). Display only. */
  restsAtMax?: boolean;
}

export { DEFAULT_NOTE_SOURCE, type NoteSource };

export type NoteListener = (on: boolean, note: number, velocity: number, source: NoteSource) => void;

export class ParamBus {
  private readonly defs = new Map<ParamId, ParamDef>();
  private readonly values = new Map<ParamId, number>();
  // Per-param "reset target" for the knob double-tap / drum Reset button. Set by
  // the active preset/song (load or save); cleared on resetDefaults(). Not
  // persisted — derived from whatever sound is active. See
  // specs/features/param-reset-baseline.md.
  private readonly baselines = new Map<ParamId, number>();
  private readonly listeners = new Map<ParamId, Set<(v: number) => void>>();
  private readonly noteListeners: NoteListener[] = [];
  private readonly noteBatchListeners = new Set<(open: boolean) => void>();
  private noteBatchDepth = 0;
  private readonly latch = new NoteLatch();
  private readonly latchListeners = new Set<(on: boolean) => void>();
  private readonly latchedNoteListeners = new Set<(latched: boolean, note: number, source: NoteSource) => void>();
  private readonly changeListeners = new Set<(id: ParamId, v: number) => void>();
  private suppressChange = 0;
  private followedTempo: number | null = null;
  private readonly tempoListeners = new Set<() => void>();
  private readonly bulkApplyListeners = new Set<(ids: readonly ParamId[]) => void>();
  /** Who is heard on an automated param, and what it returns to (param-holds.md). */
  private readonly holds: ParamHolds;

  /** `now` in ms; injectable so a test can let a hand go idle. */
  constructor(now: () => number = () => performance.now()) {
    this.holds = new ParamHolds(now);
  }

  register(def: ParamDef): void {
    this.defs.set(def.id, def);
    if (!this.values.has(def.id)) this.values.set(def.id, def.default);
  }

  registerMany(defs: ParamDef[]): void {
    for (const d of defs) this.register(d);
  }

  set(id: ParamId, value: number, silent = false): void {
    // Refused, not clamped: `clamp` passes NaN through, and a NaN written to an
    // AudioParam throws inside the subscriber (architecture.md REQ-the-bus-refuses-a-non-finite-value).
    if (!Number.isFinite(value)) return;
    const def = this.defs.get(id);
    if (!def) {
      // An id from a newer build: kept, at its latest value, so it saves back
      // as written (song-file.md REQ-a-newer-builds-param-round-trips). Nothing
      // here listens to it.
      this.values.set(id, value);
      return;
    }
    const v = clamp(value, def.min, def.max);
    if (!this.holds.empty && this.holds.has(id)) {
      this.setHeld(id, v, silent);
      return;
    }
    if (!this.write(id, v, silent) || silent) return;
    // Global "something changed" signal. Suppressed during bulk applies
    // (restore/resetDefaults) so loading a preset/song isn't seen as an edit.
    if (this.suppressChange === 0) this.changeListeners.forEach((l) => l(id, v));
  }

  /** The live value, and its own listeners; false when it already was `v`. */
  private write(id: ParamId, v: number, silent = false): boolean {
    if (this.values.get(id) === v) return false;
    this.values.set(id, v);
    if (!silent) this.listeners.get(id)?.forEach((l) => l(v));
    return true;
  }

  /**
   * An edit of a param automation is holding (param-holds.md
   * REQ-an-edit-moves-the-home). It is a change when the *authored* value moved,
   * even if the live one did not: the knob can land on what motion was playing.
   */
  private setHeld(id: ParamId, v: number, silent: boolean): void {
    const was = this.holds.home(id, v);
    const heard = this.write(id, this.holds.edit(id, v), silent);
    if (silent || this.suppressChange > 0 || (!heard && was === v)) return;
    this.changeListeners.forEach((l) => l(id, v));
  }

  /** One value of a bulk apply (param-holds.md REQ-a-load-ends-the-holds). */
  private load(id: ParamId, value: number): void {
    const def = this.defs.get(id);
    if (def && Number.isFinite(value) && this.holds.has(id)) {
      this.write(id, this.holds.load(id, clamp(value, def.min, def.max)));
    } else {
      this.set(id, value);
    }
  }

  /**
   * Automation claims or moves a param (param-holds.md). Heard when `layer` is the
   * topmost holder; never an edit, so `onChange` stays silent. Clamped and refused
   * like {@link set}; an id with no definition is ignored.
   */
  hold(layer: HoldLayer, id: ParamId, value: number): void {
    const def = this.defs.get(id);
    if (!def || !Number.isFinite(value)) return;
    this.write(id, this.holds.hold(layer, id, clamp(value, def.min, def.max), this.get(id)));
  }

  /** `layer` gives the param back: to the holder beneath it, else to its home. */
  letGo(layer: HoldLayer, id: ParamId): void {
    if (this.holds.isHeld(layer, id)) this.write(id, this.holds.letGo(layer, id, this.get(id)));
  }

  isHeld(layer: HoldLayer, id: ParamId): boolean {
    return this.holds.isHeld(layer, id);
  }

  /** What `layer` letting go would land on now — a moving lane, or the home. */
  under(layer: HoldLayer, id: ParamId): number {
    return this.holds.under(layer, id, this.get(id));
  }

  /** The authored value: what a save stores, whatever is heard. */
  home(id: ParamId): number {
    return this.holds.home(id, this.get(id));
  }

  /**
   * A finger is on `id`'s control: motion waits until {@link untouch}
   * (param-holds.md REQ-a-hand-on-the-control-beats-motion). Counted, so pair them.
   */
  touch(id: ParamId): void {
    this.holds.touch(id);
  }

  untouch(id: ParamId): void {
    this.holds.untouch(id);
  }

  get(id: ParamId): number {
    return this.values.get(id) ?? this.defs.get(id)?.default ?? 0;
  }

  def(id: ParamId): ParamDef | undefined {
    return this.defs.get(id);
  }

  subscribe(id: ParamId, listener: (v: number) => void): () => void {
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(listener);
    listener(this.get(id));
    return () => set!.delete(listener);
  }

  /**
   * The BPM that plays: `transport.bpm`, or while slaved the tempo being followed
   * (tempo-lock.md REQ-a-lock-follows-the-running-tempo).
   */
  get tempo(): number {
    return this.followedTempo ?? this.get('transport.bpm');
  }

  /** The tempo a sync master dictates, or null for the param's own. Never stored. */
  followTempo(bpm: number | null): void {
    const was = this.tempo;
    this.followedTempo = bpm;
    if (this.tempo !== was) this.tempoListeners.forEach((l) => l());
  }

  /** Fires at once, like {@link subscribe}, then whenever {@link tempo} may have moved. */
  onTempo(listener: () => void): () => void {
    this.tempoListeners.add(listener);
    const unsub = this.subscribe('transport.bpm', listener);
    return () => { unsub(); this.tempoListeners.delete(listener); };
  }

  /** Global listener fired on any non-silent, non-bulk param change. */
  onChange(listener: (id: ParamId, v: number) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /**
   * Fires after {@link restore} / {@link resetDefaults} with the ids they set. A
   * bulk apply is not an edit, so `onChange` stays silent for it; this is for a
   * consumer that must still know a value was *replaced*.
   */
  onBulkApply(listener: (ids: readonly ParamId[]) => void): () => void {
    this.bulkApplyListeners.add(listener);
    return () => this.bulkApplyListeners.delete(listener);
  }

  private emitBulkApply(ids: readonly ParamId[]): void {
    for (const l of this.bulkApplyListeners) l(ids);
  }

  /**
   * Run `fn` with the global `onChange` signal suppressed — the machine is
   * writing, not the user. Per-param listeners still fire, so knobs, the XY pad
   * and the audio graph all track the value exactly as before; only the "the
   * user changed the sound" signal is withheld.
   *
   * This is the same suppression {@link restore}/{@link resetDefaults} use for a
   * bulk apply, exposed so the audio layer can reach it: the motion sequencer
   * writes at frame rate, and letting that reach `onChange` re-armed the session
   * autosave's debounce every frame — so it never elapsed and the session never
   * saved (see specs/features/runtime-performance.md REQ-automation-is-not-an-edit). Re-entrant, and
   * `finally`-guarded so a throwing `fn` cannot wedge the counter.
   *
   * Callers on a per-frame path should pass a **pre-bound** closure rather than
   * an inline arrow (REQ-no-allocation-in-a-hot-loop — no allocation in a per-frame loop).
   */
  withoutChangeSignal(fn: () => void): void {
    this.suppressChange++;
    try {
      fn();
    } finally {
      this.suppressChange--;
    }
  }

  onNote(listener: NoteListener): () => void {
    this.noteListeners.push(listener);
    return () => {
      const idx = this.noteListeners.indexOf(listener);
      if (idx >= 0) this.noteListeners.splice(idx, 1);
    };
  }

  /** A key went down. With Latch on it first lets go of a chord it replaces, in the
   *  same batch (note-latch.md REQ-a-new-chord-replaces-the-latched-one). */
  noteOn(note: number, velocity = 0.8, source: NoteSource = DEFAULT_NOTE_SOURCE): void {
    if (source !== PEER_NOTE_SOURCE) {
      const replaced = this.latch.press(note, source);
      if (replaced.length > 0) {
        this.noteBatch(() => {
          this.endLatched(replaced);
          this.emitNote(true, note, velocity, source);
        });
        return;
      }
      if (this.latch.unlatch(note, source)) this.emitLatched(false, note, source);
    }
    this.emitNote(true, note, velocity, source);
  }

  /** A key came up. While Latch is on the note-off is held back
   *  (note-latch.md REQ-latch-holds-back-note-offs). */
  noteOff(note: number, source: NoteSource = DEFAULT_NOTE_SOURCE): void {
    if (source !== PEER_NOTE_SOURCE) {
      const already = this.latch.isLatched(note, source);
      if (!this.latch.lift(note, source)) {
        if (!already) this.emitLatched(true, note, source);
        return;
      }
    }
    this.emitNote(false, note, 0, source);
  }

  private emitNote(on: boolean, note: number, velocity: number, source: NoteSource): void {
    for (const l of this.noteListeners) l(on, note, velocity, source);
  }

  // ---------- Latch (note-latch.md). Session state, never a param. ----------

  get latchOn(): boolean { return this.latch.on; }

  setLatch(on: boolean): void {
    if (on === this.latch.on) return;
    this.endLatched(this.latch.setOn(on));
    for (const l of this.latchListeners) l(on);
  }

  isLatched(note: number, source: NoteSource): boolean {
    return this.latch.isLatched(note, source);
  }

  /** Let go of the latched notes, or of those one source latched. Keys that are
   *  down keep sounding, and the switch stays where it is. True if there were any. */
  releaseLatched(source?: NoteSource): boolean {
    const notes = this.latch.release(source);
    this.endLatched(notes);
    return notes.length > 0;
  }

  /** Everything the keys held was silenced: let go of the latched notes, and latch
   *  none of the keys still down (REQ-silenced-notes-are-not-latched). */
  dropHeldNotes(): void {
    this.releaseLatched();
    this.latch.forget();
  }

  /** Fires at once, like {@link subscribe}, then on every change. */
  onLatch(listener: (on: boolean) => void): () => void {
    this.latchListeners.add(listener);
    listener(this.latch.on);
    return () => this.latchListeners.delete(listener);
  }

  /** A key's note became latched, or stopped being so: let go, or pressed again. */
  onLatchedNote(listener: (latched: boolean, note: number, source: NoteSource) => void): () => void {
    this.latchedNoteListeners.add(listener);
    return () => this.latchedNoteListeners.delete(listener);
  }

  private emitLatched(latched: boolean, note: number, source: NoteSource): void {
    for (const l of this.latchedNoteListeners) l(latched, note, source);
  }

  private endLatched(notes: readonly HeldNote[]): void {
    if (notes.length === 0) return;
    this.noteBatch(() => {
      for (const { note, source } of notes) {
        this.emitLatched(false, note, source);
        this.emitNote(false, note, 0, source);
      }
    });
  }

  /**
   * The note events `fn` sends belong to one gesture, such as a pedal letting go
   * of a chord (voicing.md REQ-notes-let-go-together-fall-back-once). They still
   * arrive one by one; {@link onNoteBatch} hears where the gesture starts and ends.
   * Nested calls join the outer batch.
   */
  noteBatch(fn: () => void): void {
    if (this.noteBatchDepth++ === 0) for (const l of this.noteBatchListeners) l(true);
    try {
      fn();
    } finally {
      if (--this.noteBatchDepth === 0) for (const l of this.noteBatchListeners) l(false);
    }
  }

  onNoteBatch(listener: (open: boolean) => void): () => void {
    this.noteBatchListeners.add(listener);
    return () => this.noteBatchListeners.delete(listener);
  }

  /**
   * The authored sound, for every save, export and autosave — not the
   * instantaneous state: a param automation holds is reported at its home, so a
   * capture taken mid-play or mid-sweep stores what it will return to
   * (param-holds.md REQ-a-capture-stores-the-home). `get()` stays live.
   */
  snapshot(): Record<ParamId, number> {
    const out: Record<ParamId, number> = {};
    for (const [id, v] of this.values) out[id] = v;
    this.holds.writeHomes(out);
    return out;
  }

  /** Restore from preset. Fires per-param listeners (so audio + UI update),
   *  but suppresses the global `onChange` signal — a bulk apply is not an edit.
   *  Also refreshes the reset baselines for the applied ids (merge). */
  restore(snapshot: Record<ParamId, number>): void {
    this.suppressChange++;
    try {
      for (const [id, v] of Object.entries(snapshot)) this.load(id, v);
    } finally {
      this.suppressChange--;
    }
    this.setBaselines(snapshot);
    this.emitBulkApply(Object.keys(snapshot));
  }

  /** Reset every registered param to its default (fires per-param listeners;
   *  global `onChange` suppressed like {@link restore}). Clears all reset
   *  baselines — a fresh/New song has no preset value to return to. A param in
   *  `instead` goes straight to that value, for one whose detour through its default
   *  would be heard (song-mode.md REQ-a-load-does-not-pass-through-the-default-mode). */
  resetDefaults(instead: Readonly<Record<ParamId, number>> = {}): void {
    this.suppressChange++;
    try {
      for (const def of this.defs.values()) this.load(def.id, instead[def.id] ?? def.default);
    } finally {
      this.suppressChange--;
    }
    // Drop ids with no definition. `set` keeps an unregistered id so a song from
    // a NEWER build round-trips its params (ADR-007) — but this loop used to walk
    // `defs`, so those ids were never cleared, and `snapshot()` walks `values`,
    // so they were re-serialized into every save and survived reload. A load or
    // New is exactly the point where nothing of the old song should remain.
    for (const id of this.values.keys()) {
      if (!this.defs.has(id)) this.values.delete(id);
    }
    this.baselines.clear();
    this.emitBulkApply([...this.defs.keys()]);
  }

  /** Record these ids' values as the reset target (the double-tap baseline)
   *  without touching live values or firing listeners. Only *registered* ids are
   *  kept, clamped like {@link set}; ids absent from `snapshot` keep their prior
   *  baseline (a patch-only preset must not wipe song-set drum baselines). Called
   *  by preset/song load (via {@link restore}) and by the Save handlers. */
  setBaselines(snapshot: Record<ParamId, number>): void {
    for (const [id, v] of Object.entries(snapshot)) {
      const def = this.defs.get(id);
      if (def) this.baselines.set(id, clamp(v, def.min, def.max));
    }
  }

  /** The value {@link reset} would apply: the baseline if the active preset/song
   *  set one, else the registered default (0 for an unknown id). */
  resetValue(id: ParamId): number {
    const baseline = this.baselines.get(id);
    return baseline !== undefined ? baseline : this.defs.get(id)?.default ?? 0;
  }

  /** Reset a single param to its baseline (loaded/saved preset or song value) if
   *  one exists, else its registered default. Fires listeners like a normal
   *  edit. Backs the knob double-tap and the drum per-track Reset button. */
  reset(id: ParamId): void {
    this.set(id, this.resetValue(id));
  }

  ids(): ParamId[] {
    return [...this.defs.keys()];
  }
}

/* ---------- Default parameter definitions ---------- */

const fmtHz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}k` : v.toFixed(0)) + 'Hz';
const fmtMs = (v: number) => (v >= 1 ? `${v.toFixed(2)}s` : `${(v * 1000).toFixed(0)}ms`);
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtSemi = (v: number) => `${signed(v)}st`;
const fmtPan = (v: number) =>
  Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`;
const fmtCent = (v: number) => `${signed(v)}c`;
/** The dB of the gain the volume applies, not of the knob position — the law is
 *  squared (midi-input.md REQ-the-volume-knob-reads-the-gain-it-applies). The
 *  1e-6 floor is the old 0.001-of-travel floor in gain terms: 0 reads −120 dB. */
const fmtVolumeDb = (v: number) => `${(20 * Math.log10(Math.max(masterLevel(v, 1), 1e-6))).toFixed(1)}dB`;
const fmtDbRaw = (v: number) => `${v.toFixed(0)}dB`;
/** Signed on the rounded value, so a level just off zero never reads "-0.0dB" or an unsigned "0.1dB". */
const fmtLevelDb = (v: number) => {
  const r = Math.round(v * 10) / 10 || 0;
  return `${r > 0 ? '+' : ''}${r.toFixed(1)}dB`;
};
const fmtUs = (v: number) => (v < 0.001 ? `${(v * 1e6).toFixed(0)}µs` : fmtMs(v));
const fmtNoteFromCutoff = (note: number) => fmtHz(midiToHz(note));
/** Module-level, so both LFOs share one instance and their defs are identical
 *  by reference as well as by value (lfo.md REQ-there-are-two-lfos). */
const fmtLfoRate = (v: number) => v.toFixed(2) + 'Hz';

/** The basic waves: all of them for the sub-oscillator and the LFOs, the first four of OSC 1 and 2's. */
export const WAVE_LABELS = OSC_WAVE_LABELS.slice(0, FIRST_CUSTOM_WAVE);
/** Append-only: an index here is a stored value in every preset, song and share
 *  link, so reordering silently rewrites saved patches (lfo.md REQ-destination-is-one-of-the-labels). */
export const LFO_DEST_LABELS = ['off', 'cutoff', 'pitch', 'amp', 'pulse', 'pan', 'shape', 'sync'];
/** `osc2.sync` (oscillator-sync.md REQ-sync-has-hard-and-soft-modes). Append-only for the same reason;
 *  index 0 is off, the no-op default. `soft` is hard sync with every slave edge rounded. Not `SYNC_LABELS`,
 *  which is tempo lock's. */
export const OSC_SYNC_LABELS = ['off', 'hard', 'soft'];
// `lfo.sync`'s labels are `SYNC_LABELS` from `utils/tempo`, used directly — the
// LFO no longer has a division list of its own now that the effects share one
// (tempo-lock.md REQ-sync-defaults-to-free). Index 0 is free-running, and the array is append-only:
// an index here is a stored value in every preset, song and share link.
export const VOICING_LABELS = ['mono', 'poly'];
/** `voicing.priority`: which held key a mono voice sounds, and falls back to
 *  (voicing.md REQ-mono-keys-fall-back-by-priority). Append-only. */
export const NOTE_PRIORITY_LABELS = ['last', 'low', 'high'];
export const GLIDE_MODE_LABELS = ['off', 'always', 'legato'];
/** `env.amp.trigger` / `env.fil.trigger` (voicing.md REQ-single-trigger-legatos-a-mono-line). Append-only. */
export const ENV_TRIGGER_LABELS = ['multi', 'single'];
/** `seq.tieMode` (sequencer.md REQ-re-strike-keeps-the-old-tie). Append-only. */
export const TIE_MODE_LABELS = ['legato', 're-strike'];
const UNISON_LABELS = ['off', '2', '3', '4'];
// Re-exported so panels pull the key's labels from the same place as every other
// label array; the tables themselves are pure and live in utils
// (specs/features/scale-quantization.md).
export { NOTE_LABELS, SCALE_LABELS, EXTRA_LABELS, CHORD_LABELS };
export const ARP_PATTERN_LABELS = ['up', 'down', 'updn', 'rand', 'play'];
export const ARP_RATE_LABELS = ['1/4', '1/8', '1/16', '1/32'];
/**
 * The drum track names, taken from `PatternStore`'s `DRUM_TRACKS` rather than
 * written out again. The same eight strings used to live in both files — and
 * this one already imported the other copy for `duck.src`, so a rename would
 * have left the knob labels, the duck source list and the authoring guide
 * disagreeing about what track 3 is called.
 */
export const DRUM_TRACK_LABELS: string[] = [...DRUM_TRACKS];
// Selectable voice algorithms (drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable). The first 8 are the
// classic voices in track order — a track's default model is its own index —
// and the order must match MODEL_BUILDERS in drum-machine.ts.
export const DRUM_MODEL_LABELS = [...DRUM_TRACK_LABELS, 'Conga', 'Bongo', 'Cowbell', 'Clave', 'Shaker'];
// Selectable filter models (filter-models.md REQ-filter-model-is-a-discrete-param). Append-only for the same
// reason as LFO_DEST_LABELS. Index 0 is GROWL, so files that predate the
// switch sound unchanged (ADR-006).
export const FILTER_MODEL_LABELS = ['growl', 'scream', 'svf', 'rasp', 'acid', 'formant', 'comb', 'dual'];

// The SCREAM pole-mix morph reads as four named anchors (filter-models.md REQ-shape-morphs-the-pole-mix);
// the knob shows the one it is nearest, which is what a player needs to know.
const SHAPE_LABELS = ['LP24', 'LP12', 'BP12', 'HP24'];
const fmtFilterShape = (v: number) =>
  SHAPE_LABELS[Math.min(SHAPE_LABELS.length - 1, Math.round(v * 3))]!;

/**
 * Params that describe the performer's hands rather than the song or the sound,
 * and so are never written into a song, a session autosave or a preset
 * (midi-input.md REQ-cc11-is-expression). An expression pedal resting heel-down
 * when Save is pressed must not produce a song that loads silent — nor a held
 * pitch wheel or a Tape Stop dive one that loads detuned
 * (midi-input.md REQ-the-pitch-wheel-is-never-saved). A sequencer step's own
 * `bend` is pattern data, not this param, and saves as ever.
 */
const UNSAVED_PARAMS: ReadonlySet<ParamId> = new Set(['master.expression', 'master.pitchBend']);

/** `snap` without the `UNSAVED_PARAMS` — what a song or preset capture stores. */
export function savedParams(snap: Record<ParamId, number>): Record<ParamId, number> {
  const out: Record<ParamId, number> = {};
  for (const [id, v] of Object.entries(snap)) if (!UNSAVED_PARAMS.has(id)) out[id] = v;
  return out;
}

export function registerDefaults(bus: ParamBus): void {
  bus.registerMany([
    // ----- Voicing -----
    { id: 'voicing.mode', min: 0, max: 1, default: 1, step: 1, taper: 'discrete', labels: VOICING_LABELS },
    { id: 'voicing.priority', min: 0, max: 2, default: 0, step: 1, taper: 'discrete', labels: NOTE_PRIORITY_LABELS },

    // ----- OSC 1 -----
    { id: 'osc1.wave', min: 0, max: OSC_WAVE_LABELS.length - 1, default: 2, step: 1, taper: 'discrete', labels: OSC_WAVE_LABELS, autoMax: FIRST_CUSTOM_WAVE - 1 },
    { id: 'osc1.octave', min: -2, max: 2, default: 0, step: 1, unit: 'oct' },
    { id: 'osc1.detune', min: -50, max: 50, default: 0, unit: 'c', format: fmtCent },
    { id: 'osc1.level', min: 0, max: 1, default: 0.7, format: fmtPct },
    // 0.5 IS a square wave, so the default is an exact no-op (oscillators.md REQ-oscillators-have-a-pulse-width).
    { id: 'osc1.pulseWidth', min: 0.5, max: 0.95, default: 0.5, format: fmtPct },
    // Cross-modulation, OSC 1 as the modulator (cross-modulation.md). Both 0 = the
    // native path, untouched (REQ-cross-mod-off-is-the-native-path). FM is the index β;
    // curve 2 puts the musical 0..2 range across the first half of the knob.
    { id: 'osc1.fm', min: 0, max: 8, default: 0, taper: 'power', curve: 2, format: (v) => v.toFixed(1) },
    { id: 'osc1.ring', min: 0, max: 1, default: 0, format: fmtPct },

    // ----- OSC 2 -----
    { id: 'osc2.wave', min: 0, max: OSC_WAVE_LABELS.length - 1, default: 2, step: 1, taper: 'discrete', labels: OSC_WAVE_LABELS, autoMax: FIRST_CUSTOM_WAVE - 1 },
    { id: 'osc2.octave', min: -2, max: 2, default: 0, step: 1, unit: 'oct' },
    { id: 'osc2.detune', min: -50, max: 50, default: 7, unit: 'c', format: fmtCent },
    { id: 'osc2.level', min: 0, max: 1, default: 0.5, format: fmtPct },
    { id: 'osc2.pulseWidth', min: 0.5, max: 0.95, default: 0.5, format: fmtPct },
    // Oscillator sync (oscillator-sync.md). Off is the native path, an exact no-op
    // (REQ-sync-off-is-the-native-path); the pitch is inert until sync is on, so its
    // default can be the audible octave rather than 0 (REQ-sync-pitch-is-the-sweep).
    { id: 'osc2.sync', min: 0, max: OSC_SYNC_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: OSC_SYNC_LABELS },
    { id: 'osc2.syncPitch', min: 0, max: 48, default: 12, unit: 'st', format: fmtSemi },

    // ----- Custom waves (custom-waves.md) -----
    ...customWaveParams('osc1'),
    ...customWaveParams('osc2'),

    // ----- Sub oscillator -----
    { id: 'sub.wave', min: 0, max: 3, default: 0, step: 1, taper: 'discrete', labels: WAVE_LABELS },
    { id: 'sub.octave', min: -2, max: -1, default: -1, step: 1, unit: 'oct' },
    { id: 'sub.level', min: 0, max: 1, default: 0, format: fmtPct },

    // ----- Unison -----
    { id: 'unison.voices', min: 1, max: 4, default: 1, step: 1, taper: 'discrete', labels: UNISON_LABELS },
    { id: 'unison.detune', min: 0, max: 50, default: 12, unit: 'c', format: fmtCent },

    // ----- Analogue -----
    { id: 'analog.drift', min: 0, max: 1, default: 0, format: fmtPct },

    // ----- Mixer / extras -----
    { id: 'mixer.noise', min: 0, max: 1, default: 0, format: fmtPct },
    { id: 'mixer.glide', min: 0, max: 1, default: 0, format: fmtMs },
    // The sound's LEVEL into its effects, in dB (channel-strip.md
    // REQ-the-synth-level-belongs-to-the-sound). 0 dB is unity: a no-op (ADR-006).
    { id: 'mixer.level', min: LEVEL_DB_MIN, max: LEVEL_DB_MAX, default: 0, format: fmtLevelDb },
    { id: 'glide.mode', min: 0, max: 2, default: 1, step: 1, taper: 'discrete', labels: GLIDE_MODE_LABELS },

    // ----- Filter -----
    { id: 'filter.cutoff', min: 30, max: 130, default: 90, format: (v) => fmtNoteFromCutoff(v) },
    { id: 'filter.resonance', min: 0, max: 4.2, default: 0.5, taper: 'power', curve: 0.6, format: (v) => v.toFixed(2) },
    { id: 'filter.drive', min: 0.5, max: 6, default: 1.2, format: (v) => v.toFixed(2) + 'x' },
    { id: 'filter.envAmount', min: -48, max: 48, default: 24, format: fmtSemi },
    // How much of the filter envelope's depth velocity controls (envelopes.md
    // REQ-filter-env-follows-velocity). 0 is an exact no-op — the peak stays the hard-coded 1 the filter
    // envelope always used — so no existing preset or song changes (ADR-006).
    { id: 'filter.velAmount', min: 0, max: 1, default: 0, format: fmtPct },
    // Model + its morph (filter-models.md). Both default to a no-op: index 0 is
    // GROWL, shape 0 is a plain 4-pole low-pass.
    { id: 'filter.model', min: 0, max: FILTER_MODEL_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: FILTER_MODEL_LABELS },
    { id: 'filter.shape', min: 0, max: 1, default: 0, format: fmtFilterShape },
    // Note -> cutoff, in semitones (key-tracking.md). 0 = off.
    { id: 'filter.keytrack', min: 0, max: 1, default: 0, format: fmtPct },

    // ----- Amp envelope -----
    { id: 'env.amp.attack', min: 0.001, max: 4, default: 0.005, format: fmtMs },
    { id: 'env.amp.decay', min: 0.001, max: 4, default: 0.2, format: fmtMs },
    { id: 'env.amp.sustain', min: 0, max: 1, default: 0.8, format: fmtPct },
    { id: 'env.amp.release', min: 0.001, max: 6, default: 0.4, format: fmtMs },
    // Mono single-trigger (voicing.md REQ-single-trigger-legatos-a-mono-line): a
    // note over a held one lets this envelope run on. Multi is today's behaviour,
    // so the default changes no preset or song (ADR-006).
    { id: 'env.amp.trigger', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ENV_TRIGGER_LABELS },

    // ----- Filter envelope -----
    { id: 'env.fil.attack', min: 0.001, max: 4, default: 0.005, format: fmtMs },
    { id: 'env.fil.decay', min: 0.001, max: 4, default: 0.6, format: fmtMs },
    { id: 'env.fil.sustain', min: 0, max: 1, default: 0.2, format: fmtPct },
    { id: 'env.fil.release', min: 0.001, max: 6, default: 0.4, format: fmtMs },
    // The filter envelope's own single-trigger, so a legato line can keep its level
    // and still re-sweep (voicing.md REQ-single-trigger-legatos-a-mono-line). ADR-006.
    { id: 'env.fil.trigger', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ENV_TRIGGER_LABELS },

    // ----- LFO 1 and LFO 2 -----
    // Both from one factory, so "identical to the first one" (lfo.md REQ-there-are-two-lfos) is
    // structural and cannot drift. Kept adjacent so the generated catalogue
    // (public/params.md) lists them together.
    ...lfoParams('lfo'),
    ...lfoParams('lfo2'),

    // ----- FX: Equalizer (first in the chain, so first in the catalogue) -----
    // Registration order IS the published catalogue's order
    // (param-catalogue.md REQ-registration-order-is-published), and the convention here is that it mirrors
    // signal order — so the EQ leads each of the three blocks below.
    ...eqParams('fx.eq'),

    // ----- FX: Dirt -----
    ...dirtParams('fx.dist'),

    // ----- FX: Wah -----
    // Longhand: the wah is synth-only, so there is nothing for it to share with.
    { id: 'fx.wah.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'fx.wah.rate', min: 0.05, max: 10, default: 2.0, format: (v) => v.toFixed(2) + 'Hz' },
    { id: 'fx.wah.depth', min: 0, max: 1, default: 0.4, format: fmtPct },
    { id: 'fx.wah.q', min: 0.5, max: 20, default: 4, format: (v) => v.toFixed(1) },
    syncParam('fx.wah'),

    // ----- FX: Phaser -----
    ...phaserParams('fx.phaser', { depth: 0.5, mix: 0.5 }),

    // ----- FX: Flanger (between the phaser and the chorus it shares a panel with — flanger.md) -----
    ...phaserParams('fx.flanger', FLANGER_DEFAULTS),

    // ----- FX: Chorus (after the phaser it shares a panel with — chorus.md) -----
    ...chorusParams('fx.chorus'),

    // ----- FX: Delay -----
    ...delayParams('fx.delay'),

    // ----- FX: Reverb -----
    ...reverbParams('fx.reverb'),

    // ----- FX: Duck (last in the chain, so the reverb tail ducks too) -----
    ...duckParams('fx.duck'),

    // ----- Drum FX: Equalizer (ahead of the compressor — equalizer.md REQ-one-equalizer-per-lane) -----
    ...eqParams('fx.drum.eq'),

    // ----- Drum FX: Phaser -----
    ...phaserParams('fx.drum.phaser', { depth: 0.7, mix: 0.6 }),

    // ----- Drum FX: Delay -----
    ...delayParams('fx.drum.delay'),

    // ----- Drum FX: Reverb -----
    ...reverbParams('fx.drum.reverb'),

    // ----- Drum FX: Compressor (1176 FET style; ratio is an index) -----
    { id: 'fx.drum.comp.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'fx.drum.comp.threshold', min: -40, max: 0, default: -18, format: fmtDbRaw, restsAtMax: true },
    { id: 'fx.drum.comp.ratio', min: 0, max: 4, default: 0, step: 1, taper: 'discrete', labels: ['4:1', '8:1', '12:1', '20:1', 'ALL'] },
    { id: 'fx.drum.comp.attack', min: 0.00002, max: 0.0008, default: 0.0002, taper: 'exp', format: fmtUs },
    { id: 'fx.drum.comp.release', min: 0.05, max: 1.1, default: 0.25, taper: 'exp', format: fmtMs },
    { id: 'fx.drum.comp.makeup', min: 0, max: 24, default: 0, format: fmtDbRaw },

    // ----- Sampler FX: Equalizer -----
    ...eqParams('fx.sampler.eq'),

    // ----- Sampler FX: Dirt -----
    ...dirtParams('fx.sampler.dist'),

    // ----- Sampler FX: Phaser -----
    ...phaserParams('fx.sampler.phaser', { depth: 0.7, mix: 0.5 }),

    // ----- Sampler FX: Flanger -----
    ...phaserParams('fx.sampler.flanger', FLANGER_DEFAULTS),

    // ----- Sampler FX: Chorus -----
    ...chorusParams('fx.sampler.chorus'),

    // ----- Sampler FX: Delay -----
    ...delayParams('fx.sampler.delay'),

    // ----- Sampler FX: Reverb -----
    ...reverbParams('fx.sampler.reverb'),

    // ----- Sampler FX: Duck -----
    ...duckParams('fx.sampler.duck'),

    // ----- DJ filter (live performance sweep) -----
    { id: 'fx.djfilter', min: -1, max: 1, default: 0, format: (v) =>
        Math.abs(v) < 0.02 ? 'off' : v < 0 ? `LP ${Math.round(-v * 100)}%` : `HP ${Math.round(v * 100)}%` },

    // ----- Master FX: Compressor (SSL G bus VCA style; ratio/release are indices) -----
    { id: 'fx.master.comp.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'fx.master.comp.threshold', min: -40, max: 0, default: -12, format: fmtDbRaw, restsAtMax: true },
    { id: 'fx.master.comp.ratio', min: 0, max: 2, default: 1, step: 1, taper: 'discrete', labels: ['2:1', '4:1', '10:1'] },
    { id: 'fx.master.comp.attack', min: 0.0001, max: 0.03, default: 0.01, taper: 'exp', format: fmtMs },
    { id: 'fx.master.comp.release', min: 0, max: 4, default: 4, step: 1, taper: 'discrete', labels: ['0.1s', '0.3s', '0.6s', '1.2s', 'auto'] },
    { id: 'fx.master.comp.makeup', min: 0, max: 12, default: 0, format: fmtDbRaw },

    // ----- Master FX: Limiter (master-limiter.md) -----
    // ON by default — the one `.on` that is. After the volume it is an identity for
    // audio whose true peak stays under its ceiling (ADR-029). The ceiling is in
    // dBTP and defaults to −1, the streaming headroom (ADR-036); a pre-v13 song's
    // stored 0 is moved to −1 on load (upgradeLimiterCeiling).
    { id: 'fx.master.limit.on', min: 0, max: 1, default: 1, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'fx.master.limit.drive', min: 0, max: 12, default: 0, format: fmtDbRaw },
    { id: 'fx.master.limit.ceiling', min: -6, max: 0, default: -1, format: fmtDbRaw },

    // ----- Master -----
    { id: 'master.volume', min: 0, max: 1, default: 0.8, format: fmtVolumeDb },
    { id: 'master.pitchBend', min: -1, max: 1, default: 0, format: fmtSemi },
    { id: 'master.modWheel', min: 0, max: 1, default: 0, format: fmtPct },
    // CC11 (midi-input.md REQ-cc11-is-expression). Default 1 = full: a no-op (ADR-006).
    { id: 'master.expression', min: 0, max: 1, default: 1, format: fmtPct },
    { id: 'keyboard.transpose', min: -2, max: 2, default: 0, step: 1, taper: 'discrete', format: (v) => v >= 0 ? `+${v}` : `${v}` },

    // ----- Transport -----
    { id: 'transport.bpm', min: 40, max: 240, default: 120, step: 1, format: (v) => `${v.toFixed(0)} bpm` },
    // Bipolar since song v12: negative brings the off-beats early (transport.md REQ-swing-is-bipolar, ADR-035).
    { id: 'transport.swing', min: -1, max: 1, default: 0, format: (v) => `${signed(v * 100)}%` },
    // Meter (specs/features/meter.md REQ-meter-is-two-bus-scalars, ADR-019). The pair resolves to a bar
    // length in 16th ticks: 4 beats × a quarter = 16 = 4/4, i.e. exactly what
    // every pre-meter song means, so the defaults are no-ops (ADR-006).
    { id: 'transport.beats', min: MIN_BEATS, max: MAX_BEATS, default: DEFAULT_BEATS, step: 1 },
    { id: 'transport.beatUnit', min: 0, max: BEAT_UNIT_LABELS.length - 1, default: DEFAULT_BEAT_UNIT, step: 1, taper: 'discrete', labels: [...BEAT_UNIT_LABELS] },

    // ----- Arpeggiator -----
    { id: 'arp.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'arp.pattern', min: 0, max: 4, default: 0, step: 1, taper: 'discrete', labels: ARP_PATTERN_LABELS },
    { id: 'arp.rate', min: 0, max: 3, default: 2, step: 1, taper: 'discrete', labels: ARP_RATE_LABELS },
    { id: 'arp.octaves', min: 1, max: 4, default: 1, step: 1 },
    { id: 'arp.gate', min: 0.05, max: 1, default: 0.5, format: fmtPct },

    // ----- Mod matrix (specs/features/mod-matrix.md, ADR-017) -----
    // Six free rows; LFO 1/2 are rows 0-1 and keep lfo.dest / lfo.amount (mod-matrix.md REQ-eight-rows-two-grandfathered).
    // src 0 = off, dst 0 = none, amt 0 = silent: all three are no-ops, so a preset
    // that predates the matrix loads unchanged (ADR-006).
    ...modMatrixParams(),

    // ----- Key / scale (specs/features/scale-quantization.md, chord-tools.md) -----
    // `scale.type` 0 is 'chromatic' and `chord.voicing` 0 is 'off': both are true
    // no-ops, so every preset and song predating these keys sounds identical (ADR-006).
    { id: 'scale.root', min: 0, max: 11, default: 0, step: 1, taper: 'discrete', labels: NOTE_LABELS },
    { id: 'scale.type', min: 0, max: SCALE_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: SCALE_LABELS },
    // The player's four scales, one mask each; 0 is empty and plays as chromatic (user-scales.md).
    ...USER_SCALE_IDS.map((id): ParamDef => ({ id, min: 0, max: USER_SCALE_MASK_MAX, default: 0, step: 1 })),
    // 0 'none' admits nothing extra — the same no-op contract (scale-quantization.md
    // REQ-an-extra-note-is-admitted-not-a-degree).
    { id: 'scale.extra', min: 0, max: EXTRA_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: EXTRA_LABELS },
    { id: 'chord.voicing', min: 0, max: CHORD_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: CHORD_LABELS },

    // ----- Sequencer -----
    { id: 'seq.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    // The synth channel's MASTER fader, after its effects (channel-strip.md
    // REQ-a-lane-has-a-level-and-a-master). Drives engine.synthFader.gain.
    { id: 'seq.master', min: 0, max: 1, default: 1, format: fmtPct },
    // Song-tab DJ controls. Seq mute stops the sequencer triggering (live keys
    // stay audible); solo silences the other lanes. Defaults are no-ops.
    { id: 'seq.mute', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] },
    // Per-track mute (sequencer.md REQ-per-track-mute) — the drum machine's per-track rule.
    // Default 0 is a no-op, so v1-v5 songs are unaffected (ADR-006).
    ...Array.from({ length: SEQ_TRACK_COUNT }, (_, t) => ({
      id: `seq.t${t}.mute`, min: 0, max: 1, default: 0, step: 1,
      taper: 'discrete' as const, labels: ['on', 'mute'],
    })),
    // Per-track pan (sequencer.md REQ-a-seq-track-carries-a-pan) — the same def as
    // `drum.t{i}.pan` and `sampler.t{i}.pan`, deliberately, down to the readout.
    // Centre is a no-op (ADR-006) and is enforced as one all the way into the
    // graph: while all four sit here the panners are disconnected, so an untouched
    // song keeps the mono voice path it has always had (ADR-023).
    ...Array.from({ length: SEQ_TRACK_COUNT }, (_, t) => ({
      id: `seq.t${t}.pan`, min: -1, max: 1, default: 0, format: fmtPan,
    })),
    { id: 'seq.solo', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'solo'] },
    // What a tie does (sequencer.md REQ-a-tie-continues-the-note-without-retriggering).
    // NOT a no-op default, on purpose: 0 is the fixed, legato tie, and 1 keeps the
    // old re-striking one for the songs built on it — ADR-028 records why.
    { id: 'seq.tieMode', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: TIE_MODE_LABELS },
    ...laneMeterParams('seq'),

    // ----- Drum machine -----
    { id: 'drum.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    // Hat choke group (drum-machine.md REQ-a-closed-hat-cuts-an-open-hat). Default OFF: switching it on
    // changes how an existing song sounds, which is exactly what ADR-006 says a
    // new param's default must not do.
    { id: 'drum.choke', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    // LEVEL before the drum chain, MASTER after it. Their product is the single
    // volume's old 0.85 (channel-strip.md REQ-a-fresh-session-sounds-as-before).
    { id: 'drum.level', min: 0, max: 1, default: 0.85, format: fmtPct },
    { id: 'drum.master', min: 0, max: 1, default: 1, format: fmtPct },
    { id: 'drum.mute', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] },
    { id: 'drum.solo', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'solo'] },
    ...laneMeterParams('drum'),

    // Per-track drum params (8 tracks)
    ...drumTrackParams(),

    // ----- Sampler -----
    { id: 'sampler.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    { id: 'sampler.level', min: 0, max: 1, default: 0.85, format: fmtPct },
    { id: 'sampler.master', min: 0, max: 1, default: 1, format: fmtPct },
    { id: 'sampler.mute', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] },
    { id: 'sampler.solo', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'solo'] },
    ...laneMeterParams('sampler'),

    // Per-slot sampler params (8 slots)
    ...samplerTrackParams(),

    // ----- Motion sequencer (param automation; specs/features/motion-sequencer.md) -----
    { id: 'motion.on', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] },
    // Song-tab mute: active = motion.on && !motion.mute (motion-sequencer.md REQ-motion-mute-is-an-ordinary-param).
    { id: 'motion.mute', min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] },
    // slide = linear interpolation between anchors; step = jump-and-hold.
    // Mode is per lane (motion-sequencer.md REQ-set-steps-are-anchors): this one drives the XY
    // lane, each track has its own below, so a bank can sweep one param while
    // stepping another. Same default, so nothing changes for existing songs.
    { id: 'motion.slide', min: 0, max: 1, default: 1, step: 1, taper: 'discrete', labels: ['step', 'slide'] },
    ...Array.from({ length: MOTION_TRACK_COUNT }, (_, t) => ({
      id: `motion.t${t}.slide`, min: 0, max: 1, default: 1, step: 1,
      taper: 'discrete' as const, labels: ['step', 'slide'],
    })),
    ...laneMeterParams('motion'),
    // One mute per lane, the XY lane's first (motion-lane-mute.md REQ-each-motion-lane-has-its-own-mute).
    // Default 0 is the no-op (ADR-006); ids and count come from motion-lanes.ts.
    ...Array.from({ length: MOTION_LANE_COUNT }, (_, lane) => ({
      id: motionLaneMuteId(lane), min: 0, max: 1, default: 0, step: 1,
      taper: 'discrete' as const, labels: ['on', 'mute'],
    })),
  ]);
}

/** Memoized by {@link paramIds} — the id set never changes within a process. */
let paramIdCache: ReadonlySet<ParamId> | null = null;

/**
 * Every parameter id `registerDefaults` registers.
 *
 * For validators that must tell a real automation target from a typo
 * (`untrusted-input.md` REQ-an-unresolvable-target-warns) without standing up an Engine or reaching for
 * the live bus — `song-validate.ts` runs in Node inside the MCP server and in
 * tests, where no Engine exists.
 *
 * Built **lazily**, not at module init: the validator sits on the boot path via
 * the share-link and session-restore routes, and `runtime-performance.md` REQ-boot-cost-matches-the-request
 * counts work done before first paint. A song with no automation targets never
 * pays for this at all.
 */
export function paramIds(): ReadonlySet<ParamId> {
  if (!paramIdCache) {
    const bus = new ParamBus();
    registerDefaults(bus);
    paramIdCache = new Set(bus.ids());
  }
  return paramIdCache;
}

/**
 * One LFO's five params. Called once per prefix (`lfo`, `lfo2`) so the two LFOs
 * cannot drift apart in range, default, taper or label array — lfo.md REQ-there-are-two-lfos.
 *
 * Every default is a no-op: `amount` 0 and `dest` 0 (`off`) mean a patch that
 * predates a given LFO sounds exactly as it did (ADR-006), which is what lets
 * LFO 2 ship without a song-format version bump.
 */
/**
 * The mod matrix's six free rows (mod-matrix.md REQ-eight-rows-two-grandfathered/REQ-routes-are-inert-by-default). A factory for the same
 * reason `lfoParams` is one: six identical triples written out by hand is six chances
 * to typo an index.
 */
function modMatrixParams(): ParamDef[] {
  const out: ParamDef[] = [];
  for (let n = 0; n < MOD_ROWS; n++) {
    out.push(
      { id: `mod.${n}.src`, min: 0, max: MOD_SOURCE_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: MOD_SOURCE_LABELS, autoMax: MOD_SRC.key },
      { id: `mod.${n}.dst`, min: 0, max: MOD_DEST_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: MOD_DEST_LABELS, autoMax: MOD_DST.fm },
      // Bipolar (mod-matrix.md REQ-route-depth-is-bipolar): a negative amount inverts the route, so no source needs an
      // inverted twin. 0 is the no-op.
      { id: `mod.${n}.amt`, min: -1, max: 1, default: 0, format: fmtPct },
    );
  }
  // Inert until a route reads one (mod-matrix.md REQ-a-macro-is-a-value-with-no-target).
  for (const id of MACRO_PARAMS) out.push({ id, min: 0, max: 1, default: 0, format: fmtPct });
  return out;
}

/**
 * One oscillator's MORPH, and its drawn wave (custom-waves.md REQ-a-shape-is-points-and-an-edge):
 * plain scalars, so every preset, song and share link carries it. All zero is an
 * empty drawing, which plays as a sine, and is inert until the wave is `draw`.
 */
function customWaveParams(osc: DrawOsc): ParamDef[] {
  return [
    { id: `${osc}.morph`, min: 0, max: 1, default: 1, format: fmtPct },
    { id: `${osc}.drawEdge`, min: 0, max: DRAW_EDGE_LABELS.length - 1, default: 1, step: 1, taper: 'discrete', labels: DRAW_EDGE_LABELS },
    ...Array.from({ length: SHAPE_POINTS }, (_, i): ParamDef => ({ id: drawPointId(osc, i), min: -1, max: 1, default: 0 })),
  ];
}

/**
 * The on/off switch every insert effect carries. Its own helper because the
 * `step: 1, taper: 'discrete', labels: ['off', 'on']` triple was written out
 * once per effect per chain — fifteen identical copies.
 */
function fxOnParam(prefix: string): ParamDef {
  return { id: `${prefix}.on`, min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['off', 'on'] };
}

/**
 * The tempo lock every rate/time knob carries (tempo-lock.md REQ-sync-defaults-to-free), for the
 * same reason `fxOnParam` exists: one identical copy per lockable param otherwise.
 *
 * Index 0 is `free` — what every existing patch has, and an exact no-op: the
 * rate keeps its stored value and is merely overridden while synced (ADR-006).
 * `SYNC_LABELS` is append-only; an index here is a stored value in every preset,
 * song and share link, so reordering silently rewrites saved patches.
 */
function syncParam(prefix: string): ParamDef {
  return { id: `${prefix}.sync`, min: 0, max: SYNC_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: SYNC_LABELS };
}

/**
 * The four insert effects that appear on more than one chain
 * (effects.md REQ-the-synth-chain-order/REQ-the-drum-bus-chain-order,
 * effects.md REQ-fx-on-below-half-is-bypassed).
 * Written once each and instantiated per prefix, so `fx.delay.*`, `fx.drum.delay.*`
 * and `fx.sampler.delay.*` cannot drift into three different delays — the same
 * reasoning `lfoParams` applies to LFO 1 and 2.
 *
 * Defaults that genuinely differ per chain are parameters of the factory, not
 * copies of it: the drum and sampler phasers ship deeper than the synth's, and
 * the drum phaser wetter still. Everything else is identical across chains and
 * is now identical by construction. **These values are the compatibility
 * surface** — a default is what every preset and song that predates a param
 * receives (ADR-006), so changing one here silently re-voices the entire corpus.
 */
function dirtParams(prefix: string): ParamDef[] {
  return [
    fxOnParam(prefix),
    { id: `${prefix}.drive`, min: 0, max: 1, default: 0.3, format: fmtPct },
    { id: `${prefix}.tone`, min: 200, max: 8000, default: 3000, format: fmtHz },
    // A blend, not fully wet (dirt-types.md REQ-dirt-mix-defaults-to-a-blend).
    { id: `${prefix}.mix`, min: 0, max: 1, default: 0.4, format: fmtPct },
    // Dirt's output level, after the wet/dry sum; 0 dB is the old Dirt (dirt-types.md REQ-dirt-has-an-output-level).
    { id: `${prefix}.level`, min: DIRT_LEVEL_DB_MIN, max: DIRT_LEVEL_DB_MAX, default: 0, format: fmtLevelDb },
    // 0 = DISTORTION, Dirt as it always was (dirt-types.md REQ-distortion-is-the-unchanged-dirt).
    {
      id: `${prefix}.type`, min: 0, max: DIRT_TYPE_LABELS.length - 1, default: 0, step: 1,
      taper: 'discrete', labels: DIRT_TYPE_LABELS,
    },
  ];
}

/** The flanger's defaults on both buses (flanger.md REQ-the-flanger-params-default-to-a-no-op). */
const FLANGER_DEFAULTS = { rate: 0.2, depth: 0.7, feedback: 0.5, mix: 0.5 };

/**
 * A swept-modulation effect's params: the phaser's, and the flanger's, which
 * has the same shape and the same tempo lock with its own defaults
 * (flanger.md REQ-the-flanger-params-default-to-a-no-op).
 */
function phaserParams(
  prefix: string,
  d: { rate?: number; depth: number; feedback?: number; mix: number },
): ParamDef[] {
  return [
    fxOnParam(prefix),
    { id: `${prefix}.rate`, min: 0.05, max: 5, default: d.rate ?? 0.5, format: (v) => v.toFixed(2) + 'Hz' },
    { id: `${prefix}.depth`, min: 0, max: 1, default: d.depth, format: fmtPct },
    { id: `${prefix}.feedback`, min: 0, max: 0.9, default: d.feedback ?? 0.4, format: fmtPct },
    { id: `${prefix}.mix`, min: 0, max: 1, default: d.mix, format: fmtPct },
    syncParam(prefix),
  ];
}

/**
 * The chorus (chorus.md REQ-the-chorus-params-default-to-a-no-op) — synth and
 * sampler. No `sync`: its rate is free-running by design (REQ-the-chorus-has-no-tempo-lock).
 */
function chorusParams(prefix: string): ParamDef[] {
  return [
    fxOnParam(prefix),
    { id: `${prefix}.rate`, min: 0.05, max: 10, default: 0.5, format: (v) => v.toFixed(2) + 'Hz' },
    { id: `${prefix}.depth`, min: 0, max: 1, default: 0.5, format: fmtPct },
    { id: `${prefix}.mode`, min: 0, max: CHORUS_MODE_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: CHORUS_MODE_LABELS },
    { id: `${prefix}.mix`, min: 0, max: 1, default: 0.5, format: fmtPct },
  ];
}

/**
 * The delay, on all three buses. `type` 0 is DIGITAL, the delay as it always
 * was, and `char` is ignored there, so both default to a no-op (ADR-006,
 * delay-types.md REQ-digital-is-the-unchanged-delay).
 */
function delayParams(prefix: string): ParamDef[] {
  return [
    fxOnParam(prefix),
    { id: `${prefix}.time`, min: 0.01, max: 1.5, default: 0.35, format: fmtMs },
    { id: `${prefix}.feedback`, min: 0, max: 0.95, default: 0.4, format: fmtPct },
    { id: `${prefix}.mix`, min: 0, max: 1, default: 0.3, format: fmtPct },
    syncParam(prefix),
    {
      id: `${prefix}.type`, min: 0, max: DELAY_TYPE_LABELS.length - 1, default: 0, step: 1,
      taper: 'discrete', labels: DELAY_TYPE_LABELS,
    },
    { id: `${prefix}.char`, min: 0, max: 1, default: 0.5, format: fmtPct },
  ];
}

/**
 * The trigger-keyed ducker (sidechain-ducking.md). `.on` off is the no-op that
 * leaves every existing patch alone (ADR-006), which is what frees the rest to
 * carry musical defaults. `.src` labels are the drum lanes plus `Any` **appended
 * last** — a discrete index is a stored value, so the list is append-only, and
 * index 0 is the lane that boots on the Kick model.
 */
function duckParams(prefix: string): ParamDef[] {
  return [
    fxOnParam(prefix),
    { id: `${prefix}.amount`, min: 0, max: 1, default: 0.7, format: fmtPct },
    { id: `${prefix}.attack`, min: 0.001, max: 0.1, default: 0.005, format: fmtMs },
    { id: `${prefix}.release`, min: 0.02, max: 1, default: 0.18, format: fmtMs },
    {
      id: `${prefix}.src`, min: 0, max: DRUM_TRACKS.length, default: 0, step: 1,
      taper: 'discrete', labels: [...DRUM_TRACKS, 'Any'],
    },
    // Velocity → depth (sidechain-ducking.md REQ-the-duck-depth-can-follow-velocity); 0 = every hit a full duck.
    { id: `${prefix}.vel`, min: 0, max: 1, default: 0, format: fmtPct },
  ];
}

function reverbParams(prefix: string): ParamDef[] {
  return [
    fxOnParam(prefix),
    // 0.94 s: a room (ADR-041).
    { id: `${prefix}.size`, min: 0, max: 1, default: 0.3, format: fmtPct },
    { id: `${prefix}.damp`, min: 0, max: 1, default: 0.4, format: fmtPct },
    { id: `${prefix}.mix`, min: 0, max: 1, default: 0.25, format: fmtPct },
  ];
}

/**
 * The per-lane equalizer (equalizer.md REQ-eq-params-come-from-one-factory): a highpass, eight fixed band
 * gains, a lowpass and one shared WIDTH.
 *
 * **Every default is a no-op** — `.on` off, every band at 0 dB, HP at its floor
 * and LP at its ceiling — so ADR-006 holds at both levels: nothing existing
 * changes, and the whole ten-filter span stays disconnected (ADR-012).
 *
 * The two filters format as `off` at that no-op extreme rather than `20Hz` /
 * `20.00kHz`: a control that is doing nothing should say so rather than make the
 * reader work out that it is at the end of its travel (ADR-014 law 5).
 */
function eqParams(prefix: string): ParamDef[] {
  const bands = Array.from({ length: EQ_BAND_COUNT }, (_, i) => ({
    id: `${prefix}.b${i}`,
    min: -EQ_GAIN_MAX,
    max: EQ_GAIN_MAX,
    default: 0,
    format: fmtDbRaw,
  }));
  return [
    fxOnParam(prefix),
    {
      id: `${prefix}.hp`, min: EQ_HP_REF, max: 2000, default: EQ_HP_REF, taper: 'exp',
      format: (v) => (v <= EQ_HP_REF + 0.5 ? 'off' : fmtHz(v)),
    },
    ...bands,
    {
      id: `${prefix}.lp`, min: 200, max: EQ_LP_REF, default: EQ_LP_REF, taper: 'exp', restsAtMax: true,
      format: (v) => (v >= EQ_LP_REF - 1 ? 'off' : fmtHz(v)),
    },
    // Q on the six peaking bands. The shelves ignore it (Web Audio fixes their
    // slope at S = 1), which is a property of the node, not an omission here.
    {
      id: `${prefix}.width`, min: 0.4, max: 8, default: EQ_WIDTH_DEFAULT,
      format: (v) => v.toFixed(1),
    },
  ];
}

function lfoParams(prefix: 'lfo' | 'lfo2'): ParamDef[] {
  return [
    // Exponentially tapered (lfo.md REQ-lfo-rate-is-exponentially-tapered): rate is heard in octaves, so equal
    // turns give equal ratios. Linear spent half the dial above 10 Hz and
    // crammed the useful sub-1 Hz region into its first ~5%. Stored values are
    // in Hz and unaffected — only the knob position they map to moves.
    { id: `${prefix}.rate`, min: 0.05, max: 20, default: 4, taper: 'exp', format: fmtLfoRate },
    { id: `${prefix}.amount`, min: 0, max: 1, default: 0, format: fmtPct },
    { id: `${prefix}.wave`, min: 0, max: 3, default: 0, step: 1, taper: 'discrete', labels: WAVE_LABELS },
    { id: `${prefix}.dest`, min: 0, max: LFO_DEST_LABELS.length - 1, default: 0, step: 1, taper: 'discrete', labels: LFO_DEST_LABELS },
    // Tempo lock (lfo.md REQ-lfo-sync-locks-rate-to-tempo) — now the same def the effects get, so the LFO's
    // lock and theirs cannot drift apart (tempo-lock.md REQ-sync-defaults-to-free).
    syncParam(prefix),
  ];
}

/**
 * One machine's loop length + step rate (meter.md REQ-each-machine-has-a-loop-length/REQ-each-machine-has-a-step-rate).
 *
 * Both defaults are no-ops (ADR-006): `LEN_FOLLOW` means "as many cells of this
 * rate as the bar holds", and the default rate is one cell per tick — together,
 * exactly the pre-meter 16-step bar. `len` is deliberately *not* clamped to a
 * minimum of 1: 0 is the follow sentinel, and a lane can never end up with zero
 * cells because `laneCells` clamps the resolved count.
 */
function laneMeterParams(prefix: string): ParamDef[] {
  return [
    { id: `${prefix}.len`, min: LEN_FOLLOW, max: GRID_CELLS, default: LEN_FOLLOW, step: 1,
      format: (v) => (v === LEN_FOLLOW ? 'bar' : `${v}`) },
    { id: `${prefix}.rate`, min: 0, max: LANE_RATE_LABELS.length - 1, default: DEFAULT_LANE_RATE,
      step: 1, taper: 'discrete', labels: [...LANE_RATE_LABELS] },
  ];
}

/**
 * The per-slot channel + voice window (sampler.md REQ-each-slot-has-a-channel/REQ-a-hit-plays-a-window-of-the-buffer).
 *
 * Sibling of {@link drumTrackParams} below, and deliberately shaped like it — but
 * note `vol` defaults to **1**, not the drum machine's 0.85. A default is the
 * compatibility surface (ADR-006): a sampler slot has always been unity gain, so
 * 0.85 would pull every existing song and demo down by ~1.4 dB in exchange for
 * looking tidy next to the drums. `sampler.level` (0.85, before the sampler's
 * effects) is where the bus-level headroom lives; `sampler.master` is the fader
 * after them, at 1 (channel-strip.md).
 *
 * Every other default is picked the same way: open filter, centre, no pitch shift,
 * whole buffer, forwards, no envelope — i.e. exactly what `SamplerMachine.play()`
 * did before the family existed.
 */
function samplerTrackParams(): ParamDef[] {
  const out: ParamDef[] = [];
  for (let i = 0; i < SAMPLER_SLOT_COUNT; i++) {
    out.push({ id: `sampler.t${i}.mute`, min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] });
    // Channel — ramped AudioParams (REQ-each-slot-has-a-channel).
    out.push({ id: `sampler.t${i}.vol`, min: 0, max: 1, default: 1, format: fmtPct });
    out.push({ id: `sampler.t${i}.pan`, min: -1, max: 1, default: 0, format: fmtPan });
    out.push({ id: `sampler.t${i}.tone`, min: 0, max: 1, default: 1, format: fmtPct });
    out.push({ id: `sampler.t${i}.res`, min: 0, max: 1, default: 0, format: fmtPct });
    // Voice window — read by play() at trigger time (REQ-a-hit-plays-a-window-of-the-buffer).
    // fmtSemi, not the bare `unit`: formatParam reads only `format`, so a unit on
    // its own renders as "0.00" — which is what a semitone knob must never say.
    out.push({ id: `sampler.t${i}.pitch`, min: -24, max: 24, default: 0, step: 1, unit: 'st', format: fmtSemi });
    out.push({ id: `sampler.t${i}.start`, min: 0, max: 1, default: 0, format: fmtPct });
    out.push({ id: `sampler.t${i}.end`, min: 0, max: 1, default: 1, format: fmtPct });
    out.push({ id: `sampler.t${i}.rev`, min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['fwd', 'rev'] });
    out.push({ id: `sampler.t${i}.attack`, min: 0, max: 0.5, default: 0, format: fmtMs });
    out.push({ id: `sampler.t${i}.decay`, min: 0, max: 4, default: 0, format: fmtMs });
    // Choke group + mono (sampler.md REQ-a-slot-can-cut-another-slot). Both default to what the machine already did:
    // no group, and hits that layer.
    out.push({ id: `sampler.t${i}.choke`, min: 0, max: 4, default: 0, step: 1, taper: 'discrete', labels: ['off', '1', '2', '3', '4'] });
    out.push({ id: `sampler.t${i}.poly`, min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['poly', 'mono'] });
    // How many equal parts a step's slice lock picks from (sampler-step-locks.md
    // REQ-slices-divide-the-window). Off by default: no step lock is heard until it is set.
    out.push({ id: `sampler.t${i}.slices`, min: 0, max: SLICE_COUNTS.length - 1, default: 0, step: 1, taper: 'discrete', labels: SLICE_LABELS });
  }
  return out;
}

function drumTrackParams(): ParamDef[] {
  const out: ParamDef[] = [];
  for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
    out.push({ id: `drum.t${i}.vol`, min: 0, max: 1, default: 0.85, format: fmtPct });
    // fmtSemi, not the bare `unit`: formatParam consults only `format`, so a unit
    // on its own leaves the knob reading "0.00" (drum-machine.md REQ-tune-reads-in-semitones). `unit`
    // stays because the generated param catalogue does read it.
    out.push({ id: `drum.t${i}.tune`, min: -24, max: 24, default: 0, step: 1, unit: 'st', format: fmtSemi });
    out.push({ id: `drum.t${i}.decay`, min: 0.02, max: 1.5, default: 0.3, format: fmtMs });
    // Per-track channel — all no-op at default (open / clean / centre).
    out.push({ id: `drum.t${i}.tone`, min: 0, max: 1, default: 1, format: fmtPct });
    out.push({ id: `drum.t${i}.drive`, min: 0, max: 1, default: 0, format: fmtPct });
    out.push({ id: `drum.t${i}.pan`, min: -1, max: 1, default: 0, format: fmtPan });
    out.push({ id: `drum.t${i}.mute`, min: 0, max: 1, default: 0, step: 1, taper: 'discrete', labels: ['on', 'mute'] });
    // Voice model — defaults to the track's own classic voice, so files that
    // omit it (every pre-model song/preset) sound unchanged (drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable).
    out.push({ id: `drum.t${i}.model`, min: 0, max: DRUM_MODEL_LABELS.length - 1, default: i, step: 1, taper: 'discrete', labels: DRUM_MODEL_LABELS });
  }
  return out;
}
