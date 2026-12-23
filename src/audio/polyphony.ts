import { Voice, type VoiceNoteOptions } from './voice';
import { liveStartTime, rampTo } from './param-utils';
import { ModFeed } from './edges';
import { assertIndex } from '../utils/array';
import type { NoteOptions } from './transport/note-output';

/** How fast the drift source moves to each new value, and back to 0 when drift goes off. */
const DRIFT_TAU_S = 0.12;

/**
 * Voice allocation + the "how it plays" voicing controls: poly/mono, unison
 * stacking, glide mode, and analogue per-voice pitch drift. Extracted from the
 * Engine (ADR-008) so note allocation is a single cohesive, testable unit;
 * the Engine builds the voice graph and delegates `playNote`/`releaseNote` here.
 *
 * The voice pool is the same array the Engine fans per-voice params over, passed
 * in by reference. The drift `ConstantSourceNode` is owned here and wired into
 * each voice via `connectDrift` during Engine voice setup.
 */
export class Polyphony {
  private polyMode = true;
  private unisonCount = 1;
  private unisonDetune = 12;
  private glideMode = 1; // 0 off · 1 always · 2 legato
  /** Per envelope: single-trigger (true) or multi — mono only (voicing.md REQ-single-trigger-legatos-a-mono-line). */
  private readonly singleTrigger = { amp: false, fil: false };
  /** `voicing.priority`: 0 last · 1 low · 2 high — mono keys only (voicing.md REQ-mono-keys-fall-back-by-priority). */
  private priority = 0;
  /** Mono: the keys held through the passthrough, by sounded note → the press that holds it. */
  private readonly keys = new Map<number, { velocity: number; seq: number }>();
  private keySeq = 0;
  /** The key the stack last sounded; null when none has. */
  private keySounding: number | null = null;
  private readonly heldNotes = new Map<number, Voice[]>();
  /** How hard the key behind each sounded note is pressed (mod-matrix.md
   *  REQ-pressure-is-a-per-voice-source). Held keys only: `releaseKeys` forgets. */
  private readonly pressures = new Map<number, number>();
  /** The pressure every voice has at least — the arp's, whose notes are not the keys'. */
  private poolPressure = 0;
  /** Voices notes have taken, longest ago first: the order a tie on time is stolen in. */
  private readonly byTaken = new Set<Voice>();

  // Analogue oscillator drift — slow random detune summed into all oscs.
  private readonly drift: ConstantSourceNode;
  /** Outlasts the settle back to 0 by 12 time constants. */
  private readonly driftFeed: ModFeed;
  private driftAmount = 0;
  private driftTimer: number | null = null;

  constructor(private readonly ctx: AudioContext, private readonly voices: Voice[]) {
    this.drift = ctx.createConstantSource();
    this.drift.offset.value = 0;
    this.drift.start();
    this.driftFeed = new ModFeed(this.drift, DRIFT_TAU_S * 12 * 1000);
    // The 110 ms wander interval only runs while drift > 0 (voicing.md REQ-analogue-drift-is-off-by-default);
    // setDrift owns its lifecycle. Default drift is 0 → no recurring timer.
  }

  /** Name a voice's oscillators — and the sync pair's junction (oscillator-sync.md
   *  REQ-every-pitch-source-reaches-the-pair) — as what the analogue-drift detune source
   *  reaches while drift is on (voice-render-cost.md). */
  connectDrift(v: Voice): void {
    this.driftFeed.add(v.pitchTargets());
  }

  // ---------- Voicing setters (driven by ParamBus subscriptions) ----------

  /** True when the mode changed, which silenced every voice. */
  setPoly(on: boolean): boolean {
    if (this.polyMode === on) return false;
    this.polyMode = on;
    this.killAll(); // no notes hang across the mode change
    return true;
  }
  setUnisonCount(n: number): void { this.unisonCount = Math.max(1, Math.round(n)); }
  setUnisonDetune(cents: number): void { this.unisonDetune = cents; }
  setGlideMode(mode: number): void { this.glideMode = Math.round(mode); }
  setSingleTrigger(env: 'amp' | 'fil', on: boolean): void { this.singleTrigger[env] = on; }
  setPriority(index: number): void { this.priority = Math.round(index); }
  setDrift(amount: number): void {
    this.driftAmount = amount;
    this.driftFeed.set(amount > 0);
    if (amount > 0) {
      if (this.driftTimer === null) this.driftTimer = window.setInterval(this.driftStep, 110);
    } else if (this.driftTimer !== null) {
      clearInterval(this.driftTimer);
      this.driftTimer = null;
      rampTo(this.drift.offset, 0, this.ctx, DRIFT_TAU_S); // settle back
    }
  }

