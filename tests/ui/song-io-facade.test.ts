import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SongIoDeps } from '../../src/ui/panels/song-io';

/**
 * project-export.md REQ-file-io-loads-on-first-use: the Song panel holds a facade,
 * and the body is a lazy chunk. A body that will not load is reported, and the
 * operation resolves as "did not apply" rather than hanging or throwing into a
 * click handler. Mocked to throw on evaluation, which is what a rejected chunk
 * fetch looks like from the importer's side.
 */
vi.mock('../../src/ui/panels/song-io-impl', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

beforeEach(() => {
  // Online, a failure asks the server for its version first; answer "unknown".
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('createSongIo — the facade over the lazy body', () => {
  it('reports a body that will not load and resolves the import as not applied', async () => {
    const { createSongIo } = await import('../../src/ui/panels/song-io');
    const io = createSongIo({} as SongIoDeps);
    const ok = await io.importFile(new File(['{}'], 'x.websynth.json'));
    expect(ok).toBe(false);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="lazy-load-failed-toast"]')).not.toBeNull();
    });
  });

  it('throws from applyProjectBundle, whose caller reports it', async () => {
    const { createSongIo } = await import('../../src/ui/panels/song-io');
    const io = createSongIo({} as SongIoDeps);
    await expect(io.applyProjectBundle({ file: {} as never, clips: [] }, { persist: false })).rejects.toThrow();
  });
});
