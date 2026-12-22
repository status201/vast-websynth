import { describe, it, expect, vi, afterEach } from 'vitest';
import { Performance } from '../../../src/audio/transport/performance';
import { MotionMachine } from '../../../src/audio/transport/motion-machine';
import { Arrangement } from '../../../src/audio/transport/arrangement';
import { PatternStore } from '../../../src/state/patterns';
import { XyPadStore } from '../../../src/state/xy-pad';
import { ParamBus, registerDefaults } from '../../../src/state/params';
import { TestClock } from './test-clock';
import { makeMockAudioContext, makeMockBiquadFilter } from '../mock-audio-context';

/**
 * Tests for the Performance module's pure-logic paths.
 * `mapStep` (stutter) is pure math — no AudioContext required.
 * Filter Drop / DJ Filter / Tape Stop run against a mock AudioContext and an
 * injected, hand-driven timer (see makePerf).
 */
describe('Performance.mapStep (stutter)', () => {
  // Replicate the production math inline so we can test it without
  // constructing a full Performance (which needs AudioContext).
  function mapStep(rawStep: number, stutterOn: boolean, stutterSize: number, anchor: number): number {
    if (!stutterOn) return rawStep;
    const n = stutterSize;
    const off = (((rawStep - anchor) % n) + n) % n;
    return anchor + off;
  }

  it('passthrough when stutter is off', () => {
    expect(mapStep(5, false, 2, 0)).toBe(5);
  });

  it('repeats within stutter window (size=2)', () => {
    // anchor = 4, size = 2 → steps 4,5 loop
    expect(mapStep(4, true, 2, 4)).toBe(4);
    expect(mapStep(5, true, 2, 4)).toBe(5);
    expect(mapStep(6, true, 2, 4)).toBe(4);
    expect(mapStep(7, true, 2, 4)).toBe(5);
    expect(mapStep(8, true, 2, 4)).toBe(4);
  });

  it('repeats within stutter window (size=4)', () => {
    // anchor = 10, size = 4 → steps 10,11,12,13 loop
    expect(mapStep(10, true, 4, 10)).toBe(10);
    expect(mapStep(11, true, 4, 10)).toBe(11);
    expect(mapStep(12, true, 4, 10)).toBe(12);
    expect(mapStep(13, true, 4, 10)).toBe(13);
    expect(mapStep(14, true, 4, 10)).toBe(10);
    expect(mapStep(15, true, 4, 10)).toBe(11);
  });

  it('handles rawStep smaller than anchor', () => {
    // anchor = 10, size = 4 → step 9 maps to 13 (wrapping backwards)
    expect(mapStep(9, true, 4, 10)).toBe(13);
    expect(mapStep(8, true, 4, 10)).toBe(12);
  });

  it('single-step stutter', () => {
    expect(mapStep(0, true, 1, 0)).toBe(0);
    expect(mapStep(1, true, 1, 0)).toBe(0);
    expect(mapStep(2, true, 1, 0)).toBe(0);
  });

  it('size=1 with negative offset from anchor', () => {
    // anchor = 5, size = 1 → step 4 wraps to 5
    expect(mapStep(4, true, 1, 5)).toBe(5);
  });
});

// The sweep rides `detune`, in cents (performance.md REQ-the-dj-sweep-rides-detune); 0 is transparent
// on both sides. These mirror the spans in src/audio/transport/performance.ts.
const DJ_LP_SPAN_CENTS = 1200 * Math.log2(130 / 20000);  // ~ -8800
const DJ_HP_SPAN_CENTS = 1200 * Math.log2(4000 / 20);    // ~ +9171
const DJ_DROP_CENTS = 1200 * Math.log2(160 / 20000);     // ~ -8368

/**
 * A hand-driven TickTimer for the Tape Stop ramp (REQ-tape-stop-ramps-bpm-and-pitch):
 * `fire()` is one wakeup. It owes nothing to rAF or visibility, which is the point.
 */
function makeFakeTimer() {
  let cb: (() => void) | null = null;
  return {
    start(fn: () => void): void { cb = fn; },
    stop(): void { cb = null; },
    get running(): boolean { return cb !== null; },
    fire(): void { cb?.(); },
  };
}

function makePerf() {
  const timer = makeFakeTimer();
  const ctx = makeMockAudioContext();
  const clock = new TestClock();
  const bus = new ParamBus();
  registerDefaults(bus);
  // A SERIES pair (performance.md REQ-the-dj-filter-is-a-series-pair): lowpass then highpass, each holding the
  // type it was built with. `type` is set here only as the constructor would.
  const djLow = makeMockBiquadFilter();
  const djHigh = makeMockBiquadFilter();
  djLow.type = 'lowpass';
  djHigh.type = 'highpass';
  const perf = new Performance(
    ctx as unknown as AudioContext,
    clock,
    bus,
    djLow as unknown as BiquadFilterNode,
    djHigh as unknown as BiquadFilterNode,
    timer,
  );
  return { ctx, clock, bus, djLow, djHigh, perf, timer };
}