  // ---------- Note handling ----------

  /** Play a note at the given audio time — a live note (none given) a render
   *  burst ahead of now (REQ-a-live-note-starts-ahead-of-the-render). */
  playNote(note: number, velocity = 0.8, when?: number, opts?: NoteOptions): void {
    const t = when ?? liveStartTime(this.ctx);
    const count = Math.max(1, Math.min(this.unisonCount, this.voices.length));
    // Legato = glide only when another note is already sounding.
    const anySounding = this.heldNotes.size > 0;
    // What every voice this note uses gets, unison copies included: a spread chord
    // is still one track, in one place, and a per-note bend bends every copy alike
    // (step-settings.md REQ-a-bend-is-per-voice). Only the detune differs per copy.
    const base: VoiceNoteOptions = {
      glide: this.glideMode === 1 ? true : this.glideMode === 2 ? anySounding : false,
      pan: opts?.pan ?? 0,
      panGroup: opts?.panGroup,
      bend: opts?.bend,
      pressure: this.pressureOf(note),
    };

    const from = opts?.legatoFrom;

    if (!this.polyMode) {
      // Mono plays its fixed voices either way, so continuing a note is only a
      // question of whether the envelopes are struck again: neither when the caller
      // continues a note still held (a legato tie), and each one not when a note is
      // still held and its own trigger is single (REQ-single-trigger-legatos-a-mono-line).
      const continues = from !== undefined && this.heldNotes.has(from);
      const restrikes = (env: 'amp' | 'fil') => !(continues || (this.singleTrigger[env] && anySounding));
      const retriggerAmp = restrikes('amp');
      const retriggerFil = restrikes('fil');
      // Only a continuation follows the new velocity; a single-trigger overlap
      // keeps its first strike's level (REQ-a-legato-note-takes-over-the-held-voices).
      const levelGlide = continues ? opts?.legatoGlide : undefined;
      const used: Voice[] = [];
      for (let i = 0; i < count; i++) {
        const v = this.voices[i]!;
        // Mono reuses the SAME voices for every note, so without this each held
        // key keeps an entry naming them and releasing an older key sends
        // noteOff to the voice now sounding the newer note — the invariant of
        // REQ-a-stolen-voice-leaves-the-held-list, violated by construction
        // rather than by stealing. Evicting leaves exactly one entry: the
        // newest note.
        this.evictVoice(v);
        v.noteOn(note, velocity, t, {
          ...base, detuneCents: this.unisonOffset(i, count), retriggerAmp, retriggerFil, levelGlide,
        });
        used.push(v);
      }
      // What is still claimed sits above `count`: copies struck before UNI came
      // down, which this note does not take over and no release would ever reach
      // again (REQ-a-stolen-voice-leaves-the-held-list).
      for (const vs of this.heldNotes.values()) for (const v of vs) v.noteOff(t);
      this.heldNotes.clear();
      this.heldNotes.set(note, used);
      return;
    }

    if (from !== undefined) {
      if (this.continueNote(from, note, velocity, t, { ...base, levelGlide: opts?.legatoGlide })) return;
      // Its voices are gone — stolen by another note. Whatever still claims the
      // old note goes, so the caller never strands it, and this one strikes.
      if (from !== note) this.releaseNote(from, t);
    }

    const existing = this.heldNotes.get(note);
    if (existing && existing.some((v) => v.state !== 'idle')) {
      for (let i = 0; i < existing.length; i++) {
        existing[i]!.noteOn(note, velocity, t, { ...base, detuneCents: this.unisonOffset(i, existing.length) });
      }
      return;
    }
    const used: Voice[] = [];
    for (let i = 0; i < count; i++) {
      const v = this.pickVoice(used);
      this.byTaken.delete(v);
      this.byTaken.add(v);
      // Taking a voice hands it to this note, so whatever note held it before must
      // stop claiming it (REQ-a-stolen-voice-leaves-the-held-list). Without this the old note's entry still names the
      // voice, and releasing that key sends noteOff to a voice now sounding
      // something else — audible as "let go of one key, a different note stops".
      this.evictVoice(v);
      v.noteOn(note, velocity, t, { ...base, detuneCents: this.unisonOffset(i, count) });
      used.push(v);
    }
    this.heldNotes.set(note, used);
  }

