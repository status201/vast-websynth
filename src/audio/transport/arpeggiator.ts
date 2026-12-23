import type { ParamBus, NoteSource } from '../../state/params';
import type { SynthOutput } from './note-output';
import type { TickSubscriber } from './tick-source';
import { ScaleQuantizer } from './scale-quantizer';
import { LaneMeter } from './lane-meter';
import { MIDI_NOTE_MAX } from '../../state/limits';
import { LANE_RATES } from '../../state/meter';
import { ARP_RATE_LABELS } from '../../state/params';

/**
 * `arp.rate` index → the `LANE_RATES` row with the same label, so an arp at 1/8
 * runs on exactly the grid a 1/8 lane does (arpeggiator.md
 * REQ-the-arp-runs-on-a-lanes-grid). Resolved once; a label with no lane row
 * falls back to 1/16.
 */
const ARP_LANE_RATE: readonly number[] = ARP_RATE_LABELS.map((label) => {
  const i = LANE_RATES.findIndex((r) => r.label === label);
  return i >= 0 ? i : LANE_RATES.findIndex((r) => r.label === '1/16');
});

/**
 * Held-note arpeggiator. While enabled, presses on the keyboard/MIDI are
 * suppressed at the Engine level; the arp owns the playback schedule and
 * generates timed note events on each clock tick.
 */
export class Arpeggiator {
  private enabled = false;
  private pattern = 0;
  /**
   * Where the arp's hits fall: the same onsets, swing and cell length a lane at
   * this rate gets (meter.md REQ-coarser-skips-ticks-finer-fans-out,
   * REQ-swing-is-computed-on-the-lanes-grid). No stutter fold and no chain: the
   * arp follows held keys, not a pattern, so only its onsets are read.
   */
  private readonly lane: LaneMeter;
  private octaves = 1;
  private gate = 0.5;
  /**
   * The held keys, in press order. Tracked whether the arp is on or off, and
   * played only while it is on, so switching it mid-hold hands the chord over
   * rather than dropping it (arpeggiator.md REQ-a-held-chord-changes-hands).
   */
  private heldOrder: number[] = [];
  /** Who holds each note: it leaves the pool when the last of them lets go
   *  (REQ-held-notes-keep-press-order, voicing.md REQ-a-note-sounds-while-any-source-holds-it). */
  private readonly heldBy = new Map<number, Set<NoteSource>>();
  /** Each held key's latest press velocity, for the passthrough to sound it with
   *  when the arp goes off mid-hold. The arp's own notes keep their fixed level. */
  private readonly heldVelocity = new Map<number, number>();
  private direction = 1; // for up-down
  private cursor = 0;

  /** True while the transport is running because the arp auto-started it. */
  private startedTransport = false;
  /** A note batch is open, so an empty pool may be about to fill again. */
  private inBatch = false;

  passthroughSuppressed = false;

  constructor(
    private readonly output: SynthOutput,
    bus: ParamBus,
    private readonly clock: TickSubscriber,
    private readonly scale: ScaleQuantizer = new ScaleQuantizer(),
  ) {
    this.lane = new LaneMeter(clock);
    this.setRate(2); // 1/16, the param's default
    bus.onNote((on, note, velocity, source) => {
      // Tracked on or off (REQ-a-held-chord-changes-hands); only the transport
      // ownership below is the engaged arp's business.
      if (on) {
        const holders = this.heldBy.get(note);
        if (holders) {
          holders.add(source);
        } else {
          this.heldOrder.push(note);
          this.heldBy.set(note, new Set([source]));
        }
        this.heldVelocity.set(note, velocity);
        // Holding a key with the arp engaged starts the transport itself, so
        // you hear the arpeggio without separately pressing Play.
        if (this.enabled) this.maybeStartTransport();
      } else {
        const holders = this.heldBy.get(note);
        if (holders) {
          holders.delete(source);
          if (holders.size > 0) return; // another source still holds it
          this.heldBy.delete(note);
          this.heldVelocity.delete(note);
          const idx = this.heldOrder.indexOf(note);
          if (idx >= 0) this.heldOrder.splice(idx, 1);
        }
        if (this.heldOrder.length === 0) {
          this.rewind();
          if (this.enabled && !this.inBatch) this.maybeStopTransport();
        }
      }
    });
    // A latched chord is replaced inside one batch: the pool empties and fills
    // again, and the transport the arp started runs on
    // (note-latch.md REQ-a-new-chord-replaces-the-latched-one).
    bus.onNoteBatch((open) => {
      this.inBatch = open;
      if (!open && this.enabled && this.heldOrder.length === 0) this.maybeStopTransport();
    });

    clock.onTick((step, when) => this.onTick(step, when));
    // If the transport stops by any other means (Play toggle, panic, export),
    // the arp no longer owns it — so a later key release won't stop it again.
    clock.onStop(() => { this.startedTransport = false; });
  }

