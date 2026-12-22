import { describe, it, expect, vi } from 'vitest';
import { StepSequencer } from '../../../src/audio/transport/sequencer';
import type { SynthOutput } from '../../../src/audio/transport/note-output';
import { makeTransportRig } from './rig';
import { ScaleQuantizer } from '../../../src/audio/transport/scale-quantizer';
import { SCALE_LABELS } from '../../../src/utils/music';
import { DEFAULT_LANE_RATE, LANE_RATES } from '../../../src/state/meter';
import { Polyphony } from '../../../src/audio/polyphony';
import type { Voice } from '../../../src/audio/voice';
import { makeMockAudioContext } from '../mock-audio-context';

describe('StepSequencer', () => {
  it('plays notes from the pattern on each tick', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    // Enable and set a note on step 0
    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });

    clock.fireTick(0); // step 0 → should trigger note 60
    expect(playNote).toHaveBeenCalledWith(60, 0.8, 0, { pan: 0, panGroup: 0 });
    // gate 0.5 of one 16th (60/120/4 = 0.125s) → 0.0625s
    expect(releaseNote).toHaveBeenCalledWith(60, 0.0625);
  });

  it('skips inactive steps', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);

    // All steps are off by default
    clock.fireTick(0);
    expect(playNote).not.toHaveBeenCalled();
  });

  // sequencer.md REQ-a-released-note-is-not-released-again: each note is released
  // once, at its own gate end. The next step used to release the previous pitch
  // again, which reached whoever held that pitch by then.
  it('releases each note once, at its gate end — never again at the next step', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    patterns.setSeqStep(0, 1, { on: true, note: 64, velocity: 0.7, gate: 0.5 });

    clock.fireTick(0); // plays note 60 (released at 0 + 0.125*0.5 = 0.0625)
    clock.fireTick(0.125); // plays 64; 60 is not released a second time
    expect(playNote).toHaveBeenCalledWith(64, 0.7, 0.125, { pan: 0, panGroup: 0 });
    expect(releaseNote.mock.calls).toEqual([[60, 0.0625], [64, 0.1875]]);
  });

  // step-settings.md REQ-micro-is-one-pure-offset — the sequencer applies micro ITSELF (rather than
  // letting stepHits do it) precisely because the tied note's release below has
  // to move with the attack.
  it('nudges a step early and releases the note tied into it at the NUDGED time (v3)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    // Re-strike: a tie into a different pitch releases the tied note at the new
    // attack — the one release of a previous note the sequencer still makes.
    seq.setRestrikeTies(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5, tie: true });
    // -6 notches = a quarter of a 16th early. A 16th is 0.125 s, so -0.03125 s.
    patterns.setSeqStep(0, 1, { on: true, note: 64, velocity: 0.7, gate: 0.5, micro: -6 });

    clock.fireTick(0);
    clock.fireTick(0.125);

    const nudged = 0.125 - 0.03125;
    expect(playNote).toHaveBeenCalledWith(64, 0.7, nudged, { pan: 0, panGroup: 0 });
    // The bug this pins: releasing at the grid time (0.125) would land AFTER the
    // new attack and cut the note that had just started.
    expect(releaseNote).toHaveBeenCalledWith(60, nudged);
    expect(releaseNote).not.toHaveBeenCalledWith(60, 0.125);
  });

  it('nudges a step late, carrying its gate end with it (v3)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5, micro: 6 });

    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledWith(60, 0.8, 0.03125, { pan: 0, panGroup: 0 });
    // gate 0.5 of a 0.125 s cell, measured from the NUDGED attack.
    expect(releaseNote).toHaveBeenCalledWith(60, 0.03125 + 0.0625);
  });

  it('a micro-0 pattern is bit-identical to pre-v3 (v3, regression)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledWith(60, 0.8, 0, { pan: 0, panGroup: 0 });
  });

  // sequencer.md REQ-a-seek-releases-every-tracks-note — tie/held-note state only ever describes the ADJACENT
  // step, so a playhead jump must not carry it across.
  it('releases the held note on a transport seek (v4)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 1, tie: true });

    clock.fireTick(0);
    releaseNote.mockClear();
    clock.fireSeek(64);
    // v10: at the step's own gate end (one 16th at 120 BPM), as REQ-a-stop-releases-every-tracks-note's stop.
    expect(releaseNote).toHaveBeenCalledWith(60, 0.125);
  });

  // sequencer.md REQ-a-seek-releases-every-tracks-note (v10) / transport-loop.md REQ-a-tied-note-does-not-hang-across-a-wrap — a loop wrap jumps from
  // inside the drain, straight after scheduling the step before it, so that
  // step's note-on is always still ahead of `now`. A release at `now` precedes
  // the attack and is overwritten by it: the tied voice hung on every wrap.
  it('seek-releases a tie at its gate end, never before its pending attack (v10, regression)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 15, { on: true, note: 62, velocity: 0.8, gate: 1, tie: true });

    clock.step = 15;
    clock.fireTick(0.08); // the loop's last step, scheduled 80 ms ahead
    releaseNote.mockClear();
    clock.fireSeek(0); // the wrap
    expect(releaseNote).toHaveBeenCalledTimes(1);
    const [note, when] = releaseNote.mock.calls[0]!;
    expect(note).toBe(62);
    expect(when).toBeCloseTo(0.08 + 0.125, 9); // after the attack, never `undefined`
  });

  // sequencer.md REQ-a-stop-releases-every-tracks-note — a tie schedules NO release of its own (that is the next
  // tick's job), so before this the note rang on forever after Stop and only Panic
  // silenced it.
  it('releases a tied note on a transport stop (v5, regression)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 1, tie: true });

    clock.fireTick(0);
    releaseNote.mockClear();
    clock.fireStop();
    // Released at the step's own gate end (one 16th at 120 BPM), NOT at `now`:
    // the note-on may still sit in the look-ahead, and a release scheduled before
    // its attack would be overwritten by it — the very hang this fixes.
    expect(releaseNote).toHaveBeenCalledWith(60, 0.125);
  });

  it('stop-releases each track at its own gate end, never before its note-on (v5, edge)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    // Two tracks, different gates, both tied — each must be released on its own
    // schedule rather than all of them sharing one moment.
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 1, tie: true });
    patterns.setSeqStep(1, 0, { on: true, note: 67, velocity: 0.8, gate: 0.5, tie: true });

    // Ticked at a future audio time, as the look-ahead really does.
    clock.fireTick(2);
    releaseNote.mockClear();
    clock.fireStop();

    expect(releaseNote).toHaveBeenCalledWith(60, 2.125);
    expect(releaseNote).toHaveBeenCalledWith(67, 2.0625);
    for (const [, when] of releaseNote.mock.calls) expect(when).toBeGreaterThanOrEqual(2);
  });

  it('clears tie state on stop, so the next Play does not slur (v5, edge)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 1, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 67, velocity: 0.8, gate: 1 });

    clock.fireTick(0);   // 60 sounds, prevTied latched
    clock.fireStop();    // stale prevTied used to survive this (and a panic)
    releaseNote.mockClear();
    clock.fireStart(1);
    clock.fireTick(0.125);

    expect(playNote).toHaveBeenCalledWith(67, 0.8, 0.125, { pan: 0, panGroup: 0 });
    // prevTied was cleared by the stop, so nothing is left to slur out of.
    expect(releaseNote).not.toHaveBeenCalledWith(60, 0.125);
  });

  it('does not slur a tied note across a seek (v4, edge)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    // Step 0 ties into step 1, which holds a different note.
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 1, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 67, velocity: 0.8, gate: 1 });

    clock.fireTick(0);       // 60 sounds, prevTied latched
    clock.fireSeek(1);       // jump — the tie must not survive it
    playNote.mockClear();
    clock.fireTick(0.125);   // now step 1
    // prevTied cleared, so step 1 is played fresh rather than treated as a
    // continuation of the note that was tied into it.
    expect(playNote).toHaveBeenCalledWith(67, 0.8, 0.125, { pan: 0, panGroup: 0 });
  });

  it('does nothing when disabled', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    // Not enabled
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    clock.fireTick(0);
    expect(playNote).not.toHaveBeenCalled();
  });

  it('disabling during playback releases the held note', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledOnce();

    seq.setEnabled(false);
    expect(releaseNote).toHaveBeenCalledWith(60, expect.any(Number));
  });

  it('fires step listeners with the mapped step index', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    const steps: number[] = [];
    seq.onStep((s) => steps.push(s));

    clock.fireTicks(3);
    expect(steps).toEqual([0, 1, 2]);
  });

  it('skips a step when probability loses the dice roll', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, prob: 0.5 });
    patterns.setSeqStep(0, 1, { on: true, note: 60, prob: 0.5 });

    const rng = vi.spyOn(Math, 'random');
    rng.mockReturnValue(0.9); // 0.9 > 0.5 → rest
    clock.fireTick(0); // step 0
    expect(playNote).not.toHaveBeenCalled();

    rng.mockReturnValue(0.1); // 0.1 <= 0.5 → fire
    clock.fireTick(0.125); // step 1
    expect(playNote).toHaveBeenCalledWith(60, expect.any(Number), 0.125, { pan: 0, panGroup: 0 });
    rng.mockRestore();
  });

  it('ratchet schedules N evenly-spaced sub-hits within the step', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, ratchet: 3 });

    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledTimes(3);
    const sub = 0.125 / 3; // one 16th split three ways
    expect(playNote).toHaveBeenNthCalledWith(1, 60, expect.any(Number), 0, { pan: 0, panGroup: 0 });
    expect(playNote).toHaveBeenNthCalledWith(2, 60, expect.any(Number), sub, { pan: 0, panGroup: 0 });
    expect(playNote).toHaveBeenNthCalledWith(3, 60, expect.any(Number), 2 * sub, { pan: 0, panGroup: 0 });
  });

  // sequencer.md REQ-a-tie-continues-the-note-without-retriggering (v15) — the
  // default, Legato: the step after a tie CONTINUES the held note.
  it('tie continues the held note into the next step (legato, v15)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 0.5 });

    clock.fireTick(0); // tied step: plays 60 but schedules no release
    expect(playNote).toHaveBeenCalledWith(60, expect.any(Number), 0, { pan: 0, panGroup: 0 });
    expect(releaseNote).not.toHaveBeenCalled();

    clock.fireTick(0.125);
    // The next step continues 60 as 64 — the pool hands the voice over — and
    // nothing here releases 60: the pool owns that, fallback included.
    expect(playNote).toHaveBeenLastCalledWith(64, expect.any(Number), 0.125,
      { pan: 0, panGroup: 0, legatoFrom: 60, legatoGlide: 0.0625 }); // released at gate 0.5
    expect(releaseNote.mock.calls.filter(([n]) => n === 60)).toEqual([]);
  });

  it('a tie into the SAME pitch continues it, unreleased (legato, v15, regression)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const seq = new StepSequencer({ playNote, releaseNote }, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 60, gate: 0.5 });

    clock.fireTick(0);
    clock.fireTick(0.125);
    expect(playNote).toHaveBeenLastCalledWith(60, expect.any(Number), 0.125,
      { pan: 0, panGroup: 0, legatoFrom: 60, legatoGlide: 0.0625 }); // released at gate 0.5
    // Its one release is its own gate end, never anything between the two steps.
    expect(releaseNote.mock.calls).toEqual([[60, 0.125 + 0.0625]]);
  });

  it('only the first sub-hit of a ratcheted step continues the tie (v15, edge)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const seq = new StepSequencer({ playNote, releaseNote: vi.fn() }, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 60, gate: 0.5, ratchet: 3 });

    clock.fireTick(0);
    playNote.mockClear();
    clock.fireTick(0.125);
    const froms = playNote.mock.calls.map(([, , , o]) => (o as { legatoFrom?: number }).legatoFrom);
    expect(froms).toEqual([60, undefined, undefined]);
    const glides = playNote.mock.calls.map(([, , , o]) => (o as { legatoGlide?: number }).legatoGlide);
    // The first sub-hit sounds until the second strikes: a third of the step.
    expect(glides[0]).toBeCloseTo(0.125 / 3, 12);
    expect(glides.slice(1)).toEqual([undefined, undefined]);
  });

  // REQ-a-tie-continues-the-note-without-retriggering: a tied run follows its
  // steps' velocities — the regression was a crescendo written across ties that
  // stayed at its first step's level.
  it('a tied crescendo hands every tied-into step its velocity and the time it sounds (regression)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const seq = new StepSequencer({ playNote, releaseNote: vi.fn() }, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    const vels = [0.2, 0.3, 0.4, 0.5];
    // The run ends on a short step: released at a quarter of it.
    vels.forEach((velocity, i) => patterns.setSeqStep(0, i, {
      on: true, note: 60, velocity, gate: i < vels.length - 1 ? 1 : 0.25, tie: i < vels.length - 1,
    }));
    for (let i = 0; i < vels.length; i++) clock.fireTick(i * 0.125);
    const calls = playNote.mock.calls.map(([n, v, , o]) =>
      [n, v, (o as { legatoFrom?: number }).legatoFrom, (o as { legatoGlide?: number }).legatoGlide]);
    expect(calls).toEqual([
      [60, 0.2, undefined, undefined],
      [60, 0.3, 60, 0.125],   // tying on: the whole step
      [60, 0.4, 60, 0.125],
      [60, 0.5, 60, 0.03125], // released inside the step: its gate, not the step
    ]);
  });

  // sequencer.md REQ-re-strike-keeps-the-old-tie — the pre-v15 tie, kept exactly.
  it('re-strike keeps the old tie: a plain note-on, then the tied note released after it', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    seq.setRestrikeTies(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 0.5 });

    clock.fireTick(0);
    expect(releaseNote).not.toHaveBeenCalled();

    clock.fireTick(0.125); // next step attacks without first releasing the tied note
    expect(playNote).toHaveBeenCalledWith(64, expect.any(Number), 0.125, { pan: 0, panGroup: 0 });
    // v13 (REQ-re-strike-keeps-the-old-tie): a tie into a DIFFERENT pitch does
    // release the tied note — but only after the new attack, never before it,
    // which is what keeps mono's glide legato.
    const attack = playNote.mock.invocationCallOrder[1]!;
    const release = releaseNote.mock.calls.findIndex(([n]) => n === 60);
    expect(release).toBeGreaterThanOrEqual(0);
    expect(releaseNote.mock.calls[release]).toEqual([60, 0.125]);
    expect(releaseNote.mock.invocationCallOrder[release]!).toBeGreaterThan(attack);
  });

  // sequencer.md REQ-the-note-releases-at-gate-end (v13, regression) — through the
  // REAL Polyphony, because the bug lived between the two: the fake-output tests
  // above cannot see a voice nobody releases.
  describe('a tie into a different pitch, through the voice pool (v13, regression)', () => {
    function fakeVoice() {
      const v = {
        state: 'idle' as 'idle' | 'playing' | 'releasing',
        noteOnAt: 0,
        noteOffAt: 0,
        osc1: { detuneParam: {} },
        osc2: { detuneParam: {} },
        sub: { detuneParam: {} },
        noteOn: vi.fn((_n: number, _v: number, _t: number, _o?: { retriggerAmp?: boolean; retriggerFil?: boolean }) => { v.state = 'playing'; }),
        noteOff: vi.fn(() => { v.state = 'releasing'; }),
        kill: vi.fn(() => { v.state = 'idle'; }),
        setGroupPan: vi.fn(),
      };
      return v;
    }

    function build(poly: boolean, tieMode = 0) {
      const rig = makeTransportRig();
      const voices = Array.from({ length: 4 }, fakeVoice);
      const pool = new Polyphony(
        makeMockAudioContext() as unknown as AudioContext, voices as unknown as Voice[]);
      pool.setPoly(poly);
      const seq = new StepSequencer(pool, rig.clock, rig.patterns, rig.arrangement, rig.perf);
      seq.setEnabled(true);
      seq.setRestrikeTies(tieMode === 1);
      return { ...rig, voices };
    }
    /** Per noteOn: was either envelope struck? A legato tie strikes neither. */
    const retriggers = (v: ReturnType<typeof fakeVoice>) =>
      v.noteOn.mock.calls.map(([, , , o]) => (o?.retriggerAmp ?? true) || (o?.retriggerFil ?? true));

    // REQ-a-tie-continues-the-note-without-retriggering (v15) — the default, Legato.
    it('legato: hands the tied voice over to a new pitch in poly, unstruck', () => {
      const { clock, patterns, voices } = build(true);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 0.5 });

      clock.fireTick(0);
      clock.fireTick(0.125);
      const used = voices.filter((v) => v.noteOn.mock.calls.length > 0);
      expect(used).toHaveLength(1); // no second voice taken
      expect(used[0]!.noteOn.mock.calls.map(([n]) => n)).toEqual([60, 64]);
      expect(retriggers(used[0]!)).toEqual([true, false]);
      // Released once, as 64 at its gate end — never as 60.
      expect(used[0]!.noteOff).toHaveBeenCalledTimes(1);
      expect(used[0]!.noteOff).toHaveBeenCalledWith(0.125 + 0.0625);

      clock.fireStop();
      expect(voices.filter((v) => v.state === 'playing')).toEqual([]);
    });

    it('legato: a tie into the same pitch is one note — the envelope is never re-struck (regression)', () => {
      const { clock, patterns, voices } = build(true);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 60, gate: 1, tie: true });

      clock.fireTick(0);
      clock.fireTick(0.125);
      const used = voices.filter((v) => v.noteOn.mock.calls.length > 0);
      expect(used).toHaveLength(1);
      expect(retriggers(used[0]!)).toEqual([true, false]);
      expect(used[0]!.noteOff).not.toHaveBeenCalled();
    });

    it('legato: mono continues on its own voice without a re-strike', () => {
      const { clock, patterns, voices } = build(false);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 1, tie: true });

      clock.fireTick(0);
      clock.fireTick(0.125);
      expect(retriggers(voices[0]!)).toEqual([true, false]);
      expect(voices[0]!.noteOff).not.toHaveBeenCalled();
    });

    // REQ-re-strike-keeps-the-old-tie — exactly the v13 behaviour.
    it('re-strike: releases the tied note in poly, so nothing hangs past a stop', () => {
      const { clock, patterns, voices } = build(true, 1);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 0.5 });

      clock.fireTick(0);
      clock.fireTick(0.125);
      // 60 and 64 each took a voice; 60's is released at 64's attack.
      const tied = voices.find((v) => v.noteOn.mock.calls[0]?.[0] === 60)!;
      expect(tied.noteOff).toHaveBeenCalledWith(0.125);

      clock.fireStop();
      // The bug: 60's voice stayed 'playing' forever, stop and seek included.
      expect(voices.filter((v) => v.state === 'playing')).toEqual([]);
    });

    it('re-strike: keeps a same-pitch tie on its voice, unreleased, but struck again', () => {
      const { clock, patterns, voices } = build(true, 1);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 60, gate: 1, tie: true });

      clock.fireTick(0);
      clock.fireTick(0.125);
      const used = voices.filter((v) => v.noteOn.mock.calls.length > 0);
      expect(used).toHaveLength(1);
      expect(used[0]!.noteOff).not.toHaveBeenCalled();
      expect(retriggers(used[0]!)).toEqual([true, true]);
    });

    it('re-strike: the release is a no-op in mono, where the new note already owns the voice', () => {
      const { clock, patterns, voices } = build(false, 1);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, tie: true });
      patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 1, tie: true });

      clock.fireTick(0);
      clock.fireTick(0.125);
      // One voice slurs 60 → 64 and is never sent a note-off by the tie.
      expect(voices[0]!.noteOn).toHaveBeenCalledTimes(2);
      expect(voices[0]!.noteOff).not.toHaveBeenCalled();
      expect(voices[0]!.state).toBe('playing');
    });
  });

  it('a tie into a rest releases the held note rather than ringing forever', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const releaseNote = vi.fn();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, tie: true }); // step 1 stays off (rest)

    clock.fireTick(0);
    clock.fireTick(0.125); // rest after a tie → release the held note here
    expect(releaseNote).toHaveBeenCalledWith(60, 0.125);
  });

  it('fires note listeners with an on, and an off at the gate end', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 72, velocity: 0.9, gate: 0.25 });

    const notes: Array<[boolean, number, number]> = [];
    seq.onNote((on, n, w) => notes.push([on, n, w]));

    clock.fireTick(0);
    expect(notes).toEqual([[true, 72, 0], [false, 72, 0.03125]]); // 0.125 * 0.25
  });

  // sequencer.md REQ-a-tied-note-keeps-its-key-lit (regression #245)
  describe('what a tie reports to the on-screen keyboard', () => {
    function build() {
      const rig = makeTransportRig();
      const output: SynthOutput = { playNote: vi.fn(), releaseNote: vi.fn() };
      const seq = new StepSequencer(output, rig.clock, rig.patterns, rig.arrangement, rig.perf);
      seq.setEnabled(true);
      const notes: Array<[boolean, number, number]> = [];
      seq.onNote((on, n, w) => notes.push([on, n, w]));
      const step = (i: number, note: number, tie: boolean): void =>
        rig.patterns.setSeqStep(0, i, { on: true, note, gate: 0.5, tie });
      return { ...rig, seq, notes, step };
    }

    it('a tied run on one pitch is one on and one off, at its last gate end', () => {
      const { clock, notes, step } = build();
      step(0, 60, true); step(1, 60, true); step(2, 60, false);
      for (const t of [0, 0.125, 0.25]) clock.fireTick(t);
      expect(notes).toEqual([[true, 60, 0], [false, 60, 0.3125]]);
    });

    it('without a tie the key goes dark and lights again', () => {
      const { clock, notes, step } = build();
      step(0, 60, false); step(1, 60, false);
      clock.fireTick(0); clock.fireTick(0.125);
      expect(notes).toEqual([
        [true, 60, 0], [false, 60, 0.0625], [true, 60, 0.125], [false, 60, 0.1875],
      ]);
    });

    it('Re-strike lights the key again at every tied step', () => {
      const { clock, seq, notes, step } = build();
      seq.setRestrikeTies(true);
      step(0, 60, true); step(1, 60, false);
      clock.fireTick(0); clock.fireTick(0.125);
      expect(notes).toEqual([
        [true, 60, 0], [false, 60, 0.0625], [true, 60, 0.125], [false, 60, 0.1875],
      ]);
    });

    it('Re-strike chosen mid-tie still lets go of the held key', () => {
      const { clock, seq, notes, step } = build();
      step(0, 60, true); step(1, 60, false);
      clock.fireTick(0);
      seq.setRestrikeTies(true);
      clock.fireTick(0.125);
      expect(notes).toEqual([
        [true, 60, 0], [false, 60, 0.125], [true, 60, 0.125], [false, 60, 0.1875],
      ]);
    });

    it('a tie into another pitch hands the light over', () => {
      const { clock, notes, step } = build();
      step(0, 60, true); step(1, 64, false);
      clock.fireTick(0); clock.fireTick(0.125);
      expect(notes).toEqual([
        [true, 60, 0], [false, 60, 0.125], [true, 64, 0.125], [false, 64, 0.1875],
      ]);
    });

    it('a tie into a rest goes dark at the rest', () => {
      const { clock, notes, step } = build();
      step(0, 60, true);
      clock.fireTick(0); clock.fireTick(0.125); clock.fireTick(0.25);
      expect(notes).toEqual([[true, 60, 0], [false, 60, 0.125]]);
    });

    it('a mute or a disable goes dark once, never before the note was lit (edge)', () => {
      for (const act of ['mute', 'disable'] as const) {
        const { clock, seq, notes, step } = build();
        step(0, 60, true);
        clock.fireTick(5); // scheduled ahead: its on may not have been painted yet
        if (act === 'mute') seq.setMuted(true);
        else seq.setEnabled(false);
        expect(notes, act).toEqual([[true, 60, 5], [false, 60, 5.0625]]);
      }
    });
  });

  // v5: releaseAt is the LAST sub-hit's gate end. It used to be the first, so a
  // ratcheted step's on-screen key went dark while the step was still sounding.
  it('reports a ratcheted step releaseAt at its last sub-hit (v5)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const output: SynthOutput = { playNote: vi.fn(), releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 72, velocity: 0.9, gate: 1, ratchet: 4 });

    const notes: Array<[boolean, number, number]> = [];
    seq.onNote((on, n, w) => notes.push([on, n, w]));

    clock.fireTick(0);
    // 4 sub-hits across one 16th: the last starts at 0.09375 and ends at 0.125,
    // not the first sub-hit's 0.03125.
    expect(notes).toHaveLength(2);
    expect(notes[1]![0]).toBe(false);
    expect(notes[1]![2]).toBeCloseTo(0.125, 5);
  });

  it('plays nothing during an arrangement rest bar', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const output: SynthOutput = { playNote, releaseNote: vi.fn() };

    const seq = new StepSequencer(output, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    // A lit step in the play bank, but the only chain slot is a rest.
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8 });
    arrangement.setSeqChain([-1], true); // REST

    clock.fireStart();
    clock.fireTick(0); // bar boundary → arrangement resting → seq skips
    expect(arrangement.seqResting).toBe(true);
    expect(playNote).not.toHaveBeenCalled();
  });
});

