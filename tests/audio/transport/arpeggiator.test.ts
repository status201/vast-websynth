import { describe, it, expect, vi, afterEach } from 'vitest';
import { Arpeggiator } from '../../../src/audio/transport/arpeggiator';
import { ParamBus } from '../../../src/state/params';
import { TestClock } from './test-clock';
import type { SynthOutput } from '../../../src/audio/transport/note-output';
import { ScaleQuantizer } from '../../../src/audio/transport/scale-quantizer';
import { SCALE_LABELS, CHORD_LABELS } from '../../../src/utils/music';
import { Polyphony } from '../../../src/audio/polyphony';
import type { Voice } from '../../../src/audio/voice';
import { makeMockAudioContext } from '../mock-audio-context';

function setup(scale = new ScaleQuantizer()) {
  const clock = new TestClock();
  const bus = new ParamBus();
  const playNote = vi.fn();
  const releaseNote = vi.fn();
  const output: SynthOutput = { playNote, releaseNote };
  const arp = new Arpeggiator(output, bus, clock, scale);
  return { clock, bus, arp, playNote, releaseNote, scale };
}

/** A quantizer already set to a key, for the REQ-arp-pool-is-expanded-then-quantized cases. */
function inKey(scaleName: string, root = 0): ScaleQuantizer {
  const s = new ScaleQuantizer();
  s.setRoot(root);
  s.setScale(SCALE_LABELS.indexOf(scaleName));
  return s;
}

/** The note arg of each playNote call, in order. */
function played(playNote: ReturnType<typeof vi.fn>): number[] {
  return playNote.mock.calls.map((c) => c[0] as number);
}

// arpeggiator.md REQ-held-notes-keep-press-order (regression): the cursor was
// reset with the chord but not its direction, so the lowest note played twice.
describe('Arpeggiator up-down on a new chord', () => {
  const CHORD = [60, 64, 67, 72];
  it.each(['released', 'forgotten by a panic'])('starts at the bottom, once, after the last was %s', (how) => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(2);
    const hold = (): void => CHORD.forEach((n) => bus.noteOn(n, 0.8));
    hold();
    clock.fireTicks(5); // up to the top and one back: descending
    if (how === 'released') CHORD.forEach((n) => bus.noteOff(n));
    else arp.forgetHeld();
    playNote.mockClear();
    hold();
    clock.fireTicks(4);
    expect(played(playNote)).toEqual(CHORD);
  });
});

// arpeggiator.md REQ-a-held-chord-changes-hands (regression): the arp only
// listened while it was on, so a chord held as it came on was ignored until
// re-pressed, and switching it off threw the held keys away.
describe('Arpeggiator held keys across the switch', () => {
  it('picks up a chord held before it came on, in press order, and starts the transport', () => {
    const { clock, bus, arp, playNote } = setup();
    bus.noteOn(64, 0.6);
    bus.noteOn(60, 0.7);
    expect(clock.playing).toBe(false);   // off: nothing of its own

    arp.setEnabled(true);
    expect(clock.playing).toBe(true);
    arp.setPattern(4);                    // as played
    clock.fireTick(0);
    clock.fireTick(1);
    expect(played(playNote)).toEqual([64, 60]);
  });

  it('keeps the held keys, holders and velocities when switched off', () => {
    const { bus, arp } = setup();
    arp.setEnabled(true);
    bus.noteOn(60, 0.5, 'keys');
    bus.noteOn(60, 0.9, 'pointer:1');
    bus.noteOn(67, 0.4, 'midi');
    arp.setEnabled(false);
    expect(arp.heldKeys()).toEqual([
      { note: 60, velocity: 0.9, holders: ['keys', 'pointer:1'] },
      { note: 67, velocity: 0.4, holders: ['midi'] },
    ]);
    bus.noteOff(60, 'keys');
    bus.noteOff(60, 'pointer:1');
    expect(arp.heldKeys().map((k) => k.note)).toEqual([67]);
  });

  it('forgetHeld empties the held set', () => {
    const { bus, arp } = setup();
    bus.noteOn(60);
    arp.forgetHeld();
    expect(arp.heldKeys()).toEqual([]);
  });
});

