import type { Arrangement } from './arrangement';
import type { Performance } from './performance';
import type { PatternStore } from '../../state/patterns';
import { SAMPLER_SLOT_COUNT } from '../../state/patterns';
import { chokeAt, forEachActiveHit } from './step-hits';
import { clamp01 } from '../../utils/math';
import type { TickSubscriber } from './tick-source';
import { ListenerSet } from '../../utils/listeners';
import { LaneMeter } from './lane-meter';
import { rampTo, RAMP_MEDIUM, toneCutoff, liveStartTime } from '../param-utils';
import { glideTo } from '../frequency-line';
import { forceStereo } from '../stereo';
import { reverseBuffer } from '../recorder/audio-buffer';
import { CHOKE_FADE, CHOKE_STOP, SAMPLER_ATTACK, fadeOutAt } from '../clip-fades';
import { BUTTERWORTH_Q_DB } from '../effects/effect';

export type SamplerStepListener = (step: number, when: number) => void;


/**
 * The shortest window a `start`/`end` pair may resolve to (sampler.md REQ-a-hit-plays-a-window-of-the-buffer).
 * A crossed or hairline pair clamps to this instead of dropping the hit — the same
 * choice REQ-a-slot-starts-from-zero made for a choke that resolved to zero.
 */
const MIN_WINDOW = 0.001;

/** What a pattern hit brings from its step (sampler-step-locks.md
 *  REQ-a-sampler-step-carries-two-locks). A manual trigger brings none. */
export interface StepLock {
  /** Semitones added to the slot's PITCH. */
  pitch: number;
  /** 0 = no lock; else the part `(slice − 1) mod count`. */
  slice: number;
}

/**
 * The part of a window a slice lock plays (sampler-step-locks.md
 * REQ-a-step-slice-picks-a-part): the window unchanged while the lock is inert
 * (`count` ≤ 1 or `slice` < 1), else the equal part `(slice − 1) mod count` of
 * it. It wraps rather than clamps, so lowering the count reshuffles the parts
 * instead of piling every high lock onto the last one. Pure, and in seconds of
 * the forward buffer, so a reversed hit maps it like any other window.
 */
export function slicePart(startSec: number, endSec: number, count: number, slice: number): [number, number] {
  const n = Math.floor(count);
  const k = Math.floor(slice);
  if (!(n > 1) || !(k >= 1)) return [startSec, endSec];
  const part = (k - 1) % n;
  const w = (endSec - startSec) / n;
  // The last part ends exactly on the window's end, not on a sum that rounding
  // could land a hair short of it — the buffer-end fade keys on that equality.
  return [startSec + part * w, part === n - 1 ? endSec : startSec + (part + 1) * w];
}

/** `res` 0 is a true Butterworth: flat, and so a no-op at the open tone (ADR-006,
 *  effects.md REQ-a-fixed-filter-is-a-true-butterworth). Q is read in dB here. */
const RES_Q_MIN = BUTTERWORTH_Q_DB;
const RES_Q_MAX = 12;

/** A 0..1 `res` knob mapped to the slot filter's Q. */
function resQ(res: number): number {
  return RES_Q_MIN + clamp01(res) * (RES_Q_MAX - RES_Q_MIN);
}

/**
 * Hits one slot may have in flight at once (sampler.md REQ-a-slots-polyphony-is-bounded).
 *
 * A guard rail, not a voicing decision: 16 covers a full second of the densest
 * pattern the grid can express (a 1/16 lane with 4x ratchets is 16 hits a
 * second), so ordinary playing never reaches it. A player who hears this working
 * has already lost.
 */
const MAX_SLOT_VOICES = 16;

/**
 * A hit still sounding, or still scheduled, carrying the ENVELOPE it was
 * scheduled with (sampler.md REQ-a-slot-can-cut-another-slot).
 *
 * The shape is remembered rather than read back because a choke arriving
 * mid-ramp needs the gain's value at a *future* time, and `cancelAndHoldAtTime`
 * is not available everywhere this app runs. The envelope is straight lines, so
 * computing it is exact and needs nothing of the platform.
 */