  /** Start the transport when the arp gains its first held note. */
  private maybeStartTransport(): void {
    if (this.clock.playing) return; // already running → don't take ownership
    this.startedTransport = true;
    this.clock.start();
  }

  /** Stop the transport on key-release — but only if the arp started it. */
  private maybeStopTransport(): void {
    if (!this.startedTransport) return;
    this.startedTransport = false;
    this.clock.stop();
  }

  /**
   * Engage or release the note stream. The held keys stay tracked either way:
   * handing them to or from the passthrough is `Engine.setArpEnabled`'s job,
   * the one place that owns both paths (REQ-a-held-chord-changes-hands).
   */
  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    // While arp is on, the engine ignores direct key presses;
    // arp will drive playback itself.
    this.passthroughSuppressed = on;
    this.rewind();
    if (on) {
      // Keys already held start it as a fresh press would (REQ-a-held-key-starts-the-transport).
      if (this.heldOrder.length > 0) this.maybeStartTransport();
    } else {
      this.maybeStopTransport(); // relinquish a transport the arp auto-started
    }
  }

  /** The held keys in press order, with their holders and press velocity
   *  (REQ-a-held-chord-changes-hands). Copies: the caller may keep them. */
  heldKeys(): { note: number; velocity: number; holders: NoteSource[] }[] {
    return this.heldOrder.map((note) => ({
      note,
      velocity: this.heldVelocity.get(note) ?? 0.8,
      holders: [...(this.heldBy.get(note) ?? [])],
    }));
  }

  /** Panic: forget every held key, so one whose note-off was lost cannot come
   *  back at the next switch (REQ-a-held-chord-changes-hands). */
  forgetHeld(): void {
    this.heldOrder = [];
    this.heldBy.clear();
    this.heldVelocity.clear();
    this.rewind();
  }

  /** The next note starts its pattern afresh (REQ-held-notes-keep-press-order). */
  private rewind(): void {
    this.cursor = 0;
    this.direction = 1;
  }

  setPattern(p: number): void { this.pattern = Math.round(p); }
  setRate(r: number): void {
    const i = Number.isFinite(r) ? Math.round(r) : 2;
    this.lane.setRate(ARP_LANE_RATE[i] ?? ARP_LANE_RATE[2]!);
  }
  /** The bar in ticks — pushed like every LaneMeter's (meter.md), so the arp's
   *  grid is never a stale meter's, though only its onsets are read. */
  setBarTicks(ticks: number): void { this.lane.setBarTicks(ticks); }

  setOctaves(o: number): void { this.octaves = Math.max(1, Math.min(4, Math.round(o))); }
  setGate(g: number): void { this.gate = Math.max(0.05, Math.min(1, g)); }

  private onTick(step: number, when: number): void {
    if (!this.enabled || this.heldOrder.length === 0) return;
    // The lane's grid decides every onset: none on a tick a coarser rate skips,
    // two inside one tick at 1/32 (REQ-a-sub-16th-rate-schedules-its-own-hits),
    // and swing applied on the arp's own grid, so a 1/8 arp swings its off-beat
    // eighths instead of sitting dead straight under swung hats
    // (REQ-the-arp-runs-on-a-lanes-grid). The gate is a fraction of the cell, as
    // every machine's is.
    this.lane.forEachHit(step, when, (_cell, at, cellDur) => this.fire(at, cellDur));
  }

  /** Pick this step's note and schedule it for `when`, holding it for `stepDur`
   *  × gate. Advances the pattern cursor — one call is one arpeggiated note. */
  private fire(when: number, stepDur: number): void {
    // Build the full note pool (held notes × octave range), ordered low to high.
    // Chord memory widens the pool BEFORE stacking, and the key is applied AFTER it,
    // so the octave copies land in scale too (arpeggiator.md REQ-arp-pool-is-expanded-then-quantized). Expanding here
    // as well as in the engine's passthrough is required, not duplicated by accident:
    // REQ-arp-takes-over-the-note-stream means an engaged arp takes the note stream away from the engine entirely.
    const held = this.expand(this.heldOrder);
    const pool = this.stack([...held].sort((a, b) => a - b));
    if (pool.length === 0) return;

    let note: number;
    switch (this.pattern) {
      case 0: // up
        note = pool[this.cursor % pool.length]!;
        this.cursor++;
        break;
      case 1: // down
        note = pool[(pool.length - 1 - (this.cursor % pool.length))]!;
        this.cursor++;
        break;
      case 2: // up-down
        if (pool.length === 1) {
          note = pool[0]!;
        } else {
          // Re-clamp against the pool we are ABOUT to read. Every other pattern
          // wraps with `% pool.length`; this one indexes directly because the
          // bounce needs a real position — so a pool that shrank since the last
          // note (a key released) would otherwise read past the end, and
          // `pool[i]!` hands `undefined` to an AudioParam, which throws
          // (REQ-the-cursor-is-bounded-by-the-live-pool).
          if (this.cursor > pool.length - 1) { this.cursor = pool.length - 1; this.direction = -1; }
          if (this.cursor < 0) { this.cursor = 0; this.direction = 1; }
          note = pool[this.cursor]!;
          this.cursor += this.direction;
          if (this.cursor >= pool.length - 1) { this.cursor = pool.length - 1; this.direction = -1; }
          else if (this.cursor <= 0) { this.cursor = 0; this.direction = 1; }
        }
        break;
      case 3: // random
        note = pool[Math.floor(Math.random() * pool.length)]!;
        break;
      case 4: // as-played
        {
          const ordered = this.stack(held);
          note = ordered[this.cursor % ordered.length]!;
          this.cursor++;
        }
        break;
      default:
        note = pool[0]!;
    }

    // Released once, here, with its note-on (REQ-each-arp-note-is-released-once):
    // the pool binds the release to this note's voices now. Releasing the
    // previous pitch again before the next note would cut whatever holds it then.
    const gateLen = stepDur * this.gate;
    this.output.playNote(note, 0.85, when);
    this.output.releaseNote(note, when + gateLen);
  }

  /**
   * `notes` stacked over the octave range and quantized to the key, in that order
   * (REQ-arp-pool-is-expanded-then-quantized). A copy above MIDI 127 is dropped,
   * not clamped — clamping would stack repeated 127s into the pattern
   * (REQ-the-pool-stays-in-midi-range). Only if that leaves nothing does a held
   * note that quantized past the top still sound, at 127.
   */
  private stack(notes: readonly number[]): number[] {
    const out: number[] = [];
    for (let o = 0; o < this.octaves; o++) {
      for (const n of notes) {
        const q = this.scale.get(n + o * 12);
        if (q <= MIDI_NOTE_MAX) out.push(q);
      }
    }
    if (out.length === 0 && notes.length > 0) out.push(MIDI_NOTE_MAX);
    return out;
  }

  /**
   * Held notes widened through chord memory, preserving press order so `as-played`
   * still means what it says (chord-tools.md REQ-chord-memory-reaches-the-arp).
   *
   * Returns the source array itself when chord memory is inert, so the default path
   * allocates nothing beyond what `fire` already copies.
   */
  private expand(notes: readonly number[]): readonly number[] {
    if (!this.scale.chordActive) return notes;
    const out: number[] = [];
    for (const n of notes) for (const c of this.scale.chord(n)) out.push(c);
    return out;
  }
}
