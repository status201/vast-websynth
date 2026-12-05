import { describe, it, expect, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { Song, type SongFile } from '../../src/state/song';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { fakeArr } from '../fixtures/fake-arrangement';

/**
 * sample-persistence.md REQ-a-saved-song-owns-its-clips / REQ-a-deleted-song-takes-its-clips:
 * a saved song's clips are filed under its slot's own storage key, and the boot
 * sweep keeps exactly the saved songs' owners.
 */

function songNamed(name: string): SongFile {
  const bus = new ParamBus();
  registerDefaults(bus);
  return Song.capture(bus, new PatternStore(), fakeArr(), name);
}

describe('a saved song as a clip owner', () => {
  let storage: Map<string, string>;
  beforeEach(() => { storage = installLocalStorageMock(); });

  it("is the slot's own storage key, escape included", () => {
    Song.saveSlot('Mine', songNamed('Mine'));
    Song.saveSlot('index', songNamed('index'));
    expect(storage.has(Song.clipOwner('Mine'))).toBe(true);
    expect(storage.has(Song.clipOwner('index'))).toBe(true);
    // Never the name index itself (untrusted-input.md REQ-a-slot-name-cannot-reach-the-index).
    expect(Song.clipOwner('index')).not.toBe('websynth.song.index');
  });

  it('cannot collide with a session key', () => {
    expect(Song.clipOwner('x').startsWith('websynth.song.')).toBe(true);
  });

  it('lists every saved song and nothing else, and drops a deleted one', () => {
    Song.saveSlot('A', songNamed('A'));
    Song.saveSlot('B', songNamed('B'));
    expect(Song.clipOwners().sort()).toEqual([Song.clipOwner('A'), Song.clipOwner('B')].sort());
    Song.deleteSlot('A');
    expect(Song.clipOwners()).toEqual([Song.clipOwner('B')]);
  });
});