/** Last detune (cents) a side was retargeted to, or null if it was never touched. */
const targetedTo = (node: { detune: { setTargetAtTime: { mock: { calls: unknown[][] } } } }) =>
  (node.detune.setTargetAtTime.mock.calls.at(-1)?.[0] as number | undefined) ?? null;

// performance.md REQ-a-seek-re-anchors-stutter — the stutter window is anchored to an ABSOLUTE step, so
// a playhead jump would otherwise be folded back into the old window.
describe('Performance stutter re-anchor on seek', () => {
  it('re-anchors to the new position instead of replaying the old window', () => {
    const { clock, perf } = makePerf();
    clock.step = 4;
    perf.setStutterSize(2);
    perf.setStutter(true);            // anchor = 4 → the window is [4, 6)
    expect(perf.mapStep(9)).toBe(5);  // folded back into the old window

    clock.fireSeek(40);
    expect(perf.mapStep(40)).toBe(40);
    expect(perf.mapStep(41)).toBe(41);
    expect(perf.mapStep(42)).toBe(40); // a fresh window at the new position
  });

  it('handles a backwards jump (the case that used to replay forever)', () => {
    const { clock, perf } = makePerf();
    clock.step = 100;
    perf.setStutterSize(4);
    perf.setStutter(true);
    clock.fireSeek(8);
    expect(perf.mapStep(8)).toBe(8);
    expect(perf.mapStep(11)).toBe(11);
    expect(perf.mapStep(12)).toBe(8);
  });

  it('re-anchors on a transport start too (regression #262)', () => {
    const { clock, perf } = makePerf();
    clock.step = 40;
    perf.setStutterSize(4);
    perf.setStutter(true);
    clock.fireStop();
    clock.fireStart(0);
    expect(perf.mapStep(0)).toBe(0);
    expect(perf.mapStep(5)).toBe(1);
  });

  it('changes nothing while stutter is off (mapStep stays the identity)', () => {
    const { clock, perf } = makePerf();
    clock.fireSeek(37);
    expect(perf.mapStep(5)).toBe(5);
    expect(perf.mapStep(99)).toBe(99);
  });
});

describe('Performance.setFill', () => {
  it('toggles the fillActive flag the machines read', () => {
    const { perf } = makePerf();
    expect(perf.fillActive).toBe(false);
    perf.setFill(true);
    expect(perf.fillActive).toBe(true);
    perf.setFill(false);
    expect(perf.fillActive).toBe(false);
  });
});

