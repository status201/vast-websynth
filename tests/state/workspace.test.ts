import { describe, it, expect } from 'vitest';
import {
  buildWorkspace, countWork, isWorkKey, openWorkspace, workspaceFilename, WorkspaceError, type WorkspaceSource,
} from '../../src/state/workspace';
import { zipBlob, zipRead, zipWrite, ZipError, type ZipEntry } from '../../src/utils/zip';
import { Song } from '../../src/state/song';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { validateSongFile } from '../../src/state/song-validate';
import { fakeArr } from '../fixtures/fake-arrangement';

/** The workspace file (specs/features/workspace.md): the format, without the stores. */

const songJson = (name: string): string => {
  const bus = new ParamBus();
  registerDefaults(bus);
  return Song.toJSON(Song.capture(bus, new PatternStore(), fakeArr(), name));
};
const sessionJson = (name = 'Open'): string =>
  JSON.stringify({ v: 1, savedAt: 1, base: null, file: JSON.parse(songJson(name)) });

const wav = (fill: number): Uint8Array => new Uint8Array([0x52, 0x49, 0x46, 0x46, fill, fill]);
const text = (v: unknown): Uint8Array => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const open = (file: Blob) => openWorkspace(file, validateSongFile);

function source(store: Record<string, string>, clips: Record<string, [number, Uint8Array][]> = {}): WorkspaceSource {
  return {
    store: new Map(Object.entries(store)),
    clipsOf: async (owner) => (clips[owner] ?? []).map(([slot, data]) => ({ slot, data })),
  };
}

/** A hand-made workspace: what a hostile or damaged file looks like. */
async function handmade(over: { manifest?: unknown; store?: unknown; files?: ZipEntry[] } = {}): Promise<Blob> {
  const manifest = { format: 'websynth-workspace', version: 1, savedAt: '2026-12-22T10:00:00Z', appVersion: '1.0.0', samples: [] };
  const entries: ZipEntry[] = [
    { name: 'manifest.json', data: text(over.manifest === undefined ? manifest : over.manifest) },
    { name: 'localStorage.json', data: text(over.store ?? { 'websynth.song.A': songJson('A') }) },
    ...(over.files ?? []),
  ];
  return new Blob([await zipWrite(entries) as BlobPart]);
}
const withSamples = (samples: unknown) => ({ format: 'websynth-workspace', version: 1, samples });

describe('a workspace round trip (REQ-a-workspace-is-a-raw-copy-of-the-stores)', () => {
  const names = ['Plain', 'Méin/Söng 音', 'lone \ud800 surrogate', '😀'.repeat(50), '..', 'a.b/../c'];
  const store: Record<string, string> = {
    'websynth.session': sessionJson(),
    'websynth.song.index': JSON.stringify(names),
    'websynth.ui.theme': 'race',
    'websynth.some.future.key': 'not json {',
  };
  for (const n of names) store[Song.clipOwner(n)] = songJson('x');
  const clips: Record<string, [number, Uint8Array][]> = {
    'websynth.session': [[7, wav(9)]],
    ...Object.fromEntries(names.map((n, i) => [Song.clipOwner(n), [[0, wav(i)], [3, new Uint8Array([0xff, 0xfb, i])]]])),
  };

  const check = async (blob: Blob): Promise<void> => {
    const ws = (await open(blob))!;
    expect(Object.fromEntries(ws.store)).toEqual(store);
    const back = await ws.readClips();
    const expected = Object.entries(clips).flatMap(([owner, list]) => list.map(([slot, data]) => ({ session: owner, slot, data: [...data] })));
    expect(back.map((c) => ({ ...c, data: [...c.data] }))).toEqual(expect.arrayContaining(expected));
    expect(back).toHaveLength(expected.length);
    expect(ws.samples).toBe(expected.length);
    expect(ws.unreadableSongs).toBe(0);
    expect(ws.openSongUnreadable).toBe(false);
  };

  it('brings back every string and every byte, whatever the names', async () => {
    const at = new Date('2027-01-01T00:04:20Z');
    const { blob, complete, samples } = await buildWorkspace(source(store, clips), undefined, at);
    expect(complete).toBe(true);
    expect(samples).toBe(13);
    await check(blob);
    expect((await open(blob))!.savedAt).toEqual(at);
  });

  it('opens after a re-zip one folder deeper, with backslashes', async () => {
    const { blob } = await buildWorkspace(source(store, clips));
    const entries = await zipRead(new Uint8Array(await blob.arrayBuffer()));
    const again = entries.map((e) => ({ ...e, name: `my backup\\${e.name.replace(/\//g, '\\')}` }));
    await check(new Blob([await zipWrite(again) as BlobPart]));
  });

  it('keeps every path short enough to unzip on Windows', async () => {
    const { blob } = await buildWorkspace(source(store, clips));
    const entries = await zipRead(new Uint8Array(await blob.arrayBuffer()));
    for (const e of entries) {
      expect(e.name).toMatch(/^[\w./-]+$/);
      expect(e.name).not.toContain('..');
      expect(e.name.length).toBeLessThan(100);
    }
    expect(entries.some((e) => e.name.endsWith('.mp3'))).toBe(true);
  });

  it('reports progress, and goes on without an owner whose clips will not read', async () => {
    const seen: string[] = [];
    const src = source({ 'websynth.song.A': songJson('A'), 'websynth.song.B': songJson('B') }, { 'websynth.song.B': [[0, wav(1)]] });
    const failing: WorkspaceSource = {
      ...src, clipsOf: (o) => (o.endsWith('A') ? Promise.reject(new Error('gone')) : src.clipsOf(o)),
    };
    const res = await buildWorkspace(failing, (d, t) => seen.push(`${d}/${t}`));
    expect(res).toMatchObject({ complete: false, samples: 1 });
    expect(seen).toEqual(['0/2', '1/2', '2/2']);
  });
});

