import type { Arrangement } from './arrangement';
import type { Performance } from './performance';
import type { PatternStore } from '../../state/patterns';
import { DRUM_TRACK_COUNT } from '../../state/patterns';
import { LaneMeter } from './lane-meter';
import { Kick, Snare, HiHat, Tom, Clap, Conga, Bongo, Cowbell, Clave, Shaker, makeNoiseBuffer, type DrumSynth } from '../drums/drum-synths';
import { rampTo, RAMP_MEDIUM, MUTE_SETTLE_MS, afterFadeMs, toneCutoff, liveStartTime } from '../param-utils';
import { glideTo } from '../frequency-line';
import { memoizeDriveCurve } from '../../dsp/drive-curve';
import { butterworth } from '../effects/effect';
import { chokeAt, forEachActiveHit } from './step-hits';
import type { TickSubscriber } from './tick-source';
import { ListenerSet } from '../../utils/listeners';

export type DrumStepListener = (step: number, when: number) => void;
/**
 * A hit that actually sounded, at the absolute time it will sound
 * (sidechain-ducking.md REQ-on-hit-reports-only-sounded-hits). Distinct from `DrumStepListener`, which reports
 * a performance-mapped step index with no time and drives the UI playhead.
 */
export type DrumHitListener = (track: number, when: number, velocity: number) => void;

/**
 * Selectable voice algorithms per track (drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable). Indices 0-7
 * are the classic voices in track order — a track's default model is its own
 * index, so pre-model songs/presets reproduce the classic kit exactly.
 * The label list lives in state (`DRUM_MODEL_LABELS`); MODEL_BUILDERS below
 * must stay index-aligned with it.
 */
const MODEL_BUILDERS: readonly ((ctx: AudioContext, noise: AudioBuffer) => DrumSynth)[] = [
  (ctx) => new Kick(ctx),
  (ctx, noise) => new Snare(ctx, noise),
  (ctx, noise) => new HiHat(ctx, noise, false), // closed
  (ctx, noise) => new HiHat(ctx, noise, true),  // open
  (ctx) => new Tom(ctx, 110),                    // low
  (ctx) => new Tom(ctx, 165),                    // mid
  (ctx) => new Tom(ctx, 240),                    // high
  (ctx, noise) => new Clap(ctx, noise),
  (ctx) => new Conga(ctx),
  (ctx, noise) => new Bongo(ctx, noise),
  (ctx) => new Cowbell(ctx),
  (ctx) => new Clave(ctx),
  (ctx, noise) => new Shaker(ctx, noise),
];

/**
 * The hat choke group (REQ-a-closed-hat-cuts-an-open-hat), by **model index** into MODEL_BUILDERS above —
 * not by track, since REQ-a-drum-tracks-algorithm-is-selectable lets any track hold any voice.
 */
const CLOSED_HAT_MODEL = 2;
const OPEN_HAT_MODEL = 3;

/** How long a model swap waits before disconnecting the voice it replaced (REQ-swapping-a-model-never-severs-a-voice). */
const MODEL_SWAP_FADE_MS = MUTE_SETTLE_MS;

export class DrumMachine {
  readonly tracks: DrumSynth[] = [];
  readonly trackGains: GainNode[] = [];
  // Per-track channel processors (one entry per track, downstream of the voice).
  private readonly trackTones: BiquadFilterNode[] = [];
  private readonly trackPans: StereoPannerNode[] = [];
  private readonly trackDrivePre: GainNode[] = [];
  private readonly trackDriveShapers: WaveShaperNode[] = [];
  private readonly trackDrivePost: GainNode[] = [];
  readonly muted: boolean[] = Array(DRUM_TRACK_COUNT).fill(false);
  /** The lane mixer's mute/solo, one per track, between the pattern voice and its
   *  channel. The audition voice joins the channel past it
   *  (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands). */
  private readonly laneGates: GainNode[] = [];
  /** One per track, built on its first audition: a voice's hits all share its
   *  output, so an audition needs a voice of its own to reach the channel past
   *  the lane gate. Dropped on a model swap and rebuilt on the next audition. */
  private readonly auditionVoices: (DrumSynth | null)[] = Array(DRUM_TRACK_COUNT).fill(null);
  // Current model per track + cached tune/decay, replayed onto a swapped-in voice.
  private readonly trackModels: number[] = Array.from({ length: DRUM_TRACK_COUNT }, (_, i) => i);
  private readonly trackTunes: number[] = Array(DRUM_TRACK_COUNT).fill(0);
  private readonly trackDecays: number[] = Array(DRUM_TRACK_COUNT).fill(0.3);
  private readonly noise: AudioBuffer;

