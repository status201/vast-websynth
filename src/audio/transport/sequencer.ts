import type { Arrangement } from './arrangement';
import type { Performance } from './performance';
import type { PatternStore, SeqStep } from '../../state/patterns';
import { SEQ_TRACK_COUNT } from '../../state/patterns';
import { MIDI_NOTE_MIN, MIDI_NOTE_MAX } from '../../state/limits';
import type { NoteOptions, SynthOutput } from './note-output';
import { ScaleQuantizer } from './scale-quantizer';
import { microOffset, rollProb, stepBend, stepHits } from './step-hits';
import type { TickSubscriber } from './tick-source';
import { ListenerSet } from '../../utils/listeners';
import { LaneMeter } from './lane-meter';

/** `when` is the step's audio time — a display waits for it (transport-position.md REQ-the-playhead-is-drawn-when-it-is-heard). */
export type StepListener = (step: number, when: number) => void;
/** A track's pitch starts (`on`) or stops sounding at audio time `when`. One on and
 *  one off per note, however many tied steps it runs through (sequencer.md
 *  REQ-a-tied-note-keeps-its-key-lit). */
export type SeqNoteListener = (on: boolean, note: number, when: number) => void;

/**
 * Per-track held-note state. Each of the four tracks is independently
 * monophonic — it owns its ringing note and its tie flag — so four active
 * tracks layer into a chord through the shared voice pool (sequencer.md REQ-four-tracks-per-bank)
 * without any of them stealing another's release.
 */
interface SeqTrackState {
  lastPlayedNote: number;
  lastReleaseAt: number;
  prevTied: boolean;
  /** `lastPlayedNote` was reported on and not yet off: a legato tie is holding it.
   *  Only ever true while `prevTied` is. */
  keyHeld: boolean;
  muted: boolean;
  /** Stereo position, -1..1; 0 (centre) is the no-op (REQ-a-seq-track-carries-a-pan). */
  pan: number;
  /** Its own index, so a scheduled note can name the knob it should keep
   *  following without `tickTrack` having to be handed one more argument. */
  readonly index: number;
}

const newTrackState = (_unused: unknown, index: number): SeqTrackState =>
  ({ lastPlayedNote: -1, lastReleaseAt: 0, prevTied: false, keyHeld: false, muted: false, pan: 0, index });

/**
 * A stored note shifted by an arrangement slot's transpose, clamped to the MIDI
 * range (sequencer.md REQ-every-note-is-shifted-by-the-slot-transpose, untrusted-input.md REQ-payload-values-are-bounded).
 *
 * **Clamped, not dropped.** Skipping a note that lands out of range would make a
 * transposed bar silently lose part of its line — the same class of silent loss
 * this work exists to remove — and `midiToHz` of an unbounded note is `Infinity`,
 * which throws inside an `AudioParam` write.
 */
function transposeNote(note: number, semitones: number): number {
  if (semitones === 0) return note; // the overwhelmingly common path
  return Math.max(MIDI_NOTE_MIN, Math.min(MIDI_NOTE_MAX, note + semitones));
}

/**
 * Four-track 16-step note sequencer. Triggers the synth engine on each active
 * step of each track. Keyboard input still passes through (it can layer on top).
 *
 * Tracks 2..4 only sound in **poly** voicing (REQ-poly-voicing-gates-the-extra-tracks): in mono they would fight
 * over the single voice and produce last-note-wins mush, so they are gated
 * rather than silently mixed. Their data is untouched either way.
 */
export class StepSequencer {
  private enabled = false;
  private muted = false;
  private polyphonic = true;
  /** `seq.tieMode`: false = Legato (the default), true = Re-strike (ADR-028). */
  private restrikeTies = false;
  private readonly tracks: SeqTrackState[] =
    Array.from({ length: SEQ_TRACK_COUNT }, newTrackState);
  private readonly stepListeners = new ListenerSet<[number, number]>();
  private readonly noteListeners = new ListenerSet<[boolean, number, number]>();
  /** This machine's loop length + step rate (meter.md REQ-each-machine-has-a-loop-length/REQ-each-machine-has-a-step-rate). */
  readonly lane: LaneMeter;

