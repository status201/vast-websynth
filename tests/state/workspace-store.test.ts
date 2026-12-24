import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { bindAutosaves } from '../../src/state/autosave-control';
import type { StoredClip } from '../../src/state/sample-autosave';
import type { WorkspaceFile } from '../../src/state/workspace';
import { replaceWorkspace, workspaceHere, workspaceSource, type WorkspaceKv } from '../../src/state/workspace-store';
import { installLocalStorageMock, installSessionStorageMock } from '../storage-mock';
import { makeStubBuffer } from '../audio/mock-audio-context';

/**
 * The browser's side of a workspace (specs/features/workspace.md). jsdom and node have
 * no IndexedDB, so `kv` is a fake with the real one's promise: all, or nothing and the
 * commit undone. The real transaction is pinned by e2e/workspace.spec.ts.
 */

const OWN = 'websynth.session.me';
const OTHER = 'websynth.session.other';
const SESSION = '{"v":1,"savedAt":5,"base":"abc","file":{"name":"theirs"}}';

function fakeKv(rows: StoredClip[], fail: 'none' | 'open' | 'put' | 'late' = 'none') {
  const state = { rows };
  const kv: WorkspaceKv = {
    keys: async () => {
      if (fail === 'open') throw new Error('IndexedDB unavailable');
      return state.rows.map((r) => ({ owner: r.session, slot: r.slot }));
    },
    readSession: async (o) => state.rows.filter((r) => r.session === o),
    swap: async (drop, put, commit) => {
      if (fail === 'put') throw new DOMException('full', 'QuotaExceededError');
      const next = [...state.rows.filter((r) => !drop(r.session)), ...put];
      const undo = commit();
      if (fail === 'late') { undo(); throw new Error('disk'); }
      state.rows = next;
    },
  };
  return { kv, state };
}

const clip = (session: string, slot = 0, b = 1): StoredClip => ({ session, slot, data: new Uint8Array([b]) });

function file(store: Record<string, string>, clips: StoredClip[] = []): WorkspaceFile {
  return {
    savedAt: null, appVersion: '', store: new Map(Object.entries(store)), samples: clips.length,
    unreadableSongs: 0, openSongUnreadable: false, readClips: async () => clips,
  };
}

let local: Map<string, string>;
const resume = vi.fn();
const suspend = vi.fn(async () => resume);
let unsaved = false;

beforeEach(() => {
  local = installLocalStorageMock();
  installSessionStorageMock().set('websynth.session.tab', 'me');
  resume.mockClear();
  suspend.mockClear();
  unsaved = false;
  bindAutosaves({
    suspend,
    openSong: { payload: () => SESSION, buffers: [null, makeStubBuffer(4)], unsaved: () => unsaved },
  });
  for (const [k, v] of Object.entries({
    'websynth.song.Old': 'old', 'websynth.song.index': '["Old"]', 'websynth.ui.theme': 'jungle',
    'websynth.preset.Mine': '{"filter.cutoff":60}', [OWN]: 'my session', 'websynth.session': 'legacy session',
    [OTHER]: 'their session', 'foreign.key': 'x',
  })) local.set(k, v);
});
afterEach(() => { bindAutosaves(null); vi.unstubAllGlobals(); });

const HERE = (): StoredClip[] => [clip('websynth.song.Old'), clip(OWN), clip(OTHER), clip('legacy')];

describe('workspaceSource', () => {
  it('takes the stores raw and the open song from memory, and writes nothing (REQ-the-open-song-is-exported-as-it-is-now)', async () => {
    const before = [...local];
    const src = workspaceSource(fakeKv(HERE()).kv);
    expect(Object.fromEntries(src.store)).toEqual({
      'websynth.song.Old': 'old', 'websynth.song.index': '["Old"]', 'websynth.ui.theme': 'jungle',
      'websynth.preset.Mine': '{"filter.cutoff":60}', 'websynth.session': SESSION,
    });
    const own = await src.clipsOf('websynth.session');
    expect(own.map((c) => c.slot)).toEqual([1]); // the sampler's buffers, not the stored clip
    expect(await src.clipsOf('websynth.song.Old')).toHaveLength(1);
    expect([...local]).toEqual(before);
    expect(suspend).not.toHaveBeenCalled();
  });

  it('refuses while the stored session is unread', () => {
    bindAutosaves(null);
    expect(() => workspaceSource(fakeKv([]).kv)).toThrow(/Reload the page first/);
  });
});

