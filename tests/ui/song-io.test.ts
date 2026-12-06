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
    mayReplace: vi.fn(async () => true), // a saved session (unsaved-changes.md)
    markSaved: vi.fn(),
    asPartOfLoad: vi.fn((fn: () => void) => fn()),
  };
  const picker = { value: '', refresh: vi.fn(), select: vi.fn() };
  const engine = {
    ctx: { decodeAudioData: vi.fn(async () => makeStubBuffer(1)) },
    sampler: { setBuffer: vi.fn() },
    patterns: { sampleNames: ['kick.wav'], setSampleName: vi.fn() },
  };
  const io = createSongIo({ engine, bridge: { cuePlay: vi.fn() }, song, picker, clips } as never);
  return { io, clips, song, engine };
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

describe('an import over unsaved work (unsaved-changes.md)', () => {
  it('a file that would be refused asks nothing (REQ-a-load-over-unsaved-work-asks-first)', async () => {
    const { io, song } = rig();
    const pending = io.importBytes(new TextEncoder().encode('not a song'), 'x.json');
    // The import error is the only dialog: dismiss it, then nothing else was asked.
    await vi.waitFor(() => expect(document.querySelector('[data-testid="dialog-confirm"]')).not.toBeNull());
    expect(document.body.textContent).not.toContain('unsaved');
    document.querySelector<HTMLElement>('[data-testid="dialog-confirm"]')!.click();
    expect(await pending).toBe(false);
    expect(song.mayReplace).not.toHaveBeenCalled();
  });

  it('a "no" applies nothing (REQ-a-declined-load-leaves-no-trace)', async () => {
    const { io, song } = rig();
    song.mayReplace.mockResolvedValue(false);
    const ok = await io.importBytes(new TextEncoder().encode(Song.toJSON(songNamed('Theirs'))), 'theirs.json');
    expect(ok).toBe(false);
    expect(song.mayReplace).toHaveBeenCalledWith('Theirs');
    expect(song.applyWithUndo).not.toHaveBeenCalled();
  });

  it('a clip the song does not name is named as part of the load (REQ-late-clip-names-do-not-unsave-a-load)', async () => {
    const { io, song, engine } = rig();
    engine.patterns.sampleNames = [null, 'snare.wav'] as never;
    const zipClips = [
      { slot: 0, entryName: 'samples/0-kick.wav', data: new Uint8Array([1]) },
      { slot: 1, entryName: 'samples/1-snare.wav', data: new Uint8Array([2]) },
    ];
    await io.applyProjectBundle({ file: songNamed('Zipped'), clips: zipClips }, { persist: false });
    expect(song.asPartOfLoad).toHaveBeenCalledTimes(1); // only the unnamed slot
    expect(engine.patterns.setSampleName).toHaveBeenCalledWith(0, 'kick.wav');
    expect(engine.patterns.setSampleName).toHaveBeenCalledWith(1, 'snare.wav');
  });
});