  constructor(
    private readonly output: SynthOutput,
    clock: TickSubscriber,
    private readonly patterns: PatternStore,
    private readonly arrangement: Arrangement,
    perf: Performance,
    private readonly scale: ScaleQuantizer = new ScaleQuantizer(),
  ) {
    this.lane = new LaneMeter(clock, (s) => perf.mapStep(s), () => arrangement.loopTicks('seq'));
    clock.onTick((step, when) => this.onTick(step, when));
    // A playhead jump makes the per-track tie/held-note state meaningless: it
    // only ever describes the *adjacent* step. Left alone, a note tied at the
    // old position slurs into the new one — or never gets released at all
    // (sequencer.md REQ-a-seek-releases-every-tracks-note).
    // At each track's gate end, not now — as the stop below. A seek can land
    // while the last step's note-on is still in the look-ahead, and a loop wrap
    // always does (it jumps from inside the drain, right after scheduling it):
    // a release at `now` precedes that attack and is overwritten by it, hanging
    // a tied voice (sequencer.md REQ-a-seek-releases-every-tracks-note, transport-loop.md REQ-a-tied-note-does-not-hang-across-a-wrap).
    clock.onSeek(() => this.releaseAllAtGateEnd());
    // A tie schedules no release of its own — that is the NEXT tick's job — so a
    // stop stranded the voice until the user reached for Panic (REQ-a-stop-releases-every-tracks-note). Release
    // at each track's own gate end rather than `now`: the note-on may still be
    // sitting in the look-ahead, and a release scheduled before its attack is
    // simply overwritten by it — the very hang this fixes. A release, not a kill,
    // so the amp tail and the FX tails ring out as they always did.
    clock.onStop(() => this.releaseAllAtGateEnd());
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.releaseAll();
  }

  /** Poly voicing gate for tracks 2..4 (REQ-poly-voicing-gates-the-extra-tracks). Track 1 always plays. */
  setPolyphonic(poly: boolean): void {
    if (poly === this.polyphonic) return;
    this.polyphonic = poly;
    if (!poly) {
      for (let t = 1; t < this.tracks.length; t++) this.releaseTrack(this.tracks[t]!);
    }
  }

  /** `seq.tieMode` Re-strike (REQ-re-strike-keeps-the-old-tie) or Legato
   *  (REQ-a-tie-continues-the-note-without-retriggering). Read at the next tied
   *  step, so a change mid-tie simply takes over there. */
  setRestrikeTies(on: boolean): void {
    this.restrikeTies = on;
  }

  /** Per-track mute (REQ-per-track-mute): stop triggering, keep the playhead advancing. */
  setTrackMuted(track: number, muted: boolean): void {
    const st = this.tracks[track];
    if (!st || st.muted === muted) return;
    st.muted = muted;
    if (muted) this.releaseTrack(st);
  }

  /**
   * Per-track pan (REQ-a-seq-track-carries-a-pan). The sequencer holds the value
   * and hands it to each note it schedules; it never touches the graph itself,
   * which is what keeps this side of the UI/audio split free of nodes (ADR-001).
   */
  setTrackPan(track: number, pan: number): void {
    const st = this.tracks[track];
    if (st) st.pan = pan;
  }

  /**
   * Let go of the track's note — only if it is still held, i.e. its step tied
   * (sequencer.md REQ-a-released-note-is-not-released-again). A step that did not
   * tie was released at its own gate end, and the pool forgot that pitch then; a
   * second release would reach whoever holds the pitch now, such as a live key.
   */
  private releaseTrack(st: SeqTrackState, when?: number): void {
    if (st.keyHeld) this.reportHeldOff(st, when);
    if (st.prevTied && st.lastPlayedNote >= 0) this.output.releaseNote(st.lastPlayedNote, when);
    st.lastPlayedNote = -1;
    st.prevTied = false;
  }

  /** Report the held note's off. Never before its last gate end: a mute can land while
   *  the note-on is still in the look-ahead, and an off ahead of its on would leave the
   *  key lit (REQ-a-tied-note-keeps-its-key-lit). */
  private reportHeldOff(st: SeqTrackState, when = 0): void {
    st.keyHeld = false;
    this.noteListeners.emit(false, st.lastPlayedNote, Math.max(when, st.lastReleaseAt));
  }

