import type { Clock } from '../transport/clock';
import type { Arrangement } from '../transport/arrangement';
import type { CapturedAudio } from '../../dsp/captured-audio';
import type { RecorderNode } from './node';
import { DEFAULT_BAR_TICKS, safeBarTicks} from '../../state/meter';
import { clamp } from '../../utils/math';
import { encodeWav, encodeMp3 } from '../../dsp/encode';
import { triggerDownload } from '../../utils/download';
import { ListenerSet } from '../../utils/listeners';
import { fadeOut } from '../../dsp/buffer-edit';

export type ExportFormat = 'wav' | 'mp3';

/**
 * `idle → recording ⇄ paused → review → encoding → idle` (audio-export.md
 * REQ-capture-is-a-five-phase-machine). `review` holds a finished manual take that has not been written yet;
 * an automatic export pass skips it. `encoding` is held across the encode+
 * download await so a UI can say "preparing your download" rather than going
 * inert and reading as stalled.
 */
export type RecorderPhase = 'idle' | 'recording' | 'paused' | 'review' | 'encoding';

export interface ExportOptions {
  /** Passes of the song to render. Clamped 1..MAX_RUNS; default 1. */
  runs?: number;
  /** Capture a whole bar of silence after the last step instead of TAIL_MS. */
  tailBar?: boolean;
}

/** Bars rendered by auto Export Song when no chain lane is enabled. Exported so
 *  the options modal's length note quotes the same number the render will use. */
export const FALLBACK_BARS = 4;
/** Grace period after the final bar so the worklet captures scheduled
 *  look-ahead audio + reverb/release tails before we read the buffer. */
export const TAIL_MS = 350;
/** Fade at the end of a tail that Play cut short (REQ-play-ends-the-tail). */
const CUT_FADE_MS = 5;
/** Ceiling on `ExportOptions.runs` — export renders in real time, so ten passes of
 *  a long song is already a ten-minute wait (audio-export.md open questions). */
export const MAX_RUNS = 10;

/**
 * Orchestrates transport + capture node + encoding + download.
 *
 * - `exportSong(fmt, opts?)` restarts from step 0, renders `runs` passes of the
 *   longest enabled arrangement chain (or FALLBACK_BARS), auto-stops, downloads.
 * - The manual verbs (`startManual`/`pauseManual`/`resumeManual`/`stopManual`)
 *   drive a free-form take, which parks in `review` until the caller decides:
 *   `saveTake(fmt)` writes it, `discardTake()` throws it away. Stopping never
 *   downloads by itself — that was v6's behaviour and it meant a fluffed take
 *   was on disk before you could refuse it.
 */
export class RecorderController {
  private _phase: RecorderPhase = 'idle';
  /** True while an automatic export pass owns the transport (transport-position.md REQ-seeking-is-refused-in-three-states's seek guard
   *  keys off this, NOT off "a capture is running"). */
  private exporting = false;
  private finishing = false;
  /** True while `stopManual` awaits the worklet's flush (REQ-chunks-are-batched-then-flushed). */
  private stopping = false;
  private unsubTick: (() => void) | null = null;
  /** Absolute step the in-flight export ends at; 0 when none. Drives progress. */
  private stopAtStep = 0;
  /** Ticks seen since this export began — the wrap-free counterpart to `stopAtStep`. */
  private elapsedSteps = 0;
  /** Bar length in 16th ticks (meter.md REQ-bar-exact-capture-follows-bar-ticks): an export of a 7/8 song has to
   *  be 7/8 bars long, and its tail bar one of those. Pushed by the Engine. */
  private barTicks = DEFAULT_BAR_TICKS;

  setBarTicks(ticks: number): void {
    this.barTicks = safeBarTicks(ticks);
  }
  /** The tail-grace timeout, so a cancel can disarm it. */
  private tailTimer: number | undefined;
  /** The finished take awaiting Save/Discard; null in every other phase. */
  private take: CapturedAudio | null = null;
  /** Bumped by every begin and discard, so a stop that resolves for an older take
   *  drops it (REQ-a-discarded-take-stays-discarded). */
  private takeGen = 0;
  /** Whether the last export failed to encode or write (REQ-a-failed-encode-keeps-the-take). */
  private exportFailed = false;
  /** Whether the last export was ended by a stop it did not issue (REQ-an-outside-stop-ends-the-export). */
  private exportInterrupted = false;
  private unsubStop: (() => void) | null = null;
  /** Set only while the tail rings: Play there ends the capture. */
  private unsubStart: (() => void) | null = null;
  private readonly phaseListeners = new ListenerSet<[phase: RecorderPhase]>();

