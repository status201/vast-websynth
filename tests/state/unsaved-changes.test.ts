import { describe, it, expect, vi } from 'vitest';
import { SessionBaseline, songFingerprint } from '../../src/state/unsaved-changes';
import { Song, DEMO_SONGS } from '../../src/state/song';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { XyPadStore } from '../../src/state/xy-pad';
import { compactSongForExport } from '../../src/state/serialize';
import { TestClock } from '../audio/transport/test-clock';

/** unsaved-changes.md — a fingerprint comparison, not an edit counter. */

function rig() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  const arr = new Arrangement(patterns, new TestClock());
  const xy = new XyPadStore();
  const capture = () => Song.capture(bus, patterns, arr, 'Anything', xy);
  return { bus, patterns, arr, xy, capture, baseline: new SessionBaseline(capture) };
}

describe('songFingerprint (REQ-unsaved-means-differs-from-the-last-saved-version)', () => {
  it('ignores the name and tells a changed song apart', () => {
    const { bus, capture } = rig();
    const a = capture();
    expect(songFingerprint({ ...a, name: 'One' })).toBe(songFingerprint({ ...a, name: 'Two' }));
    bus.set('filter.cutoff', bus.get('filter.cutoff') + 7);
    expect(songFingerprint(capture())).not.toBe(songFingerprint(a));
  });

  it('is short enough for the payload bound the autosave reads back', () => {
    const { capture } = rig();
    expect(songFingerprint(capture())).toMatch(/^[0-9a-z]{1,16}$/);
  });
});

describe('SessionBaseline', () => {
  it('an edit unsaves, and putting it back by hand saves again', () => {
    const { bus, baseline } = rig();
    baseline.mark();
    expect(baseline.isUnsaved()).toBe(false);
    const was = bus.get('filter.cutoff');
    bus.set('filter.cutoff', was + 5);
    expect(baseline.isUnsaved()).toBe(true);
    bus.set('filter.cutoff', was);
    expect(baseline.isUnsaved()).toBe(false);
  });

  it('a step edit unsaves too, not only a param', () => {
    const { patterns, baseline } = rig();
    baseline.mark();
    patterns.setDrumCell(0, 3, { on: true });
    expect(baseline.isUnsaved()).toBe(true);
  });

  it('an unknown baseline reads unsaved (REQ-the-baseline-survives-a-reload)', () => {
    const { baseline } = rig();
    expect(baseline.fingerprint).toBeNull();
    expect(baseline.isUnsaved()).toBe(true);
  });

  it('tells its listeners when it moves, and only then', () => {
    const { baseline } = rig();
    const heard = vi.fn();
    baseline.onChange(heard);
    baseline.mark();
    baseline.mark(); // nothing changed, nothing moved
    expect(heard).toHaveBeenCalledTimes(1);
    baseline.set(null);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('a session restored from its autosave has the fingerprint it was saved with (REQ-the-baseline-survives-a-reload)', async () => {
    // Every bundled demo, by kind: apply, mark, then do what a reload does — the
    // canonical compact payload, parsed and applied into a fresh session.
    for (const file of Object.values(DEMO_SONGS)) {
      const before = rig();
      Song.apply(file, before.bus, before.patterns, before.arr, before.xy);
      before.baseline.mark();
      const stored = JSON.stringify(compactSongForExport(before.capture()));

      const after = rig();
      const res = await Song.parse(stored);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      Song.apply(res.file, after.bus, after.patterns, after.arr, after.xy);
      after.baseline.set(before.baseline.fingerprint);
      expect(after.baseline.isUnsaved()).toBe(false);
    }
  });
});
