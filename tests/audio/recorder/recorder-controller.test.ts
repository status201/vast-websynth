// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  RecorderController, FALLBACK_BARS, MAX_RUNS,
} from '../../../src/audio/recorder/recorder-controller';
import type { CapturedAudio } from '../../../src/dsp/captured-audio';
import type { RecorderNode } from '../../../src/audio/recorder/node';
import { Clock } from '../../../src/audio/transport/clock';
import { TimeoutTimer } from '../../../src/audio/transport/tick-timer';
import { Arrangement } from '../../../src/audio/transport/arrangement';
import { PatternStore, SEQ_LENGTH } from '../../../src/state/patterns';

// The MP3 encoder, failable on demand — it is a lazy chunk that can fail to load
// offline (audio-export.md REQ-a-failed-encode-keeps-the-take). Real everywhere else.
const enc = vi.hoisted(() => ({ mp3Fails: false }));
vi.mock('../../../src/dsp/encode', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/dsp/encode')>();
  return {
    ...real,
    encodeMp3: async (...a: Parameters<typeof real.encodeMp3>) => {
      if (enc.mp3Fails) throw new Error('Failed to fetch dynamically imported module');
      return real.encodeMp3(...a);
    },
  };
});

/**
 * The first direct test of `RecorderController` — v7 turned a single `armed`
 * bool into a four-phase machine with export options, and none of it was pinned.
 * Modelled on the sibling `bank-render.test.ts`: a real `Clock` on fake timers
 * plus a duck-typed node, so the production timing/arithmetic is what runs.
 */

const SAMPLE_RATE = 8000; // 120 BPM bar = 2 s = 16000 frames

/** Duck-typed RecorderNode that counts frames the way the real one does: it
 *  accumulates while "running", and pause/resume gate that without clearing.
 *  `stop`/`pause` are async like the real node, which awaits the worklet's final
 *  batch before the take is complete (audio-export.md REQ-chunks-are-batched-then-flushed). */
function fakeNode() {
  const calls: string[] = [];
  let running = false;
  let frames = 0;
  const node = {
    calls,
    /** Pretend `n` frames of audio arrived from the worklet. */
    feed(n: number): void { if (running) frames += n; },
    start(): void { calls.push('start'); running = true; frames = 0; },
    pause(): Promise<void> { calls.push('pause'); running = false; return Promise.resolve(); },
    resume(): void { calls.push('resume'); running = true; },
    stop(): Promise<CapturedAudio> {
      calls.push('stop');
      running = false;
      return Promise.resolve({
        left: new Float32Array(frames),
        right: new Float32Array(frames),
        sampleRate: SAMPLE_RATE,
      });
    },
    get capturedFrames(): number { return frames; },
    get sampleRate(): number { return SAMPLE_RATE; },
    /** The level the next takePeak() reports (record-window REQ-the-meter-shows-what-reaches-the-recorder). */
    peak: 0,
    takePeak(): number { const p = node.peak; node.peak = 0; return p; },
  };
  return node as typeof node & RecorderNode;
}

function harness(blocked?: () => boolean, releaseLatched?: () => void) {
  vi.useFakeTimers();
  const ctx = { currentTime: 0 } as { currentTime: number };
  const clock = new Clock(ctx as unknown as AudioContext, { timer: new TimeoutTimer() });
  clock.setBpm(120);
  const patterns = new PatternStore();
  const arrangement = new Arrangement(patterns, clock);
  const node = fakeNode();
  const ctrl = new RecorderController(clock, arrangement, node, blocked, releaseLatched);
  /**
   * Run the transport until the controller stops it, advancing both clocks
   * together in look-ahead-sized wakeups exactly like the real thing. NOT one
   * jump past the window: the drain is bounded, so a grid left far behind
   * `currentTime` reads as a dropout and emits nothing (transport.md REQ-the-transport-catch-up-is-bounded).
   */
  const runTransport = (): void => {
    for (let i = 0; i < 40_000 && clock.playing; i++) {
      ctx.currentTime += 0.025;
      vi.advanceTimersByTime(25);
    }
  };
  /** …or run it for a fixed stretch, to inspect a pass mid-flight. */
  const runFor = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / 0.025) && clock.playing; i++) {
      ctx.currentTime += 0.025;
      vi.advanceTimersByTime(25);
    }
  };
  /** …then let the tail timeout fire. */
  const drain = (tailMs: number): void => {
    runTransport();
    vi.advanceTimersByTime(tailMs);
  };
  /** …and let the `encoding` phase settle back to idle (v7.1 holds it across
   *  the encode+download await, so the finish is no longer synchronous). */
  const finish = async (tailMs: number): Promise<void> => {
    drain(tailMs);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { ctx, clock, arrangement, node, ctrl, drain, finish, runTransport, runFor };
}

