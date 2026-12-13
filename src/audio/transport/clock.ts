import type { TickSubscriber, TickListener } from './tick-source';
import { type TickTimer, defaultTickTimer } from './tick-timer';
import { MAX_STEP } from '../../state/limits';
import { MAX_EARLY_S } from './step-hits';
import { clamp } from '../../utils/math';
import { MAX_TICKS_PER_CELL } from '../../state/meter';

/**
 * Look-ahead transport clock. Subscribers receive a callback with the
 * (stepIndex, audioContextTime) pair for each upcoming 16th-note tick,
 * scheduled ~100 ms ahead so events can be set on AudioParams with
 * sample-accurate timing.
 *
 * Design follows the classic "two clocks" pattern (Chris Wilson, 2013): a
 * timer wakes us up every 25 ms to enqueue work; the actual triggering uses
 * absolute AudioContext time via setValueAtTime etc. The wakeup timer runs in
 * a Worker (see tick-timer.ts) so it survives main-thread jank and
 * background-tab timer throttling; scheduling itself stays on this thread.
 */
export type { TickListener };

/**
 * Redirects the step the drain loop emits next (transport.md REQ-a-step-router-can-redirect-the-next-step). Given the
 * step about to be emitted, return it unchanged — or another step, which the
 * clock then treats as a **jump**. The clock knows nothing about bars or loops;
 * the loop driver (transport-loop.md) supplies the policy.
 */
export type StepRouter = (next: number) => number;

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_S = 0.1;

/**
 * How long after `start()` its first step sounds, unless the caller names a time
 * (transport.md REQ-a-start-can-name-its-first-step-time). Also the re-origin a
 * dropout recovers to. (A sync master times its join with its own `JOIN_LEAD_MS`.)
 */
const START_LEAD_S = 0.05;

/**
 * How far the step grid may fall behind `currentTime` before a wakeup counts as
 * a **dropout** rather than jitter (transport.md REQ-the-transport-catch-up-is-bounded). The look-ahead horizon
 * absorbs ordinary lateness; 0.25 s is well past it — two 16ths at 120 BPM — so
 * anything beyond means the wakeup source itself stalled.
 */
const DROPOUT_S = 0.25;

/**
 * The re-origin lead after a dropout (transport.md REQ-the-transport-catch-up-is-bounded,
 * v11). Longer than `START_LEAD_S` on purpose: the first step after recovery may
 * carry an early micro-nudge of up to `MAX_EARLY_S`, and with only 50 ms of lead
 * it clamped to on-time. 40 ms past the cap leaves the same margin for timer
 * jitter the cap itself leaves.
 */
export const DROPOUT_LEAD_S = MAX_EARLY_S + 0.04;

/**
 * Hard cap on ticks emitted per wakeup. The drain condition re-reads
 * `ctx.currentTime`, so listeners slow enough to outrun the grid could keep the
 * loop going indefinitely. After the dropout guard the widest legitimate drain
 * is ~13 steps (400 BPM against the weak tier's 0.2 s horizon), so this is a
 * backstop normal operation never reaches.
 */
const MAX_STEPS_PER_WAKEUP = 16;

export interface ClockOptions {
  /** Wakeup source; defaults to a Worker timer (main-thread fallback). */
  timer?: TickTimer;
  /** Look-ahead horizon in seconds; perf tier may widen the default. */
  scheduleAheadS?: number;
}