describe('Performance.setDjFilter', () => {
  it('rests both sides transparent near zero', () => {
    const { perf, djLow, djHigh } = makePerf();
    perf.setDjFilter(0);
    expect(targetedTo(djLow)).toBe(0);
    expect(targetedTo(djHigh)).toBe(0);
  });

  it('dives the lowpass side for negative values, leaving the highpass at rest', () => {
    const { perf, djLow, djHigh } = makePerf();
    perf.setDjFilter(-0.5);
    expect(targetedTo(djLow)).toBeCloseTo(DJ_LP_SPAN_CENTS * 0.5); // swept down from open
    expect(targetedTo(djHigh)).toBe(0);                            // transparent
  });

  it('raises the highpass side for positive values, leaving the lowpass open', () => {
    const { perf, djLow, djHigh } = makePerf();
    perf.setDjFilter(0.5);
    expect(targetedTo(djHigh)).toBeCloseTo(DJ_HP_SPAN_CENTS * 0.5);
    expect(targetedTo(djLow)).toBe(0);
  });

  /**
   * REQ-the-dj-filter-is-a-series-pair, regression. This is the whole point of the pair: a motion lane whose
   * anchors straddle centre used to flip a live biquad's type six times a bar,
   * and each flip swapped the coefficients under the filter's own state — a click
   * on the master bus, heard on every voice.
   */
  it('never reassigns either filter type while sweeping through centre', () => {
    const { perf, djLow, djHigh } = makePerf();
    for (let x = -1; x <= 1.0001; x += 0.01) perf.setDjFilter(Number(x.toFixed(3)));
    expect(djLow.type).toBe('lowpass');
    expect(djHigh.type).toBe('highpass');
  });

  it('is a no-op while a Filter Drop is held', () => {
    const { perf, djLow } = makePerf();
    perf.setDrop(true); // drop now owns the lowpass side
    vi.clearAllMocks();
    perf.setDjFilter(0.8);
    expect(djLow.detune.setTargetAtTime).not.toHaveBeenCalled();
  });

  /**
   * REQ-the-dj-sweep-rides-detune, regression — the Firefox crackle. v6 cancelled both params and
   * re-issued a scheduled ramp on every write; with the nodes seeded by `.value`
   * the cancel left NO preceding event, and Gecko restarts such a ramp from the
   * constructed value rather than the one the automation had reached. At the
   * motion loop's 60 Hz that is a sawtooth on the master bus.
   */
  it('never cancels automation, however often it is written', () => {
    const { perf, djLow, djHigh } = makePerf();
    for (let x = -1; x <= 1.0001; x += 0.01) perf.setDjFilter(Number(x.toFixed(3)));
    for (const node of [djLow, djHigh]) {
      expect(node.detune.cancelScheduledValues).not.toHaveBeenCalled();
      expect(node.Q.cancelScheduledValues).not.toHaveBeenCalled();
      expect(node.frequency.cancelScheduledValues).not.toHaveBeenCalled();
    }
  });

  it('sweeps detune and never writes either frequency (REQ-the-dj-sweep-rides-detune)', () => {
    const { perf, djLow, djHigh } = makePerf();
    for (let x = -1; x <= 1.0001; x += 0.01) perf.setDjFilter(Number(x.toFixed(3)));
    expect(djLow.detune.setTargetAtTime).toHaveBeenCalled();
    expect(djHigh.detune.setTargetAtTime).toHaveBeenCalled();
    for (const node of [djLow, djHigh]) {
      expect(node.frequency.setTargetAtTime).not.toHaveBeenCalled();
      expect(node.frequency.setValueAtTime).not.toHaveBeenCalled();
      expect(node.frequency.exponentialRampToValueAtTime).not.toHaveBeenCalled();
      expect(node.frequency.linearRampToValueAtTime).not.toHaveBeenCalled();
    }
  });

  /**
   * REQ-the-dj-sweep-rides-detune — only one side moves per gesture, so the resting side must not be
   * rewritten once per value. v6 drove both on every call, doubling the
   * automation churn on the bus every voice passes through.
   */
  it('does not rewrite a side whose target has not changed', () => {
    const { perf, djHigh } = makePerf();
    perf.setDjFilter(0);                       // both sides commanded to rest
    const afterRest = djHigh.detune.setTargetAtTime.mock.calls.length;
    for (let i = 1; i <= 20; i++) perf.setDjFilter(-i / 20); // lowpass side only
    expect(djHigh.detune.setTargetAtTime.mock.calls.length).toBe(afterRest);
  });
});

describe('Performance.setDrop', () => {
  it('dives the lowpass side on press and restores on release', () => {
    const { perf, bus, djLow, djHigh } = makePerf();
    // Park the knob in highpass so the drop has to override it. The release reads
    // the bus back (that is how the Engine drives it), so set both.
    bus.set('fx.djfilter', 0.5);
    perf.setDjFilter(0.5);
    perf.setDrop(true);
    expect(targetedTo(djLow)).toBeCloseTo(DJ_DROP_CENTS);
    expect(djLow.Q.setTargetAtTime).toHaveBeenLastCalledWith(9, expect.any(Number), expect.any(Number));
    // REQ-filter-drop-is-momentary: the drop overrides the knob, so the highpass side opens back out
    // rather than band-passing the dive.
    expect(targetedTo(djHigh)).toBe(0);

    vi.clearAllMocks();
    perf.setDrop(false); // returns to the knob position → highpass again
    expect(targetedTo(djLow)).toBe(0);
    expect(targetedTo(djHigh)).toBeCloseTo(DJ_HP_SPAN_CENTS * 0.5);
  });

  // REQ-the-dj-sweep-rides-detune — v6 pinned the dive's start at `Math.max(f.value, 400)`, so from a
  // knob already parked at 130 Hz it jumped *up* to 400 Hz instantaneously: a
  // coefficient step, i.e. the click REQ-the-dj-filter-is-a-series-pair exists to abolish. It also read a
  // live `.value`, which Gecko does not keep current under automation.
  it('glides the dive from wherever the filter is, with no jump and no .value read', () => {
    const { perf, bus, djLow } = makePerf();
    bus.set('fx.djfilter', -1); // knob already at the bottom of the lowpass sweep
    perf.setDjFilter(-1);
    perf.setDrop(true);
    expect(djLow.frequency.setValueAtTime).not.toHaveBeenCalled();
    expect(djLow.detune.setValueAtTime).not.toHaveBeenCalled();
    expect(djLow.detune.cancelScheduledValues).not.toHaveBeenCalled();
    expect(targetedTo(djLow)).toBeCloseTo(DJ_DROP_CENTS);
  });
});

