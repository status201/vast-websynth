import { describe, it, expect, vi, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { fixtureSong } from '../fixtures/song-fixture';

/**
 * song-file.md REQ-the-validator-loads-on-first-read: the validator is a lazy
 * chunk, and `Song.loadSlot` REJECTS when a stored slot exists but the chunk will
 * not load. Its null means "no such slot", and a caller that took an unreadable
 * slot for a missing one would load a demo or nothing, saying nothing. Mocked to
 * throw on evaluation, which is what a rejected chunk fetch looks like from the
 * importer. Its own file because `vi.mock` is file-scoped.
 */
vi.mock('../../src/state/song-validate', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const { Song, DEMO_SONGS, AUTHOR_READER_UNAVAILABLE } = await import('../../src/state/song');

describe('Song reads with the validator chunk unavailable', () => {
  beforeEach(() => {
    installLocalStorageMock();
  });

  it('rejects loadSlot for a stored slot instead of resolving null', async () => {
    const file = fixtureSong();
    file.name = 'Mine';
    Song.saveSlot('Mine', file);
    await expect(Song.loadSlot('Mine')).rejects.toThrow();
  });

  it('still returns a built-in demo with no stored slot, which needs no validator', async () => {
    const builtIn = Object.keys(DEMO_SONGS)[0]!;
    expect((await Song.loadSlot(builtIn))?.name).toBe(builtIn);
  });

  it('refuses a parse with the reader message rather than throwing', async () => {
    const res = await Song.parse(Song.toJSON(fixtureSong()));
    expect(res).toEqual({ ok: false, errors: [AUTHOR_READER_UNAVAILABLE] });
  });
});