  private enabled = false;
  /** The lane mixer's audibility verdict (mute/solo). See `setLaneAudible`. */
  private laneAudible = true;
  /** REQ-a-closed-hat-cuts-an-open-hat. Off by default — switching it on changes how a song sounds. */
  private chokeEnabled = false;
  private readonly stepListeners = new ListenerSet<[number, number]>();
  private readonly hitListeners = new ListenerSet<[number, number, number]>();
  /** This machine's loop length + step rate (meter.md REQ-each-machine-has-a-loop-length/REQ-each-machine-has-a-step-rate). */
  readonly lane: LaneMeter;

  constructor(
    private readonly ctx: AudioContext,
    clock: TickSubscriber,
    private readonly patterns: PatternStore,
    private readonly arrangement: Arrangement,
    private readonly perf: Performance,
    private readonly drumBus: GainNode,
    private readonly fxOversample = true,
    /** The engine's noise buffer, shared rather than built a second time. */
    noise?: AudioBuffer,
  ) {
    this.lane = new LaneMeter(clock, (s) => perf.mapStep(s), () => arrangement.loopTicks('drum'));
    this.noise = noise ?? makeNoiseBuffer(this.ctx, 2);

    // Track order must match DRUM_TRACKS in patterns.ts; each track boots on
    // its classic voice (model index = track index, REQ-a-drum-tracks-algorithm-is-selectable).
    this.tracks = this.trackModels.map((m) => MODEL_BUILDERS[m]!(this.ctx, this.noise));

    for (const t of this.tracks) {
      // Per-track channel: voice → drive → tone → volume → pan → drumBus.
      // The hat choke lives inside the voice, on each hit's own gate
      // (REQ-a-closed-hat-cuts-an-open-hat), so a cut tail is never saturated on its way out.
      const drivePre = this.ctx.createGain();
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = driveCurve(0); // identity at drive 0 (no-op)
      // Oversampling an identity curve is pure waste — setTrackDrive steps it
      // up to 2x only while actually driven (performance-mode.md REQ-weak-tier-reduces-fx-cost).
      shaper.oversample = 'none';
      const drivePost = this.ctx.createGain();

      const tone = butterworth(this.ctx, 'lowpass', toneCutoff(1)); // open (no-op)

      const g = this.ctx.createGain();
      g.gain.value = 0.85;
      const pan = this.ctx.createStereoPanner();

      const gate = this.ctx.createGain();
      t.output.connect(gate);
      gate
        .connect(drivePre)
        .connect(shaper)
        .connect(drivePost)
        .connect(tone)
        .connect(g)
        .connect(pan)
        .connect(this.drumBus);

      this.laneGates.push(gate);
      this.trackDrivePre.push(drivePre);
      this.trackDriveShapers.push(shaper);
      this.trackDrivePost.push(drivePost);
      this.trackTones.push(tone);
      this.trackGains.push(g);
      this.trackPans.push(pan);
    }

    clock.onTick((step, when) => this.onTick(step, when));
  }

  setEnabled(on: boolean): void { this.enabled = on; }

  onStep(fn: DrumStepListener): () => void {
    return this.stepListeners.add(fn);
  }