describe('workspaceHere', () => {
  it('counts the work, and the samples of songs and the sampler', async () => {
    unsaved = true;
    expect(await workspaceHere(fakeKv(HERE()).kv)).toEqual({ songs: 1, sounds: 1, kits: 0, playlists: 0, samples: 2, unsaved: true });
  });
  it('still counts without a clip store', async () => {
    expect((await workspaceHere(fakeKv([], 'open').kv)).samples).toBe(1);
  });
});

describe('replaceWorkspace', () => {
  const incoming = () => file(
    { 'websynth.session': SESSION, 'websynth.song.New': 'new', 'websynth.ui.theme': 'race', 'websynth.perf': 'weak' },
    [clip('websynth.session', 2, 7), clip('websynth.song.New', 0, 8)],
  );

  it('replaces work and settings, and leaves other tabs and other apps alone', async () => {
    const { kv, state } = fakeKv(HERE());
    await replaceWorkspace(incoming(), { settings: true }, kv);
    expect(new Set(local.keys())).toEqual(new Set(
      ['websynth.song.New', 'websynth.ui.theme', 'websynth.perf', OWN, OTHER, 'foreign.key']));
    expect(local.get('websynth.ui.theme')).toBe('race');
    expect(local.get(OTHER)).toBe('their session');
    expect(state.rows.map((r) => `${r.session}:${r.slot}`).sort()).toEqual(
      [`${OTHER}:0`, `${OWN}:2`, 'websynth.song.New:0'].sort());
    expect(resume).not.toHaveBeenCalled(); // stopped until the reload
  });

  it('stamps the session as the newest, ahead of its file (REQ-other-tabs-keep-their-sessions)', async () => {
    const t = Date.now();
    await replaceWorkspace(incoming(), { settings: true }, fakeKv([]).kv);
    const raw = local.get(OWN)!;
    expect(raw).toMatch(/^\{"v":1,"savedAt":\d{13},/);
    expect(JSON.parse(raw)).toMatchObject({ base: 'abc', file: { name: 'theirs' } });
    expect(JSON.parse(raw).savedAt).toBeGreaterThanOrEqual(t);
  });

  it('"Keep mine" keeps these settings and takes none (REQ-settings-are-optional-on-import)', async () => {
    await replaceWorkspace(incoming(), { settings: false }, fakeKv(HERE()).kv);
    expect(local.get('websynth.ui.theme')).toBe('jungle');
    expect(local.has('websynth.perf')).toBe(false);
    expect(local.has('websynth.song.Old')).toBe(false);
    expect(local.get('websynth.song.New')).toBe('new');
  });

  it.each(['put', 'late', 'open'] as const)('changes nothing when the clip store fails (%s)', async (how) => {
    const { kv, state } = fakeKv(HERE(), how);
    const before = Object.fromEntries(local);
    await expect(replaceWorkspace(incoming(), { settings: true }, kv)).rejects.toThrow();
    expect(Object.fromEntries(local)).toEqual(before);
    expect(state.rows).toEqual(HERE());
    expect(resume).toHaveBeenCalledOnce();
  });

  it('changes nothing when the strings do not fit', async () => {
    const { kv, state } = fakeKv(HERE());
    const before = Object.fromEntries(local);
    const real = localStorage.setItem;
    localStorage.setItem = (k, v) => {
      if (v === 'weak') throw new DOMException('full', 'QuotaExceededError');
      real(k, v);
    };
    await expect(replaceWorkspace(incoming(), { settings: true }, kv)).rejects.toThrow('full');
    expect(Object.fromEntries(local)).toEqual(before);
    expect(state.rows).toEqual(HERE());
    expect(resume).toHaveBeenCalledOnce();
  });

  it('changes nothing when a sample turns out damaged', async () => {
    const before = Object.fromEntries(local);
    const bad = { ...incoming(), readClips: () => Promise.reject(new Error('damaged')) };
    await expect(replaceWorkspace(bad, { settings: true }, fakeKv([]).kv)).rejects.toThrow('damaged');
    expect(Object.fromEntries(local)).toEqual(before);
    expect(resume).toHaveBeenCalledOnce();
  });

  it('imports a workspace without samples where there is no clip store', async () => {
    await replaceWorkspace(file({ 'websynth.song.New': 'new' }), { settings: true }, fakeKv([], 'open').kv);
    expect(local.get('websynth.song.New')).toBe('new');
  });
});
