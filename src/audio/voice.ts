import { Osc } from './oscillator';
import { Envelope } from './envelope';
import { MIN_PHASE_SECONDS, phaseTau } from '../utils/envelope-curve';
import { LadderFilterNode } from './ladder-filter/node';
import { clamp, midiToHz, clamp01 } from '../utils/math';
import { rampTo, RAMP_FAST, RAMP_MEDIUM, RAMP_BYPASS } from './param-utils';
import { scheduleBend } from './note-bend';
import type { NoteBend } from './transport/note-output';
import type { SyncOscNode } from './sync-osc/node';
import { SyncEngagement } from './sync-osc/engagement';
import { CrossMod } from './cross-mod';
import { Edges, ModFeed } from './edges';

export type VoiceState = 'idle' | 'playing' | 'releasing';

/** The note at which key tracking contributes nothing (key-tracking.md REQ-keytrack-offset-is-relative-to-key-centre). */
const KEY_CENTER = 60;
/** The worklet's own `cutoffNote` range — key tracking is clamped to it (REQ-keytrack-is-clamped-to-range). */
const CUTOFF_MIN = 0;
const CUTOFF_MAX = 135;

/** A voice that is following no track's pan knob (sequencer.md REQ-a-seq-track-carries-a-pan). */
const NO_PAN_GROUP = -1;

/**
 * The panned edge's engaged gain: the equal-power law's centre is 3.01 dB down,
 * and this is what makes centre equal unity again so the stage can be spliced in
 * and out inaudibly (sequencer.md REQ-the-spread-stage-engages-off-centre).
 */
const SPREAD_UNITY = Math.SQRT2;

/** What `Voice.noteOn` takes beyond pitch, velocity and time. */
export interface VoiceNoteOptions {
  detuneCents?: number;
  glide?: boolean;
  pan?: number;
  panGroup?: number;
  bend?: NoteBend;
  /** false = the amp envelope runs on: `noteOnAt` stays the first strike's, and
   *  so does its velocity unless `levelGlide` asks the note to follow the new one
   *  (voicing.md REQ-a-legato-note-takes-over-the-held-voices,
   *  REQ-single-trigger-legatos-a-mono-line). Default true. */
  retriggerAmp?: boolean;
  /** false = the filter envelope runs on. Default true. */
  retriggerFil?: boolean;
  /** Seconds over which a continued (not re-struck) envelope follows a new
   *  velocity — a legato tie's step length (sequencer.md
   *  REQ-a-tie-continues-the-note-without-retriggering). Absent = the first
   *  strike's level stands, as for a single-trigger overlap. */
  levelGlide?: number;
  /** How hard the note's key is pressed, 0..1 (mod-matrix.md
   *  REQ-pressure-is-a-per-voice-source). Absent = not pressed. */
  pressure?: number;
}

export class Voice {
  readonly out: GainNode;
  readonly osc1: Osc;
  readonly osc2: Osc;
  readonly sub: Osc;
  readonly noiseGain: GainNode;
  readonly mix: GainNode;
  readonly filter: LadderFilterNode;
  readonly tremolo: GainNode;
  readonly ampVCA: GainNode;
  readonly ampEnv: Envelope;
  readonly filEnv: Envelope;
  readonly filEnvScale: GainNode;

  /**
   * The spread stage (sequencer.md REQ-the-spread-stage-engages-off-centre, ADR-023):
   * `out` fans into a dry edge and a panned one, and the panned one is
   * **disconnected** from the bus unless some sequencer track is off centre. A
   * channel count follows connections rather than gains, so leaving it attached
   * at gain 0 would hold the whole insert chain at two channels and keep paying
   * for them — hence a real disconnect, exactly as ADR-012 bypasses an effect.
   *
   * The panner is fed **mono**, deliberately, so it uses the equal-power law —
   * the one that places a mono source at constant power, `cos/sin` across the
   * sweep. Feeding it stereo instead would put it in the *fold* law, where hard
   * left is `L + R` on one side: measured +3 dB of total power for a hard-panned
   * track, i.e. a pan knob that is also a volume knob.
   *
   * Equal-power costs 3.01 dB at centre, so `spreadWet` carries `SPREAD_UNITY`
   * (= sqrt(2)) to put it back. That is what makes the crossfade below
   * transparent: at centre the panned edge delivers `0.7071x * sqrt(2) = x` per
   * channel, exactly what the dry edge delivers, so two complementary
   * `setTargetAtTime` ramps of equal time constant sum to exactly the input the
   * whole way across — and a hard-panned track keeps the power it had centred.
   */
  readonly spreadDry: GainNode;
  readonly spreadWet: GainNode;
  readonly panner: StereoPannerNode;

