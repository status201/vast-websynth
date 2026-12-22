import { describe, it, expect, vi } from 'vitest';
import { MotionMachine } from '../../../src/audio/transport/motion-machine';
import { Arrangement } from '../../../src/audio/transport/arrangement';
import { PatternStore, SEQ_LENGTH, MOTION_TRACK_COUNT } from '../../../src/state/patterns';
import { LANE_RATES } from '../../../src/state/meter';
import { ParamBus, registerDefaults } from '../../../src/state/params';
import { XyPadStore } from '../../../src/state/xy-pad';
import { Song } from '../../../src/state/song';
import { fromNorm, toNorm } from '../../../src/utils/taper';
import {
  MOTION_LANE_COUNT, MOTION_XY_LANE, motionLaneMuteId, motionTrackLane,
} from '../../../src/state/motion-lanes';
import { TestClock } from './test-clock';

/**
 * MotionMachine against a real ParamBus + Arrangement and the synchronous
 * TestClock. The rAF loop is bypassed: tests drive `frame(now)` directly
 * (the loop's only job is calling it), with no-op raf/caf injected.
 */
function build() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  const clock = new TestClock();
  const arrangement = new Arrangement(patterns, clock);
  const xy = new XyPadStore(); // defaults: x=filter.cutoff, y=filter.resonance
  const machine = new MotionMachine(clock, patterns, arrangement, xy, bus, {
    raf: () => 0,
    caf: () => {},
  });
  return { bus, patterns, clock, arrangement, xy, machine };
}

/** Set an anchor on the edit bank. */
function anchor(patterns: PatternStore, step: number, x: number, y: number): void {
  patterns.setMotionStep(step, { on: true, x, y });
}

const STEP_DUR = 60 / 120 / 4; // TestClock default BPM

