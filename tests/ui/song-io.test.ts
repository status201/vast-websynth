import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { createSongIo } from '../../src/ui/panels/song-io';
import { Song, type SongFile } from '../../src/state/song';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { fakeArr } from '../fixtures/fake-arrangement';
import { makeStubBuffer } from '../audio/mock-audio-context';

/**
 * What a persisted import does with a saved song's sampler audio
 * (sample-persistence.md REQ-a-song-save-stores-its-clips).
 */

function songNamed(name: string): SongFile {
  const bus = new ParamBus();
  registerDefaults(bus);
  return Song.capture(bus, new PatternStore(), fakeArr(), name);
}

function rig() {
  const clips = { store: vi.fn(async () => {}), storeBytes: vi.fn(async () => {}), restore: vi.fn(async () => {}) };
  const song = {
    applyToken: 1,
    slot: null as string | null,
    applyWithUndo: vi.fn(),
    setLoadedDemo: vi.fn(),
  };
  const picker = { value: '', refresh: vi.fn(), select: vi.fn() };
  const engine = {
    ctx: { decodeAudioData: vi.fn(async () => makeStubBuffer(1)) },
    sampler: { setBuffer: vi.fn() },
    patterns: { sampleNames: ['kick.wav'], setSampleName: vi.fn() },
  };
  const io = createSongIo({ engine, bridge: { cuePlay: vi.fn() }, song, picker, clips } as never);
  return { io, clips };
}

beforeEach(() => { installLocalStorageMock(); });

describe("a persisted import and the song's sampler audio", () => {
  it("re-importing a saved song's own JSON restores its clips rather than storing over them (edge)", async () => {
    const file = songNamed('Mine');
    Song.saveSlot('Mine', file);   // what Save stored, and downloaded
    const { io, clips } = rig();
    await io.applyProjectBundle({ file, clips: [] }, { persist: true });
    expect(clips.restore).toHaveBeenCalledWith('Mine');
    expect(clips.store).not.toHaveBeenCalled();
  });

  it('a new song stores what the sampler holds', async () => {
    const { io, clips } = rig();
    await io.applyProjectBundle({ file: songNamed('Fresh'), clips: [] }, { persist: true });
    expect(clips.store).toHaveBeenCalledWith('Fresh');
    expect(clips.restore).not.toHaveBeenCalled();
  });

  it("a project zip stores its own clips' bytes", async () => {
    const { io, clips } = rig();
    const zipClips = [{ slot: 0, entryName: 'samples/0-kick.wav', data: new Uint8Array([1, 2]) }];
    await io.applyProjectBundle({ file: songNamed('Zipped'), clips: zipClips }, { persist: true });
    expect(clips.storeBytes).toHaveBeenCalledWith('Zipped', zipClips);
    expect(clips.store).not.toHaveBeenCalled();
  });

  it('a demo writes no slot, so it stores nothing', async () => {
    const { io, clips } = rig();
    await io.applyProjectBundle({ file: songNamed('Demo'), clips: [] }, { persist: false });
    expect(clips.store).not.toHaveBeenCalled();
    expect(clips.storeBytes).not.toHaveBeenCalled();
    expect(clips.restore).not.toHaveBeenCalled();
  });
});