  /**
   * Re-file `from`'s voices under `note` and move them there without striking
   * (voicing.md REQ-a-legato-note-takes-over-the-held-voices). False — and nothing
   * touched — when `from` holds no voice that is still playing.
   *
   * A pitch some other source already holds is JOINED, not overwritten: replacing
   * its entry would orphan that source's voices, which no release could then reach.
   * Sharing one entry is the same collapse two tracks on one pitch already make
   * (sequencer.md REQ-two-tracks-on-one-pitch-share-a-pan).
   */
  private continueNote(from: number, note: number, velocity: number, t: number, base: VoiceNoteOptions): boolean {
    const vs = this.heldNotes.get(from);
    if (!vs || vs.length === 0 || vs.some((v) => v.state !== 'playing')) return false;
    this.heldNotes.delete(from);
    for (let i = 0; i < vs.length; i++) {
      vs[i]!.noteOn(note, velocity, t, {
        ...base, detuneCents: this.unisonOffset(i, vs.length), retriggerAmp: false, retriggerFil: false,
      });
    }
    const joined = this.heldNotes.get(note);
    this.heldNotes.set(note, joined ? [...joined, ...vs] : vs);
    return true;
  }

  /**
   * A sequencer track's pan knob moved (sequencer.md REQ-a-seq-track-carries-a-pan).
   * Every voice decides for itself whether it is sounding that track, so a knob
   * turned over a held note moves it rather than waiting for the next one.
   */
  setGroupPan(group: number, pan: number): void {
    for (const v of this.voices) v.setGroupPan(group, pan);
  }

  /**
   * Engage or drop the per-voice spread stage across the whole pool
   * (sequencer.md REQ-the-spread-stage-engages-off-centre). Both halves are
   * pool-wide because the decision is: the panned edges are in circuit, or none
   * of them are.
   */
  setSpread(on: boolean): void {
    for (const v of this.voices) v.setSpread(on);
  }

  dropSpread(): void {
    for (const v of this.voices) v.dropSpread();
  }

  /** Release a note at the given audio time — a live release with the same
   *  margin as a live note, so a quick tap still releases after it attacks. */
  releaseNote(note: number, when?: number): void {
    const t = when ?? liveStartTime(this.ctx);
    const vs = this.heldNotes.get(note);
    if (vs) {
      for (const v of vs) v.noteOff(t);
      this.heldNotes.delete(note);
    }
  }

  // ---------- Held keys (the live passthrough) ----------

  /**
   * A key went down. Poly plays it; mono files it in the key stack and sounds
   * whichever key `voicing.priority` picks (voicing.md REQ-mono-keys-fall-back-by-priority).
   * The pressed key, when it wins, always sounds — so a re-press re-strikes as a
   * plain note-on would. A key that loses sounds nothing, unless the winner has
   * lost its voice to some other note and must be sounded again.
   *
   * Only keys come through here: the sequencer and the arp release each note as
   * they schedule it, so a stack of theirs would hold nothing true.
   */
  pressKey(note: number, velocity: number): void {
    if (this.polyMode) {
      this.playNote(note, velocity);
      return;
    }
    this.keys.set(note, { velocity, seq: ++this.keySeq });
    const winner = this.keyWinner()!;
    if (winner === note || !this.keyIsSounding(winner)) this.soundKey(winner);
  }

  /**
   * Keys went up, all at once. In mono, losing the sounding key falls back to the
   * new winner — played over the old note rather than after releasing it, so the
   * mono path treats it as an overlap and the trigger switches and LEGATO glide
   * decide how it lands (REQ-a-fallback-obeys-the-trigger-switches). A batch falls
   * back at most once, so handing every key to the arp sounds nothing on the way
   * out. A note the stack never held (poly, a stuck MIDI note-off) is released as
   * any note is.
   */
  releaseKeys(notes: readonly number[]): void {
    for (const n of notes) this.pressures.delete(n);
    if (this.polyMode) {
      for (const n of notes) this.releaseNote(n);
      return;
    }
    let lostSounding = false;
    for (const n of notes) {
      if (!this.keys.delete(n)) this.releaseNote(n);
      else if (n === this.keySounding) lostSounding = true;
    }
    if (!lostSounding) return;
    const winner = this.keyWinner();
    if (winner !== null) {
      this.soundKey(winner);
      return;
    }
    const last = this.keySounding!;
    this.keySounding = null;
    this.releaseNote(last);
  }

  /** The key behind these notes is pressed this hard, 0..1. */
  setNotePressure(notes: readonly number[], v: number): void {
    for (const n of notes) {
      if (v > 0) this.pressures.set(n, v);
      else this.pressures.delete(n);
      this.applyPressure(n);
    }
  }

