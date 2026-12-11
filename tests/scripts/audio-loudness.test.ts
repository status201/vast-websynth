import { describe, it, expect } from 'vitest';
import { loudness, truePeak } from '../../scripts/audio-metrics.mjs';

/**
 * The bench's BS.1770 meter (`scripts/audio-metrics.mjs`) — what the loudness
 * survey reads every take with, so it is pinned against signals whose loudness
 * is known from the standard rather than from this code.
 */

const SR = 48_000;

function sine(freq: number, dbfs: number, seconds: number, phase = 0): Float32Array {
  const a = 10 ** (dbfs / 20);
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = a * Math.sin((2 * Math.PI * freq * i) / SR + phase);
  return out;
}

describe('loudness (BS.1770-4)', () => {
  it('reads a 997 Hz sine at -20 dBFS on one channel as -23 LUFS', () => {
    // A full-scale sine's mean square is 1/2 (-3.01 dB); K-weighting adds ~+0.69 dB
    // at 997 Hz and the -0.691 offset takes it back: -20 - 3.01 = -23.0 LUFS.
    const l = loudness({ channels: [sine(997, -20, 10)], sampleRate: SR });
    expect(l.integrated).toBeCloseTo(-23, 1);
    expect(l.momentaryMax).toBeCloseTo(-23, 1);
    expect(l.shortTermMax).toBeCloseTo(-23, 1);
  });

  it('sums the channels: the same sine on both reads 3 dB louder', () => {
    const x = sine(997, -20, 10);
    const l = loudness({ channels: [x, x], sampleRate: SR });
    expect(l.integrated).toBeCloseTo(-20, 1);
  });

  it('gates silence out of the integrated figure but not out of the take', () => {
    const tone = sine(997, -20, 5);
    const padded = new Float32Array(tone.length * 3);
    padded.set(tone, tone.length); // 5 s silence, 5 s tone, 5 s silence
    const l = loudness({ channels: [padded], sampleRate: SR });
    expect(l.integrated).toBeCloseTo(-23, 0);
  });

  it('reads silence as -inf rather than a number', () => {
    const l = loudness({ channels: [new Float32Array(SR * 2)], sampleRate: SR });
    expect(l.integrated).toBe(-Infinity);
  });

  it('true peak sees the inter-sample overshoot a sample peak misses', () => {
    // fs/4 at a 45° phase: every sample lands at ±0.707 of the crest.
    const x = sine(SR / 4, 0, 1, Math.PI / 4);
    let sp = 0;
    for (const v of x) sp = Math.max(sp, Math.abs(v));
    expect(sp).toBeCloseTo(Math.SQRT1_2, 3);
    const tp = truePeak([x]);
    expect(tp).toBeGreaterThan(0.95);
    expect(tp).toBeLessThan(1.05);
  });
});