  /**
   * @param blocked  refuses a new capture while something else owns the transport
   *   — the Engine passes `bankRender.isRendering()` (REQ-a-capture-waits-for-a-bank-render): an export
   *   started mid-render stopped the clock under it and stranded the render.
   * @param releaseLatched  lets go of the notes Latch holds as an export starts
   *   (note-latch.md REQ-a-capture-starts-without-latched-notes).
   */
  constructor(
    private readonly clock: Clock,
    private readonly arrangement: Arrangement,
    private readonly node: RecorderNode,
    private readonly blocked: () => boolean = () => false,
    private readonly releaseLatched: () => void = () => {},
  ) {}

  /** Whether a new capture would be refused right now (REQ-a-capture-waits-for-a-bank-render). */
  isBlocked(): boolean { return this.blocked(); }

  /** Whether the last export failed to encode or write, rather than landing on
   *  disk — "back to idle" alone cannot tell the two apart (REQ-a-failed-encode-keeps-the-take). */
  lastExportFailed(): boolean { return this.exportFailed; }

  /** Whether the last export was cut short by a transport stop from outside —
   *  idle, and nothing written (REQ-an-outside-stop-ends-the-export). */
  lastExportInterrupted(): boolean { return this.exportInterrupted; }

  get phase(): RecorderPhase { return this._phase; }

  /** Audio is being taken right now — don't cut its samples, don't fight it
   *  for the transport. Read by Engine's stop-choke and by the bank render. */
  isCapturing(): boolean { return this._phase === 'recording' || this._phase === 'paused'; }

  /** An automatic pass owns the transport, so its absolute step bounds must not
   *  move under it (transport-position.md REQ-seeking-is-refused-in-three-states). A manual take has no bounds
   *  and deliberately does not take that guard. */
  isExporting(): boolean { return this.exporting; }

  /**
   * Length of the **current** take in seconds — what will actually be written,
   * with any paused stretch excluded (it never entered the buffer). Derived
   * rather than accumulated, so a UI that stops watching and comes back is
   * instantly right.
   *
   * `idle` is 0: there is no take. The node's frame counter is only cleared by
   * `start()`, so without this it kept reporting the *previous* take's length
   * after a save or discard and the Record window sat on a stale `1:34`.
   */
  capturedSeconds(): number {
    if (this._phase === 'idle') return 0;
    const t = this.take;
    if (t) return t.left.length / t.sampleRate;
    return this.node.capturedFrames / this.node.sampleRate;
  }

  /**
   * The loudest sample captured since the last read (record-window.md
   * REQ-the-meter-shows-what-reaches-the-recorder). Always read, so the node's
   * running peak is drained either way; reported only while a take is recording
   * — an export drives the same node, and its level is not your take's.
   */
  takePeak(): number {
    const p = this.node.takePeak();
    return this._phase === 'recording' && !this.exporting ? p : 0;
  }

  onPhase(fn: (phase: RecorderPhase) => void): () => void {
    return this.phaseListeners.add(fn);
  }

  private setPhase(phase: RecorderPhase): void {
    if (this._phase === phase) return;
    this._phase = phase;
    this.phaseListeners.emit(phase);
  }

  private begin(): void {
    if (this._phase !== 'idle') return;
    this.take = null;
    this.takeGen++;
    this.node.start();
    this.finishing = false;
    this.setPhase('recording');
  }

  // ---------- Manual take (record-window.md) ----------

  /** Returns whether the take started — false while idle is not the phase, an
   *  export runs, or a bank render owns the transport (REQ-a-capture-waits-for-a-bank-render). */
  startManual(): boolean {
    if (this._phase !== 'idle' || this.exporting || this.blocked()) return false;
    this.begin();
    if (!this.clock.playing) this.clock.start();
    return true;
  }

  /** Suspend capture. The TRANSPORT keeps running — you drop out of the take
   *  and punch back in, and the paused stretch is absent from the file. */
  pauseManual(): void {
    if (this._phase !== 'recording' || this.exporting) return;
    this.node.pause();
    this.setPhase('paused');
  }

  resumeManual(): void {
    if (this._phase !== 'paused') return;
    this.node.resume();
    this.setPhase('recording');
  }

  /** End the take and park it for review. Writes nothing; leaves the transport
   *  running (audio-export.md REQ-capture-is-a-five-phase-machine).
   *
   *  Async because the recorder waits for the worklet's final batch (REQ-chunks-are-batched-then-flushed).
   *  The phase only becomes `review` once the take is actually in hand, or the
   *  window would offer Save with nothing to save; `stopping` guards the gap,
   *  since `isCapturing()` stays true across the await. */
  async stopManual(): Promise<void> {
    if (!this.isCapturing() || this.exporting || this.stopping) return;
    this.stopping = true;
    const gen = this.takeGen;
    try {
      const take = await this.node.stop();
      // Discarded (or superseded) while the final batch flushed: it stays gone
      // (REQ-a-discarded-take-stays-discarded).
      if (gen !== this.takeGen) return;
      this.take = take;
      this.setPhase('review');
    } finally {
      this.stopping = false;
    }
  }