  /**
   * Per-voice modulation sources for the mod matrix (mod-matrix.md REQ-per-voice-sources-cannot-drive-bus-destinations).
   *
   * `ConstantSourceNode`s rather than the plain scalars the envelope depth uses,
   * because the matrix routes them as *signals* into summing `AudioParam`s. Both are
   * set once at `noteOn` and then hold, so they cost nothing while a note sustains.
   * `velocitySource` carries 0..1; `keySource` carries the note as -1..1 around
   * middle C, so a route's depth reads the same way on every destination.
   */
  readonly velocitySource: ConstantSourceNode;
  readonly keySource: ConstantSourceNode;

  /**
   * This voice's own pitch bend, in cents (step-settings.md REQ-a-bend-is-per-voice).
   * Summed into the same `pitchTargets()` `master.pitchBend` reaches, so a
   * sequenced step's scoop or fall moves this note and no other. Sits at 0 and
   * carries no automation until a bent note arrives.
   */
  readonly noteBend: ConstantSourceNode;
  /** Whether `noteBend` may be away from 0, so an unbent note knows to reset it
   *  (REQ-a-bend-zero-schedules-nothing). */
  private bendDirty = false;
  /** Connects `noteBend` from the first bent note until the voice goes idle
   *  (voice-render-cost.md REQ-an-unused-modulation-source-is-not-connected). */
  private readonly bendFeed: ModFeed;
  /** The SUB and the noise, in the mix only while their level is up
   *  (voice-render-cost.md REQ-a-silent-source-is-not-rendered). */
  private readonly subEdges: Edges;
  private readonly noiseEdges: Edges;

  /**
   * The two junctions the sync pair listens through (oscillator-sync.md
   * REQ-every-pitch-source-reaches-the-pair/REQ-sync-is-a-modulation-destination).
   * `ConstantSourceNode`s so that every modulation target stays an `AudioParam`:
   * sources sum into `offset`, and the node's output carries the sum on.
   *
   * `pitchMod` sits at 0 and receives every pitch source *in addition to* the
   * three native detunes, so the native path is untouched. `syncMod`'s offset
   * *is* the SYNC knob, with the LFO and matrix `sync` routes summed on top.
   * Neither reaches anything until a pair is attached.
   */
  readonly pitchMod: ConstantSourceNode;
  readonly syncMod: ConstantSourceNode;
  /** The morph junctions, and the pair they reach once there is one (`morphTarget`). */
  private readonly morphMod: Array<ConstantSourceNode | undefined> = [];
  private pair: SyncOscNode | null = null;
  /** The key's pressure, and the source carrying it once a route reads it (`pressureSource`). */
  private pressure = 0;
  private pressureNode: ConstantSourceNode | null = null;
  /** Native oscillators or the sync pair, and the crossfade between them. */
  private readonly sync: SyncEngagement;
  /** Ring mod and linear FM, OSC 1 modulating OSC 2 (cross-modulation.md). */
  private readonly xmod: CrossMod;

  currentNote = -1;
  state: VoiceState = 'idle';
  noteOnAt = 0;
  noteOffAt = 0;
  /** The velocity source's value — the amp strike's, or the last one a legato tie glided it to. */
  private velocity = 0;
  /** When the last velocity-source glide starts; a strike before it cancels it. */
  private velocityGlideAt = -Infinity;