describe('MotionMachine', () => {
  it('does nothing while disabled or when the bank has no anchors', () => {
    const { bus, patterns, clock, machine } = build();
    const before = bus.get('filter.cutoff');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);           // disabled
    machine.setEnabled(true);
    machine.frame(0);           // enabled but empty bank
    expect(bus.get('filter.cutoff')).toBe(before);
    anchor(patterns, 0, 0.5, 0.5);
    machine.frame(0);           // now it writes
    expect(bus.get('filter.cutoff')).not.toBe(before);
  });

  it('step mode writes the anchor value at the step and holds it', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    machine.setSlide(false);
    anchor(patterns, 0, 0, 0);      // norm 0 on both axes
    anchor(patterns, 8, 1, 1);      // norm 1
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    const defX = bus.def('filter.cutoff')!;
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0));
    // Mid-gap: still the step-0 value.
    machine.frame(4 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0));
    // Past the step-8 anchor (the tick advances the position reference).
    for (let i = 1; i <= 8; i++) clock.fireTick(i * STEP_DUR);
    machine.frame(8 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 1));
  });

  it('slide mode interpolates between anchors at sub-step times', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    anchor(patterns, 0, 0, 0);
    anchor(patterns, 8, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    // Halfway to step 8 (4 steps after tick 0) → norm 0.5 on both axes.
    machine.frame(4 * STEP_DUR);
    const defX = bus.def('filter.cutoff')!;
    const defY = bus.def('filter.resonance')!;
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(defX, 0.5), 6);
    expect(bus.get('filter.resonance')).toBeCloseTo(fromNorm(defY, 0.5), 6);
  });

  it('restores every touched param to its pre-play value on stop', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    const cutoff0 = bus.get('filter.cutoff');
    const res0 = bus.get('filter.resonance');
    anchor(patterns, 0, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0);
    clock.fireStop();
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
    expect(bus.get('filter.resonance')).toBe(res0);
  });

  it('restores baselines when the machine is disabled mid-play', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    const cutoff0 = bus.get('filter.cutoff');
    anchor(patterns, 0, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    machine.setEnabled(false);
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
  });

  // motion-sequencer.md REQ-a-load-or-an-edit-rebaselines (v19, regression): Stop restored the value
  // from BEFORE a mid-play load, so the old song's cutoff came back inside the new one.
  describe('a load or an edit mid-play is the new baseline', () => {
    function automating() {
      const r = build();
      r.machine.setEnabled(true);
      anchor(r.patterns, 0, 1, 1); // drives cutoff + resonance (the XY defaults)
      r.clock.fireStart();
      r.clock.fireTick(0);
      r.machine.frame(0);
      return r;
    }

    it('a song load (resetDefaults + restore) — Stop keeps the new song\'s value', () => {
      const { bus, clock, machine } = automating();
      bus.resetDefaults();
      bus.restore({ 'filter.cutoff': 40 });
      machine.frame(0.01); // motion still wins while playing
      expect(bus.get('filter.cutoff')).not.toBe(40);
      clock.fireStop();
      expect(bus.get('filter.cutoff')).toBe(40);
      // resonance was not in the file: back to the DEFAULT the load set, not the old song's
      expect(bus.get('filter.resonance')).toBe(bus.def('filter.resonance')!.default);
    });

    it('a sparse preset re-baselines only what it names', () => {
      const { bus, clock } = automating();
      const res0 = 2.5;
      bus.set('filter.resonance', res0); // a user edit: resonance's baseline is now 2.5
      bus.restore({ 'filter.cutoff': 55 });
      clock.fireStop();
      expect(bus.get('filter.cutoff')).toBe(55);
      expect(bus.get('filter.resonance')).toBe(res0);
    });

    it('a knob turned on an automated param is what Stop returns to', () => {
      const { bus, clock } = automating();
      bus.set('filter.cutoff', 70); // the user, through the change signal
      clock.fireStop();
      expect(bus.get('filter.cutoff')).toBe(70);
    });
  });

  // motion-sequencer.md REQ-a-capture-mid-play-stores-the-baselines (regression): a save taken
  // mid-play stored the momentary automated values, so the reloaded song sounded different.
  describe('a capture mid-play stores the baselines, not the automated values', () => {
    function automating() {
      const r = build();
      r.bus.set('filter.cutoff', 60);
      r.machine.setEnabled(true);
      anchor(r.patterns, 0, 1, 1); // drives cutoff + resonance (the XY defaults)
      r.clock.fireStart();
      r.clock.fireTick(0);
      r.machine.frame(0);
      return r;
    }

    it('snapshot() and Song.capture report the pre-play value while get() stays live', () => {
      const { bus, patterns, arrangement, xy } = automating();
      const live = bus.get('filter.cutoff');
      expect(live).not.toBe(60); // automation took over
      expect(bus.snapshot()['filter.cutoff']).toBe(60);
      expect(bus.get('filter.cutoff')).toBe(live);
      const file = Song.capture(bus, patterns, arrangement, 'Mid-play', xy);
      expect(file.params['filter.cutoff']).toBe(60);
      expect(file.params['filter.resonance']).toBe(bus.def('filter.resonance')!.default);
    });

    it('a knob turned mid-play is what the capture stores', () => {
      const { bus, machine } = automating();
      bus.touch('filter.cutoff');
      bus.set('filter.cutoff', 75); // the user, on the knob
      machine.frame(0.01);
      expect(bus.get('filter.cutoff')).toBe(75);
      expect(bus.snapshot()['filter.cutoff']).toBe(75);
      bus.untouch('filter.cutoff');
      machine.frame(0.02);          // motion has the live value again
      expect(bus.get('filter.cutoff')).not.toBe(75);
      expect(bus.snapshot()['filter.cutoff']).toBe(75);
    });

    it('once stopped, the snapshot is the live state exactly', () => {
      const { bus, clock } = automating();
      clock.fireStop();
      const live = Object.fromEntries(bus.ids().map((id) => [id, bus.get(id)]));
      expect(bus.snapshot()).toEqual(live);
    });
  });

  // motion-sequencer.md REQ-a-jump-moves-motion-when-heard — a seek moves the position and NOTHING else.
  // Copying onStop's reset here (the obvious mistake, since the two hooks sit
  // side by side) would lose the user's original sound for the whole session.
  it('keeps the baselines across a seek, so stop still restores the ORIGINAL value', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    const cutoff0 = bus.get('filter.cutoff');
    anchor(patterns, 0, 1, 1);
    anchor(patterns, 8, 0, 0);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0); // automation took over

    clock.fireSeek(8);
    clock.fireTick(STEP_DUR * 8);
    machine.frame(STEP_DUR * 8);

    clock.fireStop();
    // Not "whatever automation had written when we seeked" — the pre-play value.
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
  });

  // The clock announces a wrap as soon as it has scheduled the loop's last step,
  // up to a look-ahead before that step sounds. Emptying the latch there froze
  // the sweep, then ran the loop's first cell early, on every pass.
  describe('a loop wrap (REQ-a-jump-moves-motion-when-heard, regression)', () => {
    /** Bar 0 fully scheduled, its wrap announced, and step 0 queued for 16 steps in. */
    function wrapped(steps = 16) {
      const rig = build();
      rig.machine.setEnabled(true);
      anchor(rig.patterns, 0, 0, 0);
      anchor(rig.patterns, 15, 1, 1);
      rig.clock.fireStart();
      for (let i = 0; i < steps; i++) rig.clock.fireTick(i * STEP_DUR);
      const at = (step: number): number => {
        rig.machine.frame(step * STEP_DUR);
        return rig.bus.get('filter.cutoff');
      };
      return { ...rig, at };
    }

    it('keeps following the heard cells between the announcement and the wrap', () => {
      const plain = wrapped();
      const loop = wrapped();
      loop.clock.fireSeek(0);
      for (const s of [14.2, 14.6, 14.9, 15]) expect(loop.at(s), `step ${s}`).toBe(plain.at(s));
      loop.clock.fireTick(16 * STEP_DUR); // the loop's first cell, queued early
      expect(loop.at(15.3)).toBe(plain.at(15.3));
    });

    it('hands over to the first cell when it sounds', () => {
      const { bus, clock, at } = wrapped();
      clock.fireSeek(0);
      clock.fireTick(16 * STEP_DUR);
      expect(at(16)).toBeCloseTo(fromNorm(bus.def('filter.cutoff')!, 0), 6);
    });

    it('never runs the old position past the jump on a lane coarser than a tick', () => {
      const { bus, patterns, clock, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      machine.lane.setRate(LANE_RATES.findIndex((r) => r.label === '1/4'));
      anchor(patterns, 0, 0, 0);
      anchor(patterns, 1, 1, 1);
      anchor(patterns, 2, 0.5, 0.5);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      clock.fireTick(0);
      clock.fireSeek(6); // mid-cell: the lane's next onset is step 8
      clock.fireTick(STEP_DUR);
      machine.frame(0.5 * STEP_DUR);
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0), 6);
      clock.fireTick(2 * STEP_DUR);
      clock.fireTick(3 * STEP_DUR); // step 8, cell 2
      machine.frame(2 * STEP_DUR);  // inside cell 1 at the new position
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 1), 6);
    });
  });

  // #213: a demo clicked mid-play was reported to miss its first bar of motion.
  // What a load does to the transport, through the real Song.apply and Arrangement:
  // apply mid-bar, then the seek to the top (song-mode.md REQ-a-load-lands-on-bar-one).
  it("a song applied mid-play plays its motion from bar 1's first cell (regression #213)", () => {
    const incoming = build();
    incoming.bus.set('motion.on', 1);
    anchor(incoming.patterns, 0, 1, 1);
    incoming.arrangement.setMotionChain([0], true);
    const file = Song.capture(incoming.bus, incoming.patterns, incoming.arrangement, 'Incoming', incoming.xy);

    const { bus, patterns, clock, arrangement, xy, machine } = build();
    machine.setEnabled(true);
    arrangement.setMotionChain([-1, -1], true); // the outgoing song's motion rests
    clock.fireStart();
    for (let i = 0; i < 6; i++) clock.fireTick(i * STEP_DUR); // mid-bar
    expect(arrangement.motionResting).toBe(true);

    Song.apply(file, bus, patterns, arrangement, xy);
    clock.fireSeek(0);
    clock.fireTick(6 * STEP_DUR); // bar 1, step 0 of the incoming song
    expect(arrangement.motionResting).toBe(false);
    machine.frame(6 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(bus.def('filter.cutoff')!, 1), 6);
  });

  it('lands on the new position after a seek, so no value glides across the jump', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    anchor(patterns, 0, 0, 0);
    anchor(patterns, 8, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);

    // Jump to the far anchor: the first frame after the jump is heard lands ON
    // the new position's curve value, not on a glide from step 0's anchor.
    clock.fireSeek(8);
    clock.fireTick(STEP_DUR * 8);
    machine.frame(STEP_DUR * 8);

    const defX = bus.def('filter.cutoff')!;
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(defX, 1), 6);
  });

  it('resolves per-bank assignment overrides with per-axis fallback', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    // Bank A overrides only x → fx.delay.mix; y falls back to the pad's param.
    patterns.setMotionAssign({ x: 'fx.delay.mix' });
    anchor(patterns, 0, 1, 1);
    const delay0 = bus.get('fx.delay.mix');
    const cutoff0 = bus.get('filter.cutoff');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).not.toBe(delay0);
    expect(bus.get('filter.cutoff')).toBe(cutoff0);              // x went elsewhere
    expect(bus.get('filter.resonance')).toBe(bus.def('filter.resonance')!.max); // y fallback
    // Stop restores params from BOTH assignments' history.
    clock.fireStop();
    expect(bus.get('fx.delay.mix')).toBe(delay0);
  });

  it('writes nothing while the arrangement lane rests', () => {
    const { bus, patterns, clock, arrangement, machine } = build();
    machine.setEnabled(true);
    anchor(patterns, 0, 1, 1);
    arrangement.setMotionChain([-1], true); // REST bar
    const cutoff0 = bus.get('filter.cutoff');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
  });

  it('rest gate waits for the audible bar boundary (regression: look-ahead froze the wrong value)', () => {
    const { bus, patterns, clock, arrangement, machine } = build();
    machine.setEnabled(true);
    machine.setSlide(false);
    anchor(patterns, 12, 1, 1);   // high plateau
    anchor(patterns, 15, 0, 0);   // the "come back down" anchor
    arrangement.setMotionChain([0, -1], true); // bank A, then a REST bar
    const defX = bus.def('filter.cutoff')!;
    clock.fireStart();
    for (let i = 0; i <= 15; i++) clock.fireTick(i * STEP_DUR);
    machine.frame(14.5 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 1)); // anchor-12 hold
    // The rest bar's first tick arrives scheduled ahead of its audible time;
    // the arrangement flips motionResting NOW, but step 15 hasn't sounded yet.
    clock.fireTick(16 * STEP_DUR);
    machine.frame(15.5 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0)); // anchor 15 still writes
    // From the audible boundary on, the rest holds (no further writes).
    machine.frame(16.5 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0));
  });

  it('bank switches apply at the audible bar boundary, not at schedule time', () => {
    const { bus, patterns, clock, arrangement, machine } = build();
    machine.setEnabled(true);
    machine.setSlide(false);
    anchor(patterns, 0, 1, 1);                 // bank A: high
    patterns.setMotionEditBank(1);
    anchor(patterns, 0, 0, 0);                 // bank B: low
    patterns.setMotionEditBank(0);
    arrangement.setMotionChain([0, 1], true);
    const defX = bus.def('filter.cutoff')!;
    clock.fireStart();
    for (let i = 0; i <= 15; i++) clock.fireTick(i * STEP_DUR);
    // Bank B's first tick arrives ahead of time; frames before its `when`
    // must still evaluate bank A.
    clock.fireTick(16 * STEP_DUR);
    machine.frame(15.9 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 1));
    machine.frame(16 * STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0));
  });

  // motion-sequencer.md v18 — the playhead under swing and at high tempo. These
  // drive the clock the way the real one does: every tick handed over up to the
  // 100 ms look-ahead before it sounds, at its swung time.
  describe('the playhead against real look-ahead (v18)', () => {
    const LOOKAHEAD = 0.1;

    /** Run frames every `frameS` up to `untilS`, ticking the clock ahead of each. */
    function play(
      clock: TestClock,
      machine: MotionMachine,
      untilS: number,
      frameS: number,
      onFrame: (now: number) => void,
    ): void {
      const dur = clock.sixteenthDuration();
      let next = 0;
      for (let now = 0; now <= untilS + 1e-9; now += frameS) {
        while (next * dur <= now + LOOKAHEAD) {
          clock.fireTick(next * dur + clock.swingOffset(clock.step));
          next++;
        }
        machine.frame(now);
        onFrame(now);
      }
    }

    it('a slide stays a line under swing (REQ-the-motion-playhead-follows-the-swung-grid, regression)', () => {
      const { bus, patterns, clock, machine } = build();
      clock.swing = 1;
      machine.setEnabled(true);
      anchor(patterns, 0, 0, 0);
      anchor(patterns, 15, 1, 1);
      clock.fireStart();
      const defX = bus.def('filter.cutoff')!;
      const dur = clock.sixteenthDuration();

      // The bug: the value stepped back ~0.03 at every odd 16th and leapt
      // forward at every even one. A straight sweep must never go down.
      const seen: number[] = [];
      play(clock, machine, 14 * dur, 0.005, () => seen.push(toNorm(defX, bus.get('filter.cutoff'))));
      for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]! - 1e-9);

      // …and it passes each cell's anchor-line value exactly at that cell's
      // swung onset: an odd cell sounds half a 16th late at swing 1.
      const odd = 5;
      const onset = odd * dur + clock.swingOffset(odd);
      machine.frame(onset);
      expect(toNorm(defX, bus.get('filter.cutoff'))).toBeCloseTo(odd / 15, 6);
    });

    it('straight time is unchanged (REQ-the-motion-playhead-follows-the-swung-grid, back-compat)', () => {
      const { bus, patterns, clock, machine } = build();
      machine.setEnabled(true);
      anchor(patterns, 0, 0, 0);
      anchor(patterns, 15, 1, 1);
      clock.fireStart();
      const defX = bus.def('filter.cutoff')!;
      const dur = clock.sixteenthDuration();
      // The pre-v18 position, idx + (now - when) / cellDur, is now / dur here.
      play(clock, machine, 14 * dur, 0.01, (now) => {
        expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(defX, now / dur / 15), 9);
      });
    });

    it('a bank switch lands on the heard boundary at 400 BPM (REQ-the-governing-cell-is-the-latest-heard, regression)', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      clock.setBpm(400); // a 16th is 37.5 ms, so ~3 ticks sit inside the look-ahead
      machine.setEnabled(true);
      machine.setSlide(false);
      anchor(patterns, 0, 1, 1);                 // bank A: high
      patterns.setMotionEditBank(1);
      anchor(patterns, 0, 0, 0);                 // bank B: low
      patterns.setMotionEditBank(0);
      arrangement.setMotionChain([0, 1], true);
      clock.fireStart();
      const defX = bus.def('filter.cutoff')!;
      const dur = clock.sixteenthDuration();

      // 20 ms before bank B's first tick sounds: tick 15 is being heard, while
      // ticks 16 and 17 (bank B) are both already queued. The old loop took the
      // tick before the newest — 16, bank B — and switched early.
      let before = NaN;
      play(clock, machine, 16 * dur - 0.02, 0.005, () => { before = bus.get('filter.cutoff'); });
      expect(before).toBe(fromNorm(defX, 1));
      machine.frame(16 * dur);
      expect(bus.get('filter.cutoff')).toBe(fromNorm(defX, 0));
    });
  });

  describe('bar-line carry across banks (REQ-cross-bank-carry)', () => {
    /** Fill bank `i` with anchors (+ an optional assign), restoring the edit bank. */
    function fill(
      patterns: PatternStore,
      i: number,
      anchors: Record<number, number>,
      assign?: { x: string; y: string },
    ): void {
      const edit = patterns.motionEditBank;
      patterns.setMotionEditBank(i);
      for (const [s, y] of Object.entries(anchors)) anchor(patterns, Number(s), y, y);
      if (assign) patterns.setMotionAssign(assign);
      patterns.setMotionEditBank(edit);
    }

    /**
     * Drive the clock forward to absolute step position `pos` (fractional) and
     * evaluate one frame there. Ticks are fired once each, as the transport does.
     */
    function driver(clock: TestClock, machine: MotionMachine) {
      let next = 0;
      return (pos: number): void => {
        for (; next <= Math.floor(pos); next++) clock.fireTick(next * STEP_DUR);
        machine.frame(pos * STEP_DUR);
      };
    }
    const bar = (n: number, step: number): number => n * SEQ_LENGTH + step;

    // The reported bug: a delay throw built at the end of one bank, handed to the
    // next. Pre-v3 the final 16th raced back to the *same* bank's first anchor.
    const D = { 0: 0.13, 10: 0.13, 14: 0.58, 15: 0.53 };
    const A = { 0: 0.55, 7: 0.52, 13: 0.16, 15: 0.13 };

    it('holds the throw into the next bank instead of collapsing to its own opening', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      fill(patterns, 0, D);
      fill(patterns, 1, A);
      arrangement.setMotionChain([0, 1], true);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      const frameAt = driver(clock, machine);
      // Deep into bank D's final step: climbing toward A's opening, not diving.
      frameAt(bar(0, 15.5));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.54), 6);
      // …and bank A opens exactly where D left off.
      frameAt(bar(1, 0));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.55), 6);
    });

    it('holds the last anchor toward an anchorless bank, which then keeps it there', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      fill(patterns, 0, A);              // bank B (index 1) stays empty
      arrangement.setMotionChain([0, 1], true);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      const frameAt = driver(clock, machine);
      frameAt(bar(0, 15.5));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.13), 6);
      // The empty bank writes nothing (REQ-a-bank-with-no-anchors-writes-nothing) — so the value it inherits is A's
      // last anchor, not the 0.55 the old self-wrap sprang back up to.
      frameAt(bar(1, 8));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.13), 6);
    });

    it('does not carry into a bank that drives different params', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      fill(patterns, 0, A);
      fill(patterns, 1, D, { x: 'fx.delay.mix', y: 'fx.delay.mix' });
      arrangement.setMotionChain([0, 1], true);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      // D's anchors are in fx.delay.mix's space — meaningless to ramp toward, so
      // bank A simply holds its own last anchor to the bar line.
      driver(clock, machine)(bar(0, 15.5));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.13), 6);
    });

    it('a chain that repeats one bank still wraps within it (back-compat)', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      anchor(patterns, 4, 0, 0);
      anchor(patterns, 12, 1, 1);
      arrangement.setMotionChain([0, 0], true);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      // The 12→4 wrap spans 8 steps across the bar line; step 0 is halfway.
      driver(clock, machine)(bar(1, 0));
      expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(def, 0.5), 6);
    });
  });

  describe('handover park (v16, REQ-a-bank-parks-at-its-last-anchor)', () => {
    const EIGHTH = LANE_RATES.findIndex((r) => r.label === '1/8');

    /**
     * Gankogui's meter: a 24-tick 12/8 bar under a nine-cell lane of 1/8 — 18
     * ticks, so the lane deliberately does NOT tile the bar (meter.md REQ-each-machine-has-a-loop-length)
     * and a bank's bar cannot end on the lane's last cell. Bank B's bar plays
     * cells 3,4,5,6,7,8,0,1,2,3,4,5 and ends on cell 5.
     */
    function polymetric(machine: MotionMachine, arrangement: Arrangement): void {
      arrangement.setBarTicks(24);
      machine.lane.setBarTicks(24);
      machine.lane.setLen(9);
      machine.lane.setRate(EIGHTH);
    }

    /** Bank B: home, raised, home again — on params nothing else drives. */
    function sweepBank(patterns: PatternStore): void {
      patterns.setMotionEditBank(1);
      anchor(patterns, 0, 0.2, 0.2);
      anchor(patterns, 4, 0.9, 0.9);
      // The author's resting place — deliberately not either param's default,
      // so "parked" can never be confused with "never written".
      anchor(patterns, 8, 0.55, 0.55);
      patterns.setMotionAssign({ x: 'fx.delay.mix', y: 'fx.reverb.mix' });
      patterns.setMotionEditBank(0);
      anchor(patterns, 0, 0.5, 0.5);   // bank A, on the pad's own axes
    }

    /** Fire every tick up to and including `tick`, as the transport does. */
    function ticksTo(clock: TestClock, from: number, tick: number): number {
      for (let i = from; i <= tick; i++) clock.fireTick(i * STEP_DUR);
      return tick + 1;
    }

    it("leaves the outgoing bank on its last anchor, not wherever the bar line fell", () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      polymetric(machine, arrangement);
      sweepBank(patterns);
      arrangement.setMotionChain([0, 1, 0], true);
      const def = bus.def('fx.delay.mix')!;
      clock.fireStart();
      const next = ticksTo(clock, 0, 47);
      // Bank B's bar ends mid-sweep, holding the raised anchor — the bug's cause.
      machine.frame(47.9 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.9), 6);
      // Crossing into bank A, which drives other params entirely: the handover
      // writes bank B's step-8 anchor rather than stranding the sweep.
      ticksTo(clock, next, 48);
      machine.frame(48 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.55), 6);
      expect(bus.get('fx.reverb.mix')).toBeCloseTo(fromNorm(bus.def('fx.reverb.mix')!, 0.55), 6);
      // …and it stays there while bank A plays on.
      machine.frame(56 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.55), 6);
    });

    it('a rest bar parks the bank it interrupts too', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      polymetric(machine, arrangement);
      sweepBank(patterns);
      arrangement.setMotionChain([0, 1, -1], true);
      const def = bus.def('fx.delay.mix')!;
      clock.fireStart();
      const next = ticksTo(clock, 0, 47);
      machine.frame(47.9 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.9), 6);
      // A rest writes nothing of its own, so before v16 the sweep simply froze
      // here for the whole bar.
      ticksTo(clock, next, 48);
      machine.frame(48 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.55), 6);
    });

    it('parks nothing the incoming bar drives itself — the carry is untouched', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);          // slide; a 16-cell lane tiling a 16-tick bar
      anchor(patterns, 0, 0.1, 0.1);
      anchor(patterns, 8, 0.8, 0.8);     // bank A's last anchor
      patterns.setMotionEditBank(1);
      anchor(patterns, 0, 0.2, 0.2);     // bank B opens elsewhere, same axes
      patterns.setMotionEditBank(0);
      arrangement.setMotionChain([0, 1], true);
      const def = bus.def('filter.cutoff')!;
      clock.fireStart();
      const next = ticksTo(clock, 0, 15);
      machine.frame(15.5 * STEP_DUR);
      const seen: number[] = [];
      bus.subscribe('filter.cutoff', (v) => seen.push(v));
      seen.length = 0;                   // drop subscribe's immediate replay
      ticksTo(clock, next, 16);
      machine.frame(16 * STEP_DUR);
      // One write on the handover frame: bank B's opening. Bank A's seam value
      // is never put in front of it (REQ-cross-bank-carry's carry stays bit-for-bit).
      expect(seen).toEqual([fromNorm(def, 0.2)]);
    });

    it('a seek is not a handover (REQ-a-jump-moves-motion-when-heard)', () => {
      const { bus, patterns, clock, arrangement, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      polymetric(machine, arrangement);
      sweepBank(patterns);
      arrangement.setMotionChain([0, 1, 0], true);
      const def = bus.def('fx.delay.mix')!;
      clock.fireStart();
      ticksTo(clock, 0, 47);
      machine.frame(47.9 * STEP_DUR);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.9), 6);
      // Jumping back to bar 0 is not the chain playing out of bank B, so nothing
      // is parked (REQ-a-jump-moves-motion-when-heard).
      clock.fireSeek(0);
      clock.fireTick(0);
      machine.frame(0);
      expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(def, 0.9), 6);
    });
  });

  it('reads the play bank the arrangement selects, not the edit bank', () => {
    const { bus, patterns, clock, arrangement, machine } = build();
    machine.setEnabled(true);
    // Bank B carries the anchors; the chain plays B while A stays the edit bank.
    patterns.setMotionEditBank(1);
    anchor(patterns, 0, 1, 1);
    patterns.setMotionEditBank(0);
    arrangement.setMotionChain([1], true);
    const cutoff0 = bus.get('filter.cutoff');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0);
  });

  it('muting mid-play stops writes and restores baselines; unmuting resumes (REQ-motion-mute-is-an-ordinary-param)', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    const cutoff0 = bus.get('filter.cutoff');
    anchor(patterns, 0, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0);
    machine.setMuted(true);
    expect(bus.get('filter.cutoff')).toBe(cutoff0); // baseline restored
    machine.frame(STEP_DUR);                        // frames are inert while muted
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
    machine.setMuted(false);
    machine.frame(2 * STEP_DUR);                    // automation resumes
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0);
  });

  it('mute + disable never double-restores or loses the baseline', () => {
    const { bus, patterns, clock, machine } = build();
    machine.setEnabled(true);
    const cutoff0 = bus.get('filter.cutoff');
    anchor(patterns, 0, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    machine.setMuted(true);      // restores
    machine.setEnabled(false);   // already inactive — a no-op flip
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
    // Re-enabling while still muted must NOT start writing.
    machine.setEnabled(true);
    machine.frame(STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
  });

  // runtime-performance.md REQ-no-allocation-in-a-hot-loop — the frame loop memoizes each bank's anchor
  // set, and banks are mutated in place, so every edit stream must drop the memo.
  // A stale entry would make automation quietly ignore the user's edit.
  describe('anchor memo invalidation', () => {
    const cutoffAt = (bus: ParamBus, n: number): number =>
      fromNorm(bus.def('filter.cutoff')!, n);

    it('picks up a step added after the bank was first evaluated', () => {
      const { bus, patterns, clock, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false); // step mode: the value IS the anchor
      anchor(patterns, 0, 0.2, 0.5);
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);
      expect(bus.get('filter.cutoff')).toBeCloseTo(cutoffAt(bus, 0.2), 6);

      // A new anchor at step 4 — same array, mutated in place.
      anchor(patterns, 4, 0.9, 0.5);
      clock.fireTick(4);
      machine.frame(STEP_DUR * 4);
      expect(bus.get('filter.cutoff')).toBeCloseTo(cutoffAt(bus, 0.9), 6);
    });

    it('picks up a step removed after the bank was first evaluated', () => {
      const { bus, patterns, clock, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      anchor(patterns, 0, 0.2, 0.5);
      anchor(patterns, 4, 0.9, 0.5);
      clock.fireStart();
      clock.fireTick(4);
      machine.frame(STEP_DUR * 4);
      expect(bus.get('filter.cutoff')).toBeCloseTo(cutoffAt(bus, 0.9), 6);

      patterns.setMotionStep(4, { on: false });
      clock.fireTick(4);
      machine.frame(STEP_DUR * 4);
      // Step 4 is gone, so step 0's anchor holds through it again.
      expect(bus.get('filter.cutoff')).toBeCloseTo(cutoffAt(bus, 0.2), 6);
    });

    it('picks up a whole-store restore (song load)', () => {
      const { bus, patterns, clock, machine } = build();
      machine.setEnabled(true);
      machine.setSlide(false);
      anchor(patterns, 0, 0.2, 0.5);
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);

      const snap = patterns.snapshot();
      snap.motionBanks![0]![0] = { on: true, x: 0.7, y: 0.5 };
      patterns.restore(snap);
      clock.fireTick(0);
      machine.frame(0);
      expect(bus.get('filter.cutoff')).toBeCloseTo(cutoffAt(bus, 0.7), 6);
    });
  });

  // REQ-motion-baselines-are-unchanged / runtime-performance.md REQ-automation-is-not-an-edit. The per-param listeners must still
  // fire (knobs and the XY pad track the automation); only the global "the user
  // edited the sound" signal is withheld — it drives the session autosave
  // debounce and the preset dirty marker, and at frame rate it starved both.
  it('automation writes reach per-param listeners but not onChange (REQ-motion-baselines-are-unchanged)', () => {
    const { bus, patterns, clock, machine } = build();
    const perParam: number[] = [];
    const global: string[] = [];
    bus.subscribe('filter.cutoff', (v) => perParam.push(v));
    bus.onChange((id) => global.push(id));

    machine.setEnabled(true);
    anchor(patterns, 0, 0, 0);
    anchor(patterns, 8, 1, 1);
    clock.fireStart();
    clock.fireTick(0);
    for (let i = 1; i <= 8; i++) machine.frame(STEP_DUR * (i / 8));

    // subscribe() fires once immediately, then once per distinct written value.
    expect(perParam.length).toBeGreaterThan(1);
    expect(global).toEqual([]);

    // The baseline restore is the same kind of write, so it is silent too.
    clock.fireStop();
    expect(bus.get('filter.cutoff')).toBe(perParam[0]);
    expect(global).toEqual([]);

    // A genuine user edit still signals normally.
    bus.set('filter.cutoff', 55);
    expect(global).toEqual(['filter.cutoff']);
  });

  it('notifies step listeners with the raw step only while enabled', () => {
    const { clock, machine } = build();
    const seen: number[] = [];
    machine.onStep((s) => seen.push(s));
    clock.fireStart();
    clock.fireTick(0);
    expect(seen).toEqual([]);
    machine.setEnabled(true);
    clock.fireTick(0.125);
    clock.fireTick(0.25);
    expect(seen).toEqual([1 % SEQ_LENGTH, 2 % SEQ_LENGTH]);
  });
});