  /** Every hit that sounds, as it is scheduled (sidechain-ducking.md REQ-on-hit-reports-only-sounded-hits). */
  onHit(fn: DrumHitListener): () => void {
    return this.hitListeners.add(fn);
  }

  /**
   * Whether the drum bus is audible, per the lane mixer's mute/solo verdict
   * (REQ-every-sounded-hit-is-reported v8). The machine keeps *playing* while inaudible — that is what
   * makes un-mute instant — but stops reporting, because a hit into a silenced
   * bus is not a hit anyone hears.
   */
  setLaneAudible(on: boolean): void {
    this.laneAudible = on;
    for (const gate of this.laneGates) rampTo(gate.gain, on ? 1 : 0, this.ctx, RAMP_MEDIUM);
  }

  /**
   * The one place a drum voice is triggered. Fires the voice and reports the
   * hit, so no trigger path — pattern sweep, fill or manual audition — can
   * report a hit that did not sound or forget one that did.
   */
  private fire(track: number, when: number, velocity: number, choke?: number, live = false): void {
    const voice = live ? this.auditionVoice(track) : this.tracks[track];
    if (!voice) return;
    voice.trigger(when, velocity, choke);
    // A pattern hit behind a closed lane gate plays but stays quiet about it:
    // nothing sounds. An audition plays past the gate, so it always sounds.
    if (!live && !this.laneAudible) return;
    this.hitListeners.emit(track, when, velocity);
  }

  /** The track's audition voice, built on first use with the pattern voice's model, tune and decay. */
  private auditionVoice(track: number): DrumSynth | null {
    const have = this.auditionVoices[track];
    if (have) return have;
    const builder = MODEL_BUILDERS[this.trackModels[track] ?? -1];
    const drivePre = this.trackDrivePre[track];
    if (!builder || !drivePre) return null;
    const voice = builder(this.ctx, this.noise);
    voice.setTune(this.trackTunes[track]!);
    voice.setDecay(this.trackDecays[track]!);
    voice.output.connect(drivePre);
    this.auditionVoices[track] = voice;
    return voice;
  }

  setTrackVolume(track: number, v: number): void {
    const g = this.trackGains[track];
    if (g) rampTo(g.gain, v, this.ctx, RAMP_MEDIUM);
  }

  setTrackMute(track: number, muted: boolean): void {
    this.muted[track] = muted;
  }

  setTrackTune(track: number, semi: number): void {
    this.trackTunes[track] = semi;
    this.tracks[track]?.setTune(semi);
    this.auditionVoices[track]?.setTune(semi);
  }

  setTrackDecay(track: number, sec: number): void {
    this.trackDecays[track] = sec;
    this.tracks[track]?.setDecay(sec);
    this.auditionVoices[track]?.setDecay(sec);
  }

  /**
   * Swap the track's voice algorithm (REQ-a-drum-tracks-algorithm-is-selectable). Only the voice changes: the new
   * one is wired into the same per-track channel head (`drivePre`) and the
   * cached tune/decay are replayed. In-flight one-shots keep their own
   * `disposeAfter` teardown.
   *
   * The outgoing voice is **ramped down and disconnected later** (REQ-swapping-a-model-never-severs-a-voice), never
   * severed: stopping the transport does not silence a drum hit, so a cymbal is
   * still ringing seconds after Stop — and a song load writes this param twice
   * per track (song-mode.md REQ-applying-a-song-is-click-free), which is how it was heard as a click on
   * loading a demo with the transport stopped. Same mute-then-rewire idiom as
   * `ModMatrix.patch` — but ungated, because each pending timer owns its own
   * discarded voice rather than a shared row.
   *
   * The new voice is connected immediately, which is safe because a drum voice
   * is silent until it is triggered — the two never overlap audibly.
   */
  setTrackModel(track: number, model: number): void {
    const m = Math.round(model);
    const builder = MODEL_BUILDERS[m];
    const gate = this.laneGates[track];
    if (!builder || !gate || this.trackModels[track] === m) return;
    this.trackModels[track] = m;

    // No generation guard here, deliberately: unlike `ModMatrix.patch`, which
    // rewires one shared row, every pending timer owns a *different* discarded
    // voice. Guarding would cancel an earlier voice's teardown and leak it,
    // still connected, for the life of the context.
    const retire = (old: DrumSynth): void => {
      rampTo(old.output.gain, 0, this.ctx, RAMP_MEDIUM);
      window.setTimeout(() => old.output.disconnect(), afterFadeMs(this.ctx, MODEL_SWAP_FADE_MS));
    };
    const old = this.tracks[track];
    if (old) retire(old);
    // The audition voice follows on the next audition, built on the new model.
    const oldAudition = this.auditionVoices[track];
    if (oldAudition) retire(oldAudition);
    this.auditionVoices[track] = null;

    const voice = builder(this.ctx, this.noise);
    voice.setTune(this.trackTunes[track]!);
    voice.setDecay(this.trackDecays[track]!);
    voice.output.connect(gate);
    this.tracks[track] = voice;
  }