describe('Arpeggiator auto-start', () => {
  it('starts the transport when a key is held while engaged', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);

    bus.noteOn(60);
    expect(clock.playing).toBe(true);

    clock.fireTick(0); // step 0 → the held note arpeggiates
    expect(playNote).toHaveBeenCalledWith(60, 0.85, 0);
  });

  it('stops the transport when the last key is released', () => {
    const { clock, bus, arp } = setup();
    arp.setEnabled(true);

    bus.noteOn(60);
    expect(clock.playing).toBe(true);
    bus.noteOff(60);
    expect(clock.playing).toBe(false);
  });

  it('never stops a transport the user started with Play', () => {
    const { clock, bus, arp } = setup();
    arp.setEnabled(true);
    clock.fireStart(); // simulate the user pressing Play

    bus.noteOn(60);
    bus.noteOff(60);
    expect(clock.playing).toBe(true); // still running — arp didn't own it
  });

  it('does not start the transport when the arp is disabled', () => {
    const { clock, bus } = setup();
    // arp left disabled
    bus.noteOn(60);
    expect(clock.playing).toBe(false);
  });

  it('disabling the arp relinquishes a transport it auto-started', () => {
    const { clock, bus, arp } = setup();
    arp.setEnabled(true);
    bus.noteOn(60);
    expect(clock.playing).toBe(true);

    arp.setEnabled(false);
    expect(clock.playing).toBe(false);
  });
});