  private readonly ctx: AudioContext;
  private glideTime = 0;
  private releaseTimer: number | null = null;
  /** Where `connectTo` wired this voice, so the panned edge can be re-attached. */
  private spreadDest: AudioNode | null = null;
  private spreadAttached = false;
  /**
   * Whether the output edges reach the bus at all (voicing.md
   * REQ-an-idle-voice-is-unplugged). An idle voice is unplugged, so the renderer,
   * which pulls only what reaches the destination, skips all of it.
   */
  private plugged = false;
  /**
   * Which sequencer track's pan knob this voice is currently following, so a
   * knob turned over a ringing note moves it instead of waiting for the next
   * one. `NO_PAN_GROUP` for live keys, MIDI and the arpeggiator — they are
   * centred and stay centred.
   */
  private panGroup = NO_PAN_GROUP;
  // Key tracking's two cached scalars (key-tracking.md). The effective cutoff
  // is derived from these plus `currentNote`, never stored.
  private baseCutoff = 90;
  private keytrack = 0;
  /** The key-tracked note sounding now and those scheduled ahead, in order; see `applyCutoff`. */
  private cutoffLandings: { note: number; when: number }[] = [];
  /**
   * How much of the filter envelope's depth velocity controls (envelopes.md
   * REQ-filter-env-follows-velocity). A plain scalar, not an `AudioParam`: it is only ever read at
   * `noteOn`, so there is nothing to ramp — the value in force when a note
   * starts shapes that note, and the next note picks up any change.
   */
  private filVelAmount = 0;

  static async create(ctx: AudioContext): Promise<Voice> {
    const filter = await LadderFilterNode.create(ctx);
    return new Voice(ctx, filter);
  }

  private constructor(ctx: AudioContext, filter: LadderFilterNode) {
    this.ctx = ctx;
    this.osc1 = new Osc(ctx);
    this.osc2 = new Osc(ctx);
    this.sub = new Osc(ctx);
    this.sub.setWave(0);     // sine by default
    this.sub.setOctave(-1);
    this.sub.out.gain.value = 0; // silent until the SUB level is raised

    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;

    this.mix = ctx.createGain();
    this.mix.gain.value = 0.5;

    this.filter = filter;

    this.tremolo = ctx.createGain();
    this.tremolo.gain.value = 1;

    this.ampVCA = ctx.createGain();
    this.ampVCA.gain.value = 0;

    this.ampEnv = new Envelope(ctx);
    this.filEnv = new Envelope(ctx);

    this.filEnvScale = ctx.createGain();
    this.filEnvScale.gain.value = 24;

    this.out = ctx.createGain();
    this.out.gain.value = 1 / 4;

    // Spread stage — boots disengaged, i.e. dry at unity and the panned edge
    // unconnected, which is bit-for-bit the pre-v12 voice output.
    this.spreadDry = ctx.createGain();
    this.spreadDry.gain.value = 1;
    this.spreadWet = ctx.createGain();
    this.spreadWet.gain.value = 0;
    this.panner = ctx.createStereoPanner();
    this.panner.pan.value = 0;

    this.velocitySource = ctx.createConstantSource();
    this.velocitySource.offset.value = 0;
    this.velocitySource.start();
    this.keySource = ctx.createConstantSource();
    this.keySource.offset.value = 0;
    this.keySource.start();
    this.noteBend = ctx.createConstantSource();
    this.noteBend.offset.value = 0;
    this.noteBend.start();
    this.pitchMod = ctx.createConstantSource();
    this.pitchMod.offset.value = 0;
    this.pitchMod.start();
    this.syncMod = ctx.createConstantSource();
    this.syncMod.offset.value = 0;
    this.syncMod.start();
    this.sync = new SyncEngagement(ctx, this.osc1, this.osc2, () => this.state !== 'idle');
    this.xmod = new CrossMod(ctx, this.osc1, this.osc2, this.mix);

    // Signal path
    this.osc1.out.connect(this.mix);
    this.osc2.out.connect(this.mix);
    this.subEdges = new Edges(
      () => { this.sub.setRendered(true); this.sub.out.connect(this.mix); },
      () => { this.sub.out.disconnect(this.mix); this.sub.setRendered(false); },
    );
    this.sub.setRendered(false);
    this.noiseEdges = new Edges(
      () => this.noiseGain.connect(this.mix),
      () => this.noiseGain.disconnect(this.mix),
    );
    this.mix.connect(this.filter.input);
    this.filter.output.connect(this.tremolo);
    this.tremolo.connect(this.ampVCA);
    this.ampVCA.connect(this.out);
    this.out.connect(this.spreadDry);
    this.out.connect(this.spreadWet).connect(this.panner);
    // Neither edge reaches a bus yet — `connectTo` does that, and the panned one
    // only while the stage is engaged.

    // Modulation
    this.bendFeed = new ModFeed(this.noteBend);
    this.bendFeed.add(this.pitchTargets());
    this.ampEnv.out.connect(this.ampVCA.gain);
    this.filEnv.out.connect(this.filEnvScale);
    this.filEnvScale.connect(this.filter.cutoffNote);

    // Pool voices boot idle — no note yet, so the filter can sleep (REQ-the-filter-idles-when-gated)
    // and no wave write reaches the oscillators (oscillators.md REQ-wave-writes-reach-only-a-heard-oscillator).
    this.filter.setActive(false);
    this.osc1.setAwake(false);
    this.osc2.setAwake(false);
    this.sub.setAwake(false);
  }

