/**
 * The master volume law and the knob readout that must agree with it
 * (midi-input.md REQ-cc11-is-expression, REQ-the-volume-knob-reads-the-gain-it-applies).
 */
import { describe, it, expect } from 'vitest';
import { masterLevel, masterGain, OUTPUT_TRIM_DB, OUTPUT_OFFSET_FLOOR_DB, outputOffsetDb } from '../../src/state/master-level';
import { ParamBus, registerDefaults } from '../../src/state/params';

describe('masterLevel', () => {
  it('is volume squared at expression 1', () => {
    expect(masterLevel(0.5, 1)).toBe(0.25);
    expect(masterLevel(1, 1)).toBe(1);
    expect(masterLevel(0, 1)).toBe(0);
  });

  it('multiplies in expression on the same squared law', () => {
    expect(masterLevel(0.8, 0.5)).toBeCloseTo(0.16, 12);
  });
});

// output-loudness.md REQ-the-output-is-trimmed-for-streaming-loudness, ADR-034.
describe('masterGain', () => {
  it('is the knob law with the +9 dB calibration on top', () => {
    expect(OUTPUT_TRIM_DB).toBe(9);
    expect(masterGain(0.8, 1)).toBeCloseTo(0.64 * 10 ** (9 / 20), 12);
    expect(20 * Math.log10(masterGain(1, 1))).toBeCloseTo(9, 10);
    expect(masterGain(0, 1)).toBe(0);
  });

  it('rides the expression pedal like the knob law does', () => {
    expect(masterGain(0.8, 0.5) / masterGain(0.8, 1)).toBeCloseTo(0.25, 12);
  });
});

describe('master.volume readout', () => {
  // The shipped def, not a copy of its formatter: the bug was the def's own format.
  const bus = new ParamBus();
  registerDefaults(bus);
  const fmt = (v: number): string => {
    const f = bus.def('master.volume')?.format;
    if (!f) throw new Error('master.volume has no formatter');
    return f(v);
  };

  it('reads the gain the engine applies, not the knob position', () => {
    // 0.5 is a quarter of the gain — -12 dB, not the -6 dB the position suggests.
    expect(fmt(0.5)).toBe('-12.0dB');
    expect(20 * Math.log10(masterLevel(0.5, 1))).toBeCloseTo(-12.04, 2);
    expect(fmt(0.8)).toBe('-3.9dB');
    // Relative to the calibrated level: the +9 dB trim never shows on the knob.
    expect(fmt(1)).toBe('0.0dB');
  });

  it('floors silence at -120 dB rather than printing -Infinity', () => {
    expect(fmt(0)).toBe('-120.0dB');
  });
});

describe('outputOffsetDb (vu-meter.md REQ-the-meter-reads-the-output)', () => {
  it('is the master gain in dB: the trim plus the volume law', () => {
    expect(outputOffsetDb(0.8, 1)).toBeCloseTo(9 + 40 * Math.log10(0.8), 10);
    expect(outputOffsetDb(1, 1)).toBeCloseTo(OUTPUT_TRIM_DB, 10);
  });

  it('stays finite at VOL 0', () => {
    expect(outputOffsetDb(0, 1)).toBe(OUTPUT_OFFSET_FLOOR_DB);
    expect(outputOffsetDb(1e-9, 1)).toBe(OUTPUT_OFFSET_FLOOR_DB);
  });
});