describe('Arpeggiator pattern generation', () => {
  afterEach(() => vi.restoreAllMocks());

  // v6 regression (REQ-the-pool-stays-in-midi-range): octave copies were stacked
  // with no ceiling, so a held 120 at 4 octaves scheduled MIDI 156 (~67 kHz).
  it('drops octave copies above MIDI 127, in every pattern', () => {
    for (const pattern of [0, 1, 2, 3, 4]) {
      const { clock, bus, arp, playNote } = setup();
      arp.setEnabled(true);
      arp.setOctaves(4);
      arp.setPattern(pattern);
      bus.noteOn(108);
      bus.noteOn(120);
      clock.fireTicks(16);
      const notes = played(playNote);
      expect(notes.length, `pattern ${pattern}`).toBe(16);
      expect(Math.max(...notes), `pattern ${pattern}`).toBeLessThanOrEqual(127);
      expect(new Set(notes), `pattern ${pattern}`).toEqual(new Set([108, 120])); // 132, 144, 156 dropped
    }
  });

  it('walks the pool upward on the "up" pattern', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(0); // up
    bus.noteOn(60);
    bus.noteOn(64);
    bus.noteOn(67);

    clock.fireTicks(4);
    // sorted pool [60,64,67] cycles
    expect(played(playNote)).toEqual([60, 64, 67, 60]);
  });

  // v5 regression (REQ-the-cursor-is-bounded-by-the-live-pool). The pool is
  // rebuilt from the held keys every note, so it shrinks the instant one is
  // released — but `cursor` kept the value the LARGER pool left it at, and
  // up-down is the one pattern that indexes `pool[cursor]` without a modulo.
  // `pool[i]!` then handed `undefined` to `Voice.noteOn`, where
  // `clamp((note-60)/48, -1, 1)` returns NaN and the AudioParam write throws.
  // The clock's listener isolation caught it, so it read as one dropped note.
  it('keeps playing real notes when keys are released mid-bounce on "up-down"', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(2); // up-down
    bus.noteOn(60);
    bus.noteOn(64);
    bus.noteOn(67);
    bus.noteOn(72);

    clock.fireTicks(3); // walk out toward the top of the 4-note pool
    playNote.mockClear();

    bus.noteOff(72);
    bus.noteOff(67); // pool is now [60, 64] while the cursor sits past it
    clock.fireTicks(4);

    const notes = played(playNote);
    expect(notes.length).toBe(4);
    for (const n of notes) {
      expect(Number.isFinite(n)).toBe(true);
      expect([60, 64]).toContain(n);
    }
  });

  it('still bounces within a pool that has not changed', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(2); // up-down
    bus.noteOn(60);
    bus.noteOn(64);
    bus.noteOn(67);

    clock.fireTicks(6);
    // Up to the top, then back down — never past either end.
    expect(played(playNote)).toEqual([60, 64, 67, 64, 60, 64]);
  });

  it('walks the pool downward on the "down" pattern', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(1); // down
    bus.noteOn(60);
    bus.noteOn(64);
    bus.noteOn(67);

    clock.fireTicks(4);
    expect(played(playNote)).toEqual([67, 64, 60, 67]);
  });

  it('bounces without repeating the endpoints on "up-down"', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(2); // up-down
    bus.noteOn(60);
    bus.noteOn(64);
    bus.noteOn(67);

    clock.fireTicks(6);
    expect(played(playNote)).toEqual([60, 64, 67, 64, 60, 64]);
  });

  it('holds a single note on "up-down" with one key', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(2); // up-down
    bus.noteOn(60);

    clock.fireTicks(3);
    expect(played(playNote)).toEqual([60, 60, 60]);
  });

  it('follows press order on "as-played"', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(4); // as-played
    bus.noteOn(64); // pressed first
    bus.noteOn(60); // pressed second

    clock.fireTicks(3);
    expect(played(playNote)).toEqual([64, 60, 64]);
  });

  it('"random" stays inside the held pool', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(3); // random
    bus.noteOn(60);
    bus.noteOn(64);

    clock.fireTicks(3);
    // 0.99 * pool.length floors to the top index of [60,64]
    expect(played(playNote)).toEqual([64, 64, 64]);
  });

  it('stacks octaves into the pool', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(0); // up
    arp.setOctaves(2);
    bus.noteOn(60);

    clock.fireTicks(4);
    // pool becomes [60, 72]
    expect(played(playNote)).toEqual([60, 72, 60, 72]);
  });

  it('a 1/8 arp swings its off-beat eighths on its own grid (REQ-the-arp-runs-on-a-lanes-grid, regression)', () => {
    for (const [swing, second] of [[1, 0.375], [0, 0.25]] as const) {
      const { clock, bus, arp, playNote } = setup();
      clock.swing = swing;
      arp.setEnabled(true);
      arp.setRate(1); // 1/8 → a cell every two ticks
      bus.noteOn(60);
      clock.fireTicks(4); // steps 0..3 at 0, 0.125, 0.25, 0.375
      const times = playNote.mock.calls.map((c) => c[2] as number);
      expect(times).toHaveLength(2);
      expect(times[0]).toBeCloseTo(0, 9);
      // Full swing delays an off-beat cell by half of it: 0.25 + 0.5 × 0.25.
      expect(times[1]).toBeCloseTo(second, 9);
    }
  });

  it('only triggers on the chosen subdivision boundary', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(0);
    arp.setRate(0); // 1/4 → division 4: fire only when step % 4 === 0
    bus.noteOn(60);

    clock.fireTicks(8); // steps 0..7 → fires at 0 and 4
    expect(playNote).toHaveBeenCalledTimes(2);
  });

  // arpeggiator.md REQ-each-arp-note-is-released-once — the next note used to
  // release the previous pitch a second time, cutting whatever held it by then.
  it('gates each note and releases it once — never again before the next', () => {
    const { clock, bus, arp, playNote, releaseNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(0);
    arp.setGate(0.5);
    bus.noteOn(60);
    bus.noteOn(64);

    clock.fireTick(0); // play 60, schedule its release at 0 + 0.125*0.5
    expect(playNote).toHaveBeenLastCalledWith(60, 0.85, 0);
    expect(releaseNote).toHaveBeenCalledWith(60, 0.0625);

    clock.fireTick(0.125); // play 64; 60 is not released again
    expect(playNote).toHaveBeenLastCalledWith(64, 0.85, 0.125);
    expect(releaseNote.mock.calls).toEqual([[60, 0.0625], [64, 0.1875]]);
  });
});