  /** Brightness: `amt` 1 = open (no-op), lower darkens the per-track lowpass. */
  setTrackTone(track: number, amt: number): void {
    const f = this.trackTones[track];
    if (f) glideTo(f.frequency, toneCutoff(amt), this.ctx, RAMP_MEDIUM);
  }

  /** Grit: `amt` 0 = clean (no-op), higher saturates the per-track waveshaper. */
  setTrackDrive(track: number, amt: number): void {
    const pre = this.trackDrivePre[track];
    const shaper = this.trackDriveShapers[track];
    const post = this.trackDrivePost[track];
    if (!pre || !shaper || !post) return;
    rampTo(pre.gain, 1 + amt * 8, this.ctx, RAMP_MEDIUM);
    const curve = driveCurve(amt);
    if (shaper.curve !== curve) shaper.curve = curve;
    // Guarded like the curve above it: assigning `oversample` reallocates the
    // node's resampling buffers even when the value is unchanged, and a song
    // load writes this param twice per track (song-mode.md REQ-applying-a-song-is-click-free).
    const os = amt > 0 && this.fxOversample ? '2x' : 'none';
    if (shaper.oversample !== os) shaper.oversample = os;
    rampTo(post.gain, 1 / (1 + amt * 1.5), this.ctx, RAMP_MEDIUM);
  }

  /** Stereo position: -1 hard-left … 0 centre (no-op) … +1 hard-right. */
  setTrackPan(track: number, p: number): void {
    const pan = this.trackPans[track];
    if (pan) glideTo(pan.pan, p, this.ctx, RAMP_MEDIUM);
  }

  /** Manual trigger (for UI auditioning), one render burst ahead so its
   *  attack is never anchored in the past (live-trigger-timing.md REQ-a-live-trigger-starts-ahead-of-the-render). */
  triggerTrack(track: number, velocity = 0.9): void {
    // On the audition voice, past the lane gate: an audition sounds on a muted
    // lane (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands).
    this.fire(track, liveStartTime(this.ctx), velocity, undefined, true);
  }

  private onTick(step: number, when: number): void {
    if (!this.enabled) return;
    this.lane.forEachHit(step, when, (idx, at, cellDur) => {
      this.stepListeners.emit(idx, at);

      // Arrangement rest bar: keep the playhead moving but trigger nothing.
      if (this.arrangement.drumResting) return;

      if (this.perf.fillActive) {
        this.playFill(idx, this.lane.cells, at);
        return;
      }

      const bank = this.patterns.drumBank(this.arrangement.drumPlayBank);
      forEachActiveHit(bank, idx, at, cellDur, this.muted, (t, h, cell) => {
        this.fire(t, h.t, cell.velocity, chokeAt(cell, h));
        // A closed hat ends whatever the open hat was doing (REQ-a-closed-hat-cuts-an-open-hat). Fired from
        // the hit's own `h.t`, not `at`, so a ratcheted closed hat chokes on
        // every sub-hit exactly as a real one would.
        this.chokeOpenHats(t, h.t);
      });
    });
  }