interface Hit {
  src: AudioBufferSourceNode;
  g: GainNode;
  slot: number;
  /** Start, already clamped out of the past. */
  t0: number;
  atk: number;
  vel: number;
  /** 0 = no decay stage. */
  decay: number;
  /** When the source is already scheduled to stop; Infinity until one is. */
  stopAt: number;
  /** A song's hand-over fade, once one is scheduled: linear from `level` at `from`
   *  to 0 at `to` (REQ-a-song-change-fades-outgoing-one-shots). */
  fade?: { from: number; to: number; level: number };
}

/** A hit's scheduled gain at `when` — the reason {@link Hit} carries its shape. */
function gainAt(h: Hit, when: number): number {
  // The hand-over fade replaced everything after its start, so a cut that lands
  // inside it starts from the faded level, not back up at the envelope's.
  const f = h.fade;
  if (f && when >= f.from) return when >= f.to ? 0 : f.level * ((f.to - when) / (f.to - f.from));
  if (when <= h.t0) return 0;
  if (when < h.t0 + h.atk) return h.vel * ((when - h.t0) / h.atk);
  if (h.decay > 0) {
    const into = when - h.t0 - h.atk;
    return into >= h.decay ? 0 : h.vel * (1 - into / h.decay);
  }
  return h.vel;
}

/**
 * Multi-track sampler — structurally a sibling of the DrumMachine, but each
 * of the SAMPLER_SLOT_COUNT slots plays a user-loaded AudioBuffer one-shot
 * instead of a synthesized voice. Reads the sampler bank the Arrangement
 * selects each tick. Decoded buffers live here (not in PatternStore).
 *
 * Each slot carries a channel (vol/pan/tone/res, REQ-each-slot-has-a-channel) and a per-hit voice
 * window (pitch/start/end/rev/attack/decay, REQ-a-hit-plays-a-window-of-the-buffer). Every one of those defaults
 * to a no-op, and `play()` skips their branches entirely at those defaults, so a
 * slot nobody has touched sounds exactly as it did before they existed.
 */
