// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SessionAutosave, SESSION_KEY } from '../../src/state/session-autosave';
import { Song, type SongFile } from '../../src/state/song';
import { validateSongFile } from '../../src/state/song-validate';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { XyPadStore } from '../../src/state/xy-pad';
import { TestClock } from '../audio/transport/test-clock';
import { installLocalStorageMock, installSessionStorageMock } from '../storage-mock';

/**
 * v8 (REQ-each-tab-autosaves-to-its-own-key): the session lives at `websynth.session.<tabId>`, where the id
 * comes from sessionStorage. Tests read the same place the implementation does
 * rather than being handed a test-only accessor.
 */
const TAB_ID_KEY = 'websynth.session.tab';
const ownKey = (): string => `websynth.session.${sessionStorage.getItem(TAB_ID_KEY)}`;
/** Every stored session payload, whichever tab wrote it. */
const sessionKeys = (store: Map<string, string>): string[] =>
  [...store.keys()].filter((k) => k === 'websynth.session' || k.startsWith('websynth.session.'));

function build(debounceMs = 1500) {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  const clock = new TestClock();
  const arr = new Arrangement(patterns, clock);
  const xy = new XyPadStore();
  const capture = vi.fn(() => Song.capture(bus, patterns, arr, 'Session', xy));
  const autosave = new SessionAutosave(capture, { debounceMs });
  autosave.attach({ bus, patterns, arr, xy });
  return { bus, patterns, clock, arr, xy, capture, autosave };
}