describe('Performance.setTapeStop', () => {
  let now = 0;
  afterEach(() => vi.unstubAllGlobals());

  /** The ramp is timed by `performance.now()`; the injected timer only wakes it. */
  function stubNow() {
    vi.stubGlobal('performance', { now: () => now });
  }

  /** One wakeup far past the ramp's end, so the ease lands on its endpoint. */
  function finish(timer: ReturnType<typeof makeFakeTimer>) {
    now += 100000;
    timer.fire();
  }

  it('ramps the BPM and pitch down on press', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    const setBpm = vi.spyOn(clock, 'setBpm');

    perf.setTapeStop(true);
    finish(timer);
    expect(setBpm).toHaveBeenLastCalledWith(20); // dives to the floor BPM
    expect(bus.get('master.pitchBend')).toBe(-1); // and bends pitch fully down
    expect(timer.running).toBe(false);            // and the timer is released
  });

  it('recovers the BPM and pitch on release', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    perf.setTapeStop(true);
    finish(timer);
    const setBpm = vi.spyOn(clock, 'setBpm');

    perf.setTapeStop(false);
    finish(timer);
    expect(setBpm).toHaveBeenLastCalledWith(120); // back to the original BPM
    expect(bus.get('master.pitchBend')).toBe(0);
    expect(timer.running).toBe(false);
  });

  it('lands on a tempo set during the recovery (REQ-tape-stop-ramps-bpm-and-pitch, regression)', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    perf.setTapeStop(true);
    finish(timer);
    perf.setTapeStop(false);
    now += 100;
    timer.fire();
    bus.set('transport.bpm', 90);
    finish(timer);
    expect(clock.bpm).toBe(90);
  });

  // performance.md REQ-tape-stop-ramps-bpm-and-pitch (regression): it used to end at 0.
  it('gives a held pitch wheel back', () => {
    now = 1000;
    stubNow();
    const { perf, bus, timer } = makePerf();
    bus.set('master.pitchBend', 0.5);
    perf.setTapeStop(true);
    finish(timer);
    expect(bus.get('master.pitchBend')).toBe(-1);
    perf.setTapeStop(false);
    finish(timer);
    expect(bus.get('master.pitchBend')).toBe(0.5);
  });

  it('a wheel moved during the dive is where the recovery lands', () => {
    now = 1000;
    stubNow();
    const { perf, bus, timer } = makePerf();
    perf.setTapeStop(true);
    finish(timer);
    bus.set('master.pitchBend', 0.25);
    expect(bus.get('master.pitchBend')).toBe(-1); // the tape is what is heard
    perf.setTapeStop(false);
    finish(timer);
    expect(bus.get('master.pitchBend')).toBe(0.25);
  });

  // param-holds.md REQ-the-top-hold-is-heard (regression): the two alternated every
  // frame, and a lane that started mid-dive left the bend down after Stop.
  it('is heard over a motion lane on the bend, and leaves it at 0', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    const patterns = new PatternStore();
    const motion = new MotionMachine(
      clock, patterns, new Arrangement(patterns, clock), new XyPadStore(), bus, { raf: () => 0, caf: () => {} },
    );
    motion.setEnabled(true);
    motion.setTrackSlide(0, false);
    patterns.setMotionTrackParam(0, 'master.pitchBend');
    patterns.setMotionTrackStep(0, 0, { on: true, v: 0.75 }); // +0.5
    clock.fireStart();
    perf.setTapeStop(true);
    now += 500;
    timer.fire();
    const dive = bus.get('master.pitchBend');
    expect(dive).toBeLessThan(-0.5);
    clock.fireTick(0);
    motion.frame(0); // the lane starts mid-dive
    expect(bus.get('master.pitchBend')).toBe(dive);
    finish(timer);
    perf.setTapeStop(false);
    finish(timer);
    expect(bus.get('master.pitchBend')).toBeCloseTo(0.5, 6); // the lane has it back
    clock.fireStop();
    expect(bus.get('master.pitchBend')).toBe(0);
  });

  it('owns the tempo from the press to the end of the recovery (REQ-tape-stop-owns-the-tempo)', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    // The Engine's gate, as engine.ts wires it.
    bus.subscribe('transport.bpm', (b) => { if (!perf.ownsTempo) clock.setBpm(b); });
    expect(perf.ownsTempo).toBe(false);
    perf.setTapeStop(true);
    finish(timer);
    bus.set('transport.bpm', 90);
    expect(clock.bpm).toBe(20);
    perf.setTapeStop(false);
    expect(perf.ownsTempo).toBe(true);
    finish(timer);
    expect(clock.bpm).toBe(90);
    expect(perf.ownsTempo).toBe(false);
  });

  it('never fires the change signal (param-holds.md REQ-a-hold-is-not-an-edit)', () => {
    now = 1000;
    stubNow();
    const { perf, bus, timer } = makePerf();
    const edits = vi.fn();
    bus.onChange(edits);
    perf.setTapeStop(true);
    finish(timer);
    perf.setTapeStop(false);
    finish(timer);
    expect(edits).not.toHaveBeenCalled();
  });

  it('gates the clock ramp while slaved: pitch bends but the clock is never set', () => {
    now = 1000;
    stubNow();
    const { perf, clock, bus, timer } = makePerf();
    perf.clockRampAllowed = () => false; // as the Engine sets it while slaved
    const setBpm = vi.spyOn(clock, 'setBpm');

    perf.setTapeStop(true);
    finish(timer);
    expect(setBpm).not.toHaveBeenCalled();        // per-frame ramp skipped
    expect(bus.get('master.pitchBend')).toBe(-1); // pitch still bends fully down

    perf.setTapeStop(false);
    finish(timer);
    expect(setBpm).not.toHaveBeenCalled();        // the restore is skipped too
    expect(bus.get('master.pitchBend')).toBe(0);  // pitch still recovers
  });

  // performance.md REQ-tape-stop-ramps-bpm-and-pitch (v9, regression) — rAF is
  // suspended for a hidden document, and the ramp used to be driven by it, so a
  // Tape Stop caught by a tab switch froze mid-gesture. Here rAF never fires at
  // all, exactly as in a hidden tab, and both ramps must still complete.
  it('finishes in a hidden tab, where rAF never fires (v9, regression)', () => {
    now = 1000;
    stubNow();
    vi.stubGlobal('requestAnimationFrame', () => 1); // accepted, never called back
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const { perf, clock, bus, timer } = makePerf();

    perf.setTapeStop(true);
    finish(timer);
    expect(clock.bpm).toBe(20);
    expect(bus.get('master.pitchBend')).toBe(-1);

    perf.setTapeStop(false);
    finish(timer);
    expect(clock.bpm).toBe(120);
    expect(bus.get('master.pitchBend')).toBe(0);
  });

  // performance.md REQ-tape-stop-ramps-bpm-and-pitch (v8, regression) — the ramps
  // above jump straight to their ends, so an early release was never exercised.
  // These step real ~16 ms wakeups.
  describe('released or re-pressed mid-ramp', () => {
    function build() {
      stubNow();
      const { perf, clock, timer } = makePerf();
      const bpms: number[] = [];
      const set = clock.setBpm.bind(clock);
      clock.setBpm = (b: number) => { bpms.push(b); set(b); };
      const run = (ms: number): void => {
        const end = now + ms;
        while (now < end) {
          now += 16;
          timer.fire();
        }
      };
      return { perf, clock, bpms, run };
    }

    it('an early release recovers from where the dive got to, never dipping first', () => {
      now = 1000;
      const { perf, clock, bpms, run } = build();
      perf.setTapeStop(true);
      run(200); // part of the 650 ms dive
      const reached = clock.bpm;
      expect(reached).toBeLessThan(120);
      expect(reached).toBeGreaterThan(100);

      bpms.length = 0;
      perf.setTapeStop(false);
      run(600);
      // The bug: the first release frame was ~27 BPM — a lurch to the floor.
      expect(Math.min(...bpms)).toBeGreaterThanOrEqual(reached - 1e-9);
      for (let i = 1; i < bpms.length; i++) expect(bpms[i]!).toBeGreaterThanOrEqual(bpms[i - 1]! - 1e-9);
      expect(bpms.at(-1)).toBe(120);
    });

    it('a press mid-recovery dives from wherever the recovery had reached', () => {
      now = 1000;
      const { perf, clock, bpms, run } = build();
      perf.setTapeStop(true);
      run(700); // all the way down
      perf.setTapeStop(false);
      run(100); // part of the way back up
      const reached = clock.bpm;
      expect(reached).toBeGreaterThan(20);
      expect(reached).toBeLessThan(120);

      bpms.length = 0;
      perf.setTapeStop(true);
      run(100);
      // The mirror fault: the press jumped straight back to 120 first.
      expect(Math.max(...bpms)).toBeLessThanOrEqual(reached + 1e-9);
    });
  });
});