describe('MotionMachine — extra single-param tracks (motion-sequencer.md REQ-extra-single-param-tracks-per-bank/REQ-motion-baselines-are-unchanged)', () => {
  /** Assign a track and anchor two of its steps on the edit bank. */
  const setupTrack = (patterns: PatternStore, track: number, param: string,
    anchors: Record<number, number>): void => {
    patterns.setMotionTrackParam(track, param);
    for (const [step, v] of Object.entries(anchors)) {
      patterns.setMotionTrackStep(track, Number(step), { on: true, v });
    }
  };

  it('drives its chosen param, independently of the XY axes', () => {
    const { bus, patterns, clock, machine } = build();
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0, 8: 1 });
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(bus.def('fx.delay.mix')!, 0), 6);

    clock.fireTick(8);
    machine.frame(8 * STEP_DUR);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(bus.def('fx.delay.mix')!, 1), 6);
  });

  it('an unassigned track writes nothing (the no-op default)', () => {
    const { bus, patterns, clock, machine } = build();
    // Anchors but no param chosen: there is nothing to drive.
    patterns.setMotionTrackStep(0, 0, { on: true, v: 1 });
    const before = bus.get('fx.delay.mix');
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBe(before);
  });

  it('an assigned track with no anchors writes nothing', () => {
    const { bus, patterns, clock, machine } = build();
    patterns.setMotionTrackParam(0, 'fx.delay.mix');
    const before = bus.get('fx.delay.mix');
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBe(before);
  });

  it('every lane runs at once, so one bank can drive MOTION_TRACK_COUNT + 2 params', () => {
    // The point of growing the lanes to four: six moving params in a bank, with
    // the XY Pad still free unless the XY lane is the one you spend
    // (REQ-extra-single-param-tracks-per-bank).
    const { bus, patterns, clock, machine } = build();
    // Taken from the bus rather than written out, so the test keeps finding
    // enough distinct targets if the lane count or the FX list ever moves.
    const targets = bus.ids()
      .filter((id) => id.startsWith('fx.') && id.endsWith('.mix') && id.split('.').length === 3)
      .slice(0, MOTION_TRACK_COUNT);
    expect(targets).toHaveLength(MOTION_TRACK_COUNT);
    anchor(patterns, 0, 0.25, 0.75);
    targets.forEach((id, i) => setupTrack(patterns, i, id, { 0: 1 }));

    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);

    for (const id of targets) {
      expect(bus.get(id)).toBeCloseTo(fromNorm(bus.def(id)!, 1), 6);
    }
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(bus.def('filter.cutoff')!, 0.25), 6);

    // And every one of them comes home on stop (REQ-motion-baselines-are-unchanged).
    clock.fireStop();
    for (const id of targets) {
      expect(bus.get(id)).toBeCloseTo(bus.def(id)!.default, 6);
    }
  });

  it('a lane past the original two reads its OWN slide mode', () => {
    // Each lane interpolates on motion.t<i>.slide, so lane C can step while
    // lane A ramps (REQ-tracks-share-the-lanes-curve-semantics).
    const { bus, patterns, clock, machine } = build();
    setupTrack(patterns, 2, 'fx.reverb.mix', { 0: 0, 8: 1 });
    machine.setTrackSlide(2, false);          // STEP: jump and hold
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);

    machine.frame(4 * STEP_DUR);              // halfway to the step-8 anchor
    const held = bus.get('fx.reverb.mix');
    expect(held).toBeCloseTo(fromNorm(bus.def('fx.reverb.mix')!, 0), 6);

    machine.setTrackSlide(2, true);           // SLIDE: ramp between anchors
    machine.frame(4 * STEP_DUR);
    expect(bus.get('fx.reverb.mix')).toBeGreaterThan(held);
  });

  it('both tracks run at once, so one bank can drive four params', () => {
    const { bus, patterns, clock, machine } = build();
    anchor(patterns, 0, 0.25, 0.75);
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1 });
    setupTrack(patterns, 1, 'fx.reverb.mix', { 0: 1 });
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(bus.def('fx.delay.mix')!, 1), 6);
    expect(bus.get('fx.reverb.mix')).toBeCloseTo(fromNorm(bus.def('fx.reverb.mix')!, 1), 6);
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(bus.def('filter.cutoff')!, 0.25), 6);
  });

  it('restores a track param’s baseline on stop, like the axes (REQ-motion-baselines-are-unchanged)', () => {
    const { bus, patterns, clock, machine } = build();
    const before = bus.get('fx.delay.mix');
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1 });
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).not.toBe(before);

    clock.fireStop();
    expect(bus.get('fx.delay.mix')).toBe(before);
  });

  it('mute restores track baselines too', () => {
    const { bus, patterns, clock, machine } = build();
    const before = bus.get('fx.delay.mix');
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1 });
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    machine.setMuted(true);
    expect(bus.get('fx.delay.mix')).toBe(before);
  });

  it('a rest bar writes nothing on the tracks either', () => {
    const { bus, patterns, clock, arrangement, machine } = build();
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1 });
    const before = bus.get('fx.delay.mix');
    arrangement.setMotionChain([-1], true); // REST
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBe(before);
  });
});