export class SamplerMachine {
  /** The channel's volume stage — `sampler.t{i}.vol` (REQ-each-slot-has-a-channel). */
  readonly slotGains: GainNode[] = [];
  readonly buffers: (AudioBuffer | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  readonly muted: boolean[] = Array(SAMPLER_SLOT_COUNT).fill(false);

  // ---- Per-slot channel (REQ-each-slot-has-a-channel): [lane gate ->] in -> tone -> vol -> pan -> samplerBus ----
  /** The lane mixer's mute/solo, one per slot, ahead of the channel. Pattern hits
   *  enter here; a manual trigger enters `slotIn` past it, so an audition sounds on
   *  a silenced lane (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands). */
  private readonly laneGates: GainNode[] = [];
  /** Unity and inert today. It is the node REQ-a-slot-can-cut-another-slot's group choke will cut, and it
   *  sits *upstream* of the filter so a cut tail cannot ring on through resonance. */
  private readonly slotIn: GainNode[] = [];
  private readonly slotTones: BiquadFilterNode[] = [];
  private readonly slotPans: StereoPannerNode[] = [];

  // ---- Per-slot voice window (REQ-a-hit-plays-a-window-of-the-buffer), read by `play()` at trigger time ----
  private readonly pitch: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);
  private readonly startF: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);
  private readonly endF: number[] = Array(SAMPLER_SLOT_COUNT).fill(1);
  private readonly rev: boolean[] = Array(SAMPLER_SLOT_COUNT).fill(false);
  private readonly attackS: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);
  private readonly decayS: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);
  /** Equal parts a step's slice lock picks from; 1 = off (sampler-step-locks.md REQ-slices-divide-the-window). */
  private readonly slices: number[] = Array(SAMPLER_SLOT_COUNT).fill(1);
  /** Reversed copies, built on the first reversed hit and dropped by `setBuffer`.
   *  Kept when `rev` goes back off — re-reversing on a live toggle would stall the
   *  main thread mid-song (ADR-018). */
  private readonly revBuffers: (AudioBuffer | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  /** 0 = no group; slots sharing a group cut each other (REQ-a-slot-can-cut-another-slot). */
  private readonly chokeGroup: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);
  private readonly mono: boolean[] = Array(SAMPLER_SLOT_COUNT).fill(false);

  private enabled = false;
  private readonly stepListeners = new ListenerSet<[number, number]>();
  private readonly bufferListeners = new ListenerSet<[number]>();
  /** Hits still sounding (or still scheduled), so a transport stop can cut them
   *  (REQ-a-stop-cuts-in-flight-one-shots). Drums self-terminate; a user sample is any length at all. */
  private readonly inFlight = new Set<Hit>();
  /** This machine's loop length + step rate (meter.md REQ-each-machine-has-a-loop-length/REQ-each-machine-has-a-step-rate). */
  readonly lane: LaneMeter;

  constructor(
    private readonly ctx: AudioContext,
    clock: TickSubscriber,
    private readonly patterns: PatternStore,
    private readonly arrangement: Arrangement,
    perf: Performance,
    private readonly samplerBus: GainNode,
  ) {
    this.lane = new LaneMeter(clock, (s) => perf.mapStep(s), () => arrangement.loopTicks('sampler'));
    for (let i = 0; i < SAMPLER_SLOT_COUNT; i++) {
      // The per-slot channel (REQ-each-slot-has-a-channel), shaped like the drum machine's per-track one.
      // Every node is built at its no-op setting, so a slot that is never touched
      // sounds exactly as it did before the channel existed.
      const input = this.ctx.createGain();
      const tone = this.ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = toneCutoff(1);  // open
      tone.Q.value = RES_Q_MIN;              // flat
      const g = this.ctx.createGain();
      g.gain.value = 1;                      // unity — what a slot has always been
      // Force the panner's input stereo, or a mono sample arrives 3 dB quieter
      // than it did before the channel existed — precisely the silent re-voicing
      // ADR-006 exists to prevent. Up-mixing here (L = R = input, unity) is what
      // the graph did downstream anyway, so stereo material is unaffected and the
      // filter upstream still runs mono for a mono clip. The rule and its
      // measurement now live in one place (`forceStereo`, ADR-023).
      forceStereo(g);
      const pan = this.ctx.createStereoPanner();

      input.connect(tone).connect(g).connect(pan).connect(this.samplerBus);
      const gate = this.ctx.createGain();
      gate.connect(input);
      this.laneGates.push(gate);
      this.slotIn.push(input);
      this.slotTones.push(tone);
      this.slotGains.push(g);
      this.slotPans.push(pan);
    }

    clock.onTick((step, when) => this.onTick(step, when));
  }

  setEnabled(on: boolean): void { this.enabled = on; }

  /** The lane mixer's verdict: open or close every slot's lane gate. Pattern hits
   *  only — `triggerSlot` plays past it (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands). */
  setLaneAudible(on: boolean): void {
    for (const gate of this.laneGates) rampTo(gate.gain, on ? 1 : 0, this.ctx, RAMP_MEDIUM);
  }

  onStep(fn: SamplerStepListener): () => void {
    return this.stepListeners.add(fn);
  }

  /**
   * A slot's buffer was replaced or cleared. The single hook every slot-filling
   * path funnels through (Load, the record modal, ✎ re-edit, render-to-sampler,
   * project-zip import, load-undo, New) — `SampleAutosave` persists off it
   * without any caller knowing (sample-persistence.md REQ-clip-writes-are-debounced-through-one-hook).
   */
  onBufferChange(fn: (slot: number) => void): () => void {
    return this.bufferListeners.add(fn);
  }

  setSlotMute(slot: number, muted: boolean): void {
    if (this.valid(slot)) this.muted[slot] = muted;
  }

  setBuffer(slot: number, buf: AudioBuffer | null): void {
    if (!this.valid(slot)) return;
    this.buffers[slot] = buf;
    // The reversed copy belongs to the buffer it was made from (REQ-a-hit-plays-a-window-of-the-buffer). Dropping
    // it here — the one convergence point every fill path already goes through
    // (REQ-set-buffer-is-the-one-door) — is what keeps "reversed" from playing the previous slot's audio.
    this.revBuffers[slot] = null;
    this.bufferListeners.emit(slot);
  }

  // ---- Per-slot channel (REQ-each-slot-has-a-channel) — ramped, so a knob drag never zippers ----

  setSlotVol(slot: number, v: number): void {
    const g = this.slotGains[slot];
    if (g) rampTo(g.gain, v, this.ctx, RAMP_MEDIUM);
  }

  setSlotPan(slot: number, p: number): void {
    const pan = this.slotPans[slot];
    if (pan) glideTo(pan.pan, p, this.ctx, RAMP_MEDIUM);
  }

  /** Brightness: `amt` 1 = open (no-op), lower darkens the per-slot lowpass. */
  setSlotTone(slot: number, amt: number): void {
    const f = this.slotTones[slot];
    if (f) glideTo(f.frequency, toneCutoff(amt), this.ctx, RAMP_MEDIUM);
  }

  /** Bite: `amt` 0 = flat (no-op), higher peaks the same filter. */
  setSlotRes(slot: number, amt: number): void {
    const f = this.slotTones[slot];
    if (f) glideTo(f.Q, resQ(amt), this.ctx, RAMP_MEDIUM);
  }

  // ---- Per-slot voice window (REQ-a-hit-plays-a-window-of-the-buffer) — plain fields, read per hit ----

  /** Semitones. Varispeed, so a pitched hit also changes length. */
  setSlotPitch(slot: number, semitones: number): void {
    if (this.valid(slot)) this.pitch[slot] = semitones;
  }

  setSlotStart(slot: number, frac: number): void {
    if (this.valid(slot)) this.startF[slot] = frac;
  }

  setSlotEnd(slot: number, frac: number): void {
    if (this.valid(slot)) this.endF[slot] = frac;
  }

  setSlotRev(slot: number, on: boolean): void {
    if (this.valid(slot)) this.rev[slot] = on;
  }

  setSlotAttack(slot: number, seconds: number): void {
    if (this.valid(slot)) this.attackS[slot] = seconds;
  }

  /** 0 = off: the sample plays its natural length. */
  setSlotDecay(slot: number, seconds: number): void {
    if (this.valid(slot)) this.decayS[slot] = seconds;
  }

  /** How many equal parts of the window a step's slice lock picks from; 1 = off
   *  (sampler-step-locks.md REQ-slices-divide-the-window). */
  setSlotSlices(slot: number, count: number): void {
    if (this.valid(slot)) this.slices[slot] = Math.max(1, Math.round(count));
  }

  /** 0 = no group. Two slots sharing a group cut each other (REQ-a-slot-can-cut-another-slot). */
  setSlotChokeGroup(slot: number, group: number): void {
    if (this.valid(slot)) this.chokeGroup[slot] = Math.max(0, Math.round(group));
  }

  /** Mono: a slot cuts its own previous hit instead of layering (REQ-a-slot-can-cut-another-slot). */
  setSlotMono(slot: number, on: boolean): void {
    if (this.valid(slot)) this.mono[slot] = on;
  }

  /**
   * Fade one hit out and stop it, scheduled AT `when` (REQ-a-slot-can-cut-another-slot).
   *
   * Not at `currentTime`: hits are scheduled up to a look-ahead ahead, so cutting
   * at "now" would silence the old hit up to 100 ms before the new one arrives —
   * a hole exactly where a choke is supposed to be seamless.
   */
  private cutHit(h: Hit, when: number): boolean {
    const at = Math.max(when, this.ctx.currentTime);
    // Already ending sooner: re-stopping would push its end LATER, because the
    // last `stop()` call is the one that counts. Reported, so the voice cap can
    // tell a hit it actually freed from one that was already on its way out.
    if (at + CHOKE_STOP >= h.stopAt) return false;
    fadeOutAt(h.g.gain, at, gainAt(h, at));
    h.src.stop(at + CHOKE_STOP);
    h.stopAt = at + CHOKE_STOP;
    return true;
  }

  /** Whether a hit on `slot` cuts one on `other`: a shared group, else its own when mono. */
  private cuts(slot: number, other: number): boolean {
    const group = this.chokeGroup[slot] ?? 0;
    return group > 0 ? this.chokeGroup[other] === group : other === slot && this.mono[slot] === true;
  }

  /** When the first hit after `t` that cuts `slot` starts. One stopped before it
   *  could start (`stopAll`) never sounds, so it cuts nothing. */
  private nextCut(slot: number, t: number): number | undefined {
    let next: number | undefined;
    for (const h of this.inFlight) {
      if (h.t0 <= t || h.stopAt <= h.t0 || !this.cuts(h.slot, slot)) continue;
      if (next === undefined || h.t0 < next) next = h.t0;
    }
    return next;
  }

  private valid(slot: number): boolean {
    return slot >= 0 && slot < SAMPLER_SLOT_COUNT;
  }

  /** The slot's reversed copy, built on first use (REQ-a-hit-plays-a-window-of-the-buffer). */
  private reversedBuffer(slot: number, buf: AudioBuffer): AudioBuffer {
    const cached = this.revBuffers[slot];
    if (cached) return cached;
    const made = reverseBuffer(this.ctx, buf);
    this.revBuffers[slot] = made;
    return made;
  }

  /** Manual trigger (UI audition, MIDI pads), one render burst ahead so its
   *  attack is never anchored in the past (live-trigger-timing.md REQ-a-live-trigger-starts-ahead-of-the-render).
   *  It plays past the slot's lane gate, so it sounds on a muted lane
   *  (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands). */
  triggerSlot(slot: number, velocity = 0.9): void {
    this.play(slot, liveStartTime(this.ctx), velocity, undefined, true);
  }

  /** `manual`: a manual trigger, which enters the channel past the lane gate.
   *  `lock`: a pattern hit's step locks; a manual trigger has none
   *  (sampler-step-locks.md REQ-locks-belong-to-the-pattern). */
  private play(
    slot: number, when: number, velocity: number, chokeAt?: number, manual = false, lock?: StepLock,
  ): void {
    const buf = this.buffers[slot];
    const out = manual ? this.slotIn[slot] : this.laneGates[slot];
    if (!buf || !out) return;
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    const vel = clamp01(velocity);
    // `when` can be in the past (step-settings.md REQ-an-early-offset-is-capped-in-seconds); the choke shifts by the
    // same delta as the start so a short gate keeps its LENGTH instead of
    // collapsing — or resolving to 0 and dropping the hit (sampler.md REQ-a-slot-starts-from-zero).
    const t = Math.max(when, this.ctx.currentTime);
    const shift = t - when;

    // ---- The voice window (REQ-a-hit-plays-a-window-of-the-buffer) ----
    // Every branch below is skipped at the slot's defaults, so an untouched slot
    // takes the pre-v8 path: no rate write, no start offset. The one thing it now
    // always gets is the fade into its buffer's end (REQ-a-slot-ends-at-zero), the
    // last CHOKE_FADE of the clip, which is what stops a non-zero last frame clicking.
    // A step's pitch adds to the slot's; only their SUM decides whether a rate is
    // written, so a +12 step on a −12 slot takes the plain path
    // (sampler-step-locks.md REQ-a-step-pitch-adds-to-the-slot).
    const pitch = (this.pitch[slot] ?? 0) + (lock?.pitch ?? 0);
    const rate = pitch === 0 ? 1 : Math.pow(2, pitch / 12);
    if (pitch !== 0) src.playbackRate.value = rate;

    const dur = buf.duration;
    let startSec = clamp01(this.startF[slot] ?? 0) * dur;
    let endSec = clamp01(this.endF[slot] ?? 1) * dur;
    if (endSec < startSec + MIN_WINDOW) {
      endSec = Math.min(startSec + MIN_WINDOW, dur);
      startSec = Math.max(0, endSec - MIN_WINDOW);
    }
    // A slice lock narrows the clamped window to one equal part of it, BEFORE
    // `trimmed` and `toBufferEnd` are read off it: everything below — the
    // reversed mapping, the buffer-end fade, the window cut — then applies to the
    // part exactly as to a window (sampler-step-locks.md REQ-a-step-slice-picks-a-part).
    const sliced = lock !== undefined && lock.slice > 0 && (this.slices[slot] ?? 1) > 1;
    if (sliced) {
      [startSec, endSec] = slicePart(startSec, endSec, this.slices[slot] ?? 1, lock.slice);
    }
    const trimmed = startSec > 0 || endSec < dur;
    // The window is stated in FORWARD coordinates and mapped onto the reversed copy,
    // so the numbers keep meaning what the user sees on the waveform.
    const reversed = this.rev[slot] ?? false;
    src.buffer = reversed ? this.reversedBuffer(slot, buf) : buf;
    const offset = reversed ? dur - endSec : startSec;

    let atk = Math.max(this.attackS[slot] ?? 0, SAMPLER_ATTACK);
    // A slice part reaches zero at its own end (below), so an ATK longer than the
    // part is shortened to end where its fade begins — otherwise the cut would wait
    // for the attack and the part would play on into the next ones
    // (sampler-step-locks.md REQ-a-step-slice-picks-a-part).
    if (sliced) atk = Math.min(atk, Math.max(SAMPLER_ATTACK, (endSec - startSec) / rate - CHOKE_FADE));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + atk);
    src.connect(g).connect(out);
    if (offset > 0) src.start(t, offset); else src.start(t);

    // ---- One cut, at whichever reason comes first (REQ-a-hit-plays-a-window-of-the-buffer) ----
    // The window's end, the step gate's choke, and the decay's end are all known
    // here, so the shortest is picked BEFORE anything is scheduled. Deciding late
    // would mean re-writing an automation curve already in flight, which needs
    // `cancelAndHoldAtTime` — not available everywhere this app runs.
    let hard: number | undefined;
    const windowEnd = t + (endSec - startSec) / rate;
    // A window that runs to the buffer's own end has nothing past it to fade
    // through, so the fade starts CHOKE_FADE early and reaches 0 as the buffer
    // runs out (REQ-a-slot-ends-at-zero). Reversed, the buffer's end is the
    // window's START, since the copy plays backwards from it.
    const toBufferEnd = reversed ? startSec <= 0 : endSec >= dur;
    // A slice part fades out inside itself the same way: the audio past its end is
    // the next part's onset, which a fade through it would sound (and, parts played
    // in order, double) — sampler-step-locks.md REQ-a-step-slice-picks-a-part.
    if (toBufferEnd || sliced) hard = windowEnd - CHOKE_FADE;
    else if (trimmed) hard = windowEnd;
    if (chokeAt !== undefined) {
      const gate = chokeAt + shift;
      hard = hard === undefined ? gate : Math.min(hard, gate);
    }
    if (hard !== undefined) hard = Math.max(hard, t + atk);
    const decay = this.decayS[slot] ?? 0;
    const decayEnd = decay > 0 ? t + atk + decay : undefined;

    let hardStop: number | undefined;
    if (decayEnd !== undefined && (hard === undefined || decayEnd <= hard)) {
      // The decay is the tail: ramp to true zero and stop on arrival.
      g.gain.linearRampToValueAtTime(0, decayEnd);
      src.stop(decayEnd + CHOKE_STOP);
      hardStop = decayEnd + CHOKE_STOP;
    } else if (hard !== undefined) {
      if (decayEnd === undefined) {
        g.gain.setValueAtTime(vel, hard);
      } else {
        // Truncating a linear decay by ramping to its own value at the cut is exact.
        g.gain.linearRampToValueAtTime(Math.max(0, vel * (1 - (hard - t - atk) / decay)), hard);
      }
      g.gain.linearRampToValueAtTime(0, hard + CHOKE_FADE);
      src.stop(hard + CHOKE_STOP);
      hardStop = hard + CHOKE_STOP;
    }

    const hit: Hit = {
      src, g, slot, t0: t, atk, vel, decay,
      stopAt: hardStop ?? (decayEnd !== undefined ? decayEnd + CHOKE_STOP : Infinity),
    };

    // REQ-a-slot-can-cut-another-slot — resolved BEFORE this hit joins the set, so it never cuts itself.
    // Only what started by `t`: cutting a later hit would stop it before it sounds.
    for (const other of this.inFlight) {
      if (other.t0 <= t && this.cuts(slot, other.slot)) this.cutHit(other, t);
    }
    // And a hit already scheduled for later ends this one as it starts: hits go out
    // of time order.
    const next = this.nextCut(slot, t);
    if (next !== undefined) this.cutHit(hit, next);

    this.inFlight.add(hit);

    // REQ-a-slots-polyphony-is-bounded — bounded polyphony. Oldest first: a Set preserves insertion order,
    // and the oldest hit is both nearest its own end and least likely to be the
    // one a listener is following.
    let live = 0;
    for (const h of this.inFlight) if (h.slot === slot) live++;
    for (const h of this.inFlight) {
      if (live <= MAX_SLOT_VOICES) break;
      if (h.slot !== slot || h === hit || h.t0 > t) continue;
      // Only a hit this call actually cut has been freed. A cut hit lingers in
      // the set for its fade, so counting those too would stop the sweep early
      // and let the slot drift back over the cap.
      if (this.cutHit(h, t)) live--;
    }

    src.onended = () => { this.inFlight.delete(hit); src.disconnect(); g.disconnect(); };
  }

  /**
   * Cut every hit still sounding, with the same short fade the gate choke uses so
   * the cut never clicks (REQ-a-stop-cuts-in-flight-one-shots). The fade is on the per-hit gain, upstream of
   * `samplerBus`, so the FX tails ring out untouched — Stop silences the source,
   * not the room. A hit still scheduled inside the look-ahead simply never plays.
   *
   * Public because *when* to cut is the Engine's call, not the machine's: a stop
   * that ends a capture is deliberately rendering the tail and must not chop the
   * last bar's one-shots out of it.
   */
  stopAll(): void {
    // One render burst ahead, not bare currentTime: a 5 ms fade anchored in the
    // past renders as a hard cut (live-trigger-timing.md REQ-a-cut-made-now-starts-ahead-of-the-render).
    const now = liveStartTime(this.ctx);
    // The same cut a choke makes — `cutHit` computes the fade's anchor with
    // `gainAt` rather than reading a live `gain.value` (which Gecko does not
    // keep current under automation) and refuses to re-stop a hit already
    // ending sooner, which would push its end LATER
    // (REQ-a-stop-cuts-in-flight-one-shots). Copied here, both were wrong.
    // Iterated over a snapshot: `onended` empties the set as sources stop.
    for (const h of [...this.inFlight]) this.cutHit(h, now);
  }

  /**
   * The song hand-over (REQ-a-song-change-fades-outgoing-one-shots): every hit that
   * would outlast `seconds` fades linearly to 0 by then and stops. Like `stopAll`
   * the fade is on the per-hit gain, so the FX tails ring on. A hit ending sooner
   * is left alone — fading it would cancel its own click-free end — and a hit the
   * look-ahead has not started yet fades from the end of its attack, so it still
   * sounds: it belongs to the bar the outgoing song was playing.
   */
  fadeOutAll(seconds: number): void {
    const now = liveStartTime(this.ctx);
    const to = now + (Number.isFinite(seconds) ? Math.max(0, seconds) : 0);
    for (const h of [...this.inFlight]) {
      if (h.stopAt <= to + CHOKE_STOP) continue;
      const from = h.t0 > now ? h.t0 + h.atk : now;
      if (from + CHOKE_FADE >= to) {
        // No room for a fade of its own (a zero-length bar, an attack past it): cut.
        this.cutHit(h, from);
        continue;
      }
      const level = gainAt(h, from);
      fadeOutAt(h.g.gain, from, level, to - from);
      h.src.stop(to + CHOKE_STOP);
      h.stopAt = to + CHOKE_STOP;
      h.fade = { from, to, level };
    }
  }

  private onTick(step: number, when: number): void {
    if (!this.enabled) return;
    this.lane.forEachHit(step, when, (idx, at, cellDur) => {
      this.stepListeners.emit(idx, at);

      // Arrangement rest bar: keep the playhead moving but trigger nothing.
      if (this.arrangement.samplerResting) return;

      // Sampler plays through drum fills (no fill behaviour of its own).
      const bank = this.patterns.samplerBank(this.arrangement.samplerPlayBank);
      forEachActiveHit(bank, idx, at, cellDur, this.muted, (s, h, cell) => {
        // Every sub-hit of a ratchet carries its step's locks. `?? 0` because
        // restore() fills them, but a cell is plain data and may predate them.
        this.play(s, h.t, cell.velocity, chokeAt(cell, h), false,
          { pitch: cell.pitch ?? 0, slice: cell.slice ?? 0 });
      });
    });
  }
}