describe('what is refused (REQ-a-workspace-is-bounded-and-checked)', () => {
  const file = (name: string): ZipEntry => ({ name, data: wav(1) });
  const cases: [string, () => Promise<Blob>, RegExp][] = [
    ['a newer version', () => handmade({ manifest: { format: 'websynth-workspace', version: 2, samples: [] } }), /newer VAST/],
    ['no version', () => handmade({ manifest: { format: 'websynth-workspace', samples: [] } }), /no version/],
    ['no list of samples', () => handmade({ manifest: { format: 'websynth-workspace', version: 1 } }), /does not list/],
    ['a foreign key', () => handmade({ store: { 'other.app': 'x' } }), /not VAST's/],
    ["another tab's session", () => handmade({ store: { 'websynth.session.abc': 'x' } }), /not VAST's/],
    ['a value that is no string', () => handmade({ store: { 'websynth.perf': 3 } }), /not text/],
    ['a store that is no object', () => handmade({ store: ['websynth.perf'] }), /not a list of keys/],
    ['a sample of a song that is not there', () => handmade({
      manifest: withSamples([{ owner: 'websynth.song.B', slot: 0, file: 's.wav' }]), files: [file('s.wav')],
    }), /no song/],
    ['a sample owned by a setting', () => handmade({
      store: { 'websynth.perf': 'auto' }, manifest: withSamples([{ owner: 'websynth.perf', slot: 0, file: 's.wav' }]), files: [file('s.wav')],
    }), /no song/],
    ['a slot out of range', () => handmade({
      manifest: withSamples([{ owner: 'websynth.song.A', slot: 8, file: 's.wav' }]), files: [file('s.wav')],
    }), /no slot/],
    ['a sample file that is missing', () => handmade({
      manifest: withSamples([{ owner: 'websynth.song.A', slot: 0, file: 's.wav' }]),
    }), /sample is missing/],
    ['one file listed twice', () => handmade({
      manifest: withSamples([0, 1].map((slot) => ({ owner: 'websynth.song.A', slot, file: 's.wav' }))), files: [file('s.wav')],
    }), /twice/],
    ['a missing store', async () => new Blob([await zipWrite([
      { name: 'manifest.json', data: text(withSamples([])) },
    ]) as BlobPart]), /localStorage\.json is missing/],
  ];
  it.each(cases)('%s', async (_what, make, reason) => {
    const blob = await make();
    await expect(open(blob)).rejects.toBeInstanceOf(WorkspaceError);
    await expect(open(blob)).rejects.toThrow(reason);
  });

  it('a sample with a flipped byte, before anything could be written', async () => {
    const { blob } = await buildWorkspace(source({ 'websynth.song.A': songJson('A') }, { 'websynth.song.A': [[0, wav(77)]] }));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const at = bytes.findIndex((b, i) => b === 77 && bytes[i + 1] === 77);
    bytes[at] = 78;
    const ws = (await open(new Blob([bytes as BlobPart])))!;
    await expect(ws.readClips()).rejects.toThrow(/damaged/);
  });

  it('a truncated file is no zip', async () => {
    const { blob } = await buildWorkspace(source({ 'websynth.song.A': songJson('A') }));
    await expect(open(blob.slice(0, blob.size - 30))).rejects.toBeInstanceOf(ZipError);
  });

  it('a file over the limit, by its size alone', async () => {
    const huge = { size: 1024 ** 3 + 1, slice: () => { throw new Error('read'); } } as unknown as Blob;
    await expect(open(huge)).rejects.toThrow(/1 GB/);
  });

  it("says null to somebody else's zip: a project, or another app's manifest", async () => {
    expect(await open(new Blob([await zipWrite([{ name: 'song.json', data: text('{}') }]) as BlobPart]))).toBeNull();
    expect(await open(await handmade({ manifest: { name: 'an extension', version: 3 } }))).toBeNull();
  });
});

describe('songs this version cannot read', () => {
  it('are counted and copied', async () => {
    const newer = JSON.stringify({ ...JSON.parse(songJson('N')), version: 9999 });
    const ws = (await open(await handmade({ store: { 'websynth.song.N': newer, 'websynth.song.A': songJson('A') } })))!;
    expect(ws.unreadableSongs).toBe(1);
    expect(ws.store.get('websynth.song.N')).toBe(newer);
  });

  it('an unreadable open song is left out, with its samples', async () => {
    const ws = (await open(await handmade({
      store: { 'websynth.session': '{"v":1,"file":{}}' },
      manifest: withSamples([{ owner: 'websynth.session', slot: 0, file: 's.wav' }]),
      files: [{ name: 's.wav', data: wav(1) }],
    })))!;
    expect(ws.openSongUnreadable).toBe(true);
    expect(ws.store.size).toBe(0);
    expect(await ws.readClips()).toEqual([]);
  });
});

describe('keys and counts', () => {
  it('tells work from settings (storage-keys.md REQ-a-key-is-work-or-a-setting)', () => {
    for (const k of ['websynth.preset.x', 'websynth.preset.index', 'websynth.song.x', 'websynth.drumkit.x', 'websynth.drumkit.index', 'websynth.playlists', 'websynth.session', 'websynth.session.t']) {
      expect(isWorkKey(k), k).toBe(true);
    }
    for (const k of ['websynth.ui.theme', 'websynth.perf', 'websynth.midi.sounds', 'websynth.onboarding.done']) {
      expect(isWorkKey(k), k).toBe(false);
    }
  });

  it("counts the player's own, not the name indexes", () => {
    expect(countWork(new Map([
      ['websynth.song.index', '["A"]'], ['websynth.song.A', '{}'],
      ['websynth.preset.index', '["Mine"]'], ['websynth.preset.Mine', '{"filter.cutoff":60}'],
      ['websynth.drumkit.index', '["Dub"]'], ['websynth.drumkit.Dub', '{"drum.choke":1}'],
      ['websynth.playlists', '[{"id":"a","name":"Set","entries":[]}]'],
    ]))).toEqual({ songs: 1, sounds: 1, kits: 1, playlists: 1 });
  });

  it('names the file by local time', () => {
    expect(workspaceFilename(new Date(2027, 0, 1, 0, 4, 20))).toBe('vast-workspace_20270101-000420.websynth.zip');
  });
});

describe('zipBlob', () => {
  it('writes what zipWrite writes (project-export.md REQ-one-codec-two-shapes)', async () => {
    const entries = [{ name: 'a.wav', data: wav(1) }, { name: 'b/c.bin', data: new Uint8Array(0) }];
    const blob = await zipBlob((async function* () { yield* entries; })());
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([...await zipWrite(entries)]);
  });
});