describe('MotionMachine — per-lane Slide/Step (motion-sequencer.md REQ-set-steps-are-anchors)', () => {
  const setupTrack = (patterns: PatternStore, track: number, param: string,
    anchors: Record<number, number>): void => {
    patterns.setMotionTrackParam(track, param);
    for (const [step, v] of Object.entries(anchors)) {
      patterns.setMotionTrackStep(track, Number(step), { on: true, v: v });
    }
  };

  it('two tracks interpolate differently in the same bar', () => {
    const { bus, patterns, clock, machine } = build();
    // Identical anchors on both tracks; only the MODE differs.
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0, 8: 1 });
    setupTrack(patterns, 1, 'fx.reverb.mix', { 0: 0, 8: 1 });
    machine.setTrackSlide(0, false); // A = step
    machine.setTrackSlide(1, true);  // B = slide
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);

    // Halfway to the step-8 anchor: A still holds step 0's value, B is midway.
    machine.frame(4 * STEP_DUR);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(bus.def('fx.delay.mix')!, 0), 6);
    expect(bus.get('fx.reverb.mix')).toBeCloseTo(fromNorm(bus.def('fx.reverb.mix')!, 0.5), 6);
  });

  it('the XY lane keeps its own mode, independent of the tracks', () => {
    const { bus, patterns, clock, machine } = build();
    anchor(patterns, 0, 0, 0);
    anchor(patterns, 8, 1, 1);
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0, 8: 1 });
    machine.setSlide(true);          // XY = slide
    machine.setTrackSlide(0, false); // track A = step
    machine.setEnabled(true);
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(4 * STEP_DUR);

    // XY ramps to the midpoint while the track holds its first anchor.
    expect(bus.get('filter.cutoff')).toBeCloseTo(fromNorm(bus.def('filter.cutoff')!, 0.5), 6);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(fromNorm(bus.def('fx.delay.mix')!, 0), 6);
  });

  it('setTrackSlide ignores an out-of-range track (edge)', () => {
    const { machine } = build();
    expect(() => { machine.setTrackSlide(9, false); }).not.toThrow();
  });
});