  /**
   * Every param a pitch source must reach on this voice — the three native
   * detunes plus the sync pair's junction (oscillator-sync.md
   * REQ-every-pitch-source-reaches-the-pair). Written once here so that bend,
   * both LFOs, drift and the matrix cannot disagree about what "pitch" is.
   */
  pitchTargets(): AudioParam[] {
    return [this.osc1.detuneParam, this.osc2.detuneParam, this.sub.detuneParam, this.pitchMod.offset];
  }

  /** Where `sync` modulation lands: the SYNC knob's junction (REQ-sync-is-a-modulation-destination). */
  get syncTarget(): AudioParam {
    return this.syncMod.offset;
  }

  /** Where `fm` modulation lands: the FM knob's junction (cross-modulation.md REQ-fm-is-a-modulation-destination). */
  get fmTarget(): AudioParam {
    return this.xmod.fmTarget;
  }

  /**
   * Where `morph` modulation lands, for OSC 1 (0) or OSC 2 (1): an offset from the full
   * shape, knob and routes summed. Built on first use, so a sound that never morphs
   * runs no extra source (custom-waves.md REQ-morph-costs-nothing-at-rest).
   */
  morphTarget(osc: 0 | 1): AudioParam {
    let m = this.morphMod[osc];
    if (!m) {
      m = this.morphMod[osc] = this.ctx.createConstantSource();
      m.offset.value = 0;
      m.start();
      if (this.pair) m.connect(this.pair.morph[osc]);
    }
    return m.offset;
  }

  /**
   * This voice's key pressure, 0..1, as a matrix source. Built when a route first
   * reads it, so a sound that never routes it runs no extra source (mod-matrix.md
   * REQ-pressure-is-a-per-voice-source).
   */
  pressureSource(): ConstantSourceNode {
    if (!this.pressureNode) {
      this.pressureNode = this.ctx.createConstantSource();
      this.pressureNode.offset.value = this.pressure;
      this.pressureNode.start();
    }
    return this.pressureNode;
  }

  setPressure(v: number): void {
    if (v === this.pressure) return;
    this.pressure = v;
    if (this.pressureNode) rampTo(this.pressureNode.offset, v, this.ctx, RAMP_MEDIUM);
  }

  setMorph(osc: 0 | 1, x: number): void {
    if (x < 1 || this.morphMod[osc]) rampTo(this.morphTarget(osc), x - 1, this.ctx, RAMP_FAST);
  }

  /**
   * Take the sync pair (REQ-the-pair-is-built-on-first-use) — once, when the
   * engine has built the pairs. The voice plugs its junctions in; everything else
   * about engaging it is `SyncEngagement`'s. FM's index rides along, so FM keeps
   * working while the pair is the sound (cross-modulation.md REQ-fm-reaches-the-sync-pair).
   */
  attachSync(pair: SyncOscNode): void {
    this.pitchMod.connect(pair.detune);
    this.syncMod.connect(pair.syncPitch);
    this.xmod.fmSignal.connect(pair.fm);
    this.pair = pair;
    this.morphMod.forEach((m, osc) => m?.connect(pair.morph[osc]!));
    this.sync.attach(pair);
  }