export class Clock implements TickSubscriber {
  private _bpm = 120;
  /** The swing setting, -1..1. */
  private swing = 0;
  /** The swing the tick being handed out carries: the setting, eased in where a live
   *  move into negative swing outran the lead (REQ-negative-swing-widens-the-look-ahead). */
  private tickSwing = 0;
  private _playing = false;
  private nextStepTime = 0;
  private _step = 0;
  /** Where the last seek put the playhead — Stop → Play returns here. */
  private _cue = 0;
  /** A one-shot resume point set by `pause()`, used by the next start and
   *  cleared by anything that sets a position (transport.md REQ-pause-resumes-where-it-stopped). */
  private _resume: number | null = null;
  /** Consulted after each emitted step while a loop is engaged (REQ-a-step-router-can-redirect-the-next-step). */
  private router: StepRouter | null = null;
  /** A jump held for the grid step nearest `at` (REQ-a-jump-can-be-scheduled). */
  private pendingJump: { step: number; at: number } | null = null;
  /** Steps left to emit before the clock halts in place of the next one
   *  (REQ-a-step-limit-halts-before-the-step); null = unlimited. Cleared by every stop. */
  private stepLimit: { remaining: number; onLimit: () => void } | null = null;
  /** The router that threw this run, reported once (see `route`). */
  private routerFaulted = false;
  /** Seek listeners already reported as throwing (see `fanOut`). */
  private readonly faultedSeekListeners = new Set<() => void>();
  /** Start listeners already reported as throwing (see `fanOut`). */
  private readonly faultedStartListeners = new Set<() => void>();
  /** Stop listeners already reported as throwing (see `fanOut`). */
  private readonly faultedStopListeners = new Set<() => void>();
  private readonly timer: TickTimer;
  private readonly scheduleAheadS: number;
  private readonly listeners = new Set<TickListener>();
  /** Listeners already reported as throwing this run (see reportListenerError). */
  private readonly faultedListeners = new Set<TickListener>();
  /** Stalled-wakeup recoveries this session (REQ-the-transport-catch-up-is-bounded); read by the Debug panel. */
  private _dropouts = 0;
  private readonly startListeners = new Set<() => void>();
  private readonly stopListeners = new Set<() => void>();
  private readonly seekListeners = new Set<() => void>();

  constructor(private readonly ctx: AudioContext, opts?: ClockOptions) {
    this.timer = opts?.timer ?? defaultTickTimer();
    this.scheduleAheadS = opts?.scheduleAheadS ?? SCHEDULE_AHEAD_S;
  }

  get playing(): boolean { return this._playing; }
  get step(): number { return this._step; }
  /** Where a plain `start()` begins. 0 until the first `seek` (transport.md
   *  REQ-the-cue-is-where-start-begins), so a transport nobody has moved behaves exactly as it always did.
   *  While paused it is the resume point (REQ-pause-resumes-where-it-stopped) — so every surface that shows
   *  "where Play begins" shows the pause without knowing pauses exist. */
  get cue(): number { return this._resume ?? this._cue; }
  /** A `pause()` is waiting to be resumed (REQ-pause-resumes-where-it-stopped). */
  get paused(): boolean { return this._resume !== null; }
  /** The tempo the transport is actually running at. Worth reading directly:
   *  a slaved clock is driven by `setBpm` from incoming MIDI pulses and never
   *  touches the bus, so `transport.bpm` can legitimately disagree with this
   *  (midi-clock-sync.md) — which is exactly what the Debug panel shows. */
  get bpm(): number { return this._bpm; }
  /** How often the wakeup source stalled badly enough to drop a horizon
   *  (transport.md REQ-the-transport-catch-up-is-bounded). Monotonic for the session — the Debug panel is the
   *  only way to see this on the phone where it happens (audio-lifecycle.md). */
  get dropouts(): number { return this._dropouts; }
  /** Grid (unswung) audio time of the next step to be emitted — when a jump
   *  announced now would sound (REQ-a-jump-can-be-scheduled). */
  get nextStepAt(): number { return this.nextStepTime; }

  /** Non-finite is refused before the clamp: `Math.max(20, Math.min(400, NaN))`
   *  is `NaN`, which would make `sixteenth` NaN and stall the scheduler. The
   *  reachable source is a peer — the WiFi sync wire carries `{t:'tempo', bpm}`
   *  (transport.md REQ-bpm-and-swing-are-live-settable, untrusted-input.md REQ-deserialized-state-is-validated-never-cast). */
  setBpm(b: number): void {
    if (!Number.isFinite(b)) return;
    this._bpm = Math.max(20, Math.min(400, b));
  }

  /** Shuffle amount, -1 (early) .. 0 (straight) .. 1 (late). Moves the off-beat
   *  16ths only (transport.md REQ-swing-is-bipolar). */
  setSwing(s: number): void {
    if (!Number.isFinite(s)) return;
    this.swing = this.tickSwing = clamp(s, -1, 1);
  }