describe('SessionAutosave', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installLocalStorageMock();
    installSessionStorageMock(); // a fresh tab identity per test
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('debounces many edits into one validated write', async () => {
    const { bus, patterns, capture } = build();
    bus.set('filter.cutoff', 42);
    patterns.setDrumCell(0, 3, { on: true });
    patterns.setSeqStep(0, 0, { on: true, note: 60 });
    vi.advanceTimersByTime(1499);
    expect(sessionKeys(store)).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(capture).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(store.get(ownKey())!);
    expect(payload.v).toBe(1);
    const file = await Song.fromJSON(JSON.stringify(payload.file));
    expect(file).not.toBeNull();
    expect(file!.params['filter.cutoff']).toBe(42);
    expect(file!.drumBanks[0]![0]![3]!.on).toBe(true);
  });

  it('each edit re-arms the debounce (no write while editing continues)', () => {
    const { bus, capture } = build();
    for (let i = 0; i < 5; i++) {
      bus.set('filter.cutoff', 40 + i);
      vi.advanceTimersByTime(1000);
    }
    expect(capture).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('playback bar ticks never write; structural chain edits do', () => {
    const { clock, arr, capture } = build();
    // Structural change → a write.
    arr.setDrumChain([0, 1], true);
    vi.advanceTimersByTime(1500);
    expect(capture).toHaveBeenCalledTimes(1);
    // Bar boundaries notify Arrangement listeners but change nothing structural.
    clock.fireStart();
    clock.fireTicks(64); // 4 bars
    vi.advanceTimersByTime(5000);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  // runtime-performance.md REQ-automation-is-not-an-edit / motion-sequencer.md REQ-motion-baselines-are-unchanged. Automation writes
  // at frame rate; if they reached `onChange` they would re-arm the debounce
  // faster than it can elapse and the session would never be written at all.
  it('automation writes never re-arm the debounce', () => {
    const { bus, capture } = build();

    // 200 frames of a sliding automation lane, well past the debounce window.
    for (let i = 0; i < 200; i++) {
      bus.withoutChangeSignal(() => bus.set('filter.cutoff', 40 + (i % 50)));
      vi.advanceTimersByTime(16);
    }
    expect(capture).not.toHaveBeenCalled(); // nothing armed it — nothing to write
    expect(sessionKeys(store)).toEqual([]);

    // A real edit still arms it, and now the debounce actually elapses even
    // though automation keeps writing on top.
    bus.set('transport.bpm', 128);
    for (let i = 0; i < 200; i++) {
      bus.withoutChangeSignal(() => bus.set('filter.cutoff', 40 + (i % 50)));
      vi.advanceTimersByTime(16);
    }
    expect(capture).toHaveBeenCalledTimes(1);
    expect(store.has(ownKey())).toBe(true);
  });

  it('flushes a pending save on pagehide', () => {
    const { bus, capture } = build();
    bus.set('filter.cutoff', 50);
    window.dispatchEvent(new Event('pagehide'));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(store.has(ownKey())).toBe(true);
    // No pending save → flush is a no-op (no double write).
    window.dispatchEvent(new Event('pagehide'));
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('writes nothing while suspended, on unload included, and saves the edit once resumed (REQ-a-suspended-autosave-writes-nothing)', () => {
    const { bus, autosave } = build();
    bus.set('filter.cutoff', 50);
    const resume = autosave.suspend();
    bus.set('filter.cutoff', 51);
    window.dispatchEvent(new Event('pagehide'));
    vi.advanceTimersByTime(10_000);
    expect(sessionKeys(store)).toEqual([]);
    resume();
    vi.advanceTimersByTime(1500);
    expect(JSON.parse(store.get(ownKey())!).file.params['filter.cutoff']).toBe(51);
  });

  it('resuming with nothing pending writes nothing', () => {
    const { autosave, capture } = build();
    autosave.suspend()();
    vi.advanceTimersByTime(10_000);
    expect(capture).not.toHaveBeenCalled();
  });

  it('payload() is what a write stores, without a write (REQ-the-payload-can-be-had-without-a-write)', () => {
    const { bus, autosave } = build();
    bus.set('filter.cutoff', 50);
    const payload = autosave.payload();
    expect(sessionKeys(store)).toEqual([]);
    autosave.flush();
    expect(store.get(ownKey())).toBe(payload);
  });

  it('load() round-trips a valid autosave', () => {
    const { bus } = build();
    bus.set('transport.bpm', 133);
    vi.advanceTimersByTime(1500);
    const file = SessionAutosave.load(validateSongFile);
    expect(file).not.toBeNull();
    expect(file!.name).toBe('Session');
    expect(file!.params['transport.bpm']).toBe(133);
  });

  it('load() clears the key on corrupt JSON', () => {
    store.set(SESSION_KEY, '{not json');
    expect(SessionAutosave.load(validateSongFile)).toBeNull();
    expect(store.has(SESSION_KEY)).toBe(false);
  });

  it('load() clears the key on a payload that is not a song', () => {
    store.set(SESSION_KEY, JSON.stringify({ v: 1, savedAt: 0, file: { format: 'nope' } }));
    expect(SessionAutosave.load(validateSongFile)).toBeNull();
    expect(store.has(SESSION_KEY)).toBe(false);
  });

  // REQ-the-validator-loads-only-with-a-stored-session: boot asks hasStored() before it fetches the
  // validator, so it must answer without parsing and without touching what is stored.
  it('hasStored() is false on a fresh boot and true for any stored session, read or not', () => {
    expect(SessionAutosave.hasStored()).toBe(false);
    store.set(SESSION_KEY, '{not json');
    expect(SessionAutosave.hasStored()).toBe(true);
    expect(store.get(SESSION_KEY)).toBe('{not json');
  });

  it('load() returns null when no autosave exists (fresh boot)', () => {
    expect(SessionAutosave.load(validateSongFile)).toBeNull();
  });

  it('a throwing setItem is swallowed (quota / private mode)', () => {
    const { bus } = build();
    vi.stubGlobal('localStorage', {
      ...localStorage,
      setItem: () => { throw new Error('quota'); },
      getItem: () => null,
      removeItem: () => {},
    } as unknown as Storage);
    bus.set('filter.cutoff', 55);
    expect(() => vi.advanceTimersByTime(1500)).not.toThrow();
  });

  it('the autosave key lives outside the song-slot namespace', () => {
    const { bus } = build();
    bus.set('filter.cutoff', 60);
    vi.advanceTimersByTime(1500);
    expect(SESSION_KEY.startsWith('websynth.song.')).toBe(false);
    expect(Song.list()).not.toContain(SESSION_KEY);
  });

  // v9, REQ-autosave-triggers-on-any-change (regression) — each of these changed
  // the session without arming the debounce, so a tab closed straight after lost it.
  type Harness = ReturnType<typeof build>;
  /** Run `setup`, let its own write land, then forget it — only `edit` is under test. */
  const settled = (h: Harness, setup: () => void): void => {
    setup();
    vi.advanceTimersByTime(200);
    h.capture.mockClear();
  };
  for (const [what, edit] of [
    ['a user scale name', (h) => h.patterns.setScaleName(0, 'Hirajoshi')],
    ['a motion extra track param', (h) => h.patterns.setMotionTrackParam(0, 'filter.cutoff')],
    ['a motion extra track step', (h) => h.patterns.setMotionTrackStep(0, 3, { on: true })],
    ['a bank added', (h) => { h.patterns.addBank('seq'); }],
    ['a copy into a bank not being edited', (h) => {
      settled(h, () => { h.patterns.addBank('seq'); h.patterns.setSeqStep(0, 0, { on: true, note: 60 }); });
      h.patterns.copySeqBank(0, 1); // edit bank is 0: only the mutation record fires
    }],
    ['a slot transpose', (h) => {
      settled(h, () => h.arr.setSeqChain([0, 0], true));
      h.arr.setSeqChain([0, 0], true, [0, 5], [0, 1]); // same steps, new transpose
    }],
  ] as Array<[string, (h: Harness) => void]>) {
    it(`arms the debounce for ${what}`, () => {
      const h = build(100);
      edit(h);
      vi.advanceTimersByTime(200);
      expect(h.capture).toHaveBeenCalledTimes(1);
    });
  }

  // unsaved-changes.md REQ-the-baseline-survives-a-reload.
  describe('the baseline fingerprint rides in the payload', () => {
    const writeWithBase = (base: string | null): void => {
      const bus = new ParamBus();
      registerDefaults(bus);
      const patterns = new PatternStore();
      const arr = new Arrangement(patterns, new TestClock());
      const autosave = new SessionAutosave(
        () => Song.capture(bus, patterns, arr, 'Session'), { debounceMs: 10, base: () => base });
      autosave.touch();
      vi.advanceTimersByTime(10);
    };

    it('is written after savedAt and read back by loadSession', () => {
      writeWithBase('abc123');
      const raw = store.get(ownKey())!;
      expect(raw.indexOf('"savedAt"')).toBeLessThan(raw.indexOf('"base"'));
      expect(SessionAutosave.loadSession(validateSongFile)!.base).toBe('abc123');
      expect(SessionAutosave.stats()!.savedAt).not.toBeNull(); // the prefix scan still finds it
    });

    it('a payload without it restores with no baseline', () => {
      writeWithBase('abc123');
      const payload = JSON.parse(store.get(ownKey())!);
      delete payload.base;
      store.set(ownKey(), JSON.stringify(payload));
      const restored = SessionAutosave.loadSession(validateSongFile)!;
      expect(restored.file).toBeTruthy();
      expect(restored.base).toBeNull();
    });

    it('a stored value that is no fingerprint is not trusted', () => {
      for (const junk of [42, 'x'.repeat(17), 'NOT-A-HASH', { a: 1 }]) {
        writeWithBase('abc123');
        const payload = JSON.parse(store.get(ownKey())!);
        payload.base = junk;
        store.set(ownKey(), JSON.stringify(payload));
        expect(SessionAutosave.loadSession(validateSongFile)!.base).toBeNull();
      }
    });
  });

  // debug-panel.md — the readout behind the Debug panel's Session row.
  describe('stats()', () => {
    it('is null with nothing stored, and reports size + age once written', () => {
      expect(SessionAutosave.stats()).toBeNull();

      const { bus } = build();
      bus.set('filter.cutoff', 60);
      vi.advanceTimersByTime(1500);

      const s = SessionAutosave.stats()!;
      expect(s.bytes).toBe(store.get(ownKey())!.length);
      expect(s.savedAt).toBeTypeOf('number');
    });

    it('still reports the size of a corrupt payload (edge)', () => {
      store.set(SESSION_KEY, 'not json');
      expect(SessionAutosave.stats()).toEqual({ bytes: 8, savedAt: null });
    });

    // REQ-stats-never-parses-the-payload — stats() is on the Debug panel's poll and the payload is the
    // whole session, so the age is scanned out of a prefix, never parsed.
    it('reads the age without parsing the payload', () => {
      const { bus } = build();
      bus.set('filter.cutoff', 60);
      vi.advanceTimersByTime(1500);
      const writtenAt = Date.now();

      const parse = vi.spyOn(JSON, 'parse');
      try {
        const s = SessionAutosave.stats()!;
        expect(s.savedAt).toBe(writtenAt);
        expect(parse).not.toHaveBeenCalled();
      } finally {
        parse.mockRestore();
      }
    });

    it('reports no age when savedAt is out of the scanned prefix (edge)', () => {
      // The prefix bound is what stops the scan reaching into `file` — a
      // payload shaped the other way round must lose the age, not report a
      // number lifted from the song.
      const odd = JSON.stringify({ v: 1, file: { pad: 'x'.repeat(200) }, savedAt: 123 });
      store.set(SESSION_KEY, odd);
      expect(SessionAutosave.stats()).toEqual({ bytes: odd.length, savedAt: null });
    });
  });
});

/**
 * REQ-each-tab-autosaves-to-its-own-key (v8), regression. Two tabs used to share one key, so whichever was
 * switched away from flushed its own — often older — session over the other's.
 * Because song-mode makes motion authoritative on apply, a stale session does not
 * merely fail to restore motion, it BLANKS it: params and patterns look fine and
 * the automation is quietly gone. That is what this prevents.
 */
describe('SessionAutosave per-tab isolation (v8, REQ-each-tab-autosaves-to-its-own-key)', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installLocalStorageMock();
    installSessionStorageMock();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Run `fn` as if in another tab: a different sessionStorage identity. */
  function asOtherTab<T>(fn: () => T): T {
    const mine = sessionStorage.getItem(TAB_ID_KEY);
    sessionStorage.setItem(TAB_ID_KEY, 'othertab');
    try {
      return fn();
    } finally {
      if (mine === null) sessionStorage.removeItem(TAB_ID_KEY);
      else sessionStorage.setItem(TAB_ID_KEY, mine);
    }
  }

  it('a second tab writing never touches the first tab\'s session', () => {
    const first = build();
    first.bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);
    const firstKey = ownKey();
    const firstPayload = store.get(firstKey)!;

    asOtherTab(() => {
      const second = build();
      second.bus.set('filter.cutoff', 99);
      vi.advanceTimersByTime(1500);
    });

    expect(store.get(firstKey)).toBe(firstPayload); // byte-identical, untouched
    expect(sessionKeys(store)).toHaveLength(2);
  });

  it('restores this tab\'s own session in preference to a newer foreign one', () => {
    const { bus } = build();
    bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);

    asOtherTab(() => {
      const other = build();
      other.bus.set('filter.cutoff', 99);
      vi.advanceTimersByTime(1500); // newer, but not ours
    });

    expect(SessionAutosave.load(validateSongFile)!.params['filter.cutoff']).toBe(42);
  });

  // REQ-a-copied-tab-takes-its-own-id (regression #251)
  describe('a duplicated tab', () => {
    /** The locks other pages hold; a request here takes one for good, as a tab does. */
    function installLocks(held: Set<string>): void {
      vi.stubGlobal('navigator', {
        locks: {
          request: async (name: string, _o: unknown, cb: (lock: object | null) => unknown) => {
            if (held.has(name)) return cb(null);
            held.add(name);
            return cb({ name });
          },
        },
      });
    }
    const saveWith = (cutoff: number): void => {
      const { bus } = build();
      bus.set('filter.cutoff', cutoff);
      vi.advanceTimersByTime(1500);
    };
    const claim = async (): Promise<void> => {
      const done = SessionAutosave.claimTab();
      await vi.advanceTimersByTimeAsync(1000);
      await done;
    };

    it('takes an id of its own and starts from the original, not from a newer tab', async () => {
      const held = new Set<string>();
      installLocks(held);
      saveWith(42);
      const original = ownKey();
      const payload = store.get(original);
      held.add(original); // the original is open, and this tab has its sessionStorage
      asOtherTab(() => saveWith(99)); // newer, and nothing to do with either

      await claim();
      expect(ownKey()).not.toBe(original);
      expect(held.has(ownKey())).toBe(true); // a copy of the copy is told apart too
      const restored = SessionAutosave.loadSession(validateSongFile)!;
      expect(restored.key).toBe(original);
      expect(restored.file.params['filter.cutoff']).toBe(42);
      saveWith(77);
      expect(store.get(original)).toBe(payload);
    });

    it('a reload keeps its id though the page it replaces still held it for a moment', async () => {
      const held = new Set<string>();
      installLocks(held);
      saveWith(42);
      const mine = ownKey();
      held.add(mine);
      const done = SessionAutosave.claimTab();
      await vi.advanceTimersByTimeAsync(150);
      held.delete(mine);
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(ownKey()).toBe(mine);
      expect(held.has(mine)).toBe(true);
    });

    it('without Web Locks the tab keeps the id it has', async () => {
      vi.stubGlobal('navigator', {});
      saveWith(42);
      const mine = ownKey();
      await claim();
      expect(ownKey()).toBe(mine);
      expect(SessionAutosave.load(validateSongFile)!.params['filter.cutoff']).toBe(42);
    });
  });

  it('falls back to the most recent session when this tab has none', () => {
    asOtherTab(() => {
      const other = build();
      other.bus.set('filter.cutoff', 77);
      vi.advanceTimersByTime(1500);
    });
    // A brand-new tab: no session of its own, so the closed tab's is restored.
    expect(SessionAutosave.load(validateSongFile)!.params['filter.cutoff']).toBe(77);
  });

  it('keeps at most MAX_SESSIONS, never dropping its own', () => {
    for (let i = 0; i < 5; i++) {
      store.set(`websynth.session.old${i}`, JSON.stringify({ v: 1, savedAt: i + 1, file: {} }));
    }
    const { bus } = build();
    bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);

    expect(sessionKeys(store)).toHaveLength(3);
    expect(store.has(ownKey())).toBe(true); // ours survives the prune
  });

  it('restores a pre-v8 session from the legacy key, and never writes it again', () => {
    const legacy = build();
    legacy.bus.set('filter.cutoff', 55);
    vi.advanceTimersByTime(1500);
    // Re-shape the store as a pre-v8 install: one session, under the old key.
    store.set(SESSION_KEY, store.get(ownKey())!);
    store.delete(ownKey());

    expect(SessionAutosave.load(validateSongFile)!.params['filter.cutoff']).toBe(55);

    const next = build();
    next.bus.set('filter.cutoff', 60);
    vi.advanceTimersByTime(1500);
    expect(JSON.parse(store.get(SESSION_KEY)!).file.params['filter.cutoff']).toBe(55);
    expect(JSON.parse(store.get(ownKey())!).file.params['filter.cutoff']).toBe(60);
  });

  it('clear() removes every stored session, legacy key included', () => {
    const { bus } = build();
    bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);
    store.set(SESSION_KEY, JSON.stringify({ v: 1, savedAt: 1, file: {} }));

    SessionAutosave.clear();
    expect(sessionKeys(store)).toEqual([]);
  });

  // sample-persistence.md REQ-clips-go-with-their-session: every removal is
  // announced, so the session's sampler clips can go with it.
  it('announces every session key it removes — the prune included', () => {
    for (let i = 0; i < 5; i++) {
      store.set(`websynth.session.old${i}`, JSON.stringify({ v: 1, savedAt: i + 1, file: {} }));
    }
    const removed: string[] = [];
    const off = SessionAutosave.onRemoved((key) => removed.push(key));
    try {
      const { bus } = build();
      bus.set('filter.cutoff', 42);
      vi.advanceTimersByTime(1500);
    } finally {
      off();
    }
    // Three kept (ours + the two newest); the three oldest went, and were announced.
    expect(removed.sort()).toEqual(['websynth.session.old0', 'websynth.session.old1', 'websynth.session.old2']);
  });

  it('announces an invalid session it drops while picking one to restore', () => {
    store.set('websynth.session.broken', '{not json');
    const removed: string[] = [];
    const off = SessionAutosave.onRemoved((key) => removed.push(key));
    try {
      expect(SessionAutosave.loadSession(validateSongFile)).toBeNull();
    } finally {
      off();
    }
    expect(removed).toEqual(['websynth.session.broken']);
  });

  // sample-persistence.md REQ-a-session-is-written-before-its-clips
  it('onWritten says whether this tab\'s key was new — again after a prune removed it', () => {
    const { bus, autosave } = build();
    const seen: boolean[] = [];
    autosave.onWritten((fresh) => seen.push(fresh));
    bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);
    bus.set('filter.cutoff', 43);
    vi.advanceTimersByTime(1500);
    store.delete(ownKey()); // pruned by another tab
    bus.set('filter.cutoff', 44);
    vi.advanceTimersByTime(1500);
    expect(seen).toEqual([true, false, true]);
  });

  it('loadSession names the key it restored; ownKey and liveKeys name the stored ones', () => {
    asOtherTab(() => {
      const other = build();
      other.bus.set('filter.cutoff', 77);
      vi.advanceTimersByTime(1500);
    });
    const foreign = SessionAutosave.loadSession(validateSongFile)!;
    expect(foreign.key).toBe('websynth.session.othertab');
    expect(foreign.file.params['filter.cutoff']).toBe(77);
    expect(SessionAutosave.liveKeys()).toEqual(['websynth.session.othertab']);

    const { bus } = build();
    bus.set('filter.cutoff', 42);
    vi.advanceTimersByTime(1500);
    expect(SessionAutosave.ownKey()).toBe(ownKey());
    expect(SessionAutosave.loadSession(validateSongFile)!.key).toBe(ownKey());
    expect(SessionAutosave.liveKeys().sort()).toEqual([ownKey(), 'websynth.session.othertab'].sort());
  });
});

// Type-level check that the injected capture matches Song.capture's output.
const _typecheck: (f: () => SongFile) => SessionAutosave = (f) => new SessionAutosave(f);
void _typecheck;
