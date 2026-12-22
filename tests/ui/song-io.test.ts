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
  return { io, clips, song, engine, picker };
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

  // session-autosave.md REQ-superseded-async-work-must-not-leak, regression #262
  it.each([false, true])('ties the loaded song to the slot only while it is the import\'s (another loaded: %s)', async (other) => {
    Song.saveSlot('Mine', songNamed('Mine'));
    const file = songNamed('Mine');
    file.params['transport.bpm'] = 99; // different music under the same name
    const { io, song, picker } = rig();
    song.slot = 'Before';
    const done = io.applyProjectBundle({ file, clips: [] }, { persist: true });
    await vi.waitFor(() => expect(document.querySelector('[data-testid="dialog-confirm"]')).not.toBeNull());
    if (other) { song.applyToken++; song.slot = 'Other'; }
    document.querySelector<HTMLElement>('[data-testid="dialog-confirm"]')!.click();
    expect(await done).toBe(true);
    expect((await Song.loadSlot('Mine'))?.params['transport.bpm']).toBe(99);
    expect(picker.refresh).toHaveBeenCalled();
    expect(song.slot).toBe(other ? 'Other' : 'Mine');
    expect(picker.select).toHaveBeenCalledTimes(other ? 0 : 1);
    // A closed dialog fades out first; the next test must not find this one's button.
    await vi.waitFor(() => expect(document.querySelector('[data-testid="dialog-confirm"]')).toBeNull());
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

  it("each clip carries its zip entry's name, for a slot the song does not name (REQ-late-clip-names-do-not-unsave-a-load)", async () => {
    const { io, song } = rig();
    const zipClips = [
      { slot: 0, entryName: 'samples/0-kick.wav', data: new Uint8Array([1]) },
      { slot: 1, entryName: 'samples/1-snare.wav', data: new Uint8Array([2]) },
    ];
    const file = songNamed('Zipped');
    await io.applyProjectBundle({ file, clips: zipClips }, { persist: false });
    // The session installs them, and names them as part of the load (song-session.test.ts).
    expect(song.applyWithUndo).toHaveBeenCalledWith(file, 'Loaded', [
      expect.objectContaining({ slot: 0, fallbackName: 'kick.wav' }),
      expect.objectContaining({ slot: 1, fallbackName: 'snare.wav' }),
    ]);
  });
});

/** A decode that resolves only when the test says so. */
function heldDecodes(engine: ReturnType<typeof rig>['engine']) {
  const pending: Array<() => void> = [];
  engine.ctx.decodeAudioData.mockImplementation(() => new Promise((resolve) => {
    pending.push(() => resolve(makeStubBuffer(1)));
  }));
  return {
    get count() { return pending.length; },
    release(): void { pending.shift()?.(); },
  };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('a load lands with its clips (project-export.md REQ-a-load-lands-with-its-clips)', () => {
  const zipClips = [
    { slot: 0, entryName: 'samples/0-loop-a.wav', data: new Uint8Array([1]) },
    { slot: 1, entryName: 'samples/1-loop-b.wav', data: new Uint8Array([2]) },
  ];

  it('applies only once every clip has decoded, handing the buffers to the apply (regression #213)', async () => {
    const { io, song, engine } = rig();
    const decodes = heldDecodes(engine);
    const file = songNamed('Loop Demo');
    const done = io.applyProjectBundle({ file, clips: zipClips }, { persist: false, name: 'Loop Demo' });
    await settle();
    expect(decodes.count).toBe(1);
    decodes.release();
    await settle();
    // One clip in, one still decoding: the outgoing song still has the session.
    expect(song.applyWithUndo).not.toHaveBeenCalled();
    expect(engine.sampler.setBuffer).not.toHaveBeenCalled();
    decodes.release();
    expect(await done).toBe(true);
    expect(song.applyWithUndo).toHaveBeenCalledTimes(1);
    const [, , clips] = song.applyWithUndo.mock.calls[0]! as unknown as [SongFile, string, { slot: number }[]];
    expect(clips.map((c) => c.slot)).toEqual([0, 1]);
    expect(song.setLoadedDemo).toHaveBeenCalledWith('Loop Demo');
  });

  it('a newer apply during the decodes means this load applies nothing (edge)', async () => {
    const { io, song, engine } = rig();
    const decodes = heldDecodes(engine);
    const done = io.applyProjectBundle({ file: songNamed('Late'), clips: zipClips }, { persist: true });
    await settle();
    song.applyToken++; // another song was applied meanwhile
    decodes.release();
    expect(await done).toBe(false);
    expect(song.applyWithUndo).not.toHaveBeenCalled();
    expect(decodes.count).toBe(0); // and the second clip was never decoded
  });

  it('a stale demo stops between the decodes (REQ-superseded-async-work-must-not-leak)', async () => {
    const { io, song, engine } = rig();
    const decodes = heldDecodes(engine);
    let stale = false;
    const done = io.applyProjectBundle({ file: songNamed('Old click'), clips: zipClips }, { persist: false, stale: () => stale });
    await settle();
    stale = true; // a newer demo was clicked
    decodes.release();
    expect(await done).toBe(false);
    expect(song.applyWithUndo).not.toHaveBeenCalled();
  });

  it('a clip that will not decode is left out, and reported after the apply', async () => {
    const { io, song, engine } = rig();
    engine.ctx.decodeAudioData
      .mockImplementationOnce(async () => { throw new Error('bad wav'); })
      .mockImplementationOnce(async () => makeStubBuffer(1));
    const done = io.applyProjectBundle({ file: songNamed('Half'), clips: zipClips }, { persist: false });
    await vi.waitFor(() => expect(song.applyWithUndo).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Some clips failed'));
    const [, , clips] = song.applyWithUndo.mock.calls[0]! as unknown as [SongFile, string, { slot: number }[]];
    expect(clips.map((c) => c.slot)).toEqual([1]);
    expect(document.body.textContent).toContain('samples/0-loop-a.wav');
    document.querySelector<HTMLElement>('[data-testid="dialog-confirm"]')!.click();
    expect(await done).toBe(true);
  });
});
