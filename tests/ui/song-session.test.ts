import { describe, it, expect, vi } from 'vitest';
import { createSongSession } from '../../src/ui/panels/song-session';
import type { DecodedClip } from '../../src/ui/panels/clip-decode';
import { Song, type SongFile } from '../../src/state/song';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, SAMPLER_SLOT_COUNT } from '../../src/state/patterns';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { PresetSession } from '../../src/state/preset-session';
import { XyPadStore } from '../../src/state/xy-pad';
import { SessionBaseline } from '../../src/state/unsaved-changes';
import { fixtureSong } from '../fixtures/song-fixture';
import { TestClock } from '../audio/transport/test-clock';
import { makeStubBuffer } from '../audio/mock-audio-context';

/**
 * The song hand-over on the one apply funnel: the outgoing song's one-shots fade
 * first (sampler.md REQ-a-song-change-fades-outgoing-one-shots), and a load's
 * decoded clips land in the same call as its apply (project-export.md
 * REQ-a-load-lands-with-its-clips).
 */

function rig() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  const arrangement = new Arrangement(patterns, new TestClock());
  const xy = new XyPadStore();
  const buffers: (AudioBuffer | null)[] = Array(SAMPLER_SLOT_COUNT).fill(null);
  /** Everything the session did to the engine, in order. */
  const log: string[] = [];
  const engine = {
    patterns,
    arrangement,
    sampler: {
      buffers,
      setBuffer: vi.fn((slot: number, buf: AudioBuffer | null) => {
        buffers[slot] = buf;
        log.push(`setBuffer ${slot}`);
      }),
    },
    loop: { clear: vi.fn() },
    seekTo: vi.fn(() => { log.push('seekTo'); return true; }),
    // What the tempo is when the fade is asked for: it must still be the outgoing song's.
    fadeOutOneShots: vi.fn(() => { log.push(`fade @ ${bus.get('transport.bpm')}`); }),
  };
  const xyRef = xy;
  const baseline = new SessionBaseline(() => Song.capture(bus, patterns, arrangement, 'x', xyRef));
  const song = createSongSession({
    bus,
    engine: engine as never,
    session: new PresetSession(),
    xy,
    picker: { value: '', refresh: vi.fn(), select: vi.fn() },
    baseline,
  });
  return { song, engine, bus, patterns, buffers, log, baseline };
}

function songAt(bpm: number, sampleNames: (string | null)[] = []): SongFile {
  const f = fixtureSong();
  return { ...f, name: `At ${bpm}`, params: { ...f.params, 'transport.bpm': bpm }, sampleNames };
}

describe('the song hand-over (sampler.md REQ-a-song-change-fades-outgoing-one-shots)', () => {
  it("fades the outgoing one-shots before the apply, at the outgoing song's tempo (regression #213)", () => {
    const { song, bus, log } = rig();
    bus.set('transport.bpm', 90);
    song.apply(songAt(140));
    expect(bus.get('transport.bpm')).toBe(140);
    expect(log[0]).toBe('fade @ 90');
    expect(log).toContain('seekTo');
  });

  it('every whole-song replace hands over: a load with Undo, and New', () => {
    const { song, engine } = rig();
    song.applyWithUndo(songAt(120));
    expect(engine.fadeOutOneShots).toHaveBeenCalledTimes(1);
    song.startBlank();
    expect(engine.fadeOutOneShots).toHaveBeenCalledTimes(2);
  });
});

describe('a load lands with its clips (project-export.md REQ-a-load-lands-with-its-clips)', () => {
  it('installs the decoded buffers in the same call, after the apply evicted the old audio (regression #213)', () => {
    const { song, buffers, log, patterns } = rig();
    const old = makeStubBuffer(5);
    buffers[0] = old;
    const loopA = makeStubBuffer(10);
    const clips: DecodedClip[] = [{ slot: 0, buf: loopA }];
    const setName = vi.spyOn(patterns, 'setSampleName');
    song.applyWithUndo(songAt(125, ['loop-a.wav']), 'Loaded', clips);
    // Nothing can tick between the apply's seek and the install: they are one call.
    // The first write is the apply evicting the renamed slot; the last is the install.
    expect(log.filter((l) => l === 'setBuffer 0')).toHaveLength(2);
    expect(log.indexOf('seekTo')).toBeLessThan(log.lastIndexOf('setBuffer 0'));
    expect(buffers[0]).toBe(loopA);
    // The name is set again, which is what drops the slot's needs-reload hint.
    expect(setName).toHaveBeenCalledWith(0, 'loop-a.wav');
  });

  it("names a slot the song leaves unnamed from its clip, as part of the load (unsaved-changes.md REQ-late-clip-names-do-not-unsave-a-load)", () => {
    const { song, patterns, baseline } = rig();
    song.applyWithUndo(songAt(125, [null, 'snare.wav']), 'Loaded', [
      { slot: 0, buf: makeStubBuffer(1), fallbackName: 'kick.wav' },
      { slot: 1, buf: makeStubBuffer(1), fallbackName: 'ignored.wav' },
    ]);
    expect(patterns.sampleNames[0]).toBe('kick.wav');
    expect(patterns.sampleNames[1]).toBe('snare.wav'); // the song's own name wins
    expect(baseline.isUnsaved()).toBe(false);
  });
});
