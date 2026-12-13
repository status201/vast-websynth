import { describe, it, expect, vi } from 'vitest';
import type { SongIoDeps } from '../../src/ui/panels/song-io';

/**
 * project-export.md REQ-file-io-loads-on-first-use: the body applies a project
 * bundle at once, so the facade's fetch of the body is the only gap a newer load
 * can open. The caller's `stale` check is asked after that fetch, and a stale
 * zip demo applies nothing (session-autosave.md REQ-superseded-async-work-must-not-leak).
 * Its own file because `vi.mock` is file-scoped: here the body loads.
 */
const apply = vi.fn(async () => {});
vi.mock('../../src/ui/panels/song-io-impl', () => ({
  buildSongIo: () => ({ applyProjectBundle: apply }),
}));

const bundle = { file: {} as never, clips: [] };

describe('createSongIo — a superseded apply', () => {
  it('asks stale after the body loads, and applies nothing when it is', async () => {
    const { createSongIo } = await import('../../src/ui/panels/song-io');
    const io = createSongIo({} as SongIoDeps);
    let superseded = false;
    // Superseded while the body is on its way: the check must not be asked before.
    const pending = io.applyProjectBundle(bundle, { persist: false, stale: () => superseded });
    superseded = true;
    await pending;
    expect(apply).not.toHaveBeenCalled();
  });

  it('applies when nothing newer came along', async () => {
    const { createSongIo } = await import('../../src/ui/panels/song-io');
    const io = createSongIo({} as SongIoDeps);
    await io.applyProjectBundle(bundle, { persist: false, stale: () => false });
    expect(apply).toHaveBeenCalledOnce();
  });
});