// arpeggiator.md REQ-a-sub-16th-rate-schedules-its-own-hits. The clock only ticks in 16ths, so 1/32 used to fall into
// an `else` branch that fired once per tick and called itself "sample-accurate
// enough" — which made it play exactly 1/16. The dropdown offered a rate that
// changed nothing.
describe('Arpeggiator sub-16th rates (REQ-a-sub-16th-rate-schedules-its-own-hits)', () => {
  const SIXTEENTH = 0.125; // TestClock at 120 BPM

  it('schedules two hits per tick at 1/32, a half-sixteenth apart', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    arp.setPattern(0); // up
    arp.setRate(3);    // 1/32 → division 0.5
    bus.noteOn(60);
    bus.noteOn(64);

    clock.fireTick(0);
    expect(played(playNote)).toEqual([60, 64]);
    expect(playNote.mock.calls[0]![2]).toBe(0);
    expect(playNote.mock.calls[1]![2]).toBeCloseTo(SIXTEENTH / 2, 10);
  });

  it('plays twice as many notes as 1/16 over the same ticks (regression)', () => {
    const sixteenth = setup();
    sixteenth.arp.setEnabled(true);
    sixteenth.arp.setRate(2); // 1/16
    sixteenth.bus.noteOn(60);
    sixteenth.clock.fireTicks(4);

    const thirtysecond = setup();
    thirtysecond.arp.setEnabled(true);
    thirtysecond.arp.setRate(3); // 1/32
    thirtysecond.bus.noteOn(60);
    thirtysecond.clock.fireTicks(4);

    expect(sixteenth.playNote).toHaveBeenCalledTimes(4);
    expect(thirtysecond.playNote).toHaveBeenCalledTimes(8);
  });

  it('gates against the 1/32 step, not the 1/16 it is nested in', () => {
    const { clock, bus, arp, releaseNote } = setup();
    arp.setEnabled(true);
    arp.setRate(3);   // 1/32 → stepDur 0.0625
    arp.setGate(0.5);
    bus.noteOn(60);

    clock.fireTick(0);
    // First hit at t=0 holds for 0.0625 * 0.5 — half of what a 1/16 gate gives.
    expect(releaseNote).toHaveBeenCalledWith(60, 0.03125);
  });
});

// arpeggiator.md REQ-saved-arp-on-is-armed-not-broken — this is the design, not a defect. A song saves arp.on
// to *arm* the arp for a player; the sequencer deliberately does not feed it.
describe('Arpeggiator armed by a song (REQ-saved-arp-on-is-armed-not-broken)', () => {
  it('sounds nothing while no key is held, then arpeggiates when one is', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true); // as a loaded song's arp.on: 1 would
    clock.fireStart();    // the song plays

    clock.fireTicks(8);
    expect(playNote).not.toHaveBeenCalled();

    bus.noteOn(60); // the player joins in over the running song
    clock.fireTicks(2);
    expect(played(playNote)).toEqual([60, 60]);
  });
});

// arpeggiator.md REQ-arp-pool-is-expanded-then-quantized. Two transforms sit on the pool build: chord memory widens
// it, and the key snaps every entry — including the octave-stacked copies.
describe('Arpeggiator key + chord memory (REQ-arp-pool-is-expanded-then-quantized)', () => {
  it('quantizes the held note into the key', () => {
    const { clock, bus, arp, playNote } = setup(inKey('major'));
    arp.setEnabled(true);
    bus.noteOn(61); // C#, not in C major
    clock.fireTick(0);
    expect(played(playNote)).toEqual([60]);
  });

  it('quantizes the octave-stacked copies too, not just the base note', () => {
    // The stack happens first (n + o*12), so an octave copy can land off-key on its
    // own; quantizing after the stack is what this pins.
    const { clock, bus, arp, playNote } = setup(inKey('pent maj'));
    arp.setEnabled(true);
    arp.setOctaves(2);
    bus.noteOn(66); // F# -> G in C pentatonic major
    clock.fireTicks(2);
    // 66 -> 67, and 66+12 = 78 -> 79. Both in scale.
    expect(played(playNote)).toEqual([67, 79]);
  });

  it('leaves everything alone while chromatic (back-compat)', () => {
    const { clock, bus, arp, playNote } = setup(); // default = chromatic
    arp.setEnabled(true);
    bus.noteOn(61);
    clock.fireTick(0);
    expect(played(playNote)).toEqual([61]);
  });

  it('arpeggiates a whole chord from one held key (chord-tools.md REQ-chord-memory-reaches-the-arp)', () => {
    const scale = inKey('major');
    scale.setChord(CHORD_LABELS.indexOf('triad'));
    const { clock, bus, arp, playNote } = setup(scale);
    arp.setEnabled(true);
    bus.noteOn(60);            // C -> C E G
    clock.fireTicks(3);
    expect(played(playNote)).toEqual([60, 64, 67]);
  });

  it('does not expand chord memory in mono (chord-tools.md REQ-mono-gates-the-live-chord-path)', () => {
    const scale = inKey('major');
    scale.setChord(CHORD_LABELS.indexOf('triad'));
    scale.setPoly(false);
    const { clock, bus, arp, playNote } = setup(scale);
    arp.setEnabled(true);
    bus.noteOn(60);
    clock.fireTicks(3);
    expect(played(playNote)).toEqual([60, 60, 60]);
  });

  it('keeps press order in as-played when chord memory expands', () => {
    const scale = inKey('major');
    scale.setChord(CHORD_LABELS.indexOf('triad'));
    const { clock, bus, arp, playNote } = setup(scale);
    arp.setEnabled(true);
    arp.setPattern(4); // as-played
    bus.noteOn(67);    // G held FIRST -> G B D
    bus.noteOn(60);    // C held second -> C E G
    clock.fireTicks(6);
    expect(played(playNote)).toEqual([67, 71, 74, 60, 64, 67]);
  });
});

