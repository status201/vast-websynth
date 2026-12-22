import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { PreparedSong, PrepareFailure, UiBridge } from '../ui-bridge';
import { SongHandover } from '../../audio/transport/song-handover';
import { audibleTimeline } from '../audible';
import {
  entryKey, type Playlist, type PlaylistEntry, type PlaylistStore,
} from '../../state/playlists';

/**
 * What a playlist plays, and when it moves on (playlist-playback.md). The UI half
 * of the handover: it decides the next song, prepares it ahead, asks about unsaved
 * work before the transition window, writes the transition's ramps, and hands the
 * engine a `land()` that the clock calls on the wrap bar line (ADR-037).
 *
 * One per app. It holds no stored state: engagement, the shuffled order and the
 * prepared song live here for the session only (playlist.md → Persistence).
 */
export interface PlaylistPlayerDeps {
  engine: Pick<StudioApi, 'ctx' | 'clock' | 'barTicks' | 'canSeek' | 'stepRouterSlot' | 'arrangement' | 'loop'>;
  bus: ParamBus;
  bridge: Pick<UiBridge, 'prepareSong' | 'mayReplaceSong' | 'onSongApplied' | 'toggleTransport'>;
  store: PlaylistStore;
  /** A skip or a refusal, in words (REQ-playback-steps-over-what-will-not-load). */
  notify(message: string): void;
  /** Shuffle's dice — a test seam. */
  random?: () => number;
}

export interface PlaylistPlayer {
  engagedId(): string | null;
  /** The key of the song the engaged playlist holds. */
  playingKey(): string | null;
  /** Passes left of the song playing, the one playing counted; null when nothing will move on. */
  passesLeft(): number | null;
  /** The key a landing will bring, once it is prepared. */
  nextKey(): string | null;
  /** Play/Stop (REQ-play-starts-the-playlist). */
  toggle(id: string): Promise<void>;
  next(id: string): Promise<void>;
  prev(id: string): Promise<void>;
  /** A row tap (REQ-a-row-tap-plays-that-song). */
  playEntry(id: string, key: string): Promise<void>;
  /** A MIDI program change (REQ-a-program-selects-a-row): never starts the transport. */
  select(id: string, key: string): Promise<void>;
  /** Told whenever any of the above may have changed. Returns an unsubscribe. */
  onChange(cb: () => void): () => void;
  /**
   * Told on each bar line as it is heard (transport-position.md
   * REQ-the-playhead-is-drawn-when-it-is-heard) — for the passes-left count only,
   * so a view repaints that and nothing else per bar.
   */
  onBar(cb: () => void): () => void;
}

const BPM = 'transport.bpm';
const EXPRESSION = 'master.expression';

/**
 * `last` is what the ramp itself last left in the param: anything else is a hand on
 * it. `home` is what a cancel puts back: `from`, unless the ramp took over a fade-in.
 */
interface Ramp { param: string; from: number; home: number; to: number; total: number; last: number }

