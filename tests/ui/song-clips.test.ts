// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeStubBuffer } from '../audio/mock-audio-context';
import { SAMPLER_SLOT_COUNT } from '../../src/state/patterns';
import { Song } from '../../src/state/song';
import type { StoredClip, ClipInput } from '../../src/state/sample-autosave';

/**
 * A saved song's clips through the Song panel's door (sample-persistence.md,
 * "Saved songs"). The clip store itself is pinned by
 * tests/state/sample-autosave.test.ts; here it is a stub, so what is under test
 * is when the panel stores, restores and drops, and what it hands over.
 */

const store = vi.hoisted(() => ({
  rows: [] as StoredClip[],
  storeOwner: vi.fn(async (_owner: string, _slots: readonly ClipInput[]): Promise<unknown> => null),
  dropSession: vi.fn(async (_owner: string) => {}),
}));
vi.mock('../../src/state/sample-autosave', () => ({
  SampleAutosave: {
    readOwner: async (owner: string) => store.rows.filter((r) => r.session === owner),
    storeOwner: store.storeOwner,
    dropSession: store.dropSession,
  },
}));
const alertStorageFailure = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../src/ui/storage-failure', () => ({ alertStorageFailure }));

const { createSongClips } = await import('../../src/ui/panels/song-clips');

function rig() {
  const buffers: (AudioBuffer | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  const sampleNames: (string | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  const decoded = new Map<number, AudioBuffer>();
  const song = { applyToken: 1 };
  const engine = {
    ctx: {
      // The stored bytes carry their slot in byte 0, so a decode knows which buffer to return.
      decodeAudioData: vi.fn(async (ab: ArrayBuffer) => {
        const slot = new Uint8Array(ab)[0]!;
        const buf = decoded.get(slot);
        if (!buf) throw new Error('undecodable');
        return buf;
      }),
    },
    sampler: {
      buffers,
      setBuffer: vi.fn((slot: number, buf: AudioBuffer | null) => { buffers[slot] = buf; }),
    },
    patterns: { sampleNames, setSampleName: vi.fn() },
  };
  const clips = createSongClips({ engine: engine as never, song });
  return { clips, engine, song, buffers, sampleNames, decoded };
}

const clip = (song: string, slot: number): StoredClip =>
  ({ session: Song.clipOwner(song), slot, data: new Uint8Array([slot, 1, 2, 3]) });

beforeEach(() => {
  store.rows = [];
  store.storeOwner.mockClear();
  store.storeOwner.mockResolvedValue(null);
  store.dropSession.mockClear();
  alertStorageFailure.mockClear();
});

describe('restoring a saved song (REQ-loading-a-saved-song-restores-its-clips)', () => {
  it("replaces a same-name buffer with the song's own clip, and sets the name again", async () => {
    const { clips, engine, buffers, sampleNames, decoded } = rig();
    const sessionAudio = makeStubBuffer(10);
    const songAudio = makeStubBuffer(20);
    buffers[0] = sessionAudio;
    sampleNames[0] = 'kick.wav';
    decoded.set(0, songAudio);
    store.rows = [clip('B', 0)];
    await clips.restore('B');
    expect(buffers[0]).toBe(songAudio);
    expect(engine.patterns.setSampleName).toHaveBeenCalledWith(0, 'kick.wav');
  });

  it('skips a slot the song does not name, and an undecodable clip, and goes on', async () => {
    const { clips, buffers, sampleNames, decoded } = rig();
    sampleNames[0] = 'bad.wav';
    sampleNames[2] = 'snare.wav';
    const snare = makeStubBuffer(5);
    decoded.set(2, snare);   // slot 0 is undecodable; slot 1 is not named
    store.rows = [clip('B', 0), clip('B', 1), clip('B', 2)];
    await clips.restore('B');
    expect(buffers[0]).toBeNull();
    expect(buffers[1]).toBeNull();
    expect(buffers[2]).toBe(snare);
  });

  it('lands nothing once another apply has happened (edge)', async () => {
    const { clips, engine, song, sampleNames, decoded } = rig();
    sampleNames[0] = 'a.wav';
    sampleNames[1] = 'b.wav';
    decoded.set(0, makeStubBuffer(1));
    decoded.set(1, makeStubBuffer(1));
    store.rows = [clip('B', 0), clip('B', 1)];
    // An Undo (or any apply) arrives while the first clip is decoding.
    engine.ctx.decodeAudioData.mockImplementationOnce(async () => { song.applyToken++; return makeStubBuffer(1); });
    await clips.restore('B');
    expect(engine.sampler.setBuffer).not.toHaveBeenCalled();
  });
});

describe('storing a saved song (REQ-a-song-save-stores-its-clips)', () => {
  it("stores the sampler's buffers under the song's owner", async () => {
    const { clips, buffers } = rig();
    const kick = makeStubBuffer(3);
    buffers[0] = kick;
    await clips.store('Mine');
    expect(store.storeOwner).toHaveBeenCalledOnce();
    const [owner, slots] = store.storeOwner.mock.calls[0]!;
    expect(owner).toBe(Song.clipOwner('Mine'));
    expect(slots[0]).toBe(kick);
    expect(slots[1]).toBeNull();
  });

  it("stores a zip clip's own bytes, sliced out of the archive", async () => {
    const { clips } = rig();
    const archive = new Uint8Array(1000);
    const mp3 = archive.subarray(100, 140);
    await clips.storeBytes('Mine', [{ slot: 2, entryName: 'samples/2-hat.mp3', data: mp3 }]);
    const slots = store.storeOwner.mock.calls[0]![1];
    const stored = slots[2] as Uint8Array;
    expect(stored.byteLength).toBe(40);
    expect(stored.buffer.byteLength).toBe(40);   // not the 1000-byte archive
    expect(slots[0]).toBeNull();
  });

  it('waits for a restore still in flight, so a Save right after a Load keeps every clip (edge)', async () => {
    const { clips, engine, sampleNames, decoded } = rig();
    sampleNames[0] = 'a.wav';
    const a = makeStubBuffer(1);
    decoded.set(0, a);
    store.rows = [clip('B', 0)];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    engine.ctx.decodeAudioData.mockImplementationOnce(async () => { await gate; return a; });
    const restoring = clips.restore('B');
    const saving = clips.store('B');
    release();
    await Promise.all([restoring, saving]);
    expect(store.storeOwner.mock.calls[0]![1][0]).toBe(a);
  });
});

describe('a clip store that refuses (REQ-a-song-clip-failure-says-so)', () => {
  it('says so when the song had audio', async () => {
    const { clips, buffers } = rig();
    buffers[0] = makeStubBuffer(3);
    store.storeOwner.mockResolvedValue(new DOMException('full', 'QuotaExceededError'));
    await clips.store('Mine');
    expect(alertStorageFailure).toHaveBeenCalledOnce();
  });

  it('stays quiet for a song with no samples', async () => {
    const { clips } = rig();
    store.storeOwner.mockResolvedValue(new Error('no IndexedDB'));
    await clips.store('Mine');
    expect(alertStorageFailure).not.toHaveBeenCalled();
  });
});

describe('deleting a saved song (REQ-a-deleted-song-takes-its-clips)', () => {
  it("drops the song's owner", async () => {
    const { clips } = rig();
    await clips.drop('Mine');
    expect(store.dropSession).toHaveBeenCalledWith(Song.clipOwner('Mine'));
  });
});