  setPoolPressure(v: number): void {
    if (v === this.poolPressure) return;
    this.poolPressure = v;
    for (const n of this.heldNotes.keys()) this.applyPressure(n);
    // The arp schedules a note's end with its start, so a note of its still
    // sounding is no longer held: its voice is found by its state.
    for (const voice of this.voices) if (voice.state === 'releasing') voice.setPressure(v);
  }

  private pressureOf(note: number): number {
    return Math.max(this.poolPressure, this.pressures.get(note) ?? 0);
  }

  private applyPressure(note: number): void {
    for (const v of this.heldNotes.get(note) ?? []) v.setPressure(this.pressureOf(note));
  }

  /** The held key `voicing.priority` sounds, or null with none held. The stack is
   *  keyed by note, so two entries never tie on pitch. */
  private keyWinner(): number | null {
    let best: number | null = null;
    let bestSeq = -1;
    for (const [note, { seq }] of this.keys) {
      const wins = best === null
        || (this.priority === 1 ? note < best : this.priority === 2 ? note > best : seq > bestSeq);
      if (wins) { best = note; bestSeq = seq; }
    }
    return best;
  }

  private keyIsSounding(note: number): boolean {
    return this.keySounding === note && this.heldNotes.has(note);
  }

  /** Sound a held key at the velocity it was pressed with. */
  private soundKey(note: number): void {
    this.keySounding = note;
    this.playNote(note, this.keys.get(note)!.velocity);
  }

  /** Cut every voice that is only ringing out; a held note plays on. */
  cutReleasing(): void {
    const t = this.ctx.currentTime;
    for (const v of this.voices) if (v.state === 'releasing') v.kill(t);
  }

  /** Force-silence every voice and forget held notes and keys (no transport change). */
  killAll(): void {
    const t = this.ctx.currentTime;
    for (const v of this.voices) v.kill(t);
    this.heldNotes.clear();
    this.keys.clear();
    this.keySounding = null;
    this.pressures.clear();
    this.poolPressure = 0;
  }

  // ---------- Internals ----------

  /** Symmetric detune spread in cents for unison copy i of n. */
  private unisonOffset(i: number, n: number): number {
    if (n <= 1) return 0;
    return (i / (n - 1) - 0.5) * 2 * this.unisonDetune;
  }

  private driftStep = (): void => {
    const range = this.driftAmount * 12; // ±12 cents at full
    const target = range <= 0 ? 0 : (Math.random() * 2 - 1) * range;
    rampTo(this.drift.offset, target, this.ctx, DRIFT_TAU_S);
  };

  /**
   * Drop `v` from whatever note currently claims it, and forget a note left with
   * no voices at all (REQ-a-stolen-voice-leaves-the-held-list). Upholds the invariant `releaseNote` depends on: a
   * voice appears in at most one `heldNotes` entry, so the note a voice is filed
   * under is always the note it is actually sounding.
   *
   * Scans every entry rather than stopping at the first hit — `heldNotes` holds at
   * most one entry per sounding note, so this is a handful of comparisons on the
   * note path, and it stays correct even if the invariant is ever broken elsewhere.
   * Deleting the current key while iterating a Map is well defined.
   */
  private evictVoice(v: Voice): void {
    for (const [n, vs] of this.heldNotes) {
      const i = vs.indexOf(v);
      if (i < 0) continue;
      vs.splice(i, 1);
      if (vs.length === 0) this.heldNotes.delete(n);
    }
  }

  /** Idle voices first, then the oldest releasing, then the oldest playing — never
   *  one of `used`, which this note has just taken (REQ-a-stolen-voice-leaves-the-held-list). */
  private pickVoice(used: readonly Voice[]): Voice {
    const idle = this.voices.find((v) => v.state === 'idle');
    if (idle) return idle;
    let oldestReleasing: Voice | null = null;
    let oldestPlaying: Voice | null = null;
    for (const v of this.byTaken) {
      if (used.includes(v)) continue;
      if (v.state === 'releasing') {
        if (!oldestReleasing || v.noteOffAt < oldestReleasing.noteOffAt) oldestReleasing = v;
      } else {
        if (!oldestPlaying || v.noteOnAt < oldestPlaying.noteOnAt) oldestPlaying = v;
      }
    }
    return oldestReleasing ?? oldestPlaying ?? assertIndex(this.voices, 0, 'voices');
  }
}