  private releaseAll(when?: number): void {
    for (const st of this.tracks) this.releaseTrack(st, when);
  }

  /** Release every track where its last hit's gate said it would end (REQ-a-stop-releases-every-tracks-note).
   *  A stale past value is harmless — the envelope anchors at `max(when, now)`. */
  private releaseAllAtGateEnd(): void {
    for (const st of this.tracks) this.releaseTrack(st, st.lastReleaseAt);
  }

  /**
   * Song-tab DJ mute: suppress note triggering while the pattern keeps running
   * (the playhead still advances). Live keyboard input is unaffected — it never
   * routed through the sequencer. A note tied into the next step is released
   * now; any other already has its release scheduled at its own gate end, bound
   * to its voices, so it ends there (REQ-a-released-note-is-not-released-again).
   */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.releaseAll();
  }

  onStep(fn: StepListener): () => void {
    return this.stepListeners.add(fn);
  }

  /** Fires as a note is scheduled to start and to stop, with the audio time of each. */
  onNote(fn: SeqNoteListener): () => void {
    return this.noteListeners.add(fn);
  }

  private onTick(step: number, when: number): void {
    if (!this.enabled) return;
    this.lane.forEachHit(step, when, (idx, at, cellDur) => this.tickCell(idx, at, cellDur));
  }

  /** One cell of the lane. Split out of `onTick` because a rate finer than a
   *  16th can put two or three of them inside one tick (meter.md REQ-coarser-skips-ticks-finer-fans-out). */
  private tickCell(idx: number, when: number, cellDur: number): void {
    this.stepListeners.emit(idx, when);
    // Arrangement rest bar: play nothing this bar, but release notes tied into
    // the rest so they don't ring forever (mirrors the per-step rest path).
    if (this.arrangement.seqResting) {
      for (const st of this.tracks) {
        if (st.prevTied) this.releaseTrack(st, when);
        st.prevTied = false;
      }
      return;
    }
    // Muted: keep the playhead moving (above) but trigger nothing. setMuted has
    // already released any held note, so just bail before scheduling.
    if (this.muted) return;

    const bank = this.patterns.seqBank(this.arrangement.seqPlayBank);
    // Track 1 always plays; 2..4 need poly voicing (REQ-poly-voicing-gates-the-extra-tracks) and their own
    // un-muted state (REQ-per-track-mute). Each track advances independently below.
    const last = this.polyphonic ? this.tracks.length : 1;
    for (let t = 0; t < last; t++) {
      const st = this.tracks[t]!;
      if (st.muted) continue;
      this.tickTrack(bank[t]?.[idx], st, when, cellDur);
    }
  }

  /** One track's step. Its held-note/tie handling is exactly the pre-v3
   *  monophonic logic, now scoped to `st` instead of the whole machine. */
  private tickTrack(s: SeqStep | undefined, st: SeqTrackState, when: number, cellDur: number): void {
    // Rest (or step skipped by probability): let any held note finish, but a
    // tie into a rest must be released here so it doesn't ring forever.
    if (!s || !s.on || !rollProb(s.prob)) {
      if (st.prevTied) this.releaseTrack(st, when);
      st.prevTied = false;
      return;
    }

    // This step's micro-timing offset, resolved ONCE and used everywhere the step
    // is placed in time (step-settings.md REQ-micro-is-one-pure-offset). The sequencer cannot let
    // `stepHits` apply it internally, the way the one-shot machines do, because
    // the release below has to move with the attack.
    const at = when + microOffset(s, cellDur);

    // No "release the previous note" here (REQ-a-released-note-is-not-released-again):
    // a step that did not tie already released at its gate end, and a tied one
    // is continued or re-struck below, which owns its release.

    // The arrangement slot's transpose (sequencer.md REQ-every-note-is-shifted-by-the-slot-transpose). Resolved ONCE, and
    // `note` used everywhere `s.note` used to be — including what lands in
    // `st.lastPlayedNote`. That is what keeps a tie across a bar line correct:
    // the next bar releases through `lastPlayedNote`, so a note started in a bar
    // transposed +5 is released at +5 even when the new bar is at +7. Re-deriving
    // the shift at each release site would strand that voice at the wrong pitch.
    // The stored SeqStep is never rewritten (arrangement.md REQ-transposition-is-applied-at-trigger).
    // Transpose FIRST, then quantize (sequencer.md REQ-the-transposed-note-is-then-quantized). The order is the point:
    // a +5 bar lands back in the key instead of leaving it, which is the chromatic
    // drift REQ-every-note-is-shifted-by-the-slot-transpose's shift otherwise creates. Quantizing first would preserve it.
    // The quantized note is what lands in `st.lastPlayedNote` below, so the tie
    // safety REQ-every-note-is-shifted-by-the-slot-transpose describes covers this transform too, for free.
    const note = this.scale.get(transposeNote(s.note, this.arrangement.seqTranspose));

    // `cellDur`, not the clock's 16th: gate and ratchet are fractions of the
    // step the user sees, so a lane at 1/8 must hold twice as long (meter.md
    // REQ-each-machine-has-a-step-rate). At the default rate the two are the same number.
    const hits = stepHits(s, at, cellDur);
    // A legato tie CONTINUES the held note on this step's first sub-hit: the pool
    // moves its voices to `note` without striking them (REQ-a-tie-continues-the-note-without-retriggering).
    // It also owns the fallback, releasing the old note itself when its voices are
    // gone, so nothing here has to. The later sub-hits of a ratchet strike as usual.
    const continues = st.prevTied && st.lastPlayedNote >= 0 && !this.restrikeTies;
    hits.forEach((h, i) => {
      // Each sub-hit bends over its own gate (step-settings.md REQ-every-sub-hit-re-bends);
      // a step at bend 0 passes no bend at all.
      const opts: NoteOptions = { pan: st.pan, panGroup: st.index, bend: stepBend(s, h) };
      // The continued note follows this step's velocity across the time it sounds
      // in the step (REQ-a-tie-continues-the-note-without-retriggering): until the
      // next sub-hit strikes, or its own release, or — tying on — the whole step,
      // the lane's own length, so a 1/8 lane glides over its longer step.
      if (continues && i === 0) {
        opts.legatoFrom = st.lastPlayedNote;
        opts.legatoGlide = hits.length > 1 ? hits[1]!.t - h.t : h.holds ? cellDur : h.gateEnd - h.t;
      }
      this.output.playNote(note, s.velocity, h.t, opts);
      // The final sub-hit holds (no release) when the step ties into the next.
      if (!h.holds) this.output.releaseNote(note, h.gateEnd);
    });
    // Re-strike (REQ-re-strike-keeps-the-old-tie): a tie carries its voice only
    // into the SAME pitch. In poly the new pitch took a voice of its own, and the
    // tied one is about to stop being `lastPlayedNote` — the only handle stop and
    // seek release through — so it would ring forever. After the attack, not
    // before: in mono the new note has already taken over those voices, which
    // makes this a no-op there instead of a release racing the glide.
    if (this.restrikeTies && st.prevTied && st.lastPlayedNote >= 0 && st.lastPlayedNote !== note) {
      this.output.releaseNote(st.lastPlayedNote, at);
    }
    // The transposed note, so the keyboard highlight shows the pitch actually
    // sounding. A legato tie into the same pitch is still that one note, so it
    // reports nothing here (REQ-a-tied-note-keeps-its-key-lit).
    if (!(continues && st.keyHeld && st.lastPlayedNote === note)) {
      if (st.keyHeld) this.reportHeldOff(st, at);
      this.noteListeners.emit(true, note, at);
    }
    st.lastPlayedNote = note;
    st.lastReleaseAt = hits[hits.length - 1]!.gateEnd;
    st.prevTied = s.tie;
    st.keyHeld = s.tie && !this.restrikeTies;
    // The LAST sub-hit's gate end, so a ratcheted step's key viz doesn't go dark
    // after the first sub-hit while the step is still sounding.
    if (!st.keyHeld) this.noteListeners.emit(false, note, st.lastReleaseAt);
  }
}