  /** `osc2.sync`: 0 off, 1 hard, 2 soft (REQ-sync-has-hard-and-soft-modes). */
  setSyncMode(m: number): void {
    this.sync.setMode(m);
  }

  /**
   * The engine's pulse-carrier predicate: FM onto a square whose width moves
   * (cross-modulation.md REQ-an-fm-carrier-with-a-pulse-width-runs-in-the-pair).
   * The pair then free-runs in place of the native nodes.
   */
  setPairFree(on: boolean): void {
    this.sync.setFree(on);
  }

  setSyncPitch(semitones: number): void {
    rampTo(this.syncMod.offset, semitones, this.ctx, RAMP_FAST);
  }

  /**
   * An oscillator's octave or fine tune. Through the voice rather than straight
   * to the `Osc`, because FM's ratio k follows both (cross-modulation.md
   * REQ-fm-index-is-relative-to-the-modulator).
   */
  setOscOctave(osc: 1 | 2, octave: number): void {
    (osc === 1 ? this.osc1 : this.osc2).setOctave(octave);
    this.xmod.setRatio(this.osc1.cents, this.osc2.cents);
  }

  setOscTune(osc: 1 | 2, cents: number): void {
    (osc === 1 ? this.osc1 : this.osc2).setDetuneCents(cents);
    this.xmod.setRatio(this.osc1.cents, this.osc2.cents);
  }

  /** `osc1.fm`: the FM index. Whether it is heard is `setFmInUse`'s. */
  setFm(beta: number): void {
    this.xmod.setFmIndex(beta);
  }

  setFmInUse(on: boolean): void {
    this.xmod.setFmInUse(on);
  }

  /** `osc1.ring`: the ring product's level in the mix. */
  setRing(level: number): void {
    this.xmod.setRing(level);
  }

  /**
   * Name the voice bus. Nothing is connected yet: a pool voice boots idle and so
   * unplugged, and its first `noteOn` plugs it in (voicing.md
   * REQ-an-idle-voice-is-unplugged). The panned edge is further held back until
   * {@link setSpread} engages it (sequencer.md REQ-the-spread-stage-engages-off-centre).
   */
  connectTo(dest: AudioNode): void {
    this.spreadDest = dest;
    if (this.state !== 'idle') this.plug();
  }

  /** Connect the output edges: the dry one, and the panned one if engaged. */
  private plug(): void {
    if (this.plugged || !this.spreadDest) return;
    this.plugged = true;
    this.spreadDry.connect(this.spreadDest);
    if (this.spreadAttached) this.panner.connect(this.spreadDest);
  }

  /** Take both output edges off the bus. Only ever with the VCA already silent. */
  private unplug(): void {
    if (!this.plugged || !this.spreadDest) return;
    this.plugged = false;
    this.spreadDry.disconnect(this.spreadDest);
    if (this.spreadAttached) this.panner.disconnect(this.spreadDest);
  }

  /**
   * Crossfade between the dry and the panned edge, attaching the panned one on
   * the way in so signal never arrives at an edge that is about to be connected
   * (ADR-012's order). The two ramps share a time constant and complementary
   * targets, so at centre they sum to exactly 1 and the move is inaudible.
   *
   * Detaching is NOT done here: the edge has to keep carrying the crossfade out.
   * The caller drops it with {@link dropSpread} once the ramp has settled.
   */
  setSpread(on: boolean): void {
    if (on && !this.spreadAttached) {
      this.spreadAttached = true;
      // An unplugged voice only records it: `plug` attaches the edge with the
      // note, so engaging the stage never reconnects an idle voice.
      if (this.spreadDest && this.plugged) this.panner.connect(this.spreadDest);
    }
    rampTo(this.spreadDry.gain, on ? 0 : 1, this.ctx, RAMP_BYPASS);
    rampTo(this.spreadWet.gain, on ? SPREAD_UNITY : 0, this.ctx, RAMP_BYPASS);
  }

  /** Cut the panned edge, so the bus goes back to one channel (and stops paying
   *  for the panner at all — an unreachable node is not rendered). */
  dropSpread(): void {
    if (!this.spreadAttached) return;
    this.spreadAttached = false;
    if (this.plugged) this.panner.disconnect();
  }