describe('StepSequencer — four tracks (sequencer.md REQ-four-tracks-per-bank/REQ-poly-voicing-gates-the-extra-tracks/REQ-per-track-mute)', () => {
  /** Rig with recording output stubs — the four-track cases care about the SET
   *  of notes per tick, which vi.fn() call order alone makes awkward to read. */
  function build(scale = new ScaleQuantizer()) {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const played: { note: number; when: number; pan?: number; panGroup?: number; from?: number }[] = [];
    const released: { note: number }[] = [];
    const output: SynthOutput = {
      playNote: (note, _vel, when, opts) => {
        const p: (typeof played)[number] = { note, when: when ?? 0, pan: opts?.pan, panGroup: opts?.panGroup };
        if (opts?.legatoFrom !== undefined) p.from = opts.legatoFrom;
        played.push(p);
      },
      releaseNote: (note) => { released.push({ note }); },
    };
    const seq = new StepSequencer(output, clock, patterns, arrangement, perf, scale);
    return { clock, patterns, arrangement, seq, played, released, scale };
  }

  it('plays every track on the same step, layering into a chord', () => {
    const { patterns, clock, played, seq } = build();
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 64, velocity: 0.8, gate: 0.5 });
    patterns.setSeqStep(2, 0, { on: true, note: 67, velocity: 0.8, gate: 0.5 });
    seq.setEnabled(true);
    clock.fireTick(0);
    expect(played.map((p) => p.note).sort((a, b) => a - b)).toEqual([60, 64, 67]);
  });

  it('each track keeps its own held note — one track’s rest never cuts another', () => {
    const { patterns, clock, played, seq } = build();
    // Track 1 ties across step 1; track 2 rests there and must not interfere.
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(0, 1, { on: true, note: 62, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 72, gate: 0.5 });
    seq.setEnabled(true);
    clock.fireTick(0);
    clock.fireTick(1);
    expect(played.map((p) => p.note)).toContain(62);
  });

  it('mono voicing gates tracks 2-4 but keeps track 1 (REQ-poly-voicing-gates-the-extra-tracks)', () => {
    const { patterns, clock, played, seq } = build();
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 64, gate: 0.5 });
    seq.setEnabled(true);
    seq.setPolyphonic(false);
    clock.fireTick(0);
    expect(played.map((p) => p.note)).toEqual([60]);

    // Flipping back to poly brings the track straight back — nothing was lost.
    // (fireTick's argument is the audio TIME; the step comes from clock.step.)
    played.length = 0;
    seq.setPolyphonic(true);
    clock.step = 0;
    clock.fireTick(0);
    expect(played.map((p) => p.note).sort((a, b) => a - b)).toEqual([60, 64]);
  });

  it('a track pan rides only that track’s notes (v12, REQ-a-seq-track-carries-a-pan)', () => {
    const { patterns, clock, played, seq } = build();
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 64, gate: 0.5 });
    seq.setEnabled(true);
    seq.setTrackPan(1, 1);           // track 2 hard right
    clock.fireTick(0);

    const byNote = new Map(played.map((p) => [p.note, p]));
    expect(byNote.get(64)!.pan).toBe(1);
    expect(byNote.get(60)!.pan).toBe(0);
    // Each note names the knob its voice should keep following while it sounds.
    expect(byNote.get(64)!.panGroup).toBe(1);
    expect(byNote.get(60)!.panGroup).toBe(0);
  });

  it('every track is centred until asked otherwise (v12, REQ-a-seq-track-carries-a-pan, back-compat)', () => {
    const { patterns, clock, played, seq } = build();
    for (let t = 0; t < 4; t++) patterns.setSeqStep(t, 0, { on: true, note: 60 + t, gate: 0.5 });
    seq.setEnabled(true);
    clock.fireTick(0);
    // A song that predates the param carries no key for it, so the bus hands the
    // registered default through and nothing moves off centre (ADR-006).
    expect(played.every((p) => p.pan === 0)).toBe(true);
  });

  it('two tracks on ONE pitch collapse to a single pan (v12, REQ-two-tracks-on-one-pitch-share-a-pan, known limit)', () => {
    const { patterns, clock, played, seq } = build();
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 60, gate: 0.5 });  // the SAME note
    seq.setEnabled(true);
    seq.setTrackPan(0, -1);
    seq.setTrackPan(1, 1);
    clock.fireTick(0);

    // Both tracks do fire — nothing is dropped here. What collapses is
    // downstream: `Polyphony` keys held notes by note number, so the second call
    // re-triggers the first's voice and the later pan wins. Pinning the order
    // keeps that documented rather than surprising.
    expect(played.map((p) => p.pan)).toEqual([-1, 1]);
  });

  it('a per-track mute silences only that track (REQ-per-track-mute)', () => {
    const { patterns, clock, played, seq } = build();
    patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
    patterns.setSeqStep(1, 0, { on: true, note: 64, gate: 0.5 });
    seq.setEnabled(true);
    seq.setTrackMuted(1, true);
    clock.fireTick(0);
    expect(played.map((p) => p.note)).toEqual([60]);
  });

  it('a rest bar releases every track’s tied note', () => {
    const { patterns, clock, arrangement, released, seq } = build();
    patterns.setSeqStep(0, 15, { on: true, note: 60, gate: 0.5, tie: true });
    patterns.setSeqStep(1, 15, { on: true, note: 64, gate: 0.5, tie: true });
    seq.setEnabled(true);
    clock.step = 15;
    clock.fireTick(0);   // step 15: both tracks tie into the next bar
    released.length = 0;
    arrangement.setSeqChain([-1], true); // REST
    clock.fireTick(0);   // step 16 = bar boundary, now a rest bar
    expect(released.map((r) => r.note).sort((a, b) => a - b)).toEqual([60, 64]);
  });

  // sequencer.md REQ-every-note-is-shifted-by-the-slot-transpose / arrangement.md REQ-a-seq-slot-carries-a-transpose. What this buys: four banks of
  // sixteen steps used to be a song's entire melodic vocabulary, so a four-chord
  // progression spent every bank.
  describe('arrangement transpose (REQ-every-note-is-shifted-by-the-slot-transpose)', () => {
    it('shifts the notes a chained slot triggers', () => {
      const { patterns, clock, arrangement, played, seq } = build();
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0, 0], true, [0, 5]);

      clock.fireTick(0);              // bar 1, slot 0 → +0
      clock.step = 16;
      clock.fireTick(0.1);            // bar 2, slot 1 → +5
      expect(played.map((p) => p.note)).toEqual([60, 65]);
    });

    it('never rewrites the stored bank (REQ-poly-voicing-gates-the-extra-tracks)', () => {
      const { patterns, clock, arrangement, seq } = build();
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0], true, [7]);
      clock.fireTick(0);
      expect(patterns.seqBanks[0]![0]![0]!.note).toBe(60);
    });

    it('does not transpose while the lane is disabled', () => {
      const { patterns, clock, arrangement, played, seq } = build();
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0], false, [7]); // chain off = live editing
      clock.fireTick(0);
      expect(played.map((p) => p.note)).toEqual([60]);
    });

    it('clamps a transposed note into the MIDI range instead of dropping it', () => {
      const { patterns, clock, arrangement, played, seq } = build();
      patterns.setSeqStep(0, 0, { on: true, note: 120, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0], true, [24]);
      clock.fireTick(0);
      // 144 would be Infinity Hz at the oscillator; a dropped note would make a
      // transposed bar silently lose part of its line.
      expect(played.map((p) => p.note)).toEqual([127]);
    });

    it('quantizes AFTER transposing, so a shifted bar stays in key (REQ-the-transposed-note-is-then-quantized)', () => {
      // The whole point of the feature. C major, bar 2 transposed +5:
      // 60 -> 65 (F, in key). A step on 62 -> 67 (G, in key).
      const scale = new ScaleQuantizer();
      scale.setRoot(0);
      scale.setScale(SCALE_LABELS.indexOf('major'));
      const { patterns, clock, arrangement, played, seq } = build(scale);
      patterns.setSeqStep(0, 0, { on: true, note: 61, gate: 0.5 }); // C#, out of key
      seq.setEnabled(true);
      arrangement.setSeqChain([0, 0], true, [0, 5]);

      clock.fireTick(0);       // bar 1: 61 + 0 = 61 -> quantized to 60
      clock.step = 16;
      clock.fireTick(0.1);     // bar 2: 61 + 5 = 66 -> quantized to 65
      expect(played.map((p) => p.note)).toEqual([60, 65]);
      // Every note sounded is a C-major pitch class, transposed bar included.
      const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
      for (const p of played) expect(C_MAJOR).toContain(p.note % 12);
    });

    it('brings an in-key note transposed off-key back into the scale (REQ-the-transposed-note-is-then-quantized)', () => {
      // 60 (C, in key) + 1 = 61 (C#, NOT in key). Quantize-first would play 61.
      const scale = new ScaleQuantizer();
      scale.setRoot(0);
      scale.setScale(SCALE_LABELS.indexOf('major'));
      const { patterns, clock, arrangement, played, seq } = build(scale);
      patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0], true, [1]);
      clock.fireTick(0);
      expect(played.map((p) => p.note)).toEqual([60]);
    });

    it('never rewrites the stored bank when quantizing (REQ-the-transposed-note-is-then-quantized + REQ-poly-voicing-gates-the-extra-tracks)', () => {
      const scale = new ScaleQuantizer();
      scale.setRoot(0);
      scale.setScale(SCALE_LABELS.indexOf('major'));
      const { patterns, clock, seq } = build(scale);
      patterns.setSeqStep(0, 0, { on: true, note: 61, gate: 0.5 });
      seq.setEnabled(true);
      clock.fireTick(0);
      // Turning the scale off must restore the original line exactly.
      expect(patterns.seqBanks[0]![0]![0]!.note).toBe(61);
    });

    it('leaves every note untouched while chromatic (REQ-the-transposed-note-is-then-quantized, back-compat)', () => {
      const { patterns, clock, arrangement, played, seq } = build(); // default = chromatic
      patterns.setSeqStep(0, 0, { on: true, note: 61, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0], true, [5]);
      clock.fireTick(0);
      expect(played.map((p) => p.note)).toEqual([66]);
    });

    it('releases a tie at the quantized pitch it started (REQ-the-transposed-note-is-then-quantized, edge)', () => {
      // The stuck-voice trap: the release goes through lastPlayedNote, which must
      // hold the QUANTIZED note, not the raw stored one.
      const scale = new ScaleQuantizer();
      scale.setRoot(0);
      scale.setScale(SCALE_LABELS.indexOf('major'));
      const { patterns, clock, arrangement, played, released, seq } = build(scale);
      patterns.setSeqStep(0, 15, { on: true, note: 61, gate: 0.5, tie: true });
      patterns.setSeqStep(0, 0, { on: true, note: 61, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0, 0], true, [0, 5]);

      // Bar 1 must actually be played for the step-16 tick to advance the lane —
      // the first bar-line tick only consumes `expectFirstBar` (arrangement.md REQ-start-seeks-every-lane).
      clock.step = 0;
      clock.fireTick(0);        // bar 1, slot 0: 61 -> 60
      clock.step = 15;
      clock.fireTick(0.1);      // still bar 1: 61 -> 60, and ties
      expect(played.map((p) => p.note)).toEqual([60, 60]);
      played.length = 0;
      released.length = 0;

      clock.step = 16;
      clock.fireTick(0.2);      // bar 2, slot 1 (+5): 61 + 5 = 66 -> 65
      expect(played.map((p) => p.note)).toEqual([65]);
      // The tied voice from bar 1 is handed over FROM 60 — the quantized pitch it
      // started, which is what `lastPlayedNote` must hold — to bar 2's own
      // quantized 65 (REQ-a-tie-continues-the-note-without-retriggering, v15).
      // Re-deriving the quantize at that point would name a note nothing holds.
      expect(played[0]!.from).toBe(60);
      expect(released.map((r) => r.note)).toEqual([65]);
    });

    it('releases a note tied across a bar line at ITS OWN pitch (edge)', () => {
      const { patterns, clock, arrangement, played, released, seq } = build();
      // Step 15 ties into the next bar, which is transposed differently. Step 0
      // is untied, so bar 2's step 0 releases at its own gate end — that release
      // is the one that must carry the *new* slot's pitch, while the tied voice
      // from bar 1 must not be re-pitched under it.
      patterns.setSeqStep(0, 15, { on: true, note: 60, gate: 0.5, tie: true });
      patterns.setSeqStep(0, 0, { on: true, note: 62, gate: 0.5 });
      seq.setEnabled(true);
      arrangement.setSeqChain([0, 0], true, [0, 7]);

      // The FIRST bar-line tick only consumes `expectFirstBar` (arrangement.md
      // REQ-start-seeks-every-lane) — it does not advance — so bar 1 has to actually be played for
      // the tick at step 16 to move the lane to slot 1.
      clock.step = 0;
      clock.fireTick(0);              // bar 1, slot 0 (+0): step 0 plays 62
      clock.step = 15;
      clock.fireTick(0.1);            // still bar 1: plays 60 and ties
      expect(played.map((p) => p.note)).toEqual([62, 60]);
      played.length = 0;
      released.length = 0;

      clock.step = 16;
      clock.fireTick(0.2);            // bar 2, slot 1 (+7): step 0 plays 62+7
      expect(played.map((p) => p.note)).toEqual([69]);
      // What must NOT happen is the new bar's release carrying a pitch the old bar
      // never started; the 69 released here is its own note. The tied voice is
      // handed over from its OWN pitch, 60, not the new slot's 67
      // (REQ-a-tie-continues-the-note-without-retriggering, v15).
      expect(played[0]!.from).toBe(60);
      expect(released.map((r) => r.note)).toEqual([69]);
    });

    it('releases a tie into a REST at the pitch it started, not the new slot’s (edge)', () => {
      const { patterns, clock, arrangement, played, released, seq } = build();
      patterns.setSeqStep(0, 15, { on: true, note: 60, gate: 0.5, tie: true });
      seq.setEnabled(true);
      // Bar 2 is a rest, so the tied voice is released rather than slurred —
      // and `lastPlayedNote` is the only thing that knows its pitch.
      arrangement.setSeqChain([0, -1], true, [0, 7]);

      clock.step = 0;
      clock.fireTick(0);
      clock.step = 15;
      clock.fireTick(0.1);            // plays 60 (+0) and ties
      played.length = 0;
      released.length = 0;

      clock.step = 16;
      clock.fireTick(0.2);            // rest bar: release the tied voice
      expect(played).toEqual([]);
      expect(released.map((r) => r.note)).toEqual([60]); // NOT 67
    });
  });
});

