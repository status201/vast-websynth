import type { Clock } from '../transport/clock';
import type { CapturedAudio } from '../../dsp/captured-audio';
import type { RecorderNode } from './node';
import { DEFAULT_BAR_TICKS, safeBarTicks} from '../../state/meter';
import { crop, fadeIn, fadeOut } from '../../dsp/buffer-edit';
import { TAIL_MS } from './recorder-controller';
import { ListenerSet } from '../../utils/listeners';

/** Passes played per render: bar 1 primes delay/reverb/release tails, bar 2 is
 *  kept — so the tail is baked into the loop's start and it wraps seamlessly. */
export const RENDER_BARS = 2;
/** Grace period after the final bar so the worklet captures the scheduled
 *  look-ahead audio before we read the buffer — export's own `TAIL_MS`. */
export const RENDER_TAIL_MS = TAIL_MS;
/** Anti-click fade at each crop boundary (~128 samples at 44.1 kHz). */
const RENDER_FADE_MS = 3;

/** Which machine's edit bank a render plays (render-to-sampler.md REQ-a-render-has-a-source). */
export type BankSource = 'seq' | 'drum';

/**
 * Map the render window (the *second* bar) into the captured stream —
 * render-to-sampler REQ-the-rendered-buffer-has-exact-length/REQ-the-buffer-starts-exactly-on-a-bar/REQ-a-two-pass-loop-bake. Pure.
 *
 * `step0Time` is the scheduled (sample-accurate) audio time of step 0;
 * `firstFrame` the absolute frame index of the capture's first sample
 * (audio-export REQ-each-chunk-is-frame-tagged). Swing never moves bar boundaries (the clock's grid
 * accumulator is unswung), so the bar length is exact regardless of swing.
 */
export function bankCropRange(
  step0Time: number,
  sixteenthS: number,
  sampleRate: number,
  firstFrame: number,
  barTicks: number = DEFAULT_BAR_TICKS,
): { start: number; end: number } {
  const barSamples = Math.round(barTicks * sixteenthS * sampleRate);
  const start = Math.round(step0Time * sampleRate) - firstFrame + barSamples;
  return { start, end: start + barSamples };
}

/**
 * Renders a machine's current (edit) bank — the sequencer's through the live
 * synth + FX, or the drums' through the drum chain — into an exactly-one-bar
 * buffer: arm the tap, restart the transport, play the bank twice, crop bar 2
 * by frame arithmetic.
 *
 * The controller owns only transport + capture. Engine-state juggling
 * (connect the source's tap, force its machine enabled/audible, disable its
 * chain lane — render-to-sampler.md REQ-render-preconditions-are-forced-then-restored,
 * REQ-one-tap-follows-the-source) lives in the injected `prepare(source)`
 * closure, which returns its own restore function; it is always restored,
 * success or failure. `blocked()` refuses a render while the song recorder is
 * capturing (both restart the clock).
 */
export class BankRenderController {
  private source: BankSource | null = null;
  private unsubTick: (() => void) | null = null;
  private unsubStop: (() => void) | null = null;
  private unsubStart: (() => void) | null = null;
  private readonly stateListeners = new ListenerSet<[rendering: boolean]>();
  /** Bar length in 16th ticks (meter.md REQ-bar-exact-capture-follows-bar-ticks) — a rendered bar must be the
   *  song's bar, not always 16 steps. The Engine pushes changes here. */
  private barTicks = DEFAULT_BAR_TICKS;

  setBarTicks(ticks: number): void {
    this.barTicks = safeBarTicks(ticks);
  }

  constructor(
    private readonly clock: Clock,
    private readonly node: RecorderNode,
    private readonly prepare: (source: BankSource) => () => void,
    private readonly blocked: () => boolean = () => false,
  ) {}

  isRendering(): boolean { return this.source !== null; }

  /** The source of the render in flight, or `null` (render-to-sampler.md REQ-the-drums-tab-hosts-import). */
  renderingSource(): BankSource | null { return this.source; }