  /**
   * A track's pan knob moved. Only the voices currently sounding that track
   * follow it, which is what makes the knob live over a held or tied note
   * instead of taking effect on the next one.
   */
  setGroupPan(group: number, pan: number): void {
    if (this.panGroup !== group) return;
    rampTo(this.panner.pan, pan, this.ctx, RAMP_MEDIUM);
  }

  noteOn(note: number, velocity: number, when: number, opts?: VoiceNoteOptions): void {
    const retriggerAmp = opts?.retriggerAmp ?? true;
    const retriggerFil = opts?.retriggerFil ?? true;
    if (this.releaseTimer !== null) {
      clearTimeout(this.releaseTimer);
      this.releaseTimer = null;
    }
    this.wake();
    this.currentNote = note;
    this.state = 'playing';
    // The new key's pressure, never the one the voice was taken with.
    this.setPressure(opts?.pressure ?? 0);
    // A continued note keeps its age, so the pool's oldest-first stealing still
    // sees the long-held tie as the oldest note it is.
    if (retriggerAmp) this.noteOnAt = when;
    // Pan lands AT the note, not now: a voice stolen from a differently panned
    // track must not drag its new position back over the tail it is replacing.
    // A short target rather than a step, so the hand-off glides (sequencer.md
    // REQ-two-tracks-on-one-pitch-share-a-pan). No cancel, so nothing needs
    // anchoring — each target simply supersedes the last from its own time.
    this.panGroup = opts?.panGroup ?? NO_PAN_GROUP;
    this.panner.pan.setTargetAtTime(opts?.pan ?? 0, when, RAMP_FAST);
    const detune = opts?.detuneCents ?? 0;
    const hz = midiToHz(note) * Math.pow(2, detune / 1200);
    const doGlide = opts?.glide ?? this.glideTime > 0;
    const g = doGlide ? this.glideTime : 0;
    this.osc1.setFrequency(hz, when, g);
    this.osc2.setFrequency(hz, when, g);
    this.sub.setFrequency(hz, when, g);
    this.sync.setFrequency(hz, when, g);
    this.xmod.setFrequency(hz, when, g);
    // The step's own bend, landing with the note like the frequency above. No
    // bend on a clean voice writes nothing (REQ-a-bend-zero-schedules-nothing).
    if (opts?.bend?.semis) this.bendFeed.set(true);
    this.bendDirty = scheduleBend(this.noteBend.offset, opts?.bend, when, this.bendDirty);
    // Key tracking lands with the note, not as a ramp from the previous note's
    // cutoff — a glide there would whoop (key-tracking.md REQ-keytrack-lands-at-note-on). A no-op write
    // when keytrack is 0, since the value then equals what setFilterCutoff set.
    if (this.keytrack !== 0) {
      this.filter.cutoffNote.setValueAtTime(this.effectiveCutoff(), when);
      const now = this.ctx.currentTime;
      // Drop each note whose successor has landed too.
      this.cutoffLandings = this.cutoffLandings.filter((_, i, all) => (all[i + 1]?.when ?? Infinity) > now);
      this.cutoffLandings.push({ note, when });
    } else this.cutoffLandings = [];
    // Matrix sources land with the note, like key tracking above — they describe
    // *this* note, so a ramp from the previous note's values would smear two notes
    // together (mod-matrix.md REQ-per-voice-sources-cannot-drive-bus-destinations). Key is normalised around middle C over ±4
    // octaves, so a route's depth means the same thing on every destination.
    this.keySource.offset.setValueAtTime(clamp((note - KEY_CENTER) / 48, -1, 1), when);
    // A continued envelope is not struck again: it runs on from where it is
    // (sequencer.md REQ-a-tie-continues-the-note-without-retriggering). The
    // velocity belongs to the amp's strike. The pitch, bend and key tracking above
    // did move — that is what makes it a legato note, not a held one.
    // A legato tie (`levelGlide`) still FOLLOWS a new velocity: each continued
    // envelope is rescaled to that velocity's level over the step, and the
    // velocity source glides with it (envelopes.md
    // REQ-a-continued-note-rescales-without-restarting). Each envelope compares
    // its own peak, so an unchanged velocity writes nothing even when a
    // single-trigger switch struck the two at different velocities.
    const glide = opts?.levelGlide;
    const tau = glide === undefined ? 0 : phaseTau(Math.max(glide, MIN_PHASE_SECONDS));
    const vel = this.velocitySource.offset;
    if (retriggerAmp) {
      // A glide queued after this strike would carry a sequenced step's velocity
      // onto this note; cancelled here, anchored by the strike's own value.
      if (this.velocityGlideAt >= when) vel.cancelScheduledValues(when);
      vel.setValueAtTime(velocity, when);
      this.velocity = velocity;
      this.ampEnv.trigger(when, Math.max(0.01, velocity));
    } else if (glide !== undefined) {
      if (velocity !== this.velocity) {
        vel.setTargetAtTime(velocity, when, tau);
        this.velocity = velocity;
        this.velocityGlideAt = when;
      }
      this.ampEnv.rescale(when, Math.max(0.01, velocity), tau);
    }
    if (retriggerFil) {
      this.filEnv.trigger(when, this.filPeak(velocity));
    } else if (glide !== undefined) {
      this.filEnv.rescale(when, this.filPeak(velocity), tau);
    }
  }