  /**
   * Encode and download the reviewed take. Async only because MP3 lazily
   * imports lamejs (REQ-the-mp3-encoder-loads-lazily).
   *
   * The phase is `encoding` *across* the await, not `idle` — those seconds are
   * work, and reporting them as nothing is what made the UI look stalled.
   *
   * The take is kept until the file is written (REQ-a-failed-encode-keeps-the-take). It used to be
   * dropped first, so an encoder that failed to load — offline — lost the
   * performance for good. On failure the phase returns to `review` with the
   * take intact, to retry or save as WAV, and this resolves `false`.
   */
  async saveTake(format: ExportFormat): Promise<boolean> {
    const take = this.take;
    if (this._phase !== 'review' || !take) return false;
    this.setPhase('encoding');
    try {
      await download(take, format);
    } catch (err) {
      console.warn('saveTake: the take could not be written', err);
      this.setPhase('review');
      return false;
    }
    this.take = null;
    this.setPhase('idle');
    return true;
  }

  /** Throw the take away. Must null the buffer — a minute of stereo 48 k float
   *  is ~23 MB, and nothing else references it. */
  discardTake(): void {
    // Fire-and-forget: the flushed frames are being thrown away either way, so
    // there is nothing to wait for — but the worklet must still stop capturing.
    if (this.isCapturing()) void this.node.stop();
    this.take = null;
    this.takeGen++; // a stop still flushing must not bring it back (REQ-a-discarded-take-stays-discarded)
    this.setPhase('idle');
  }

  // ---------- Automatic song export ----------

  /**
   * Render `runs` full passes of the song and download the result.
   *
   * `opts` is optional and defaults to v6's exact behaviour — one pass, a
   * TAIL_MS grace — because `scripts/audio-bench.mjs` calls this with no
   * options and `verify-audio-by-ear.md` depends on those takes being bar-exact
   * and repeatable. The UI checkbox defaults the other way (audio-export REQ-the-capture-keeps-a-tail).
   */
  exportSong(format: ExportFormat, opts?: ExportOptions): boolean {
    if (this._phase !== 'idle') return false; // a capture (or an unsaved take) is in the way
    // A bank render owns the transport; stopping the clock under it stranded
    // the render and its restore (REQ-a-capture-waits-for-a-bank-render).
    if (this.blocked()) return false;
    this.exportFailed = false;
    this.exportInterrupted = false;
    // The whole song, motion lane included: the length the transport loops at
    // and the scrubber shows (audio-export.md REQ-export-song-renders-from-the-top).
    const bars = this.arrangement.songBars() || FALLBACK_BARS;
    const runs = Math.round(clamp(opts?.runs ?? 1, 1, MAX_RUNS));
    // Repeats need nothing from the arrangement: every lane already wraps its
    // slot index (`pos % steps.length`), so a longer capture just replays it.
    const stopAtStep = bars * runs * this.barTicks;
    // A whole bar of silence beats TAIL_MS for a long reverb. It is a longer
    // WAIT, not an extra arrangement bar: bar N+1 would replay chain slot 0,
    // which is music. The transport is already stopped here, so nothing new
    // triggers and the tails ring into real silence.
    const tailMs = opts?.tailBar
      ? this.barTicks * this.clock.sixteenthDuration() * 1000
      : TAIL_MS;

    this.clock.stop();
    this.releaseLatched();
    this.exporting = true;
    this.stopAtStep = stopAtStep;
    this.elapsedSteps = 0;
    this.begin();             // arm before audio so nothing is clipped
    // The clock ends the pass, not a tick listener of ours (audio-export.md
    // REQ-the-capture-keeps-a-tail, transport.md REQ-a-step-limit-halts-before-the-step).
    // A listener registered here runs after every lane, so stopping from it came
    // one step late: each lane had already scheduled step `stopAtStep`, the next
    // pass's first step, and its first note sounded in the tail. The limit halts
    // in that step's place, in the same wakeup, so the stop and the tail start
    // exactly when they always did. It counts emitted steps, not the clock's
    // absolute step, so the bound is reachable whatever the song's length.
    this.clock.limitSteps(stopAtStep, () => {
      this.unhookStop(); // the halt that follows is ours, not an interruption
      // A negative swing handed the last steps out further ahead (transport.md
      // REQ-negative-swing-widens-the-look-ahead), so the tail starts that much later.
      this.tailTimer = window.setTimeout(() => void this.finishExport(format), tailMs + this.clock.swingReach() * 1000);
      // Play in the tail would record its first steps: end the capture there. Fires
      // before the first step is scheduled (REQ-play-ends-the-tail).
      this.unsubStart = this.clock.onStart(() => void this.finishExport(format, true));
    });
    // Counts the same ticks, for `exportProgress()` only.
    this.unsubTick = this.clock.onTick(() => { this.elapsedSteps++; });
    // The 0 is explicit: the capture must begin at the top of the arrangement,
    // and a plain start() now resumes from the user's cue (transport.md REQ-the-cue-is-where-start-begins),
    // which would truncate the export silently. Fires onStart → arrangement.
    this.clock.start(0);
    // Hooked after our own start, so only a stop from outside lands here — and
    // a stopped clock never ticks again, so the count above would never finish
    // (REQ-an-outside-stop-ends-the-export).
    this.unsubStop = this.clock.onStop(() => {
      this.exportInterrupted = true;
      this.cancelExport();
    });
    return true;
  }