  /**
   * The offset this tick carries, in seconds — 0 on an even step, up to half a
   * 16th either way on an odd one, negative being early (transport.md REQ-swing-offset-is-public).
   *
   * Public because a lane running coarser than a 16th needs to *undo* it: at
   * 2 ticks per cell a lane only ever fires on even steps, which are never
   * delayed, so it would play dead straight under swung hats. Such a lane
   * subtracts this and adds the offset its own grid implies (meter.md REQ-swing-is-computed-on-the-lanes-grid).
   * The drain loop calls the same method, so swing has one definition, not two.
   */
  swingOffset(step: number): number {
    return (step & 1) === 1 ? this.tickSwing * 0.5 * this.sixteenthDuration() : 0;
  }

  /**
   * How far before its grid time a tick may have to be handed out, in seconds: the
   * earliest cell any lane can derive from it under a negative swing, half a cell
   * of the slowest rate (transport.md REQ-negative-swing-widens-the-look-ahead).
   * Exactly 0 at zero or positive swing, so the drain and the leads are untouched there.
   * Public because a capture that ends on a step limit waits this much longer for the
   * steps already handed out to sound (audio-export.md REQ-the-capture-keeps-a-tail).
   */
  swingReach(): number {
    return Math.max(0, -this.swing) * this.swingCell();
  }

  /** Half the slowest lane's cell, in seconds: the reach of a swing of -1. */
  private swingCell(): number {
    return 0.5 * this.sixteenthDuration() * MAX_TICKS_PER_CELL;
  }

  /**
   * A transport position, made safe to store. Non-finite is refused before the
   * clamp — `Math.max(0, Math.min(MAX_STEP, NaN))` is `NaN`, and a NaN step
   * makes every machine's modulo NaN (untrusted-input.md REQ-no-subscriber-can-wedge-the-clock). This replaced
   * the old `& 0xffff` mask, which bounded the counter but folded it, jumping
   * lane phase for any bar length that does not divide 65536 (transport.md
   * REQ-the-step-counter-is-bounded-at-ingress).
   */
  private static clampStep(step: number): number {
    if (!Number.isFinite(step)) return 0;
    return Math.max(0, Math.min(MAX_STEP, Math.floor(step)));
  }

  /**
   * Start the transport. `fromStep` seeds the step counter *before* start
   * listeners fire, so a subscriber (the Arrangement) can read `clock.step` in
   * `onStart` and seek to the implied bar — used by clock-sync's Song-Position
   * join (midi-clock-sync REQ-song-position-pointer-jumps-the-slave).
   *
   * The default is the **cue** (transport.md REQ-the-cue-is-where-start-begins), i.e. wherever the user last
   * moved the playhead — 0 until they do, so `start()` on an untouched transport
   * is unchanged. Callers that genuinely require step 0 (the recorders, which
   * bound their captures by absolute step number) must pass `0` explicitly.
   *
   * `firstStepAt` puts the first step at that audio time instead of
   * `START_LEAD_S` from now (REQ-a-start-can-name-its-first-step-time) — never
   * earlier than now. A sync slave passes its master's first pulse.
   */
  start(fromStep = this.cue, firstStepAt?: number): void {
    if (this._playing) return;
    this._playing = true;
    this._resume = null; // a pause resumes once (REQ-pause-resumes-where-it-stopped)
    this.pendingJump = null;
    this.faultedListeners.clear(); // a new run reports its faults afresh
    this.faultedSeekListeners.clear();
    this.faultedStartListeners.clear();
    this.faultedStopListeners.clear();
    this.routerFaulted = false;
    const now = this.ctx.currentTime;
    this.nextStepTime = firstStepAt !== undefined && Number.isFinite(firstStepAt)
      ? Math.max(now, firstStepAt)
      : now + START_LEAD_S + this.swingReach();
    this._step = Clock.clampStep(fromStep);
    // Isolated, and the two lines below run either way (REQ-a-subscriber-may-not-wedge-the-transport).
    // A throw used to escape here with `_playing` already true — so the timer
    // was never armed and `start()` early-returned forever after.
    this.fanOut(this.startListeners, this.faultedStartListeners, 'start');
    this.tick(); // schedule the first horizon synchronously
    this.timer.start(this.tick, LOOKAHEAD_MS);
  }