  onState(fn: (rendering: boolean) => void): () => void {
    return this.stateListeners.add(fn);
  }

  private notify(): void {
    this.stateListeners.emit(this.source !== null);
  }

  async render(source: BankSource): Promise<CapturedAudio> {
    if (this.source !== null) throw new Error('a bank render is already in flight');
    if (this.blocked()) throw new Error('the song recorder is capturing');
    this.source = source;
    this.notify();
    let undo: (() => void) | null = null;
    const restore = (): void => { undo?.(); undo = null; };
    try {
      undo = this.prepare(source);
      return await new Promise<CapturedAudio>((resolve, reject) => {
        let step0Time = -1;
        let sixteenthS = 0;
        const stopAtStep = RENDER_BARS * this.barTicks;
        this.clock.stop();
        this.node.start(); // arm before audio so the pre-roll is captured
        // A stop we did not issue (Esc, Panic, a media-key pause) ends the
        // render — a stopped clock never reaches the step limit below
        // (REQ-an-outside-stop-aborts-the-render).
        this.unsubStop = this.clock.onStop(() => {
          this.unsubscribe();
          void this.discard().then(() => reject(new Error('render interrupted')));
        });
        this.unsubTick = this.clock.onTick((step, when) => {
          if (step === 0 && step0Time < 0) {
            // Step 0 is even → unswung: `when` is the exact bar-grid origin.
            step0Time = when;
            sixteenthS = this.clock.sixteenthDuration();
          }
        });
        // The clock ends the render, in place of step `stopAtStep`
        // (REQ-a-two-pass-loop-bake, transport.md REQ-a-step-limit-halts-before-the-step).
        // Stopping from the tick above came one step late: it runs after every
        // lane, which had already scheduled the third pass's first step.
        this.clock.limitSteps(stopAtStep, () => {
          this.unsubscribe(); // the halt that follows is ours, not an interruption
          const finish = (): void => {
            window.clearTimeout(timer);
            this.unsubscribe();
            // `finish` awaits the recorder's flush (audio-export.md REQ-chunks-are-batched-then-flushed),
            // so it settles the promise rather than returning into it.
            this.finish(step0Time, sixteenthS).then(resolve, reject);
          };
          // A negative swing hands the last steps out further ahead, so they sound that much later.
          const timer = window.setTimeout(finish, RENDER_TAIL_MS + this.clock.swingReach() * 1000);
          // Play in the tail: hand the transport over now, before its first step
          // (REQ-play-in-the-tail-ends-the-render).
          this.unsubStart = this.clock.onStart(() => { finish(); restore(); });
        });
        // Explicit 0: the crop is frame arithmetic off the absolute `step === 0`,
        // and a plain start() now resumes from the user's cue (transport.md REQ-the-cue-is-where-start-begins).
        this.clock.start(0);
      });
    } finally {
      this.unsubscribe();
      restore();
      this.source = null;
      this.notify();
    }
  }

  private unsubscribe(): void {
    if (this.unsubTick) { this.unsubTick(); this.unsubTick = null; }
    if (this.unsubStop) { this.unsubStop(); this.unsubStop = null; }
    if (this.unsubStart) { this.unsubStart(); this.unsubStart = null; }
  }

  /** Disarm the tap and drop what it caught; never throws. */
  private async discard(): Promise<void> {
    try { await this.node.stop(); } catch { /* the capture is being thrown away */ }
  }

  private async finish(step0Time: number, sixteenthS: number): Promise<CapturedAudio> {
    const captured = await this.node.stop();
    const firstFrame = this.node.firstFrame;
    if (step0Time < 0 || firstFrame === null) throw new Error('bank render captured no audio');
    const { start, end } = bankCropRange(
      step0Time, sixteenthS, captured.sampleRate, firstFrame, this.barTicks,
    );
    const have = Math.min(captured.left.length, captured.right.length);
    if (start < 0 || end > have) throw new Error('bank render missed the bar window');
    return fadeOut(fadeIn(crop(captured, start, end), RENDER_FADE_MS), RENDER_FADE_MS);
  }
}