let downloads: string[] = [];

beforeEach(() => {
  downloads = [];
  // `triggerDownload` builds an object URL and clicks an <a>; jsdom has neither
  // createObjectURL nor a real download, so stub the two globals it touches.
  const urls = { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} };
  Object.assign(URL, urls);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------- Export length (REQ-export-song-renders-from-the-top) ----------

describe('RecorderController.exportSong', () => {
  it('renders one pass of the longest enabled chain by default', async () => {
    const { ctrl, arrangement, clock, finish, node } = harness();
    arrangement.setDrumChain([0, 1, 2], true); // 3 bars
    ctrl.exportSong('wav');
    expect(ctrl.isExporting()).toBe(true);
    expect(ctrl.phase).toBe('recording');
    node.feed(1000);
    await finish(350);
    // The capture ran from step 0 to exactly 3 × 16, then stopped.
    expect(clock.playing).toBe(false);
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.isExporting()).toBe(false);
  });

  // note-latch.md REQ-a-capture-starts-without-latched-notes
  it('lets go of latched notes before the first step, and only for an export that starts', () => {
    let blocked = true;
    const order: string[] = [];
    const { ctrl, clock, drain } = harness(() => blocked, () => order.push('released'));
    clock.onTick((s) => { if (s === 0) order.push('step 0'); });
    expect(ctrl.exportSong('wav')).toBe(false);
    expect(order).toEqual([]);
    blocked = false;
    ctrl.exportSong('wav');
    drain(0);
    expect(order).toEqual(['released', 'step 0']);
  });

  it('falls back to FALLBACK_BARS with no lane enabled (edge)', () => {
    const { ctrl, clock, drain } = harness();
    const steps: number[] = [];
    clock.onTick((s) => steps.push(s));
    ctrl.exportSong('wav');
    drain(350);
    // Exactly stopAtStep steps reach the lanes: 0 .. stopAtStep-1.
    expect(steps[steps.length - 1]).toBe(FALLBACK_BARS * SEQ_LENGTH - 1);
  });

  it('multiplies the rendered length by runs (v7, REQ-export-song-renders-from-the-top)', () => {
    const { ctrl, arrangement, clock, drain } = harness();
    arrangement.setSeqChain([0, 1], true); // 2 bars
    const steps: number[] = [];
    clock.onTick((s) => steps.push(s));
    ctrl.exportSong('wav', { runs: 3 });
    drain(350);
    expect(steps[steps.length - 1]).toBe(2 * 3 * SEQ_LENGTH - 1);
  });

  // Regression #161: export measured only the three audible lanes, so a motion
  // chain longer than all of them lengthened the loop and the scrubber but was
  // cut off in the file.
  it('renders a motion chain longer than the audio chains whole (regression)', () => {
    const { ctrl, arrangement, clock, drain } = harness();
    arrangement.setDrumChain([0, 1], true);         // 2 bars
    arrangement.setMotionChain([0, 1, 2, 3], true); // 4 bars
    expect(arrangement.songBars()).toBe(4);         // what the scrubber draws
    const steps: number[] = [];
    clock.onTick((s) => steps.push(s));
    ctrl.exportSong('wav');
    drain(350);
    expect(steps[steps.length - 1]).toBe(4 * SEQ_LENGTH - 1);
  });

  it('clamps runs to 1..MAX_RUNS', () => {
    for (const [given, expected] of [[0, 1], [-5, 1], [99, MAX_RUNS], [2.4, 2]] as const) {
      const { ctrl, arrangement, clock, drain } = harness();
      arrangement.setSeqChain([0], true); // 1 bar
      const steps: number[] = [];
      clock.onTick((s) => steps.push(s));
      ctrl.exportSong('wav', { runs: given });
      drain(350);
      expect(steps[steps.length - 1]).toBe(expected * SEQ_LENGTH - 1);
      vi.useRealTimers();
    }
  });
});