  /**
   * Velocity → filter (envelopes.md REQ-filter-env-follows-velocity). `filVelAmount` 0 gives exactly the
   * hard-coded 1 this used to pass, so the default changes nothing; at 1 the
   * sweep scales straight with velocity. Scaling the envelope's PEAK scales the
   * sweep depth in semitones (filEnv → filEnvScale → cutoffNote), so a soft
   * note is duller without its base cutoff moving.
   */
  private filPeak(velocity: number): number {
    return 1 - this.filVelAmount + this.filVelAmount * velocity;
  }

  setSubWave(idx: number): void { this.sub.setWave(idx); }
  setSubOctave(o: number): void { this.sub.setOctave(o); }
  setSubLevel(v: number): void {
    this.subEdges.set(v > 0);
    this.sub.setLevel(v);
  }

  noteOff(when: number): void {
    if (this.state === 'idle') return;
    this.state = 'releasing';
    this.noteOffAt = when;
    this.ampEnv.release_(when);
    this.filEnv.release_(when);
    // `when` may be up to the transport look-ahead in the future — count the
    // timer from the scheduled release, not from now, so the voice isn't
    // marked idle (stealable) while its tail is still sounding.
    const untilRelease = Math.max(0, when - this.ctx.currentTime);
    const delayMs = (untilRelease + this.ampEnv.releaseDuration() + 0.1) * 1000;
    // A second release (a later one rescheduled) replaces the first timer: left
    // armed, the earlier one would idle and unplug a voice still in its tail
    // (REQ-an-idle-voice-is-unplugged).
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = window.setTimeout(() => {
      this.releaseTimer = null;
      if (this.state === 'releasing') {
        this.state = 'idle';
        this.currentNote = -1;
        // RELEASE_SILENT_TAU (11) release time constants in: the VCA is ~-96 dB.
        this.sleep();
      }
    }, delayMs);
  }

  /** Force-silence the voice quickly (voice stealing). */
  kill(when: number): void {
    if (this.releaseTimer !== null) {
      clearTimeout(this.releaseTimer);
      this.releaseTimer = null;
    }
    // Through the envelope, never on its gain param directly — the envelope's
    // scheduled-automation model must see every write (envelopes.md REQ-envelope-scheduling-is-future-time-safe).
    this.ampEnv.cutFast(when);
    this.state = 'idle';
    this.currentNote = -1;
    // Deactivate only after the 3 ms kill fade has passed, and only if no
    // noteOn re-claimed the voice meanwhile (it posts its own true) (REQ-the-filter-idles-when-gated).
    window.setTimeout(() => {
      if (this.state !== 'idle') return;
      // Ten of the cut's 3 ms time constants in: the VCA is ~-87 dB.
      this.sleep();
    }, 30);
  }

