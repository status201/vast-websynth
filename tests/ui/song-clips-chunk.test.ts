import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeStubBuffer } from '../audio/mock-audio-context';
import { SAMPLER_SLOT_COUNT } from '../../src/state/patterns';

/**
 * sample-persistence.md REQ-a-song-clip-failure-says-so: the body of the
 * saved-song clip door is a lazy chunk, and one that will not load is a storage
 * failure like any other — a Save with samples says so, the rest stay quiet.
 */

vi.mock('../../src/ui/panels/song-clips-impl', () => { throw new Error('chunk failed to load'); });
const alertStorageFailure = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../src/ui/storage-failure', () => ({ alertStorageFailure }));

const { createSongClips } = await import('../../src/ui/panels/song-clips');

function rig(withAudio: boolean) {
  const buffers: (AudioBuffer | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  if (withAudio) buffers[0] = makeStubBuffer(3);
  return createSongClips({ engine: { sampler: { buffers } } as never, song: { applyToken: 0 } });
}

beforeEach(() => { alertStorageFailure.mockClear(); });

describe('a saved-song clip body that will not load', () => {
  it('makes a Save with samples say so', async () => {
    await rig(true).store('Mine');
    expect(alertStorageFailure).toHaveBeenCalledOnce();
  });

  it('stays quiet for a Save with no samples, a Load and a Delete', async () => {
    const clips = rig(false);
    await clips.store('Mine');
    await clips.restore('Mine');
    await clips.drop('Mine');
    expect(alertStorageFailure).not.toHaveBeenCalled();
  });
});