// ---------- The tail (REQ-the-capture-keeps-a-tail) ----------

describe('the export tail', () => {
  // REQ-the-capture-keeps-a-tail, regression: the export stopped the clock from
  // its own tick listener — the last registered — so every lane had already
  // scheduled step stopAtStep, the next pass's step 0, and it sounded in the tail.
  it("never hands the lanes the next pass's first step (regression)", async () => {
    for (const tailBar of [false, true]) {
      const { ctrl, arrangement, clock, finish } = harness();
      arrangement.setSeqChain([0, 1], true); // 2 bars = 32 steps
      // Registered before the export, exactly like the sequencer and drums at boot.
      const steps: number[] = [];
      clock.onTick((s) => steps.push(s));
      ctrl.exportSong('wav', { tailBar });
      await finish(tailBar ? 2000 : 350);
      expect(steps).toEqual(Array.from({ length: 2 * SEQ_LENGTH }, (_, i) => i));
      expect(ctrl.phase).toBe('idle');
      expect(ctrl.lastExportInterrupted()).toBe(false);
      vi.useRealTimers();
    }
  });

  // REQ-play-ends-the-tail, regression #261: the new run was recorded into the file.
  it('Play in the tail ends the capture and still writes the file', async () => {
    const { ctrl, clock, node, runTransport } = harness();
    ctrl.exportSong('wav', { tailBar: true });
    node.feed(1000);
    runTransport();
    vi.advanceTimersByTime(500);
    expect(node.calls).not.toContain('stop');
    let stoppedBeforeFirstStep = false;
    clock.onTick(() => { stoppedBeforeFirstStep ||= node.calls.includes('stop'); });
    clock.start(0);
    expect(node.calls.filter((c) => c === 'stop')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(stoppedBeforeFirstStep).toBe(true);
    expect(downloads).toHaveLength(1);
    expect(node.calls.filter((c) => c === 'stop')).toHaveLength(1);
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.lastExportInterrupted()).toBe(false);
    expect(clock.playing).toBe(true);
    clock.stop();
  });

  it('a cancel in the tail lets go of Play', async () => {
    const { ctrl, clock, node, runTransport } = harness();
    ctrl.exportSong('wav', { tailBar: true });
    node.feed(1000);
    runTransport();
    ctrl.cancelExport();
    clock.start(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(downloads).toEqual([]);
    expect(ctrl.phase).toBe('idle');
    clock.stop();
  });

  it('waits TAIL_MS by default — bar-exact, as the audio bench needs', () => {
    const { ctrl, node, runTransport } = harness();
    ctrl.exportSong('wav'); // no opts: the scripts/audio-bench.mjs call shape
    runTransport();               // run the window out; the clock stops
    expect(node.calls).not.toContain('stop'); // still capturing the tail
    vi.advanceTimersByTime(349);
    expect(node.calls).not.toContain('stop');
    vi.advanceTimersByTime(1);
    expect(node.calls).toContain('stop');
  });

  it('waits one whole bar when tailBar is set (v7)', () => {
    const { ctrl, node, runTransport } = harness();
    ctrl.exportSong('wav', { tailBar: true });
    runTransport();
    // 120 BPM: one bar = 16 × 0.125 s = 2000 ms, not 350.
    vi.advanceTimersByTime(1999);
    expect(node.calls).not.toContain('stop');
    vi.advanceTimersByTime(1);
    expect(node.calls).toContain('stop');
  });

  it('scales the tail bar with the tempo', () => {
    const { ctrl, clock, node, runTransport } = harness();
    clock.setBpm(60); // one bar = 4 s
    ctrl.exportSong('wav', { tailBar: true });
    runTransport();
    vi.advanceTimersByTime(3999);
    expect(node.calls).not.toContain('stop');
    vi.advanceTimersByTime(1);
    expect(node.calls).toContain('stop');
  });
});

// ---------- Manual phases (REQ-capture-is-a-five-phase-machine) ----------

describe('the manual phase machine', () => {
  it('walks idle → recording → paused → recording → review', async () => {
    const { ctrl, node } = harness();
    const seen: string[] = [];
    ctrl.onPhase((p) => seen.push(p));

    expect(ctrl.phase).toBe('idle');
    ctrl.startManual();
    expect(ctrl.phase).toBe('recording');
    ctrl.pauseManual();
    expect(ctrl.phase).toBe('paused');
    ctrl.resumeManual();
    expect(ctrl.phase).toBe('recording');
    await ctrl.stopManual();
    expect(ctrl.phase).toBe('review');

    expect(seen).toEqual(['recording', 'paused', 'recording', 'review']);
    expect(node.calls).toEqual(['start', 'pause', 'resume', 'stop']);
  });

  it('starts the transport if it is stopped, and leaves it running on stop', async () => {
    const { ctrl, clock } = harness();
    expect(clock.playing).toBe(false);
    ctrl.startManual();
    expect(clock.playing).toBe(true);
    await ctrl.stopManual();
    expect(clock.playing).toBe(true); // audio-export.md REQ-capture-is-a-five-phase-machine
  });

  // The v6 bug this replaces: stopping downloaded unconditionally, so a fluffed
  // take was on disk before you could refuse it.
  it('stopping writes NOTHING — save and discard are the only writers', async () => {
    const { ctrl, node } = harness();
    ctrl.startManual();
    node.feed(4000);
    await ctrl.stopManual();
    await Promise.resolve(); // flush microtasks; the transport is still running
    expect(downloads).toEqual([]);

    await ctrl.saveTake('wav');
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatch(/^websynth-.*\.wav$/);
    expect(ctrl.phase).toBe('idle');
  });

  it('discard drops the take and writes nothing', async () => {
    const { ctrl, node } = harness();
    ctrl.startManual();
    node.feed(4000);
    await ctrl.stopManual();
    ctrl.discardTake();
    expect(ctrl.phase).toBe('idle');
    await Promise.resolve();
    expect(downloads).toEqual([]);
    // …and there is no take left to report a length for. The node's frame
    // counter still holds the old count (only start() clears it), so reading
    // straight through left the Record window sitting on a stale 1:34.
    expect(ctrl.capturedSeconds()).toBe(0);
  });

  it('reports 0 once a saved take is written, too (REQ-capture-is-a-five-phase-machine regression)', async () => {
    const { ctrl, node } = harness();
    ctrl.startManual();
    node.feed(8 * SAMPLE_RATE);
    await ctrl.stopManual();
    expect(ctrl.capturedSeconds()).toBe(8);
    await ctrl.saveTake('wav');
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.capturedSeconds()).toBe(0);
  });

  it('discarding mid-capture stops the worklet first', () => {
    const { ctrl, node } = harness();
    ctrl.startManual();
    ctrl.discardTake();
    expect(node.calls).toEqual(['start', 'stop']);
    expect(ctrl.phase).toBe('idle');
  });

  // REQ-capture-is-a-five-phase-machine: pause splices. The paused stretch never enters the buffer, so the
  // take is one continuous file and the timer never advances during it.
  it('splices out the paused stretch rather than padding it', async () => {
    const { ctrl, node } = harness();
    ctrl.startManual();
    node.feed(2 * SAMPLE_RATE);          // 2 s
    expect(ctrl.capturedSeconds()).toBe(2);

    ctrl.pauseManual();
    node.feed(5 * SAMPLE_RATE);          // ignored — the worklet is not running
    expect(ctrl.capturedSeconds()).toBe(2);

    ctrl.resumeManual();
    node.feed(2 * SAMPLE_RATE);
    await ctrl.stopManual();
    // 4 s of audio, not 9 — and it is ONE buffer, never two files.
    expect(ctrl.capturedSeconds()).toBe(4);
  });
});

