import { describe, it, expect } from 'vitest';
import { Song } from '../../src/state/song';
import type { SongFile } from '../../src/state/song';
import { compactSongForExport } from '../../src/state/serialize';
import { validateSongFile } from '../../src/state/song-validate';
import { expandAuthorSong, AUTHOR_FORMAT } from '../../src/state/song-author';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, SAMPLER_STEP_DEFAULTS } from '../../src/state/patterns';
import { fakeArrangement } from '../fixtures/fake-arrangement';

// sampler-step-locks.md + song-file.md REQ-song-file-v10-adds-sampler-step-locks:
// the two locks through capture, export, validation, restore and the dialect.

function captureWith(mutate: (p: PatternStore) => void): SongFile {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  mutate(patterns);
  return Song.capture(bus, patterns, fakeArrangement() as never, 'Locks');
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const cellOf = (f: SongFile, bank: number, slot: number, step: number) =>
  f.samplerBanks![bank]![slot]![step]! as unknown as Record<string, unknown>;

function rejects(file: unknown, needle: string): void {
  const res = validateSongFile(file);
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.errors.join('\n')).toContain(needle);
}

describe('sampler step locks in a song (REQ-a-sampler-step-carries-two-locks)', () => {
  it('a sampler step starts with neither lock', () => {
    expect(new PatternStore().sampler[0]![0]).toEqual(SAMPLER_STEP_DEFAULTS);
    expect(SAMPLER_STEP_DEFAULTS).toMatchObject({ pitch: 0, slice: 0 });
  });

  it('exports no lock key when no step is locked', () => {
    const json = Song.toJSON(captureWith((p) => p.setSamplerCell(0, 3, { on: true })));
    expect(json).not.toContain('"pitch"');
    expect(json).not.toContain('"slice"');
  });

  it('keeps both locks through toJSON/fromJSON, exactly', async () => {
    const file = captureWith((p) => p.setSamplerCell(2, 5, { on: true, pitch: -3, slice: 5 }));
    const parsed = (await Song.fromJSON(Song.toJSON(file)))!;
    expect(cellOf(parsed, 0, 2, 5)).toMatchObject({ on: true, pitch: -3, slice: 5 });
    expect(parsed).toEqual(compactSongForExport(file));
  });

  it('a file without locks restores every sampler step at 0 / 0 (regression)', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const patterns = new PatternStore();
    patterns.setSamplerCell(0, 3, { on: true, pitch: 7, slice: 2 }); // a live edit the load must clear
    const legacy = (await Song.fromJSON(Song.toJSON(captureWith((p) => p.setSamplerCell(0, 3, { on: true })))))!;
    Song.apply(legacy, bus, patterns, fakeArrangement() as never);
    expect(patterns.sampler[0]![3]).toMatchObject({ pitch: 0, slice: 0 });
  });

  it('drops a stray lock from a drum cell on export (edge)', () => {
    const file = captureWith((p) => p.setDrumCell(1, 4, { on: true }));
    (file.drumBanks[0]![1]![4] as unknown as Record<string, unknown>).pitch = 4;
    const out = compactSongForExport(file) as { drumBanks: Record<string, unknown>[][][] };
    expect(out.drumBanks[0]![1]![4]).not.toHaveProperty('pitch');
  });

  it('the canonical validator accepts locks in range', () => {
    const file = captureWith((p) => p.setSamplerCell(0, 0, { on: true, pitch: 24, slice: 16 }));
    expect(validateSongFile(clone(file)).ok).toBe(true);
  });

  it('refuses an out-of-range or fractional lock (edge)', () => {
    for (const [key, v] of [['pitch', 25], ['pitch', -25], ['pitch', 1.5], ['slice', 17], ['slice', -1], ['slice', 'a']] as const) {
      const f = clone(captureWith(() => {}));
      cellOf(f, 1, 3, 7)[key] = v;
      rejects(f, `samplerBanks[1][3][7].${key}`);
    }
  });

  it('tolerates a lock on a drum cell, which never reads it', () => {
    const f = clone(captureWith(() => {}));
    (f.drumBanks[0]![0]![0] as unknown as Record<string, unknown>).pitch = 99;
    expect(validateSongFile(f).ok).toBe(true);
  });
});

describe('sampler step locks in the authoring dialect (song-authoring-dialect.md)', () => {
  const base = (extra: Record<string, unknown>) => ({ format: AUTHOR_FORMAT, version: 1, name: 'T', ...extra });

  it('reads pitch and slice on a sampler hit object, and stamps v10', () => {
    const res = expandAuthorSong(base({ sampler: [{ s1: [0, { step: 4, pitch: 7, slice: 3 }] }] }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(10);
    expect(res.file.samplerBanks![0]![0]![0]).toMatchObject({ on: true, pitch: 0, slice: 0 });
    expect(res.file.samplerBanks![0]![0]![4]).toMatchObject({ on: true, pitch: 7, slice: 3 });
    expect(validateSongFile(res.file).ok).toBe(true);
  });

  it('keeps a sampler song without locks at its lower version (REQ-the-emitted-version-is-the-lowest-that-fits)', () => {
    const res = expandAuthorSong(base({ sampler: [{ s1: [0, { step: 4, velocity: 0.5 }] }] }));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.file.version).toBeLessThan(10);
  });

  it('reports a bad lock with its authoring path (edge)', () => {
    const res = expandAuthorSong(base({ sampler: [{ s2: [{ step: 1, pitch: 30 }] }] }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0]).toMatch(/sampler\[0\]\.s2\[0\]\.pitch.*-24\.\.24/);
  });

  // A file that expanded before the locks existed must still expand.
  it('ignores a lock on a drum hit, as it ignores a bend there (edge)', () => {
    const res = expandAuthorSong(base({ drums: [{ kick: [{ step: 0, slice: 2, pitch: 4 }] }] }));
    expect(res.ok).toBe(true);
    if (res.ok) {
      const cell = res.file.drumBanks[0]![0]![0]! as unknown as Record<string, unknown>;
      expect(cell.on).toBe(true);
      expect(cell.pitch).toBeUndefined();
      expect(cell.slice).toBeUndefined();
    }
  });
});