  /**
   * Everything a note needs awake, before its attack: back on the bus first,
   * synchronously, so the attack (at `when`, at or after the live start time) has
   * somewhere to go (REQ-an-idle-voice-is-unplugged), then the idle gates.
   * Unconditionally every note: a lost deactivate may cost CPU, never a note.
   */
  private wake(): void {
    this.plug();
    this.filter.setActive(true);
    this.sync.setVoiceActive(true);
    this.osc1.setAwake(true);
    this.osc2.setAwake(true);
    this.sub.setAwake(true);
  }

  /**
   * The idle voice's whole saving: the gates shut (ladder-filter.md
   * REQ-the-filter-idles-when-gated, oscillator-sync.md REQ-the-pair-idles-with-the-voice)
   * and the voice off the bus. Only ever with the VCA already silent.
   */
  private sleep(): void {
    this.bendFeed.set(false);
    this.filter.setActive(false);
    this.sync.setVoiceActive(false);
    this.osc1.setAwake(false);
    this.osc2.setAwake(false);
    this.sub.setAwake(false);
    this.unplug();
  }

  setGlide(seconds: number): void {
    this.glideTime = Math.max(0, seconds);
  }

  setNoiseLevel(v: number): void {
    this.noiseEdges.set(v > 0);
    rampTo(this.noiseGain.gain, v, this.ctx, RAMP_MEDIUM);
  }

  setFilterCutoff(note: number): void {
    this.baseCutoff = note;
    this.applyCutoff();
  }

  setFilterResonance(r: number): void {
    rampTo(this.filter.resonance, r, this.ctx, RAMP_FAST);
  }

  setFilterDrive(d: number): void {
    this.filter.drive.setValueAtTime(d, this.ctx.currentTime);
  }

  setFilterEnvAmount(semi: number): void {
    rampTo(this.filEnvScale.gain, semi, this.ctx, RAMP_MEDIUM);
  }

  /** The filter model, an index into `FILTER_MODEL_LABELS` (filter-models.md REQ-filter-model-is-a-discrete-param). k-rate, so no ramp. */
  setFilterModel(m: number): void {
    this.filter.model.setValueAtTime(Math.round(m), this.ctx.currentTime);
  }

  setFilterShape(s: number): void {
    rampTo(this.filter.shape, s, this.ctx, RAMP_FAST);
  }

  /** envelopes.md REQ-filter-env-follows-velocity. Takes effect on the NEXT note — a held note's sweep is
   *  already scheduled, and re-shaping it mid-flight would click. */
  setFilterVelAmount(amount: number): void {
    this.filVelAmount = clamp01(amount);
  }

  setFilterKeytrack(amount: number): void {
    this.keytrack = amount;
    // A held note must follow the knob rather than wait for the next noteOn
    // (key-tracking.md REQ-keytrack-updates-held-voices); ramped, because this one is a knob drag.
    this.applyCutoff();
  }

  /** Ramp to the sounding note's cutoff, and re-land the notes scheduled ahead on their
   *  own: each holds the value it was scheduled with (REQ-keytrack-lands-at-note-on). A
   *  second `setValueAtTime` at the same time wins. */
  private applyCutoff(): void {
    const p = this.filter.cutoffNote;
    const now = this.ctx.currentTime;
    const sounding = this.cutoffLandings.filter((l) => l.when <= now).pop();
    rampTo(p, this.effectiveCutoff(sounding?.note), this.ctx, RAMP_FAST);
    for (const l of this.cutoffLandings) {
      if (l.when > now) p.setValueAtTime(this.effectiveCutoff(l.note), l.when);
    }
  }

  /**
   * Base cutoff plus key tracking, in semitones
   * (key-tracking.md REQ-keytrack-stays-in-semitone-space, over the
   * centre-relative REQ-keytrack-offset-is-relative-to-key-centre).
   * The single place the three cached scalars combine, so `noteOn` and both
   * knob paths cannot drift apart. Clamped to the worklet's `cutoffNote` range
   * (REQ-keytrack-is-clamped-to-range) — the envelope and LFO still sum on top
   * at the AudioParam.
   */
  private effectiveCutoff(of = this.currentNote): number {
    const note = of < 0 ? KEY_CENTER : of;
    const v = this.baseCutoff + this.keytrack * (note - KEY_CENTER);
    return Math.max(CUTOFF_MIN, Math.min(CUTOFF_MAX, v));
  }
}