// ---------- Progress, cancel and the encoding phase (v7.1, REQ-the-modal-is-the-renders-own-surface) ----------

describe('the in-flight export', () => {
  it('reports progress through the pass', () => {
    const { ctrl, arrangement, drain, runFor } = harness();
    arrangement.setSeqChain([0, 1], true); // 2 bars = 32 steps
    expect(ctrl.exportProgress()).toBe(0); // nothing running

    ctrl.exportSong('wav');
    runFor(1); // a second in: ~8 of the 32 steps
    const mid = ctrl.exportProgress();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);

    drain(350);
    expect(ctrl.exportProgress()).toBe(0); // finished: not running any more
  });

  it('cancel stops the transport and writes nothing', async () => {
    const { ctrl, clock, node, runFor } = harness();
    ctrl.exportSong('wav');
    runFor(1);
    expect(clock.playing).toBe(true);

    ctrl.cancelExport();
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.isExporting()).toBe(false);
    expect(clock.playing).toBe(false);
    expect(node.calls).toEqual(['start', 'stop']);
    await vi.advanceTimersByTimeAsync(5000); // no tail timer survived
    expect(downloads).toEqual([]);
  });

  // REQ-an-outside-stop-ends-the-export — the export counted ticks a stopped
  // clock never sends, so it recorded on forever and blocked every later capture.
  it('a stop from outside ends the export as a cancel (regression)', async () => {
    const { ctrl, clock, node, runFor, finish } = harness();
    ctrl.exportSong('wav');
    runFor(1);
    clock.stop(); // a media-key pause, Panic
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.isExporting()).toBe(false);
    expect(ctrl.lastExportInterrupted()).toBe(true);
    expect(node.calls).toEqual(['start', 'stop']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(downloads).toEqual([]);
    // Nothing stranded: the next export runs, and its own final stop is not an interruption.
    expect(ctrl.exportSong('wav')).toBe(true);
    expect(ctrl.lastExportInterrupted()).toBe(false);
    await finish(350);
    expect(ctrl.phase).toBe('idle');
    expect(ctrl.lastExportInterrupted()).toBe(false);
  });

  it('cancelling after the last bar cannot resurrect the download (edge)', async () => {
    const { ctrl, runTransport } = harness();
    ctrl.exportSong('wav');
    // Run past the end so the tail timeout is armed, then cancel inside it.
    runTransport();
    ctrl.cancelExport();
    await vi.advanceTimersByTimeAsync(5000);
    expect(downloads).toEqual([]);
    expect(ctrl.phase).toBe('idle');
  });

  it('is a no-op once the render is past capturing', () => {
    const { ctrl } = harness();
    ctrl.cancelExport();                 // nothing running
    expect(ctrl.phase).toBe('idle');
    ctrl.startManual();
    ctrl.cancelExport();                 // a MANUAL take is not an export
    expect(ctrl.phase).toBe('recording');
  });

  // The v7.0 gap: the phase flipped to idle and THEN awaited the encode, so an
  // MP3's seconds in lamejs were reported as "nothing is happening".
  it('holds `encoding` across the encode, for both paths', async () => {
    const { ctrl, node } = harness();
    const seen: string[] = [];
    ctrl.onPhase((p) => seen.push(p));

    ctrl.startManual();
    node.feed(4000);
    await ctrl.stopManual();
    const saving = ctrl.saveTake('wav');
    expect(ctrl.phase).toBe('encoding'); // before the await settles
    await saving;
    expect(ctrl.phase).toBe('idle');
    expect(seen).toEqual(['recording', 'review', 'encoding', 'idle']);
  });

  it('keeps isExporting true across the encode, so a second export cannot start', () => {
    const { ctrl, runTransport } = harness();
    ctrl.exportSong('wav');
    runTransport();
    vi.advanceTimersByTime(350); // tail fires → finishExport → encoding
    expect(ctrl.phase).toBe('encoding');
    expect(ctrl.isExporting()).toBe(true);
    expect(ctrl.isCapturing()).toBe(false); // the node is already stopped
  });
});