/**
 * The frame loop's *driver* (REQ-the-motion-frame-loop-is-visibility-independent) — the half `build()` deliberately bypasses.
 * Browsers suspend rAF for a hidden document, so a bare rAF loop froze motion
 * whenever the tab was backgrounded while every other machine (worker-driven
 * clock) kept playing. Here the drivers are all injected, so the swap is
 * observable without a real frame loop or a real `document`.
 */
describe('MotionMachine frame driver', () => {
  function buildDriven(fps = 30) {
    const bus = new ParamBus();
    registerDefaults(bus);
    const patterns = new PatternStore();
    const clock = new TestClock();
    const arrangement = new Arrangement(patterns, clock);
    const xy = new XyPadStore();

    // A fake document whose visibility the test flips by hand.
    let onVisibility: (() => void) | null = null;
    const doc = {
      hidden: false,
      addEventListener: (_t: 'visibilitychange', fn: () => void) => { onVisibility = fn; },
    };
    const setHidden = (h: boolean): void => { doc.hidden = h; onVisibility?.(); };

    // A fake TickTimer recording what the hidden driver asks of it.
    const timer = {
      starts: [] as number[],
      stops: 0,
      cb: null as (() => void) | null,
      start(cb: () => void, intervalMs: number) { this.cb = cb; this.starts.push(intervalMs); },
      stop() { this.cb = null; this.stops++; },
    };

    const rafCbs: Array<() => void> = [];
    const cancelled: number[] = [];
    let nextRafId = 0;

    // The audio clock, advanced by the test.
    let now = 0;
    const machine = new MotionMachine(clock, patterns, arrangement, xy, bus, {
      fps,
      now: () => now,
      raf: (cb) => { rafCbs.push(cb); return ++nextRafId; },
      caf: (id) => { cancelled.push(id); },
      timer,
      doc,
    });
    return {
      bus, patterns, clock, machine, timer, rafCbs, cancelled,
      setHidden,
      advance: (t: number) => { now = t; },
    };
  }

  /** Enabled, anchored and playing — the state in which the loop is armed. */
  function play(h: ReturnType<typeof buildDriven>): void {
    anchor(h.patterns, 0, 0, 0);
    anchor(h.patterns, 8, 1, 1);
    h.machine.setEnabled(true);
    h.clock.fireStart();
    h.clock.fireTick(0);
  }

  // performance-mode.md REQ-scope-fps-and-fft-apply-live (regression): `Date.now()`
  // is whole milliseconds, so a 60 Hz frame reads as 16 ms, just short of 16.67.
  it.each([60, 30, 15])('reaches %i fps on a 60 Hz display', (fps) => {
    const h = buildDriven(fps);
    const ms = vi.spyOn(Date, 'now');
    try {
      ms.mockReturnValue(100000);
      play(h);
      const frame = vi.spyOn(h.machine, 'frame');
      for (let i = 1; i <= 600; i++) {
        ms.mockReturnValue(100000 + Math.floor((i * 1000) / 60));
        h.rafCbs.at(-1)!();
      }
      expect(Math.round(frame.mock.calls.length / 10)).toBe(fps);
    } finally { ms.mockRestore(); }
  });

  it('drives on rAF while the document is visible', () => {
    const h = buildDriven();
    play(h);
    expect(h.rafCbs.length).toBe(1);
    expect(h.timer.starts).toEqual([]);
  });

  it('swaps to the worker-backed timer at the perf fps when hidden (REQ-the-motion-frame-loop-is-visibility-independent, regression)', () => {
    const h = buildDriven(30);
    play(h);
    h.setHidden(true);

    expect(h.cancelled).toEqual([1]);          // the rAF driver was released
    expect(h.timer.starts).toEqual([1000 / 30]);
    expect(h.rafCbs.length).toBe(1);           // and not re-armed
  });

  it('keeps writing the assigned params while hidden', () => {
    const h = buildDriven();
    play(h);
    h.setHidden(true);
    const before = h.bus.get('filter.cutoff');

    // Two wakeups a quarter-bar apart: the slide must have moved between them.
    h.advance(2 * STEP_DUR);
    h.timer.cb?.();
    const mid = h.bus.get('filter.cutoff');
    h.advance(4 * STEP_DUR);
    h.timer.cb?.();
    const later = h.bus.get('filter.cutoff');

    expect(mid).not.toBe(before);
    expect(later).not.toBe(mid);
    expect(later).toBeCloseTo(fromNorm(h.bus.def('filter.cutoff')!, 0.5), 6);
  });

  it('does not restore baselines when the document is merely hidden (REQ-motion-writes-go-through-bus-set)', () => {
    const h = buildDriven();
    const base = h.bus.get('filter.cutoff');
    play(h);
    h.advance(4 * STEP_DUR);
    h.machine.frame(4 * STEP_DUR);
    const automated = h.bus.get('filter.cutoff');
    expect(automated).not.toBe(base);

    h.setHidden(true);
    expect(h.bus.get('filter.cutoff')).toBe(automated);
  });

  it('returns to rAF when the document is shown again', () => {
    const h = buildDriven();
    play(h);
    h.setHidden(true);
    h.setHidden(false);

    expect(h.timer.stops).toBeGreaterThan(0);
    expect(h.timer.cb).toBe(null);
    expect(h.rafCbs.length).toBe(2);
  });

  it('stopping while hidden stops the timer and restores the baselines', () => {
    const h = buildDriven();
    const base = h.bus.get('filter.cutoff');
    play(h);
    h.setHidden(true);
    h.advance(4 * STEP_DUR);
    h.timer.cb?.();
    expect(h.bus.get('filter.cutoff')).not.toBe(base);

    h.clock.fireStop();
    expect(h.timer.cb).toBe(null);
    expect(h.bus.get('filter.cutoff')).toBe(base);
  });

  it('a wakeup arriving after stop writes nothing', () => {
    const h = buildDriven();
    const base = h.bus.get('filter.cutoff');
    play(h);
    h.setHidden(true);
    const wake = h.timer.cb;          // captured while running, as a real one would be
    h.clock.fireStop();
    h.advance(4 * STEP_DUR);
    wake?.();

    expect(h.bus.get('filter.cutoff')).toBe(base);
  });

  it('arms the hidden driver directly when play starts on a hidden document', () => {
    const h = buildDriven(60);
    h.setHidden(true);                // nothing armed yet — setHidden is a no-op here
    expect(h.timer.starts).toEqual([]);
    play(h);

    expect(h.timer.starts).toEqual([1000 / 60]);
    expect(h.rafCbs.length).toBe(0);
  });
});