  /**
   * Cut every ringing open hat when a **closed** hat fires (REQ-a-closed-hat-cuts-an-open-hat).
   *
   * Keyed on the voice **model**, not the track index: models are swappable
   * (REQ-a-drum-tracks-algorithm-is-selectable), so the group has to follow the sound, not the slot. Off unless
   * `drum.choke` is on, because turning it on changes how existing songs sound.
   *
   * The cut is the voice's: it fades the hits that are ringing, each on its own
   * gate, and a gate never comes back up — so nothing has to be restored, and
   * the next open hat is a fresh hit at full level. (A per-track group gain
   * restored 4 ms after the fade, and the 350 ms tail it had cut came back with
   * it.) `when` is a scheduled transport time, so this lands sample-accurately
   * like every other drum event.
   */
  private chokeOpenHats(sourceTrack: number, when: number): void {
    if (!this.chokeEnabled) return;
    if (this.trackModels[sourceTrack] !== CLOSED_HAT_MODEL) return;
    for (let t = 0; t < this.trackModels.length; t++) {
      if (this.trackModels[t] === OPEN_HAT_MODEL) this.tracks[t]?.cut?.(when);
    }
  }

  /** REQ-a-closed-hat-cuts-an-open-hat — `drum.choke`. */
  setChokeEnabled(on: boolean): void { this.chokeEnabled = on; }

  /**
   * Momentary drum fill — snare ramp + tom cascade on the last beat.
   *
   * Written against the lane's own length `n` rather than a hard-coded 16
   * (meter.md REQ-the-drum-fill-is-relative-to-its-lane), so a fill in 7/8 anchors, rolls and claps on that bar's
   * own steps instead of landing mid-bar or never. At `n === 16` every branch
   * evaluates exactly as the 16-step original did: the kick anchor was `s % 8`,
   * the roll began at 12, the toms were L/M/H/H and the clap was step 15.
   */
  private playFill(s: number, n: number, when: number): void {
    const half = Math.max(1, Math.round(n / 2));
    const rollStart = n - Math.max(1, Math.round(n / 4));
    const hit = (track: number, velocity: number): void => {
      if (this.muted[track]) return;
      this.fire(track, when, velocity);
      this.chokeOpenHats(track, when); // the fill's closed hats cut too (REQ-a-closed-hat-cuts-an-open-hat)
    };
    if (s % half === 0) hit(0, 0.85); // kick anchor
    if (s >= rollStart) {
      const tom = 4 + Math.min(2, s - rollStart); // L→M→H tom roll
      hit(tom, 0.95);
      if (s === n - 1) hit(7, 0.9); // clap accent on the bar's last step
    } else {
      hit(1, 0.5 + 0.45 * (s / Math.max(1, rollStart - 1))); // snare ramp
      if (s % 2 === 0) hit(2, 0.35); // hats
    }
  }
}

/**
 * Per-track waveshaper curve. `amount` 0 is the identity line (true bypass),
 * higher saturates via a normalised tanh — same shape as the synth FX
 * Dirt's DISTORTION, but anchored at a clean no-op so `drive` defaults silently.
 *
 * Bucketed + memoized (drive-curve.ts): eight tracks' worth of DRIVE knobs are
 * dragged like any other, and each drag used to allocate a fresh 1024-tap table
 * per bus tick. Identity-stable, so `setTrackDrive` can skip an unchanged one.
 */
function buildDriveCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const k = amount * 50;
  const norm = k < 1e-6 ? 1 : Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = k < 1e-6 ? x : Math.tanh(k * x) / norm;
  }
  return curve;
}

const driveCurve = memoizeDriveCurve((amount) => buildDriveCurve(amount));