// ---------- The two predicates (REQ-export-song-renders-from-the-top/REQ-capture-is-a-five-phase-machine) ----------

describe('the capture predicates', () => {
  it('isCapturing covers recording and paused; isExporting only an export', async () => {
    const { ctrl } = harness();
    expect(ctrl.isCapturing()).toBe(false);
    expect(ctrl.isExporting()).toBe(false);

    ctrl.startManual();
    expect(ctrl.isCapturing()).toBe(true);
    expect(ctrl.isExporting()).toBe(false); // a free take never locks the playhead
    ctrl.pauseManual();
    expect(ctrl.isCapturing()).toBe(true);
    await ctrl.stopManual();
    expect(ctrl.isCapturing()).toBe(false); // review holds a buffer, not the node
  });

  it('an export sets isExporting for the whole pass, encode included', async () => {
    const { ctrl, finish } = harness();
    ctrl.exportSong('wav');
    expect(ctrl.isExporting()).toBe(true);
    expect(ctrl.isCapturing()).toBe(true);
    await finish(350);
    expect(ctrl.isExporting()).toBe(false);
  });

  it('refuses to export while anything is in flight, including an unsaved take', async () => {
    const { ctrl, clock } = harness();
    ctrl.startManual();
    await ctrl.stopManual();
    expect(ctrl.phase).toBe('review');
    clock.stop();
    ctrl.exportSong('wav');
    expect(ctrl.isExporting()).toBe(false);
    expect(clock.playing).toBe(false); // it never touched the transport
  });

  it('ignores manual verbs out of phase', async () => {
    const { ctrl, node } = harness();
    ctrl.pauseManual();   // nothing is recording
    ctrl.resumeManual();
    await ctrl.stopManual();
    expect(ctrl.phase).toBe('idle');
    expect(node.calls).toEqual([]);
  });
});