  /**
   * Move the playhead (transport.md REQ-seek-moves-a-running-clock). Deliberately does **not** touch
   * `nextStepTime`: the tempo grid is preserved, so a jump mid-play stays in
   * time — it changes *which* step is next, never *when* it sounds. (That is the
   * whole difference from `start()`, which re-origins the grid, and from
   * `nudge()`, which shifts the grid without changing the step.)
   *
   * Valid playing or stopped; while stopped it simply cues the next `start()`.
   * Listeners fire synchronously so the Arrangement — which subscribes first —
   * has settled the play banks before any machine reacts.
   */
  seek(step: number): void {
    this._cue = this._step = Clock.clampStep(step);
    this._resume = null; // the user chose a position; it outranks a pause
    this.pendingJump = null; // a chosen position outranks a scheduled one
    // The same loop `route()` guards, reached by a user scrub instead of a wrap
    // (REQ-a-subscriber-may-not-wedge-the-transport).
    this.fanOut(this.seekListeners, this.faultedSeekListeners, 'seek');
  }

  /**
   * Stop, and cue the next `start()` at the step this run would have emitted
   * next (transport.md REQ-pause-resumes-where-it-stopped). `_step`, not the audible step: everything before
   * it was already handed to the machines at absolute times and sounds after the
   * pause, exactly as after a stop — so resuming here repeats nothing and skips
   * nothing. Stop listeners fire with `cue` already reading the resume point.
   */
  pause(): void {
    if (!this._playing) return;
    this._resume = this._step;
    this.halt();
  }

  /**
   * Stop, and forget any pause — Stop always means "back to the cue", even from
   * an already-paused transport (Esc / Panic after Pause).
   */
  stop(): void {
    this._resume = null;
    this.halt();
  }

  /**
   * Jump to `step` at audio time `at`, on the unchanged grid (REQ-a-jump-can-be-scheduled) —
   * a jump in the router's sense: the counter moves, the grid and the cue do
   * not, and `onSeek` fires. It lands on the grid step nearest `at`: held until
   * the drain reaches it, or — if the look-ahead already emitted that step and
   * perhaps more — applied now, advanced by the `k` steps already out, so the
   * next emitted step is where the new position has got to. Stopped, it is a
   * plain `seek`.
   */
  seekAt(step: number, at: number): void {
    if (!this._playing || !Number.isFinite(at)) { this.seek(step); return; }
    this.pendingJump = { step, at };
    this.applyDueJump();
  }

  /** Apply the held jump once the next step to emit is the one nearest its time. */
  private applyDueJump(): void {
    const p = this.pendingJump;
    const sixteenth = this.sixteenthDuration();
    if (!p || this.nextStepTime < p.at - sixteenth / 2) return;
    this.pendingJump = null;
    // Steps already emitted at or after `at` carried their old numbers; count
    // past them so the next one is in the new position's place.
    const k = Math.max(0, Math.round((this.nextStepTime - p.at) / sixteenth));
    this._step = Clock.clampStep(p.step + k);
    this.fanOut(this.seekListeners, this.faultedSeekListeners, 'seek');
  }

  private halt(): void {
    if (!this._playing) return;
    this._playing = false;
    this.pendingJump = null;
    this.stepLimit = null;
    this.timer.stop();
    // Registration order matters here — the sequencer's note release and the
    // motion machine's baseline restore are downstream of earlier subscribers,
    // so a throw used to strand them (REQ-a-subscriber-may-not-wedge-the-transport).
    this.fanOut(this.stopListeners, this.faultedStopListeners, 'stop');
  }

  /**
   * Install (or with `null`, remove) the step router (transport.md REQ-a-step-router-can-redirect-the-next-step).
   * Only the loop driver sets one, and only while a loop is engaged, so an
   * unlooped transport pays a single null check per tick.
   */
  setStepRouter(router: StepRouter | null): void {
    this.router = router;
    this.routerFaulted = false;
  }

  toggle(): void {
    if (this._playing) this.stop();
    else this.start();
  }