export function createPlaylistPlayer(deps: PlaylistPlayerDeps): PlaylistPlayer {
  const { engine, bus, bridge, store } = deps;
  const random = deps.random ?? Math.random;
  const { clock } = engine;
  // The engine half (ADR-037), in the router slot after the loop's.
  const handover = new SongHandover({
    clock,
    setRouter: engine.stepRouterSlot(),
    songBars: () => engine.arrangement.songBars(),
    canSeek: () => engine.canSeek(),
    loopEngaged: () => engine.loop.engaged,
    barTicks: () => engine.barTicks,
  });

  let engaged: string | null = null;
  let order: string[] = [];
  let shuffled = false;
  let current: string | null = null;
  let prepared: PreparedSong | null = null;
  /** Bumped by every prepare and every disengage: an answer for an older one is dropped. */
  let prepareToken = 0;
  /** The unsaved-work question was answered yes for the landing armed now. */
  let approved = false;
  let asking = false;
  /** Keep editing: no auto-advance until a press (REQ-unsaved-work-is-asked-before-the-change). */
  let held = false;
  /** The song a press or a program asked for, until it lands or falls through. */
  let moving: string | null = null;
  /** Unsaved-work questions on screen: a program waits for none of them, it does nothing. */
  let questions = 0;
  /** The landing in progress is ours, so its apply does not disengage us. */
  let landingMine = false;
  let ramp: Ramp | null = null;
  /** The next song coming up from silence to `to`, the level the player had before the fade. */
  let fadeIn: { done: number; total: number; last: number; to: number } | null = null;
  /** A hand took the param this window (REQ-three-transitions): no new ramp, and no fade back in. */
  let taken = false;
  /** 16ths since the last landing, and whether that landing faded in: what a Fade may use of the song. */
  let played = 0;
  let fadedIn = false;
  let offTick: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const emit = (): void => { for (const l of [...listeners]) l(); };
  const barListeners = new Set<() => void>();
  const emitBar = (): void => { for (const l of [...barListeners]) l(); };
  const audible = audibleTimeline(engine);
  /**
   * With Shuffle and Repeat all: the next pass's order, drawn once when the last
   * song asks what follows it and kept until that pass's first song lands — so
   * every caller that asks gets the same answer (REQ-shuffle-and-repeat).
   */
  let nextPass: string[] | null = null;

  const mayReplace = async (name: string): Promise<boolean> => {
    questions++;
    try { return await bridge.mayReplaceSong(name); } finally { questions--; }
  };

  const playlist = (): Playlist | undefined => (engaged ? store.get(engaged) : undefined);
  const entryOf = (key: string | null): PlaylistEntry | undefined =>
    key ? playlist()?.entries.find((e) => entryKey(e.ref) === key) : undefined;

  const shuffle = (keys: string[], first: string | null): string[] => {
    const rest = keys.filter((k) => k !== first);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [rest[i], rest[j]] = [rest[j]!, rest[i]!];
    }
    return first && keys.includes(first) ? [first, ...rest] : rest;
  };

  /** The order now (REQ-shuffle-and-repeat): the list's, or a shuffle that keeps what it had. */
  const reorder = (): void => {
    const p = playlist();
    nextPass = null;
    if (!p) { order = []; return; }
    const keys = p.entries.map((e) => entryKey(e.ref));
    if (!p.shuffle) {
      order = keys;
    } else if (!shuffled) {
      order = shuffle(keys, current);
    } else {
      const kept = order.filter((k) => keys.includes(k));
      order = [...kept, ...shuffle(keys.filter((k) => !kept.includes(k)), null)];
    }
    shuffled = p.shuffle;
  };

  /**
   * The key `dir` places from `from` (+1 next, -1 previous). `auto` is the
   * wrap's question, where Repeat decides; a press always moves, and wraps only
   * with Repeat `all` or `one`. `null`: nothing follows (Repeat off, the end).
   */
  const step = (from: string | null, dir: 1 | -1, auto: boolean): string | null => {
    const p = playlist();
    if (!p || order.length === 0) return null;
    if (auto && p.repeat === 'one' && from && order.includes(from)) return from;
    const at = from ? order.indexOf(from) : -1;
    let to = at < 0 ? (dir > 0 ? 0 : order.length - 1) : at + dir;
    const wraps = p.repeat !== 'off';
    if (to >= order.length) {
      if (!wraps) return null;
      if (auto && p.shuffle && order.length > 1) {
        if (!nextPass) {
          // A fresh pass, reshuffled — never opening with the song that closed this one.
          const drawn = shuffle(order, null);
          if (drawn[0] === order[order.length - 1]) [drawn[0], drawn[1]] = [drawn[1]!, drawn[0]!];
          nextPass = drawn;
        }
        return nextPass[0] ?? null;
      }
      to = 0;
    }
    if (to < 0) to = wraps ? order.length - 1 : 0;
    return order[to] ?? null;
  };

  const put = (param: string, v: number): void => {
    if (bus.get(param) !== v) bus.set(param, v);
  };

  /** REQ-a-cancelled-transition-puts-the-song-back. */
  const cancelRamp = (): void => {
    dropRamp();
    if (fadeIn) { put(EXPRESSION, fadeIn.to); fadeIn = null; }
  };

  /** A ramp outside its window — a wrap that did not land, a loop, a refused seek — is put back.
   *  A fade-in is no part of a landing, so it goes on. */
  const dropRamp = (): void => {
    if (ramp) put(ramp.param, ramp.home);
    ramp = null;
    taken = false;
  };

  const disarm = (): void => {
    handover.disarm();
    cancelRamp();
  };

  const disengage = (): void => {
    if (engaged === null) return;
    engaged = null;
    current = null;
    prepared = null;
    prepareToken++;
    approved = false;
    asking = false;
    held = false;
    moving = null;
    order = [];
    shuffled = false;
    disarm();
    offTick?.();
    offTick = null;
    emit();
  };

  /**
   * How many 16ths a Fade of `bars` takes at either end of the song playing: no more
   * than half of it once it faded in, or it would never be heard at its level
   * (REQ-three-transitions). A press names its own bar line, so it is not cut short.
   */
  const fadeSpan = (bars: number): number => {
    const full = bars * engine.barTicks;
    const left = handover.ticksLeft();
    return !fadedIn || manual || left === null ? full : Math.max(1, Math.min(full, Math.floor((played + left) / 2)));
  };

  /** Land a prepared song now — inside the router, or straight from a press. */
  const landNow = (p: PreparedSong): void => {
    // A pedal that took the fade-out keeps the level: the next song does not fade in under it.
    const fade = playlist()?.transition.kind === 'fade' && !taken;
    taken = false;
    const bars = playlist()?.transition.bars ?? 1;
    // The level to come back up to: the player's own (a CC11 pedal's), not full.
    const fadeTo = ramp?.param === EXPRESSION ? ramp.home : fadeIn ? fadeIn.to : bus.get(EXPRESSION);
    // The outgoing song keeps its own tempo in the Undo toast's copy (REQ-a-cancelled-transition-puts-the-song-back).
    if (ramp?.param === BPM) put(BPM, ramp.home);
    ramp = null;
    fadeIn = null;
    landingMine = true;
    try {
      p.land();
    } finally {
      landingMine = false;
    }
    current = entryKey(p.ref);
    if (nextPass && current === nextPass[0]) { order = nextPass; nextPass = null; }
    prepared = null;
    moving = null;
    approved = false;
    asking = false;
    armAuto();
    played = 0;
    fadedIn = fade && clock.playing;
    // The next song comes up from silence (REQ-three-transitions).
    if (fadedIn) {
      put(EXPRESSION, 0);
      fadeIn = { done: 0, total: fadeSpan(bars), last: bus.get(EXPRESSION), to: fadeTo };
    }
    void prepareNext();
    // Inside the router this is the clock's drain: the views repaint after it, not in it.
    queueMicrotask(emit);
  };

  /** The wrap's land(): not ready is "play it again" (REQ-passes-are-counted-at-the-wrap). */
  const autoLand = (): boolean => {
    if (!prepared || !approved) return false;
    landNow(prepared);
    return true;
  };

  /** Repeat off, the last song: stop on its wrap, as limitSteps would (REQ-shuffle-and-repeat). */
  const endLand = (): boolean => {
    clock.stop();
    disengage();
    return true;
  };

  /**
   * After a landing: count this song's passes towards the next
   * (REQ-passes-are-counted-at-the-wrap). `keepCount` re-targets the plan of the
   * song still playing, keeping the passes it has played.
   */
  const armAuto = (keepCount = false): void => {
    const p = playlist();
    const entry = entryOf(current);
    const after = step(current, 1, true);
    // Repeat one, or a list of one with Repeat all: the song simply loops — re-landing
    // it would throw away whatever was played into it.
    if (!p || !entry || held || after === current) { handover.disarm(); return; }
    handover.arm({ at: 'wrap', passes: entry.passes, land: after === null ? endLand : autoLand }, keepCount);
  };

  /** Prepare the song after this one, stepping over what will not load (REQ-playback-steps-over-what-will-not-load). */
  const prepareNext = async (): Promise<void> => {
    const token = ++prepareToken;
    prepared = null;
    moving = null; // a move still preparing is superseded with it
    let key = step(current, 1, true);
    const tried = new Set<string>();
    while (key && key !== current && !tried.has(key)) {
      tried.add(key);
      const entry = entryOf(key);
      if (!entry) return;
      const res = await bridge.prepareSong(entry.ref);
      if (token !== prepareToken) return;
      if (!isFailure(res)) {
        prepared = res;
        emit();
        return;
      }
      deps.notify(`Skipped “${entry.ref.name}”: ${res.failed}`);
      key = step(key, 1, true);
    }
    if (tried.size === 0) return; // nothing follows (the end, or a song that loops)
    if (key === null) {
      // Repeat off, and nothing after this song will load: it is the last.
      const entry = entryOf(current);
      if (entry && !held) handover.arm({ at: 'wrap', passes: entry.passes, land: endLand }, true);
      return;
    }
    deps.notify('Nothing else in this playlist would load — this song keeps playing');
    handover.disarm();
  };

  /** The window before a landing (REQ-unsaved-work-is-asked-before-the-change, REQ-three-transitions). */
  const onTick = (step: number, when: number): void => {
    if (fadeIn && bus.get(EXPRESSION) !== fadeIn.last) fadeIn = null; // a CC11 pedal took over
    if (fadeIn) {
      fadeIn.done++;
      put(EXPRESSION, fadeIn.to * Math.min(1, fadeIn.done / fadeIn.total));
      fadeIn.last = bus.get(EXPRESSION);
      if (fadeIn.done >= fadeIn.total) fadeIn = null;
    }
    // Passes left, per bar, painted when the bar is heard — never inside this drain.
    if (step % engine.barTicks === 0) audible.at(when, emitBar);
    const left = handover.ticksLeft();
    const p = playlist();
    // No window while nothing can land: a loop holds the song, or a seek is refused
    // (REQ-a-loop-holds-the-playlist, REQ-no-handover-while-a-seek-is-refused).
    if (left === null || !p || !prepared || engine.loop.engaged || !engine.canSeek()) { dropRamp(); return; }
    const t = p.transition;
    const window = (t.kind === 'cut' ? 1 : t.bars) * engine.barTicks;
    const span = t.kind === 'fade' ? fadeSpan(t.bars) : window;
    played++;
    if (left > window) { dropRamp(); return; } // a wrap that did not land puts its ramp back
    if (!approved) {
      if (asking) return;
      asking = true;
      const token = prepareToken;
      void mayReplace(prepared.ref.name).then((ok) => {
        if (token !== prepareToken) return;
        asking = false;
        if (ok) { approved = true; return; }
        held = true; // Keep editing
        disarm();
        emit();
      });
      return;
    }
    if (left > span) { dropRamp(); return; }
    if (t.kind === 'cut' || taken) return;
    if (!ramp) {
      const param = t.kind === 'sweep' ? BPM : EXPRESSION;
      const from = bus.get(param);
      let home = from;
      // Still fading in (a Next pressed early): down from there, and that is not a hand on it.
      if (param === EXPRESSION && fadeIn) { home = fadeIn.to; fadeIn = null; }
      ramp = { param, from, home, to: t.kind === 'sweep' ? prepared.bpm : 0, total: Math.max(1, left), last: from };
    }
    // A hand on the param (a CC11 pedal, the tempo knob) takes it over, where it left it.
    if (bus.get(ramp.param) !== ramp.last) { ramp = null; taken = true; return; }
    const done = 1 - left / ramp.total;
    put(ramp.param, ramp.from + (ramp.to - ramp.from) * Math.max(0, Math.min(1, done)));
    ramp.last = bus.get(ramp.param);
  };
  let manual = false;

  const engage = (id: string): void => {
    if (engaged === id) return;
    disengage();
    engaged = id;
    shuffled = false;
    reorder();
    offTick = clock.onTick(onTick);
  };

  /** A move that fell through: the auto-advance goes on, or there was nothing to go on with. */
  const stay = (): void => {
    moving = null;
    if (current === null) disengage();
    else if (!prepared) void prepareNext();
  };

  /**
   * Prepare `key` now, ask, and land it at once (a press while stopped, or the first
   * song). `only`: a song that will not load is not stepped over.
   */
  const landAt = async (key: string, autoplay: boolean, only = false): Promise<void> => {
    const token = ++prepareToken;
    moving = key;
    let k: string | null = key;
    const tried = new Set<string>();
    while (k && !tried.has(k)) {
      tried.add(k);
      const entry = entryOf(k);
      if (!entry) { moving = null; return; }
      const res = await bridge.prepareSong(entry.ref);
      if (token !== prepareToken) return;
      if (isFailure(res)) {
        deps.notify(`Skipped “${entry.ref.name}”: ${res.failed}`);
        if (only) { stay(); return; }
        k = step(k, 1, false);
        continue;
      }
      if (!await mayReplace(res.ref.name) || token !== prepareToken) {
        if (token === prepareToken) moving = null;
        if (current === null) disengage();
        return;
      }
      held = false;
      manual = false;
      landNow(res);
      if (autoplay && !clock.playing) bridge.toggleTransport();
      return;
    }
    deps.notify('Nothing in this playlist would load');
    moving = null;
    if (current === null) disengage();
  };

  /**
   * Move to `key` while the transport runs: the transition starts now and the song
   * changes on the bar line `bars` ahead (REQ-next-and-prev-start-the-transition-now).
   */
  const moveTo = async (key: string, only = false): Promise<void> => {
    if (!clock.playing || !engine.canSeek()) return landAt(key, false, only);
    const entry = entryOf(key);
    if (!entry) return;
    const token = ++prepareToken;
    moving = key;
    dropRamp();
    const res = prepared && entryKey(prepared.ref) === key ? prepared : await bridge.prepareSong(entry.ref);
    if (token !== prepareToken) return;
    // A move that fails or is refused leaves the auto-advance as it was: the
    // preparing it cut short starts again.
    if (isFailure(res)) {
      deps.notify(`Skipped “${entry.ref.name}”: ${res.failed}`);
      stay();
      return;
    }
    if (!await mayReplace(res.ref.name)) {
      if (token === prepareToken) stay();
      return;
    }
    if (token !== prepareToken) return;
    if (!clock.playing || !engine.canSeek()) { landNow(res); return; }
    prepared = res;
    approved = true;
    held = false;
    manual = true;
    const bars = playlist()?.transition.kind === 'cut' ? 1 : (playlist()?.transition.bars ?? 1);
    const bar = engine.barTicks;
    const target = (Math.floor(clock.step / bar) + bars) * bar;
    handover.arm({ at: 'step', step: target, land: () => { manual = false; return autoLand(); } });
    emit();
  };

  bridge.onSongApplied(() => {
    if (!landingMine) disengage(); // REQ-a-load-from-elsewhere-disengages
  });

  clock.onStop(() => {
    if (engaged === null) return;
    cancelRamp(); // REQ-a-cancelled-transition-puts-the-song-back
    // A Next still waiting for its bar line: stopped, a press loads at once
    // (REQ-next-and-prev-start-the-transition-now).
    if (manual) {
      manual = false;
      moving = null;
      if (prepared && approved) landNow(prepared);
      else armAuto();
    }
    emit();
  });

  store.onChange(() => {
    if (engaged === null) return;
    if (!store.get(engaged)) { disengage(); return; }
    const before = step(current, 1, true);
    reorder();
    const entry = entryOf(current);
    if (entry && !manual) {
      if (handover.armed) handover.setPasses(entry.passes);
      else if (!held) armAuto(true);
    }
    const after = step(current, 1, true);
    if (!manual && (after !== before || (after && !prepared && !handover.armed))) {
      armAuto(true); // the song still playing keeps the passes it has played
      void prepareNext();
    }
    emit();
  });

  const api: PlaylistPlayer = {
    engagedId: () => engaged,
    playingKey: () => current,
    passesLeft: () => handover.passesLeft(),
    nextKey: () => (prepared ? entryKey(prepared.ref) : null),
    async toggle(id) {
      if (engaged === id && current !== null) {
        bridge.toggleTransport();
        return;
      }
      engage(id);
      const first = order[0];
      if (first === undefined) { disengage(); return; }
      await landAt(first, true);
    },
    async next(id) {
      if (engaged !== id || current === null) return api.toggle(id);
      const key = step(current, 1, false);
      if (key) await moveTo(key);
    },
    async prev(id) {
      if (engaged !== id || current === null) return api.toggle(id);
      const key = step(current, -1, false) ?? current;
      await moveTo(key);
    },
    async playEntry(id, key) {
      if (engaged === id && current !== null) return moveTo(key);
      engage(id);
      await landAt(key, true);
    },
    async select(id, key) {
      if (questions > 0) return;
      if (engaged === id && key === (moving ?? current)) return;
      if (engaged === id && key === current) {
        // The song playing, called back while another was on its way.
        moving = null;
        manual = false;
        approved = false;
        prepared = null;
        dropRamp();
        armAuto();
        void prepareNext();
        emit();
        return;
      }
      engage(id);
      await moveTo(key, true);
    },
    onChange(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    onBar(cb) {
      barListeners.add(cb);
      return () => { barListeners.delete(cb); };
    },
  };
  return api;
}

const isFailure = (r: PreparedSong | PrepareFailure): r is PrepareFailure => 'failed' in r;