  /**
   * How far through the current export pass, 0..1 — `0` whenever one is not
   * rendering. Derived from the clock rather than counted, so a UI that
   * subscribes late (or repaints on its own schedule) is always right.
   */
  exportProgress(): number {
    if (this._phase !== 'recording' || !this.exporting || this.stopAtStep <= 0) return 0;
    return clamp(this.elapsedSteps / this.stopAtStep, 0, 1);
  }

  /**
   * Abort a render in flight and write nothing (audio-export.md REQ-the-modal-is-the-renders-own-surface). Export is real time —
   * ten runs of a long song is a ten-minute wait — so the progress UI needs a
   * Cancel that genuinely cancels; a dead button beside a long bar is worse than
   * no button. A no-op unless a pass is actually recording.
   */
  cancelExport(): void {
    if (!this.exporting || this._phase !== 'recording') return;
    this.clearExport();
    this.clock.stop();
    this.node.stop();   // drop the buffer; nothing is encoded or downloaded
    this.setPhase('idle');
  }

  /** Release everything the in-flight pass is holding. Shared by cancel and the
   *  normal finish, so a cancelled render can't leave a tail timer armed. */
  private clearExport(): void {
    if (this.unsubTick) { this.unsubTick(); this.unsubTick = null; }
    this.unhookStop();
    this.endTail();
    this.exporting = false;
    this.stopAtStep = 0;
    this.elapsedSteps = 0;
  }

  private endTail(): void {
    if (this.unsubStart) { this.unsubStart(); this.unsubStart = null; }
    if (this.tailTimer !== undefined) {
      window.clearTimeout(this.tailTimer);
      this.tailTimer = undefined;
    }
  }

  private unhookStop(): void {
    if (this.unsubStop) { this.unsubStop(); this.unsubStop = null; }
  }

  /** An export is automatic, so it never parks in `review` — it stops, encodes
   *  and downloads in one go, then returns to idle. It does hold `encoding`
   *  across the encode, though, so the modal driving it can say so. */
  private async finishExport(format: ExportFormat, cut = false): Promise<void> {
    if (!this.isCapturing() || this.finishing) return;
    this.finishing = true;
    // `exporting` stays true across the encode: the operation is atomic from
    // the outside, so a second export cannot start mid-encode.
    if (this.unsubTick) { this.unsubTick(); this.unsubTick = null; }
    this.endTail();
    this.stopAtStep = 0;
    this.elapsedSteps = 0;
    // Enter `encoding` before awaiting the recorder's flush (REQ-chunks-are-batched-then-flushed), so the tail
    // firing still moves the phase synchronously. The alternative left a window
    // where the transport had stopped but the modal still read `recording`.
    this.setPhase('encoding');
    const captured = await this.node.stop();
    try {
      await download(cut ? fadeOut(captured, CUT_FADE_MS) : captured, format);
    } catch (err) {
      // Reported, not thrown: this runs off a timer, where a rejection is
      // unhandled, and "back to idle" alone read as success (REQ-a-failed-encode-keeps-the-take).
      console.warn('exportSong: the render could not be written', err);
      this.exportFailed = true;
    } finally {
      this.exporting = false;
      this.setPhase('idle');
    }
  }
}

/** Encode + save, or do nothing at all if the capture came up empty. */
async function download({ left, right, sampleRate }: CapturedAudio, format: ExportFormat): Promise<void> {
  if (left.length === 0) return; // nothing captured — skip an empty download
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const blob = format === 'mp3'
    ? await encodeMp3(left, right, sampleRate)
    : encodeWav(left, right, sampleRate);
  // From the blob, not from `format`: an unsupported rate falls back to WAV.
  const ext = blob.type === 'audio/mpeg' ? 'mp3' : 'wav';
  triggerDownload(blob, `websynth-${stamp}.${ext}`);
}