// audio-export.md v14.
describe('RecorderController v14 guards', () => {
  afterEach(() => { enc.mp3Fails = false; vi.useRealTimers(); });

  it('refuses an export and a take while a bank render owns the transport (REQ-a-capture-waits-for-a-bank-render, regression)', () => {
    let rendering = true;
    const h = harness(() => rendering);
    const stop = vi.spyOn(h.clock, 'stop');
    // The bug: exportSong stopped the clock under the render and stranded it.
    expect(h.ctrl.exportSong('wav')).toBe(false);
    expect(h.ctrl.startManual()).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(h.ctrl.phase).toBe('idle');
    expect(h.ctrl.isBlocked()).toBe(true);
    rendering = false;
    expect(h.ctrl.exportSong('wav')).toBe(true);
    h.ctrl.cancelExport();
  });

  it('a failed MP3 save keeps the take in review, and WAV then writes it (REQ-a-failed-encode-keeps-the-take, regression)', async () => {
    const h = harness();
    h.ctrl.startManual();
    h.node.feed(800);
    await h.ctrl.stopManual();
    enc.mp3Fails = true;
    // The bug: the take was dropped before the encode, so this lost it for good.
    expect(await h.ctrl.saveTake('mp3')).toBe(false);
    expect(h.ctrl.phase).toBe('review');
    expect(h.ctrl.capturedSeconds()).toBeCloseTo(800 / SAMPLE_RATE, 9);
    expect(await h.ctrl.saveTake('wav')).toBe(true);
    expect(h.ctrl.phase).toBe('idle');
    h.clock.stop();
  });

  it('a failed export is flagged, not reported as written (REQ-a-failed-encode-keeps-the-take)', async () => {
    const h = harness();
    enc.mp3Fails = true;
    h.ctrl.exportSong('mp3');
    h.node.feed(800);
    await h.finish(400);
    await vi.waitFor(() => expect(h.ctrl.phase).toBe('idle'));
    expect(h.ctrl.lastExportFailed()).toBe(true);
    // The next export starts clean.
    enc.mp3Fails = false;
    h.ctrl.exportSong('wav');
    expect(h.ctrl.lastExportFailed()).toBe(false);
    h.ctrl.cancelExport();
  });

  it('a take discarded while its stop flushes stays discarded (REQ-a-discarded-take-stays-discarded, edge)', async () => {
    const h = harness();
    h.ctrl.startManual();
    h.node.feed(800);
    const stopping = h.ctrl.stopManual(); // awaiting the final batch
    h.ctrl.discardTake();                 // Discard lands in that window
    await stopping;
    // The bug: the stop resolved and put the discarded take back in review.
    expect(h.ctrl.phase).toBe('idle');
    expect(h.ctrl.capturedSeconds()).toBe(0);
    h.clock.stop();
  });
});

// record-window.md REQ-the-meter-shows-what-reaches-the-recorder: the level is your take's only.
describe('RecorderController.takePeak', () => {
  it('reports the node peak while a take records, and 0 otherwise', () => {
    const { ctrl, node } = harness();
    node.peak = 0.5;
    expect(ctrl.takePeak()).toBe(0);    // idle: no take — and the stale peak is drained
    ctrl.startManual();
    node.peak = 0.5;
    expect(ctrl.takePeak()).toBe(0.5);
    ctrl.pauseManual();
    node.peak = 0.5;
    expect(ctrl.takePeak()).toBe(0);
  });
});