/**
 * Per-lane mutes (motion-lane-mute.md). `build()` leaves the bus →
 * machine binding to the Engine, so `wired()` adds the one these need: a lane
 * mute reaching `setLaneMuted` synchronously through the bus — the path a
 * lane-to-lane mute takes from inside a frame.
 *
 * A muted lane's params are released by the sweep at the end of the first
 * whole frame it sits out, after every unmuted lane has written — so these
 * tests run a frame after a mute before asserting the release.
 */
describe('MotionMachine — per-lane mutes (motion-lane-mute.md REQ-each-motion-lane-has-its-own-mute)', () => {
  const MUTE_A = motionLaneMuteId(motionTrackLane(0));
  const MUTE_B = motionLaneMuteId(motionTrackLane(1));
  const MUTE_XY = motionLaneMuteId(MOTION_XY_LANE);

  function wired() {
    const r = build();
    for (let l = 0; l < MOTION_LANE_COUNT; l++) {
      const lane = l;
      r.bus.subscribe(motionLaneMuteId(lane), (v) => r.machine.setLaneMuted(lane, v >= 0.5));
    }
    r.machine.setEnabled(true);
    return r;
  }
  const setupTrack = (patterns: PatternStore, track: number, param: string,
    anchors: Record<number, number>): void => {
    patterns.setMotionTrackParam(track, param);
    for (const [step, v] of Object.entries(anchors)) {
      patterns.setMotionTrackStep(track, Number(step), { on: true, v });
    }
  };
  const at = (bus: ParamBus, id: string, n: number): number => fromNorm(bus.def(id)!, n);
  /** Every value `id` takes from here on — a blip to the baseline shows up in it. */
  const record = (bus: ParamBus, id: string): number[] => {
    const seen: number[] = [];
    bus.subscribe(id, (v) => seen.push(v));
    seen.length = 0; // subscribe replays the current value; only changes count
    return seen;
  };

  it('muting one lane returns its param to baseline while the others keep moving', () => {
    const { bus, patterns, clock, machine } = wired();
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1, 15: 1 });
    setupTrack(patterns, 1, 'fx.reverb.mix', { 0: 0, 15: 1 });
    const delay0 = bus.get('fx.delay.mix');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(3 * STEP_DUR);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 1), 6);

    bus.set(MUTE_A, 1);
    machine.frame(4 * STEP_DUR); // released once the other lanes have written
    expect(bus.get('fx.delay.mix')).toBe(delay0);
    machine.frame(6 * STEP_DUR);
    expect(bus.get('fx.delay.mix')).toBe(delay0); // and nothing writes it after
    expect(bus.get('fx.reverb.mix')).toBeCloseTo(at(bus, 'fx.reverb.mix', 6 / 15), 6);

    bus.set(MUTE_A, 0);
    machine.frame(7 * STEP_DUR); // resumes on the next frame
    expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 1), 6);
    clock.fireStop();
    expect(bus.get('fx.delay.mix')).toBe(delay0); // its baseline survived the round trip
  });

  it('muting the XY lane restores both axes and leaves the tracks running', () => {
    const { bus, patterns, clock, machine } = wired();
    anchor(patterns, 0, 1, 1); // the XY defaults: cutoff + resonance
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 1 });
    const cutoff0 = bus.get('filter.cutoff');
    const res0 = bus.get('filter.resonance');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.cutoff')).not.toBe(cutoff0);

    bus.set(MUTE_XY, 1);
    machine.frame(STEP_DUR);
    expect(bus.get('filter.cutoff')).toBe(cutoff0);
    expect(bus.get('filter.resonance')).toBe(res0);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 1), 6);
  });

  it('a param two lanes share never blips to its baseline when one of them mutes', () => {
    const { bus, patterns, clock, machine } = wired();
    anchor(patterns, 0, 0.5, 1);                                 // XY's y = filter.resonance at 1
    setupTrack(patterns, 0, 'filter.resonance', { 0: 0.25 });     // A drives it too, and writes last
    const res0 = bus.get('filter.resonance');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.resonance')).toBeCloseTo(at(bus, 'filter.resonance', 0.25), 6);

    const seen = record(bus, 'filter.resonance');
    bus.set(MUTE_A, 1);
    machine.frame(STEP_DUR);
    machine.frame(2 * STEP_DUR);
    expect(bus.get('filter.resonance')).toBeCloseTo(at(bus, 'filter.resonance', 1), 6);
    expect(seen).not.toContain(res0); // the XY lane took it over; no frame at the baseline
    clock.fireStop();
    expect(bus.get('filter.resonance')).toBe(res0);
  });

  // Review regression: protection went by assignment, so an assigned lane
  // with no anchors kept the muted lane's param stuck until Stop.
  it('a lane that is assigned but writes nothing does not keep a muted lane\'s param', () => {
    const { bus, patterns, clock, machine } = wired();
    // No XY anchors, so the XY lane writes nothing — but its axes still NAME
    // filter.resonance (the default), the most common track target.
    setupTrack(patterns, 1, 'filter.resonance', { 0: 0.9 });
    const res0 = bus.get('filter.resonance');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('filter.resonance')).not.toBe(res0);

    bus.set(MUTE_B, 1);
    machine.frame(STEP_DUR);
    expect(bus.get('filter.resonance')).toBe(res0);
  });

  // Review regression: when both lanes sharing a param muted, neither released it.
  it('a param shared by two lanes is released when both of them mute', () => {
    const { bus, patterns, clock, machine } = wired();
    machine.setSlide(false);
    // The XY lane mutes A and B on step 4 — after both have written the shared param.
    patterns.setMotionAssign({ x: MUTE_B, y: MUTE_A });
    anchor(patterns, 0, 0, 0);
    anchor(patterns, 4, 1, 1);
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0.3 });
    setupTrack(patterns, 1, 'fx.delay.mix', { 0: 0.9 });
    const delay0 = bus.get('fx.delay.mix');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 0.9), 6);

    for (let i = 1; i <= 4; i++) clock.fireTick(i * STEP_DUR);
    machine.frame(4 * STEP_DUR); // both muted mid-frame…
    machine.frame(5 * STEP_DUR); // …and released after a frame they both sat out
    expect(bus.get(MUTE_A)).toBe(1);
    expect(bus.get(MUTE_B)).toBe(1);
    expect(bus.get('fx.delay.mix')).toBe(delay0);
  });

  // Review regression: the release read the bank the chain was leaving.
  describe('at a handover, the incoming bank decides', () => {
    function handover(bank1DrivesIt: boolean) {
      const r = wired();
      const { patterns, arrangement } = r;
      setupTrack(patterns, 1, 'fx.delay.mix', { 0: 0.9 }); // bank A: lane B
      if (bank1DrivesIt) {
        patterns.setMotionEditBank(1);
        setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0.6 }); // bank B: lane A takes it over
        patterns.setMotionEditBank(0);
      }
      arrangement.setMotionChain([0, 1], true);
      const delay0 = r.bus.get('fx.delay.mix');
      r.clock.fireStart();
      for (let i = 0; i <= 15; i++) r.clock.fireTick(i * STEP_DUR);
      r.machine.frame(15.5 * STEP_DUR);
      const seen = record(r.bus, 'fx.delay.mix');
      r.bus.set(MUTE_B, 1); // muted just before the bar line
      r.clock.fireTick(16 * STEP_DUR);
      r.machine.frame(16 * STEP_DUR);
      return { ...r, delay0, seen };
    }

    it('a param the incoming bank writes passes straight to it, with no stop at the baseline', () => {
      const { bus, delay0, seen } = handover(true);
      expect(delay0).not.toBeCloseTo(at(bus, 'fx.delay.mix', 0.6), 6); // a baseline stop would be visible
      expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 0.6), 6);
      expect(seen).not.toContain(delay0);
    });

    it('a param the incoming bank leaves alone goes home', () => {
      const { bus, delay0 } = handover(false);
      expect(bus.get('fx.delay.mix')).toBe(delay0);
    });
  });

  // Review regression: after a seek the old release saw no bank and freed shared params.
  it('a mute just after a seek waits for a frame that evaluates, so a shared param does not blip', () => {
    const { bus, patterns, clock, machine } = wired();
    anchor(patterns, 0, 0.5, 1);
    setupTrack(patterns, 0, 'filter.resonance', { 0: 0.25 });
    const res0 = bus.get('filter.resonance');
    clock.fireStart();
    clock.fireTick(0);
    machine.frame(0);

    const seen = record(bus, 'filter.resonance');
    clock.fireSeek(8);
    bus.set(MUTE_A, 1);
    machine.frame(STEP_DUR);         // the cell before the jump is still the one heard
    clock.fireTick(2 * STEP_DUR);
    machine.frame(2 * STEP_DUR);
    expect(bus.get('filter.resonance')).toBeCloseTo(at(bus, 'filter.resonance', 1), 6);
    expect(seen).not.toContain(res0);
  });

  it('a muted lane does not park at a handover', () => {
    const { bus, patterns, clock, arrangement, machine } = wired();
    machine.setTrackSlide(0, false);
    setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0.9, 15: 0.7 }); // bank A only; B drives nothing
    arrangement.setMotionChain([0, 1], true);
    const delay0 = bus.get('fx.delay.mix');
    clock.fireStart();
    for (let i = 0; i <= 15; i++) clock.fireTick(i * STEP_DUR);
    machine.frame(15.5 * STEP_DUR);
    expect(bus.get('fx.delay.mix')).toBeCloseTo(at(bus, 'fx.delay.mix', 0.7), 6);

    bus.set(MUTE_A, 1);
    clock.fireTick(16 * STEP_DUR);
    machine.frame(16 * STEP_DUR); // the chain hands bank A over to bank B
    // Unmuted, the park would have written bank A's step-15 anchor here; muted,
    // the sweep sends it home.
    expect(bus.get('fx.delay.mix')).toBe(delay0);
  });

  describe('one lane muting another (REQ-a-lane-can-mute-another-lane)', () => {
    it('a STEP lane switches another lane off and on within the bar', () => {
      const { bus, patterns, clock, machine } = wired();
      machine.setTrackSlide(0, false);
      setupTrack(patterns, 0, MUTE_B, { 0: 1, 8: 0 });             // A: B muted for steps 0–7
      setupTrack(patterns, 1, 'fx.reverb.mix', { 0: 0.8, 15: 0.8 });
      const reverb0 = bus.get('fx.reverb.mix');
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(2 * STEP_DUR);
      expect(bus.get(MUTE_B)).toBe(1);
      expect(bus.get('fx.reverb.mix')).toBe(reverb0); // B wrote nothing

      for (let i = 1; i <= 8; i++) clock.fireTick(i * STEP_DUR);
      machine.frame(9 * STEP_DUR);
      expect(bus.get(MUTE_B)).toBe(0);
      // Unmuted earlier in the same frame, so B — a later lane — writes in it.
      expect(bus.get('fx.reverb.mix')).toBeCloseTo(at(bus, 'fx.reverb.mix', 0.8), 6);

      for (let i = 9; i <= 15; i++) clock.fireTick(i * STEP_DUR);
      clock.fireTick(16 * STEP_DUR);
      machine.frame(16 * STEP_DUR);   // the bar repeats: B muted again mid-frame…
      expect(bus.get(MUTE_B)).toBe(1);
      machine.frame(16.5 * STEP_DUR); // …and released after the frame it sat out
      expect(bus.get('fx.reverb.mix')).toBe(reverb0);
    });

    it('a lane muted mid-frame keeps a shared param until the lanes have had a whole frame', () => {
      // XY and A share filter.resonance, A writing last; B mutes A on step 4,
      // AFTER A has written. Releasing at the end of that frame would put the
      // baseline in front of the XY lane's next write: one frame at the wrong value.
      const { bus, patterns, clock, machine } = wired();
      machine.setTrackSlide(1, false);
      anchor(patterns, 0, 0.5, 1);
      setupTrack(patterns, 0, 'filter.resonance', { 0: 0.25 });
      setupTrack(patterns, 1, MUTE_A, { 0: 0, 4: 1 });
      const res0 = bus.get('filter.resonance');
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);
      const seen = record(bus, 'filter.resonance');
      for (let i = 1; i <= 4; i++) clock.fireTick(i * STEP_DUR);
      machine.frame(4 * STEP_DUR);
      expect(bus.get(MUTE_A)).toBe(1);
      machine.frame(5 * STEP_DUR);
      expect(bus.get('filter.resonance')).toBeCloseTo(at(bus, 'filter.resonance', 1), 6);
      expect(seen).not.toContain(res0);
    });

    it('stopping puts the mute back to what the user set', () => {
      const { bus, patterns, clock, machine } = wired();
      setupTrack(patterns, 0, MUTE_B, { 0: 0 });       // A unmutes B…
      bus.set(MUTE_B, 1);                               // …which the user had muted
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);
      expect(bus.get(MUTE_B)).toBe(0);
      clock.fireStop();
      expect(bus.get(MUTE_B)).toBe(1);
    });

    it('two lanes muting each other settle in lane order, and the frame ends', () => {
      const { bus, patterns, clock, machine } = wired();
      setupTrack(patterns, 0, MUTE_B, { 0: 1 });
      setupTrack(patterns, 1, MUTE_A, { 0: 1 });
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);
      machine.frame(STEP_DUR);
      // A writes first and mutes B, so B never gets to mute A.
      expect(bus.get(MUTE_B)).toBe(1);
      expect(bus.get(MUTE_A)).toBe(0);
      clock.fireStop();
      expect(bus.get(MUTE_B)).toBe(0);
    });

    it('a muted lane leaves the mutes it set: its sounds go home, its switches hold', () => {
      // B mutes A for the first half-bar; then C mutes B at step 4, while A is muted.
      const { bus, patterns, clock, machine } = wired();
      machine.setTrackSlide(1, false);
      machine.setTrackSlide(2, false);
      setupTrack(patterns, 0, 'fx.delay.mix', { 0: 0.9 });
      setupTrack(patterns, 1, MUTE_A, { 0: 1, 8: 0 });
      setupTrack(patterns, 2, MUTE_B, { 0: 0, 4: 1 });
      const delay0 = bus.get('fx.delay.mix');
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);              // A wrote, then B muted it mid-frame
      machine.frame(STEP_DUR);       // A sat this one out: its sound goes home
      expect(bus.get(MUTE_A)).toBe(1);
      expect(bus.get('fx.delay.mix')).toBe(delay0);

      for (let i = 1; i <= 4; i++) clock.fireTick(i * STEP_DUR);
      machine.frame(4 * STEP_DUR);   // C mutes B…
      machine.frame(5 * STEP_DUR);
      // …and the mute B set on A is HELD, not released: A stays muted, even past
      // step 8 where B (now muted) would have let it go.
      for (let i = 5; i <= 10; i++) clock.fireTick(i * STEP_DUR);
      machine.frame(10 * STEP_DUR);
      expect(bus.get(MUTE_B)).toBe(1);
      expect(bus.get(MUTE_A)).toBe(1);
      expect(bus.get('fx.delay.mix')).toBe(delay0);
      clock.fireStop();               // Stop is what returns every switch
      expect(bus.get(MUTE_A)).toBe(0);
      expect(bus.get(MUTE_B)).toBe(0);
    });

    // Review regression: releasing mute switches made two lanes driving each
    // other's mutes flap at frame rate (a release re-muting the other lane, whose
    // release un-muted the first, and round again).
    it("two lanes driving each other's mutes settle instead of flapping", () => {
      const { bus, patterns, clock, machine } = wired();
      setupTrack(patterns, 0, MUTE_B, { 0: 1 }); // A mutes B
      setupTrack(patterns, 1, MUTE_A, { 0: 0 }); // B unmutes A
      bus.set(MUTE_A, 1);                         // the user had muted A
      const flipsA = record(bus, MUTE_A);
      const flipsB = record(bus, MUTE_B);
      clock.fireStart();
      clock.fireTick(0);
      for (let f = 0; f < 24; f++) machine.frame(f * 0.001);
      // B unmutes A once; A then mutes B once; nothing moves after that.
      expect(flipsA).toEqual([0]);
      expect(flipsB).toEqual([1]);
      clock.fireStop();
      expect(bus.get(MUTE_A)).toBe(1); // the user's own value
      expect(bus.get(MUTE_B)).toBe(0);
    });
  });

  describe('the target fence (REQ-a-lane-cannot-target-the-machine-or-itself)', () => {
    it('a lane aimed at its own mute or the machine switches writes nothing', () => {
      for (const target of [MUTE_A, 'motion.mute', 'motion.on']) {
        const { bus, patterns, clock, machine } = wired();
        setupTrack(patterns, 0, target, { 0: 1 });
        setupTrack(patterns, 1, 'fx.reverb.mix', { 0: 1 });
        const before = bus.get(target);
        clock.fireStart();
        clock.fireTick(0);
        machine.frame(0);
        expect(bus.get(target), target).toBe(before);
        // …and the machine keeps running: the next lane still writes.
        expect(bus.get('fx.reverb.mix'), target).toBeCloseTo(at(bus, 'fx.reverb.mix', 1), 6);
      }
    });

    it('the XY lane cannot drive its own mute through an axis override', () => {
      const { bus, patterns, clock, machine } = wired();
      patterns.setMotionAssign({ x: MUTE_XY });
      anchor(patterns, 0, 1, 1);
      clock.fireStart();
      clock.fireTick(0);
      machine.frame(0);
      expect(bus.get(MUTE_XY)).toBe(0);
      expect(bus.get('filter.resonance')).toBeCloseTo(at(bus, 'filter.resonance', 1), 6);
    });
  });

  it('a lane mute while stopped is a no-op, and setLaneMuted ignores an unknown lane (edge)', () => {
    const { bus, machine } = wired();
    expect(() => { bus.set(MUTE_A, 1); }).not.toThrow();
    expect(() => { machine.setLaneMuted(99, true); }).not.toThrow();
    expect(() => { machine.setLaneMuted(-1, true); }).not.toThrow();
  });
});