  /**
   * Emit exactly `n` more steps, then call `onLimit` and halt **instead of
   * emitting the next one** (transport.md REQ-a-step-limit-halts-before-the-step).
   * A listener that stops the clock from its own tick is too late: the lanes
   * registered before it have already scheduled that step. Counts emissions,
   * not step numbers, so a loop or a jump cannot make it unreachable. Any stop
   * clears it.
   */
  limitSteps(n: number, onLimit: () => void): void {
    this.stepLimit = { remaining: Math.max(0, Math.floor(n)), onLimit };
  }

  /** Subscribe to tick events. Returns an unsubscribe function. */
  onTick(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Fired when the transport (re)starts, before the first tick. */
  onStart(listener: () => void): () => void {
    this.startListeners.add(listener);
    return () => { this.startListeners.delete(listener); };
  }

  /** Fired when the transport stops (including via Engine.panic()). */
  onStop(listener: () => void): () => void {
    this.stopListeners.add(listener);
    return () => { this.stopListeners.delete(listener); };
  }

  /** Fired synchronously from `seek()`, before the next tick drains. */
  onSeek(listener: () => void): () => void {
    this.seekListeners.add(listener);
    return () => { this.seekListeners.delete(listener); };
  }

  private tick = (): void => {
    // A wakeup may land after stop() (worker message in flight) — emit nothing.
    if (!this._playing) return;
    // The wakeup source stalled (a phone freezing a hidden page's renderer when
    // the screen turns off is the reachable case). The grid is minutes behind, and
    // draining it would emit every missed 16th at once — all with a `when` in the
    // past, so downstream they clamp to now and sound simultaneously: a burst of
    // hundreds of notes with the step counter racing through the song. Drop the
    // gap instead: re-origin the grid exactly as start() does and emit NOTHING
    // this wakeup. While the stall lasts every wakeup lands here, so a frozen
    // renderer is silent; the first healthy one resumes from the step we are on.
    // See transport.md REQ-the-transport-catch-up-is-bounded / audio-lifecycle.md.
    if (this.nextStepTime < this.ctx.currentTime - DROPOUT_S) {
      this._dropouts++;
      this.nextStepTime = this.ctx.currentTime + DROPOUT_LEAD_S + this.swingReach();
      return;
    }
    let emitted = 0;
    // A negative swing pulls cells ahead of their tick's grid time, so the step is
    // handed out that much sooner (REQ-negative-swing-widens-the-look-ahead); 0 otherwise.
    while (this._playing && this.nextStepTime - this.swingReach() < this.ctx.currentTime + this.scheduleAheadS) {
      // The condition above re-reads currentTime, which advances while we work —
      // slow enough listeners would keep this loop running. End the wakeup; the
      // next one re-evaluates the backlog (and drops it, above, if it grew).
      if (emitted++ >= MAX_STEPS_PER_WAKEUP) break;
      // The step limit is checked BEFORE the fan-out, so the step it ends on
      // reaches no listener (REQ-a-step-limit-halts-before-the-step).
      if (this.stepLimit) {
        if (this.stepLimit.remaining <= 0) {
          const { onLimit } = this.stepLimit;
          this.stepLimit = null;
          this.fanOut([onLimit], this.faultedStopListeners, 'step-limit');
          this.halt();
          break;
        }
        this.stepLimit.remaining--;
      }
      const sixteenth = 60 / this._bpm / 4;
      // Move the off-beat 16ths, later or earlier. Offset only the emitted time,
      // never the accumulated grid — so swing can't drift, and (max 0.5 * sixteenth
      // either way) an off-beat never crosses the on-beat beside it.
      // The swing this tick may carry: the setting, unless it is so far negative that
      // the earliest cell a lane derives from the tick would already be due. A live
      // move into negative swing finds the next ticks with only the old lead; they
      // take what fits and the rest arrives as the drain widens. `min(0, …)` leaves
      // zero and positive swing exactly as set (REQ-negative-swing-widens-the-look-ahead).
      this.tickSwing = Math.max(this.swing, Math.min(0, (this.ctx.currentTime - this.nextStepTime) / this.swingCell()));
      const off = this.swingOffset(this._step);
      // Each listener is isolated, and the two lines below run either way
      // (transport.md REQ-a-subscriber-may-not-wedge-the-transport). A throw used to escape this loop *before* them,
      // leaving _playing true and nextStepTime unmoved — so the timer re-entered
      // the same step every 25 ms forever and every later-registered lane went
      // silent, unrecoverable without a reload. See ADR-015.
      for (const l of this.listeners) {
        try {
          l(this._step, this.nextStepTime + off);
        } catch (e) {
          this.reportListenerError(l, e);
        }
      }
      this.nextStepTime += sixteenth;
      // Monotonic and UNWRAPPED (transport.md REQ-the-step-counter-is-bounded-at-ingress): subscribers do their own
      // modulo, and a wrap that is not a multiple of every lane length would jump
      // their phase. Bounded at ingress (start/seek) instead.
      this._step++;
      if (this.router) this.route();
      // After the router, so a scheduled jump (REQ-a-jump-can-be-scheduled) outranks a loop wrap
      // landing on the same step. One null check while nothing is held.
      if (this.pendingJump) this.applyDueJump();
    }
  };

  /**
   * Ask the router where the step just advanced to should really be
   * (transport.md REQ-a-step-router-can-redirect-the-next-step). A different answer is a **jump**: the counter moves
   * there on the unchanged grid — so the routed step is the very next tick, with
   * no look-ahead leftover — and seek listeners re-base every relative consumer.
   * Unlike `seek()` the cue does not move: nobody chose this position.
   *
   * Everything here runs inside the drain loop, so a throw would escape it
   * exactly as REQ-a-subscriber-may-not-wedge-the-transport describes for tick listeners. Both the router and each seek
   * listener are isolated; a throwing router counts as "no jump".
   */
  private route(): void {
    let next: number;
    try {
      next = this.router!(this._step);
    } catch (e) {
      if (!this.routerFaulted) {
        this.routerFaulted = true;
        console.error('Clock: the step router threw and was ignored; the transport continues.', e);
      }
      return;
    }
    if (next === this._step) return;
    this._step = Clock.clampStep(next);
    this.fanOut(this.seekListeners, this.faultedSeekListeners, 'seek');
  }

  /**
   * Run a listener set with each callback isolated, reporting a throw **once per
   * listener** rather than once per call — at tick rate the latter is a console
   * flood that buries the first, most useful stack. The set is cleared on
   * `start()`, so a fresh run reports afresh.
   *
   * Every fan-out the clock owns goes through here (transport.md
   * REQ-a-subscriber-may-not-wedge-the-transport): one helper rather than five
   * copies of the idiom is what stops a sixth being added without it.
   */
  private fanOut(listeners: Iterable<() => void>, faulted: Set<() => void>, what: string): void {
    for (const l of listeners) {
      try {
        l();
      } catch (e) {
        if (faulted.has(l)) continue;
        faulted.add(l);
        console.error(`Clock: a ${what} listener threw and was isolated; the transport continues.`, e);
      }
    }
  }

  /** Report a listener throw **once per listener**, not once per tick: at ~40 Hz
   *  the latter is a console flood that buries the first (and most useful) stack.
   *  The set is cleared on start, so a fresh run reports afresh. */
  private reportListenerError(l: TickListener, e: unknown): void {
    if (this.faultedListeners.has(l)) return;
    this.faultedListeners.add(l);
    console.error('Clock: a tick listener threw and was isolated; the transport continues.', e);
  }

  /** Duration of one 16th note at the current BPM, in seconds. */
  sixteenthDuration(): number {
    return 60 / this._bpm / 4;
  }

  /**
   * Shift the future step grid by `seconds` (positive = later). Used by MIDI
   * clock-sync slaving for gentle phase correction: only *future* ticks move,
   * so swing, the drain loop and `_step` are untouched. Clamped to ±0.05 s per
   * call (a correction should be inaudible); no-op while stopped.
   */
  nudge(seconds: number): void {
    // A NaN would make `nextStepTime` NaN and stop the drain for good
    // (midi-clock-sync.md REQ-phase-correction-uses-nudge).
    if (!this._playing || !Number.isFinite(seconds)) return;
    this.nextStepTime += Math.max(-0.05, Math.min(0.05, seconds));
  }
}
