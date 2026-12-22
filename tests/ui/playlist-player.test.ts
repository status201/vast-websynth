import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { Clock } from '../../src/audio/transport/clock';
import { TimeoutTimer } from '../../src/audio/transport/tick-timer';
import { TransportLoop } from '../../src/audio/transport/transport-loop';
import { StepRouterChain } from '../../src/audio/transport/step-router-chain';
import { createPlaylistPlayer } from '../../src/ui/playlist/playlist-player';
import { createPlaylistStore, newPlaylist, type Playlist, type SongRef } from '../../src/state/playlists';
import type { PreparedSong, PrepareFailure } from '../../src/ui/ui-bridge';
import type { ParamBus } from '../../src/state/params';
import type { StudioApi } from '../../src/ui/studio-api';
import type { SongFile } from '../../src/state/song';

/**
 * playlist-playback.md — the player against a REAL `Clock` on the injected
 * `TimeoutTimer`, a real loop and router chain, and a bridge whose `land()` does
 * what the apply funnel does to the transport: sets the song's tempo and seeks to 0.
 */
interface Song { bars: number; bpm: number; fail?: string }

function rig(songs: Record<string, Song>, list: Partial<Playlist> & { names: string[] }) {
  vi.useFakeTimers();
  const ctx = { currentTime: 0 };
  const clock = new Clock(ctx as unknown as AudioContext, { timer: new TimeoutTimer() });
  const chain = new StepRouterChain(clock);
  const loop = new TransportLoop();
  chain.slot(); // the loop's slot comes first, as in the Engine
  const params = new Map<string, number>([['transport.bpm', 120], ['master.expression', 1]]);
  const writes: Array<[string, number]> = [];
  const bus = {
    get: (id: string) => params.get(id) ?? 0,
    set: (id: string, v: number) => {
      params.set(id, v);
      writes.push([id, v]);
      if (id === 'transport.bpm') clock.setBpm(v);
    },
  } as unknown as ParamBus;
  let songBars = 2;
  let loaded = '';
  const landed: string[] = [];
  const applied = new Set<() => void>();
  const state = { unsaved: false, answer: true, asked: 0, canSeek: true };
  const engine = {
    ctx,
    clock,
    barTicks: 16,
    canSeek: () => state.canSeek,
    stepRouterSlot: () => chain.slot(),
    arrangement: { songBars: () => songBars },
    loop,
  } as unknown as StudioApi;
  const applySong = (name: string): void => {
    const s = songs[name]!;
    songBars = s.bars;
    loaded = name;
    landed.push(name);
    params.set('master.expression', 1); // resetDefaults
    bus.set('transport.bpm', s.bpm);
    clock.seek(0);
    state.unsaved = false;
    for (const fn of [...applied]) fn();
  };
  const bridge = {
    prepareSong: vi.fn(async (ref: SongRef): Promise<PreparedSong | PrepareFailure> => {
      const s = songs[ref.name];
      if (!s || s.fail) return { failed: s?.fail ?? 'gone' };
      return { ref, file: {} as SongFile, bpm: s.bpm, land: () => applySong(ref.name) };
    }),
    mayReplaceSong: vi.fn(async () => {
      if (!state.unsaved) return true;
      state.asked++;
      return state.answer;
    }),
    onSongApplied: (cb: () => void) => { applied.add(cb); return () => applied.delete(cb); },
    toggleTransport: () => (clock.playing ? clock.stop() : clock.start()),
  };
  const store = createPlaylistStore(() => null, () => {});
  const p = newPlaylist('Set', []);
  store.add({
    ...p,
    entries: list.names.map((name) => ({ ref: { kind: 'demo', name }, passes: 1 })),
    repeat: list.repeat ?? 'all',
    shuffle: list.shuffle ?? false,
    transition: list.transition ?? { kind: 'cut', bars: 1 },
  });
  const notes: string[] = [];
  let n = 0;
  const player = createPlaylistPlayer({
    engine, bus, bridge, store, notify: (m) => notes.push(m), random: () => ((n = (n * 7 + 3) % 10) / 10),
  });
  const ev: number[] = [];
  clock.onTick((step) => ev.push(step));
  /** Advance the audio clock by `n` 16ths at 120 bpm, letting promises settle each wake. */
  const play = async (steps: number): Promise<void> => {
    for (let i = 0; i < steps; i++) {
      ctx.currentTime += 60 / clock.bpm / 4;
      vi.advanceTimersByTime(25);
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  /** Another door applies a song (Load, a demo button). */
  const loadElsewhere = (name: string): void => applySong(name);
  return { clock, player, store, id: p.id, landed, params, writes, state, notes, ev, play, flush, loop, bridge, loadElsewhere, get loaded() { return loaded; } };
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  vi.useRealTimers();
  // The clock isolates a throwing listener and logs it: a test that passes over one is not passing.
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

describe('PlaylistPlayer', () => {
  // REQ-play-starts-the-playlist
  it('Play lands the first song, starts the transport, and prepares the next', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 2, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    expect(r.landed).toEqual(['A']);
    expect(r.clock.playing).toBe(true);
    expect(r.player.engagedId()).toBe(r.id);
    expect(r.player.nextKey()).toBe('demo:B');
  });

  // REQ-a-song-changes-on-its-last-bar-line
  it('changes song on the wrap, and the next song starts at step 0', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 2, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(40);
    expect(r.landed).toEqual(['A', 'B']);
    const i31 = r.ev.indexOf(31);
    expect(r.ev[i31 + 1]).toBe(0);
    expect(r.player.playingKey()).toBe('demo:B');
  });

  // REQ-unsaved-work-is-asked-before-the-change
  it('asks once before an edited song is replaced, and Keep editing holds it', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    r.state.unsaved = true;
    r.state.answer = false;
    await r.play(60);
    expect(r.state.asked).toBe(1);
    expect(r.landed).toEqual(['A']);
    expect(r.player.engagedId()).toBe(r.id);
  });

  // REQ-three-transitions, REQ-a-cancelled-transition-puts-the-song-back
  it('a Sweep walks the tempo to the next song\'s, and a stop puts it back', async () => {
    const r = rig({ A: { bars: 4, bpm: 100 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'sweep', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    // Two of A's four bars in, the window opens; one bar into it, about halfway.
    while (r.clock.step < 48) await r.play(1);
    const mid = r.params.get('transport.bpm')!;
    expect(mid).toBeGreaterThan(105);
    expect(mid).toBeLessThan(115);
    r.clock.stop();
    expect(r.params.get('transport.bpm')).toBe(100);
  });

  it('a Sweep lands at the next song\'s tempo', async () => {
    const r = rig({ A: { bars: 2, bpm: 100 }, B: { bars: 2, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'sweep', bars: 1 } });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(36);
    expect(r.landed).toEqual(['A', 'B']);
    expect(r.params.get('transport.bpm')).toBe(120);
    // The outgoing tempo was put back just before the landing, for the Undo toast's copy.
    const bpm = r.writes.filter(([id]) => id === 'transport.bpm').map(([, v]) => v);
    expect(bpm.at(-1)).toBe(120);
    expect(bpm.at(-2)).toBe(100);
    expect(bpm.some((v) => v > 100 && v < 120)).toBe(true); // it did sweep
  });

  // REQ-three-transitions
  it('a Fade reaches 0 by the landing and comes back up over the next song\'s bars', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'fade', bars: 1 } });
    await r.player.toggle(r.id);
    await r.flush();
    while (r.landed.length < 2) await r.play(1);
    const exprs = r.writes.filter(([id]) => id === 'master.expression').map(([, v]) => v);
    expect(Math.min(...exprs)).toBe(0);
    while (r.clock.step < 18) await r.play(1);
    expect(r.params.get('master.expression')).toBe(1);
  });

  // REQ-three-transitions (regression #257): the fade-in still running read as a hand
  // on the pedal, so the fade-out was skipped and the next song landed near full.
  it('a Fade longer than half the song goes all the way up, then all the way down', async () => {
    const songs = { A: { bars: 2, bpm: 120 }, B: { bars: 2, bpm: 120 }, C: { bars: 2, bpm: 120 } };
    const r = rig(songs, { names: ['A', 'B', 'C'], transition: { kind: 'fade', bars: 4 } });
    await r.player.toggle(r.id);
    await r.flush();
    const level = (): number => r.params.get('master.expression')!;
    while (r.landed.length < 2) await r.play(1);
    const trace: number[] = [];
    while (r.landed.length < 3) { trace.push(level()); await r.play(1); }
    expect(Math.max(...trace)).toBe(1);
    expect(trace[0]).toBeLessThan(0.2);
    expect(trace.at(-1)).toBeLessThan(0.2);
    trace.slice(1).forEach((v, i) => expect(Math.abs(v - trace[i]!)).toBeLessThan(0.2));
    expect(level()).toBeLessThan(0.2); // C lands in silence as well
  });

  it('Next during a fade-in goes down from there, and a stop puts the level back', async () => {
    const songs = { A: { bars: 2, bpm: 120 }, B: { bars: 8, bpm: 120 }, C: { bars: 8, bpm: 120 } };
    const r = rig(songs, { names: ['A', 'B', 'C'], transition: { kind: 'fade', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    const level = (): number => r.params.get('master.expression')!;
    while (r.landed.length < 2) await r.play(1);
    while (r.clock.step < 16) await r.play(1);
    let was = level();
    expect(was).toBeGreaterThan(0.3);
    expect(was).toBeLessThan(0.7);
    await r.player.next(r.id);
    for (let i = 0; i < 12; i++) {
      await r.play(1);
      expect(Math.abs(level() - was)).toBeLessThan(0.2);
      was = level();
    }
    expect(r.landed).toHaveLength(2);
    expect(was).toBeLessThan(0.4);
    r.writes.length = 0;
    r.clock.stop();
    expect(r.writes.find(([id]) => id === 'master.expression')).toEqual(['master.expression', 1]);
  });

  // REQ-three-transitions: a hand on the param takes the ramp over
  it('a CC11 pedal moved during a Fade takes it over, and the next song does not fade in', async () => {
    const r = rig({ A: { bars: 4, bpm: 120 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'fade', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    while (r.clock.step < 40) await r.play(1);
    const faded = r.params.get('master.expression')!;
    expect(faded).toBeLessThan(1);
    r.params.set('master.expression', 0.8); // the pedal
    await r.play(2);
    expect(r.params.get('master.expression')).toBe(0.8);
    while (r.landed.length < 2) await r.play(1);
    await r.play(4);
    expect(r.params.get('master.expression')).toBe(1); // resetDefaults; no fade-in written over it
    expect(r.writes.filter(([id, v]) => id === 'master.expression' && v === 0)).toEqual([]);
  });

  it('the tempo knob turned during a Sweep keeps its value, even when the transport stops', async () => {
    const r = rig({ A: { bars: 4, bpm: 100 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'sweep', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    while (r.clock.step < 40) await r.play(1);
    r.params.set('transport.bpm', 90); // the knob
    await r.play(2);
    expect(r.params.get('transport.bpm')).toBe(90);
    r.clock.stop();
    expect(r.params.get('transport.bpm')).toBe(90);
  });

  // REQ-next-and-prev-start-the-transition-now
  it('Next while playing lands on the next bar line', async () => {
    const r = rig({ A: { bars: 8, bpm: 120 }, B: { bars: 2, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(5);
    await r.player.next(r.id);
    await r.play(20);
    expect(r.landed).toEqual(['A', 'B']);
    expect(r.ev[r.ev.indexOf(15) + 1]).toBe(0);
  });

  it('Next while stopped loads at once', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 2, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    r.clock.stop();
    await r.player.next(r.id);
    expect(r.landed).toEqual(['A', 'B']);
    expect(r.clock.playing).toBe(false);
  });

  // REQ-shuffle-and-repeat
  it('Repeat off stops at the last song\'s wrap and disengages', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 } }, { names: ['A'], repeat: 'off' });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(30);
    expect(r.clock.playing).toBe(false);
    expect(r.ev.at(-1)).toBe(15);
    expect(r.player.engagedId()).toBeNull();
  });

  it('Repeat one keeps the song; a list of one with Repeat all simply loops', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120 } }, { names: ['A', 'B'], repeat: 'one' });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(50);
    expect(r.landed).toEqual(['A']);
    expect(r.ev).toContain(40);
  });

  it('Shuffle switched on keeps the playing song first', async () => {
    const r = rig({ A: { bars: 4, bpm: 120 }, B: { bars: 4, bpm: 120 }, C: { bars: 4, bpm: 120 }, D: { bars: 4, bpm: 120 } },
      { names: ['A', 'B', 'C', 'D'] });
    await r.player.playEntry(r.id, 'demo:C');
    await r.flush();
    r.store.update(r.id, (p) => ({ ...p, shuffle: true }));
    await r.flush();
    expect(r.player.playingKey()).toBe('demo:C');
    expect(r.player.nextKey()).not.toBeNull();
    expect(r.player.nextKey()).not.toBe('demo:C');
  });

  // REQ-playback-steps-over-what-will-not-load
  it('steps over a song that will not prepare, and says so', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120, fail: 'it is not a valid song' }, C: { bars: 1, bpm: 120 } },
      { names: ['A', 'B', 'C'] });
    await r.player.toggle(r.id);
    await r.flush();
    expect(r.player.nextKey()).toBe('demo:C');
    expect(r.notes[0]).toContain('B');
  });

  // REQ-a-load-from-elsewhere-disengages
  it('a load from elsewhere disengages it', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120 }, X: { bars: 1, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    r.loadElsewhere('X');
    expect(r.player.engagedId()).toBeNull();
    await r.play(40);
    expect(r.landed).toEqual(['A', 'X']);
  });

  // REQ-a-loop-holds-the-playlist
  it('an engaged loop holds it', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 2, bpm: 120 } }, { names: ['A', 'B'] });
    await r.player.toggle(r.id);
    await r.flush();
    r.loop.setEnabled(true);
    r.loop.pick(0);
    r.loop.pick(1);
    await r.play(80);
    expect(r.landed).toEqual(['A']);
  });

  // Review findings, each pinned.
  it('Shuffle with Repeat all plays every song once per pass, and never loops the last', async () => {
    const songs = { A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120 }, C: { bars: 1, bpm: 120 }, D: { bars: 1, bpm: 120 } };
    const r = rig(songs, { names: ['A', 'B', 'C', 'D'], shuffle: true });
    await r.player.toggle(r.id);
    await r.flush();
    while (r.landed.length < 9) await r.play(1);
    expect([...r.landed.slice(0, 4)].sort()).toEqual(['A', 'B', 'C', 'D']);
    expect([...r.landed.slice(4, 8)].sort()).toEqual(['A', 'B', 'C', 'D']);
    for (let i = 1; i < r.landed.length; i++) expect(r.landed[i]).not.toBe(r.landed[i - 1]);
  });

  it('a loop engaged inside a Fade\'s window puts the level back', async () => {
    const r = rig({ A: { bars: 4, bpm: 120 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'fade', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    while (r.clock.step < 40) await r.play(1);
    expect(r.params.get('master.expression')).toBeLessThan(1);
    r.loop.setEnabled(true);
    r.loop.pick(2);
    r.loop.pick(3);
    await r.play(2);
    expect(r.params.get('master.expression')).toBe(1);
    await r.play(40);
    expect(r.params.get('master.expression')).toBe(1);
    expect(r.landed).toEqual(['A']);
  });

  it('an edit to the list while a song plays forgets none of its passes', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120 }, C: { bars: 1, bpm: 120 } }, { names: ['A', 'B'] });
    r.store.update(r.id, (p) => ({ ...p, entries: p.entries.map((e) => ({ ...e, passes: 4 })) }));
    await r.player.toggle(r.id);
    await r.flush();
    while (r.player.passesLeft() !== 2) await r.play(1);
    r.store.update(r.id, (p) => ({ ...p, entries: [p.entries[0]!, { ref: { kind: 'demo', name: 'C' }, passes: 1 }, p.entries[1]!] }));
    await r.flush();
    expect(r.player.passesLeft()).toBe(2);
  });

  it('says so when nothing after the playing song will load', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120, fail: 'gone' }, C: { bars: 1, bpm: 120, fail: 'gone' } },
      { names: ['A', 'B', 'C'] });
    await r.player.toggle(r.id);
    await r.flush();
    expect(r.notes.at(-1)).toContain('Nothing else');
    await r.play(40);
    expect(r.landed).toEqual(['A']);
  });

  it('with Repeat off, a last song that will not load makes this one the last', async () => {
    const r = rig({ A: { bars: 1, bpm: 120 }, B: { bars: 1, bpm: 120, fail: 'gone' } }, { names: ['A', 'B'], repeat: 'off' });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(30);
    expect(r.clock.playing).toBe(false);
    expect(r.player.engagedId()).toBeNull();
  });

  it('a Fade comes back up to the player\'s own level, not to full', async () => {
    const r = rig({ A: { bars: 2, bpm: 120 }, B: { bars: 4, bpm: 120 } },
      { names: ['A', 'B'], transition: { kind: 'fade', bars: 1 } });
    await r.player.toggle(r.id);
    await r.flush();
    r.params.set('master.expression', 0.6); // a CC11 pedal, before the window opens
    while (r.landed.length < 2) await r.play(1);
    await r.play(20);
    expect(r.params.get('master.expression')).toBeCloseTo(0.6, 6);
  });

  it('a row tap onto a song that will not load leaves the next song prepared', async () => {
    const r = rig({ A: { bars: 8, bpm: 120 }, B: { bars: 1, bpm: 120 }, C: { bars: 1, bpm: 120, fail: 'gone' } },
      { names: ['A', 'B', 'C'] });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(3);
    await r.player.playEntry(r.id, 'demo:C');
    await r.flush();
    expect(r.notes.some((n) => n.includes('C'))).toBe(true);
    expect(r.player.nextKey()).toBe('demo:B');
  });

  // REQ-a-program-selects-a-row
  const bars8 = { A: { bars: 8, bpm: 120 }, B: { bars: 8, bpm: 120 }, C: { bars: 8, bpm: 120 } };

  it('a program loads its song without starting the transport', async () => {
    const r = rig(bars8, { names: ['A', 'B'] });
    await r.player.select(r.id, 'demo:B');
    expect(r.landed).toEqual(['B']);
    expect(r.player.engagedId()).toBe(r.id);
    expect(r.clock.playing).toBe(false);
    await r.player.toggle(r.id); // Play starts the song it holds
    expect(r.landed).toEqual(['B']);
    expect(r.clock.playing).toBe(true);
  });

  for (const engaged of [true, false]) {
    it(`a program changes song on the bar line, with the playlist ${engaged ? '' : 'not yet '}engaged`, async () => {
      const r = rig(bars8, { names: ['A', 'B'] });
      if (engaged) await r.player.toggle(r.id);
      else r.clock.start();
      await r.flush();
      await r.play(5);
      r.landed.length = 0;
      await r.player.select(r.id, 'demo:B');
      await r.flush();
      expect(r.landed).toEqual([]);
      while (r.landed.length === 0) await r.play(1);
      expect(r.landed).toEqual(['B']);
      await r.play(2);
      expect(r.ev.lastIndexOf(0)).toBe(16); // step 0 of B where step 16 would have been
      expect(r.clock.playing).toBe(true);
    });
  }

  it('the program of the song playing changes nothing, and calls off one on its way', async () => {
    const r = rig(bars8, { names: ['A', 'B', 'C'] });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(3);
    await r.player.select(r.id, 'demo:A');
    await r.player.select(r.id, 'demo:C');
    await r.player.select(r.id, 'demo:A');
    await r.flush();
    await r.play(40);
    expect(r.landed).toEqual(['A']);
    expect(r.player.nextKey()).toBe('demo:B'); // the auto-advance goes on
  });

  it('the same program again does not put its song off to a later bar', async () => {
    const r = rig(bars8, { names: ['A', 'B'], transition: { kind: 'sweep', bars: 2 } });
    await r.player.toggle(r.id);
    await r.flush();
    await r.play(3);
    await r.player.select(r.id, 'demo:B');
    while (r.clock.step < 20) await r.play(1);
    await r.player.select(r.id, 'demo:B');
    while (r.landed.length < 2) await r.play(1);
    await r.play(2);
    expect(r.ev.lastIndexOf(0)).toBe(32);
  });

  it('a program whose song will not load loads nothing else', async () => {
    const r = rig({ ...bars8, B: { bars: 1, bpm: 120, fail: 'gone' } }, { names: ['A', 'B', 'C'] });
    await r.player.select(r.id, 'demo:B');
    await r.flush();
    expect(r.notes.at(-1)).toContain('B');
    expect(r.landed).toEqual([]);
    expect(r.player.engagedId()).toBeNull();
    await r.player.select(r.id, 'demo:A'); // and the next program still works
    expect(r.landed).toEqual(['A']);
  });

  it('a program asks nothing while the unsaved-work question is open', async () => {
    const r = rig(bars8, { names: ['A', 'B', 'C'] });
    let answer = (_ok: boolean): void => {};
    r.bridge.mayReplaceSong.mockImplementation(() => new Promise<boolean>((done) => { answer = done; }));
    const first = r.player.select(r.id, 'demo:B');
    await r.flush();
    await r.player.select(r.id, 'demo:C');
    expect(r.bridge.mayReplaceSong).toHaveBeenCalledTimes(1);
    answer(true);
    await first;
    expect(r.landed).toEqual(['B']);
  });
});