describe('StepSequencer — meter (meter.md)', () => {
  function rig(len = 0, rate = DEFAULT_LANE_RATE, bar = 16) {
    const r = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const seq = new StepSequencer({ playNote, releaseNote }, r.clock, r.patterns, r.arrangement, r.perf);
    seq.setEnabled(true);
    seq.lane.setBarTicks(bar);
    seq.lane.setLen(len);
    seq.lane.setRate(rate);
    return { ...r, seq, playNote, releaseNote };
  }

  const rateOf = (label: string): number => LANE_RATES.findIndex((x) => x.label === label);

  /** The grid index each tick lands on, read off the playhead listener. */
  function playhead(r: ReturnType<typeof rig>, ticks: number): number[] {
    const seen: number[] = [];
    r.seq.onStep((i) => seen.push(i));
    for (let s = 0; s < ticks; s++) r.clock.fireTick(s * 0.125);
    return seen;
  }

  it('follows the bar, so one meter change moves the machine (REQ-per-track-mute)', () => {
    // 3/4 = 12 ticks: the lane wraps after 12 cells, not 16.
    expect(playhead(rig(0, DEFAULT_LANE_RATE, 12), 14))
      .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1]);
    // 7/8 = 14 ticks.
    expect(playhead(rig(0, DEFAULT_LANE_RATE, 14), 16))
      .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 0, 1]);
  });

  it("a legato tie glides over the lane's own step, so a 1/8 lane glides twice as long", () => {
    const r = rig(0, rateOf('1/8'));
    r.patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 1, velocity: 0.2, tie: true });
    r.patterns.setSeqStep(0, 1, { on: true, note: 60, gate: 1, velocity: 0.6 });
    for (let s = 0; s < 4; s++) r.clock.fireTick(s * 0.125);
    const glide = r.playNote.mock.calls
      .map(([, , , o]) => (o as { legatoGlide?: number }).legatoGlide)
      .find((g) => g !== undefined);
    expect(glide).toBeCloseTo(0.25, 9);
  });

  it('is bit-identical to pre-meter at the defaults (regression)', () => {
    expect(playhead(rig(), 18)).toEqual([...Array(16).keys(), 0, 1]);
  });

  it('phases a shorter lane against the bar and re-aligns at the LCM (REQ-per-track-mute)', () => {
    // A 12-cell lane under a 16-tick bar: they only start together every 4 bars.
    const seen = playhead(rig(12), 48);
    expect(seen[0]).toBe(0);
    expect(seen[16]).toBe(4);  // bar 2 starts mid-lane
    expect(seen[32]).toBe(8);  // bar 3 too
    expect(seen[48 - 48]).toBe(0);
    // 48 ticks = LCM(12, 16): the next tick starts both together again.
    expect(seen.length).toBe(48);
    expect(seen[47]).toBe(11);
  });

  it('keeps the cell index a pure function of the step, across a seek (REQ-mute-keeps-the-playhead-advancing)', () => {
    const played = rig(12);
    const seen: number[] = [];
    played.seq.onStep((i) => seen.push(i));
    for (let s = 0; s <= 40; s++) played.clock.fireTick(s * 0.125);
    const byPlaying = seen[40]!;

    const seeked = rig(12);
    const after: number[] = [];
    seeked.seq.onStep((i) => after.push(i));
    seeked.clock.fireSeek(40);
    seeked.clock.fireTick(5);
    expect(after[0]).toBe(byPlaying);
    expect(byPlaying).toBe(40 % 12);
  });

  // meter.md REQ-a-multi-bar-lane-restarts-with-its-chain (regression)
  it('plays the pages of a 2-bar lane in order on every pass of an odd-length chain', () => {
    const r = rig(16, rateOf('1/8'), 16);
    r.arrangement.setSeqChain([0, 0, 1], true);
    const seen = playhead(r, 6 * 16);
    // 8 cells per bar at 1/8; `seen` holds one entry per fired cell.
    const barStart = (bar: number): number => seen[bar * 8]!;
    expect([0, 1, 2].map(barStart)).toEqual([0, 8, 0]);
    expect([3, 4, 5].map(barStart)).toEqual([0, 8, 0]);
    expect(seen.slice(24, 48)).toEqual(seen.slice(0, 24));

    // A seek into bar 4 (step 48) lands on page 1, as playing there does.
    const s = rig(16, rateOf('1/8'), 16);
    s.arrangement.setSeqChain([0, 0, 1], true);
    const after: number[] = [];
    s.seq.onStep((i) => after.push(i));
    s.clock.fireSeek(48);
    s.clock.fireTick(0);
    expect(after[0]).toBe(0);
  });

  it('holds a cell twice as long at half rate, gate included (REQ-a-seek-releases-every-tracks-note)', () => {
    const r = rig(0, rateOf('1/8'), 16);
    r.patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5 });
    r.clock.fireTick(0);
    expect(r.playNote).toHaveBeenCalledWith(60, 0.8, 0, { pan: 0, panGroup: 0 });
    // One cell is two 16ths (0.25s); gate 0.5 of it is 0.125s — twice the
    // default rate's 0.0625s, because the gate is a fraction of the cell.
    expect(r.releaseNote).toHaveBeenCalledWith(60, 0.125);
  });

  it('skips the ticks a coarser lane does not land on (REQ-a-stop-releases-every-tracks-note)', () => {
    expect(playhead(rig(0, rateOf('1/8'), 16), 8)).toEqual([0, 1, 2, 3]);
    expect(playhead(rig(0, rateOf('1/4'), 16), 8)).toEqual([0, 1]);
  });

  it('fires three triplet cells against two ticks, each at its own time (REQ-a-stop-releases-every-tracks-note)', () => {
    const r = rig(12, rateOf('1/16 T'), 16);
    for (let t = 0; t < 12; t++) {
      r.patterns.setSeqStep(0, t, { on: true, note: 60 + t, velocity: 0.8, gate: 0.5 });
    }
    for (let s = 0; s < 16; s++) r.clock.fireTick(s * 0.125);
    // 24 triplet 16ths in a 16-tick bar.
    expect(r.playNote).toHaveBeenCalledTimes(24);
    const times = r.playNote.mock.calls.map((c) => c[2] as number);
    expect(new Set(times).size).toBe(24); // no two hits share a `when`
    expect([...times].sort((a, b) => a - b)).toEqual(times); // strictly in order
    // Evenly spaced by 2/3 of a 16th.
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! - times[i - 1]!).toBeCloseTo(0.125 * (2 / 3), 9);
    }
  });
  // step-settings.md REQ-every-sub-hit-re-bends / REQ-a-bend-is-per-voice (v5)
  it('carries a bend on every sub-hit of a bent step and none on an unbent one (v5)', () => {
    const { clock, patterns, arrangement, perf } = makeTransportRig();
    const playNote = vi.fn();
    const releaseNote = vi.fn();
    const seq = new StepSequencer({ playNote, releaseNote }, clock, patterns, arrangement, perf);
    seq.setEnabled(true);
    patterns.setSeqStep(0, 0, { on: true, note: 60, velocity: 0.8, gate: 0.5, ratchet: 2, bend: -1, bendShape: 'scoop' });
    patterns.setSeqStep(0, 1, { on: true, note: 62, velocity: 0.8, gate: 0.5 });

    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledTimes(2);
    // A 16th is 0.125 s; two sub-hits of 0.0625 s, each gated to half = 0.03125 s,
    // and the bend takes half of that.
    for (const call of playNote.mock.calls) {
      const bend = (call[3] as { bend?: { semis: number; shape: string; dur: number } }).bend!;
      expect(bend.semis).toBe(-1);
      expect(bend.shape).toBe('scoop');
      expect(bend.dur).toBeCloseTo(0.015625, 12);
    }

    playNote.mockClear();
    clock.fireTick(0.125);
    expect(playNote).toHaveBeenCalledTimes(1);
    expect((playNote.mock.calls[0]![3] as { bend?: unknown }).bend).toBeUndefined();
  });
});