// arpeggiator.md REQ-each-arp-note-is-released-once — through the REAL pool: the
// pool forgets a pitch when told to release it, so the arp's old second release
// of its previous pitch cut whatever held that pitch by then.
describe('an arp note is released once (regression)', () => {
  it('does not cut another source holding the previous pitch', () => {
    const fakeVoice = () => {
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
    };
    const voices = Array.from({ length: 4 }, fakeVoice);
    const pool = new Polyphony(makeMockAudioContext() as unknown as AudioContext, voices as unknown as Voice[]);
    const clock = new TestClock();
    const bus = new ParamBus();
    const arp = new Arpeggiator(pool, bus, clock, new ScaleQuantizer());
    arp.setEnabled(true);
    arp.setPattern(0);
    arp.setGate(0.5);
    bus.noteOn(60);
    bus.noteOn(64);

    clock.fireTick(0); // arp plays 60, released at 0.0625
    voices[0]!.state = 'idle';
    pool.playNote(60, 0.8, 0.09); // another source (the sequencer) now holds 60
    const other = voices.find((v) => v.state === 'playing')!;
    other.noteOff.mockClear();

    clock.fireTick(0.125); // arp plays 64
    expect(other.noteOff).not.toHaveBeenCalled();
  });
});

// user-scales.md REQ-an-edited-scale-is-heard-at-once
describe('Arpeggiator — a user scale edited while it plays', () => {
  it('takes the next note from the edited scale, and releases the one it started', () => {
    const { clock, bus, arp, playNote, releaseNote, scale } = setup(inKey('UA'));
    scale.setUserScale(0, 0b10001001); // C D# G
    arp.setEnabled(true);
    bus.noteOn(63, 0.8);
    clock.fireTick(0);
    expect(played(playNote)).toEqual([63]);
    scale.setUserScale(0, 0b10010001); // D# becomes E
    clock.fireTick(0.125);
    expect(played(playNote)).toEqual([63, 64]);
    expect(played(releaseNote)[0]).toBe(63);
  });
});

// arpeggiator.md REQ-held-notes-keep-press-order (regression): a key two sources
// hold left the pool at the first release.
describe('Arpeggiator — a key held by two sources', () => {
  it('stays in the pool until the last source lets go', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    bus.noteOn(60, 0.8, 'pointer:1');
    bus.noteOn(60, 0.8, 'keys');
    bus.noteOff(60, 'pointer:1');
    clock.fireTick(0);
    expect(playNote).toHaveBeenCalledTimes(1); // still held by the computer key

    bus.noteOff(60, 'keys');
    clock.fireTick(0.125);
    expect(playNote).toHaveBeenCalledTimes(1); // gone now
  });

  it('a retriggering source still leaves with one note-off', () => {
    const { clock, bus, arp, playNote } = setup();
    arp.setEnabled(true);
    bus.noteOn(60, 0.8, 'midi');
    bus.noteOn(60, 0.8, 'midi');
    bus.noteOff(60, 'midi');
    clock.fireTick(0);
    expect(playNote).not.toHaveBeenCalled();
  });
});
