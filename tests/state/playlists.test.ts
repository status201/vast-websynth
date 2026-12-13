import { describe, it, expect, vi } from 'vitest';
import {
  parsePlaylists, newPlaylist, createPlaylistStore, entryKey, type Playlist,
} from '../../src/state/playlists';
import { MAX_PLAYLISTS, MAX_PLAYLIST_ENTRIES } from '../../src/state/limits';

/** playlist.md REQ-playlists-are-stored-per-device, REQ-one-store-every-view */
describe('parsePlaylists', () => {
  it('validates field by field', () => {
    const raw = JSON.stringify([{
      id: 'abc',
      name: 'x'.repeat(60),
      color: 12,
      entries: [
        { ref: { kind: 'demo', name: 'Some Demo' }, passes: 99 },
        { ref: { kind: 'demo', name: 'Some Demo' }, passes: 1 },
        { ref: { kind: 'x', name: 'nope' }, passes: 1 },
        { ref: { kind: 'slot', name: '   ' } },
        { ref: { kind: 'slot', name: 'Mine' }, passes: 0 },
      ],
      shuffle: 'yes',
      repeat: 'sometimes',
      transition: { kind: 'sweep', bars: 3 },
    }]);
    const [p] = parsePlaylists(raw);
    expect(p).toEqual({
      id: 'abc',
      name: 'x'.repeat(50),
      color: 0,
      entries: [
        { ref: { kind: 'demo', name: 'Some Demo' }, passes: 16 },
        { ref: { kind: 'slot', name: 'Mine' }, passes: 1 },
      ],
      shuffle: false,
      repeat: 'all',
      transition: { kind: 'sweep', bars: 2 },
    } satisfies Playlist);
  });

  it('reads unparseable, non-array, bad ids and duplicates as nothing', () => {
    expect(parsePlaylists('{')).toEqual([]);
    expect(parsePlaylists('{"a":1}')).toEqual([]);
    expect(parsePlaylists(null)).toEqual([]);
    const lists = parsePlaylists(JSON.stringify([{ id: 'BAD id' }, { id: 'a1' }, { id: 'a1', name: 'twin' }, { id: 'b2', name: '  ' }]));
    expect(lists.map((p) => [p.id, p.name])).toEqual([['a1', 'Playlist'], ['b2', 'Playlist']]);
  });

  it('cuts at the caps', () => {
    const many = Array.from({ length: MAX_PLAYLISTS + 3 }, (_, i) => ({ id: `p${i}` }));
    expect(parsePlaylists(JSON.stringify(many))).toHaveLength(MAX_PLAYLISTS);
    const entries = Array.from({ length: MAX_PLAYLIST_ENTRIES + 5 }, (_, i) => ({ ref: { kind: 'slot', name: `s${i}` } }));
    expect(parsePlaylists(JSON.stringify([{ id: 'a', entries }]))[0]!.entries).toHaveLength(MAX_PLAYLIST_ENTRIES);
  });
});

describe('newPlaylist', () => {
  it('takes the first colour nobody wears and a fresh id', () => {
    const a = newPlaylist('A', []);
    const b = newPlaylist('B', [a]);
    expect(a.color).toBe(0);
    expect(b.color).toBe(1);
    expect(b.id).not.toBe(a.id);
    expect(entryKey({ kind: 'demo', name: 'x' })).toBe('demo:x');
  });
});

describe('createPlaylistStore', () => {
  it('writes every change, tells every listener, and validates what it stores', () => {
    let stored: string | null = null;
    const store = createPlaylistStore(() => stored, (raw) => { stored = raw; });
    const told = vi.fn();
    store.onChange(told);
    const p = newPlaylist('Set', []);
    store.add(p);
    store.update(p.id, (q) => ({ ...q, name: 'y'.repeat(80), color: 99 }));
    expect(told).toHaveBeenCalledTimes(2);
    expect(store.get(p.id)!.name).toBe('y'.repeat(50));
    expect(store.get(p.id)!.color).toBe(0);
    expect(parsePlaylists(stored)).toEqual(store.all());
    store.remove(p.id);
    expect(store.all()).toEqual([]);
    store.restore(p, 0);
    expect(store.all().map((q) => q.id)).toEqual([p.id]);
  });
});