// sequencer.md REQ-a-released-note-is-not-released-again — through the REAL pool,
// because the bug lived between the two: the pool forgets a pitch when it is told
// to release it, so a second release of that pitch reached a live key holding it.
describe('a released note is not released again (regression)', () => {
  function fakeVoice() {
    const v = {
      state: 'idle' as 'idle' | 'playing' | 'releasing',
      noteOnAt: 0,
      noteOffAt: 0,
      osc1: { detuneParam: {} },
      osc2: { detuneParam: {} },
      sub: { detuneParam: {} },
      noteOn: vi.fn(() => { v.state = 'playing'; }),
      noteOff: vi.fn(() => { v.state = 'releasing'; }),
      kill: vi.fn(() => { v.state = 'idle'; }),
      setGroupPan: vi.fn(),
    };
    return v;
  }

  /** The sequencer plays C4 (not tied), its voice finishes, then a live key holds C4. */
  function liveKeyAfterSeqNote() {
    const rig = makeTransportRig();
    const voices = Array.from({ length: 4 }, fakeVoice);
    const pool = new Polyphony(makeMockAudioContext() as unknown as AudioContext, voices as unknown as Voice[]);
    const seq = new StepSequencer(pool, rig.clock, rig.patterns, rig.arrangement, rig.perf);
    seq.setEnabled(true);
    rig.patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5 });
    rig.patterns.setSeqStep(0, 1, { on: true, note: 64, gate: 0.5 });
    rig.clock.fireTick(0);
    voices[0]!.state = 'idle'; // its release has run its course
    pool.playNote(60, 0.8, 0.09); // the player holds C4
    const live = voices.find((v) => v.state === 'playing')!;
    live.noteOff.mockClear();
    return { ...rig, live };
  }

  it('the next step does not cut a live key on the previous pitch', () => {
    const { clock, live } = liveKeyAfterSeqNote();
    clock.fireTick(0.125);
    expect(live.noteOff).not.toHaveBeenCalled();
  });

  it('a stop does not cut it either', () => {
    const { clock, live } = liveKeyAfterSeqNote();
    clock.fireStop();
    expect(live.noteOff).not.toHaveBeenCalled();
  });

  it('nor does a seek (a loop wrap is one)', () => {
    const { clock, live } = liveKeyAfterSeqNote();
    clock.fireSeek(0);
    expect(live.noteOff).not.toHaveBeenCalled();
  });

  it('a tied note is still released by a stop (REQ-a-stop-releases-every-tracks-note)', () => {
    const rig = makeTransportRig();
    const releaseNote = vi.fn();
    const seq = new StepSequencer({ playNote: vi.fn(), releaseNote }, rig.clock, rig.patterns, rig.arrangement, rig.perf);
    seq.setEnabled(true);
    rig.patterns.setSeqStep(0, 0, { on: true, note: 60, gate: 0.5, tie: true });
    rig.clock.fireTick(0);
    expect(releaseNote).not.toHaveBeenCalled(); // the tie holds it
    rig.clock.fireStop();
    expect(releaseNote).toHaveBeenCalledWith(60, 0.0625); // its own gate end
  });
});
