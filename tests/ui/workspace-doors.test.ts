import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { createSongIo } from '../../src/ui/panels/song-io';
import { zipWrite } from '../../src/utils/zip';
import { Song, loadSongValidator } from '../../src/state/song';
import { Presets } from '../../src/state/preset';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { fakeArr } from '../fixtures/fake-arrangement';

/** Where a workspace file leads (specs/features/workspace.md REQ-every-file-door-takes-a-workspace). */

const text = (v: unknown): Uint8Array => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const workspaceZip = (): Promise<Uint8Array> => zipWrite([
  { name: 'manifest.json', data: text({ format: 'websynth-workspace', version: 1, samples: [] }) },
  { name: 'localStorage.json', data: text({ 'websynth.ui.theme': 'race' }) },
]);
const byId = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`);

function rig() {
  const song = { applyToken: 1, slot: null, applyWithUndo: vi.fn(), mayReplace: vi.fn(async () => true) };
  const engine = {
    ctx: {}, sampler: { setBuffer: vi.fn(), buffers: [] }, patterns: { sampleNames: [] },
  };
  const clips = { store: vi.fn(async () => {}), storeBytes: vi.fn(async () => {}), restore: vi.fn(async () => {}) };
  const io = createSongIo({
    engine, bridge: { cuePlay: vi.fn() }, song, picker: { value: '', refresh: vi.fn(), select: vi.fn() }, clips,
  } as never);
  return { io, song };
}

// Every door loads lazily; a cold load outlasts `waitFor`, and its dialog then lands in the next test.
beforeAll(async () => {
  await Promise.all([
    import('../../src/ui/panels/song-io-impl'),
    import('../../src/ui/components/workspace-import-modal'),
    loadSongValidator(),
    Presets.ready(),
  ]);
}, 30_000);
beforeEach(() => { installLocalStorageMock(); });
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe('the song import doors', () => {
  it('importFile opens the review for a workspace, whatever the file is called', async () => {
    for (const name of ['w.websynth.zip', 'download']) {
      const { io, song } = rig();
      const done = io.importFile(new File([await workspaceZip() as BlobPart], name));
      await vi.waitFor(() => expect(byId('workspace-import-modal')).not.toBeNull());
      byId('workspace-cancel')!.click();
      expect(await done).toBe(false);
      expect(song.mayReplace).not.toHaveBeenCalled(); // the review asks for itself
      document.body.replaceChildren();
    }
  });

  it('importFile still imports a project as a project', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const json = Song.toJSON(Song.capture(bus, new PatternStore(), fakeArr(), 'Zipped'));
    const { io, song } = rig();
    const zip = await zipWrite([{ name: 'song.json', data: text(json) }]);
    expect(await io.importFile(new File([zip as BlobPart], 'p.websynth.zip'))).toBe(true);
    expect(song.applyWithUndo).toHaveBeenCalledOnce();
    expect(byId('workspace-import-modal')).toBeNull();
  });

  it("a link's bytes are refused, with what to do instead (REQ-a-link-cannot-open-a-workspace)", async () => {
    const { io } = rig();
    const done = io.importBytes(await workspaceZip(), 'https://example.com/w.zip');
    await vi.waitFor(() => expect(byId('dialog-confirm')).not.toBeNull());
    expect(document.body.textContent).toContain('download the file');
    expect(byId('workspace-import-modal')).toBeNull();
    byId('dialog-confirm')!.click();
    expect(await done).toBe(false);
  });
});
