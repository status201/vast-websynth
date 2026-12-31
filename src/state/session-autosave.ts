import type { SongFile } from './song';
import type { ParamBus } from './params';
import type { PatternStore } from './patterns';
import type { Arrangement } from '../audio/transport/arrangement';
import type { XyPadStore } from './xy-pad';
import type { SongValidation } from './song-validate';
import { compactSongForExport } from './serialize';
import { storedEntries } from './slot-store';
import { Debounce } from '../utils/debounce';

/**
 * Continuous working-session autosave — the "tab close loses nothing" half of
 * the safety net (`specs/features/session-autosave.md`; the load-undo toast in
 * the Song panel is the other half). Debounces a full `Song.capture` of the
 * session into one localStorage key per tab (`websynth.session.<tab>`), outside the `websynth.song.*`
 * slot namespace so it never appears in `Song.list()`. Boot restores it
 * silently (boot/session-restore.ts) before the UI mounts.
 *
 * The capture callback is injected so this module depends only on the pure
 * serialize helpers, never on `song.ts` itself. The validator is injected too:
 * it is a lazy chunk, fetched only when a session is stored
 * (REQ-the-validator-loads-only-with-a-stored-session).
 */

/** `validateSongFile` — passed in, so this module never pulls it into the entry chunk. */
export type SongValidator = (value: unknown) => SongValidation;

/**
 * The pre-v8 single key. Still READ as a restore candidate so an existing
 * session survives the upgrade; never written again (REQ-each-tab-autosaves-to-its-own-key).
 */
export const SESSION_KEY = 'websynth.session';

/** Per-tab session keys: `websynth.session.<tabId>` (REQ-each-tab-autosaves-to-its-own-key). */
const SESSION_PREFIX = 'websynth.session.';

/** Any session key: the pre-v8 single one, or a tab's. */
export const isSessionKey = (key: string): boolean => key === SESSION_KEY || key.startsWith(SESSION_PREFIX);

/** Where a tab remembers its own id. A duplicated tab starts with a copy of it: see `claimTab`. */
const TAB_ID_KEY = 'websynth.session.tab';

/** How often, and how far apart, a taken id is asked for again before this tab
 *  counts as a copy: a reload can outrun the page it replaces. */
const TAB_CLAIM_TRIES = 5;
const TAB_CLAIM_RETRY_MS = 100;

/**
 * How many sessions to keep. Two tabs is the case this exists for; three leaves
 * room without letting closed tabs accumulate. A session is ~50-100 kB (no audio
 * - clips live in IndexedDB), so the cap costs a fraction of the quota.
 */
const MAX_SESSIONS = 3;

const DEFAULT_DEBOUNCE_MS = 1500;

interface SessionPayload {
  v: 1;
  savedAt: number;
  /** The baseline fingerprint (unsaved-changes.md REQ-the-baseline-survives-a-reload); absent in older payloads. */
  base?: string | null;
  file: unknown;
}

/**
 * A stored `base` is read back only if it looks like one `songFingerprint` writes:
 * the payload is storage, so it is bounded like any other input
 * (untrusted-input.md). Anything else is "not known", which reads as unsaved.
 */
const BASE_RE = /^[0-9a-z]{1,16}$/;
const readBase = (v: unknown): string | null => (typeof v === 'string' && BASE_RE.test(v) ? v : null);

/**
 * This tab's id, minted once and kept in `sessionStorage` - which is scoped to
 * the tab and survives its reload, exactly the lifetime a session wants.
 *
 * With storage unavailable every tab answers `'0'`, which collapses back to one
 * shared key: the old last-writer-wins behaviour, degraded rather than broken
 * (REQ-autosave-storage-failures-are-silent's posture).
 */
function tabId(): string {
  try {
    return sessionStorage.getItem(TAB_ID_KEY) || mintTabId();
  } catch {
    return '0';
  }
}

/** Throws when `sessionStorage` does. */
function mintTabId(): string {
  const id = Math.random().toString(36).slice(2, 10) || '0';
  sessionStorage.setItem(TAB_ID_KEY, id);
  return id;
}

/** The session of the tab this one was duplicated from, if it was. */
let copiedFrom: string | null = null;

/** Take `id`'s lock until this page goes; false when another page has it. */
function holdTabId(id: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    navigator.locks.request(SESSION_PREFIX + id, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<never>(() => {}) : undefined;
    }).catch(reject);
  });
}

/** Every stored session key, newest first. Includes the legacy single key. */
function storedSessions(): { key: string; savedAt: number }[] {
  const out: { key: string; savedAt: number }[] = [];
  try {
    for (const [key, value] of storedEntries(SESSION_KEY)) {
      if (!isSessionKey(key) || key === TAB_ID_KEY) continue;
      if (value) out.push({ key, savedAt: readSavedAt(value) ?? 0 });
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Told about every session key this module removes — the prune, the quota retry,
 * an invalid payload, a clear — so what belongs to a session can go with it
 * (sample-persistence.md REQ-clips-go-with-their-session). Module-level because
 * the static `load()`/`clear()` remove keys too, with no instance in sight.
 */
const removedListeners = new Set<(key: string) => void>();

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // storage unavailable - nothing to remove
  }
  for (const fn of removedListeners) {
    try { fn(key); } catch { /* a listener's failure is its own */ }
  }
}

export class SessionAutosave {
  private readonly debounce: Debounce;
  /** This tab's own key - the only one this instance ever writes (REQ-each-tab-autosaves-to-its-own-key). */
  private readonly key = SessionAutosave.ownKey();
  /** Told after each write of this tab's key (sample-persistence.md REQ-a-session-is-written-before-its-clips). */
  private readonly writtenListeners = new Set<(fresh: boolean) => void>();

  /** The baseline fingerprint written beside the session (unsaved-changes.md). */
  private readonly base: () => string | null;

  constructor(
    private readonly capture: () => SongFile,
    opts?: { debounceMs?: number; base?: () => string | null },
  ) {
    this.debounce = new Debounce(() => this.write(), opts?.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.base = opts?.base ?? (() => null);
  }

  /**
   * Wire every session-mutating source. Call once at boot, AFTER the silent
   * restore has applied (so the restore itself doesn't schedule a rewrite).
   * Listeners only arm the debounce — capture runs solely in the debounced
   * callback, so a mid-`Song.apply` state can never be captured: the bank
   * listeners `restore()` fires re-arm the timer, and by the time it elapses
   * the apply has long completed and IS the new session.
   */
  attach(deps: { bus: ParamBus; patterns: PatternStore; arr: Arrangement; xy: XyPadStore }): void {
    const touch = (): void => this.touch();
    deps.bus.onChange(touch);
    deps.patterns.onSeqChange(touch);
    deps.patterns.onDrumChange(touch);
    deps.patterns.onSamplerChange(touch);
    deps.patterns.onMotionChange(touch);
    deps.patterns.onSeqBankChange(touch);
    deps.patterns.onDrumBankChange(touch);
    deps.patterns.onSamplerBankChange(touch);
    deps.patterns.onMotionBankChange(touch);
    deps.patterns.onEditBankChange(touch);
    deps.patterns.onSampleMetaChange(touch);
    deps.patterns.onScaleNameChange(touch);
    // These three change the session without firing any listener above — a
    // motion extra track, a new (empty) bank, a copy into a bank not being
    // edited (session-autosave REQ-autosave-triggers-on-any-change).
    deps.patterns.onMotionTrackChange(touch);
    deps.patterns.onBankCountChange(touch);
    deps.patterns.onMutate(touch);
    deps.xy.onChange(touch);

    // Arrangement.onChange also fires every bar boundary while the transport
    // runs (recompute + notify per tick) — gate on a structural fingerprint so
    // playback alone never writes storage.
    let lastArr = arrangementFingerprint(deps.arr);
    deps.arr.onChange(() => {
      const fp = arrangementFingerprint(deps.arr);
      if (fp === lastArr) return;
      lastArr = fp;
      this.touch();
    });

    // A pending save must survive the tab going away. pagehide (not the
    // unreliable-on-mobile beforeunload) plus hidden-visibility for the
    // switched-away-and-killed case.
    window.addEventListener('pagehide', () => this.flush());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.flush();
    });
  }

  /** Arm (or re-arm) the debounced write. */
  touch(): void {
    this.debounce.arm();
  }

  /** Write immediately if (and only if) a save is pending. */
  flush(): void {
    if (this.debounce.cancel()) this.write();
  }

  /**
   * Stop every write, the unload flush included, until the returned function is
   * called (REQ-a-suspended-autosave-writes-nothing): the store is about to be
   * replaced or wiped, and the reload that follows would flush the old song into it.
   */
  suspend(): () => void {
    return this.debounce.suspend();
  }

  /** What a write would store now (REQ-the-payload-can-be-had-without-a-write). Throws if the capture does. */
  payload(): string {
    const payload: SessionPayload = {
      v: 1,
      savedAt: Date.now(), // stays ahead of `file` (REQ-stats-never-parses-the-payload)
      base: this.base(),
      file: compactSongForExport(this.capture()),
    };
    return JSON.stringify(payload);
  }

  private write(): void {
    let json: string;
    try {
      json = this.payload();
    } catch {
      return; // capture/serialize failed - nothing to store
    }
    // Was the key absent before this write? Then whatever belongs to this
    // session (its sampler clips) is not stored under it yet.
    let fresh = true;
    try {
      fresh = localStorage.getItem(this.key) === null;
    } catch {
      // unreadable: the setItem below fails too, and nothing is announced
    }
    try {
      localStorage.setItem(this.key, json);
    } catch {
      // Out of room. Keeping other tabs' sessions must never cost us our OWN
      // (REQ-each-tab-autosaves-to-its-own-key): drop them and try once more before standing down per REQ-autosave-storage-failures-are-silent.
      for (const { key } of storedSessions()) if (key !== this.key) removeKey(key);
      try {
        localStorage.setItem(this.key, json);
      } catch {
        return; // quota / private mode / storage disabled: stand down silently
      }
    }
    this.prune();
    for (const fn of this.writtenListeners) {
      try { fn(fresh); } catch { /* a listener's failure is its own */ }
    }
  }

  /** Told after each write of this tab's key; `fresh` = the key was absent before it. */
  onWritten(fn: (fresh: boolean) => void): () => void {
    this.writtenListeners.add(fn);
    return () => { this.writtenListeners.delete(fn); };
  }

  /** Told whenever any session key is removed (sample-persistence.md REQ-clips-go-with-their-session). */
  static onRemoved(fn: (key: string) => void): () => void {
    removedListeners.add(fn);
    return () => { removedListeners.delete(fn); };
  }

  /**
   * Make this tab's id its own (REQ-a-copied-tab-takes-its-own-id). Once, at boot,
   * before anything reads `ownKey` or loads a session. Never rejects: without Web
   * Locks or storage the id stays as it is.
   */
  static async claimTab(): Promise<void> {
    copiedFrom = null;
    const id = tabId();
    try {
      for (let i = 1; ; i++) {
        if (await holdTabId(id)) return;
        if (i === TAB_CLAIM_TRIES) break;
        await new Promise((r) => setTimeout(r, TAB_CLAIM_RETRY_MS));
      }
      const own = mintTabId();
      copiedFrom = SESSION_PREFIX + id;
      await holdTabId(own); // so a copy of this copy is told apart too
    } catch {
      // no locks or no storage: this tab keeps the id it has
    }
  }

  /** This tab's session key. */
  static ownKey(): string {
    return SESSION_PREFIX + tabId();
  }

  /** Every stored session key, newest first (the legacy single key included). */
  static liveKeys(): string[] {
    return storedSessions().map((e) => e.key);
  }

  /** Keep at most MAX_SESSIONS, newest first, never dropping our own. */
  private prune(): void {
    const all = storedSessions();
    if (all.length <= MAX_SESSIONS) return;
    for (const { key } of all.slice(MAX_SESSIONS)) {
      if (key !== this.key) removeKey(key);
    }
  }

  /**
   * Whether any session key is stored at all — pure localStorage, no parse. Boot
   * fetches the validator only when this is true
   * (REQ-the-validator-loads-only-with-a-stored-session).
   */
  static hasStored(): boolean {
    return storedSessions().length > 0;
  }

  /**
   * The autosaved session, validated — or null (fresh boot). A corrupt or
   * invalid payload clears the key so it can't wedge every future boot.
   */
  static load(validate: SongValidator): SongFile | null {
    return SessionAutosave.loadSession(validate)?.file ?? null;
  }

  /**
   * `load()`, plus which key won — the session the restored song belongs to,
   * so what else belongs to it (its sampler clips) can follow
   * (sample-persistence.md REQ-clips-belong-to-a-session).
   */
  static loadSession(validate: SongValidator): { key: string; file: SongFile; base: string | null } | null {
    // This tab's own session first, so a reload lands exactly where it was; then
    // the one it was duplicated from; then the most recent of anyone else's, which is what keeps "tab close loses
    // nothing" true once the tab that did the work is gone (REQ-each-tab-autosaves-to-its-own-key).
    const own = SESSION_PREFIX + tabId();
    const first = copiedFrom === null ? [own] : [own, copiedFrom];
    const rest = storedSessions().map((e) => e.key).filter((k) => !first.includes(k));
    for (const key of [...first, ...rest]) {
      const session = readSession(key, validate);
      if (session) return { key, ...session };
    }
    return null;
  }

  /** Every stored session, this tab's included - a reset clears the lot. */
  static clear(): void {
    for (const { key } of storedSessions()) removeKey(key);
    removeKey(SESSION_KEY);
  }

  /**
   * Size + age of the stored session, or null when there is none. Read by the
   * Debug panel (debug-panel.md), which also offers to clear it: an autosave
   * the app chokes on is otherwise only escapable via a full factory reset.
   *
   * Deliberately **parse-free** (REQ-stats-never-parses-the-payload): this is on a poll, and the payload is
   * the whole session — megabytes once samples are in play — so parsing it to
   * recover one number is out of all proportion to the answer.
   */
  static stats(): { bytes: number; savedAt: number | null } | null {
    // The one `load()` would pick, so the panel describes the session in play.
    const own = SESSION_PREFIX + tabId();
    let raw: string | null;
    try {
      raw = localStorage.getItem(own) ?? localStorage.getItem(storedSessions()[0]?.key ?? own);
    } catch {
      return null;
    }
    if (!raw) return null;
    // A payload we can't scan still reports its size — the half that helps.
    return { bytes: raw.length, savedAt: readSavedAt(raw) };
  }
}

/**
 * How far into the payload to look for `savedAt`. `write()` emits
 * `{"v":1,"savedAt":<13 digits>,"base":…,"file":…}` — `savedAt` within its first
 * 31 characters — and
 * `JSON.stringify` preserves that literal order, so a small window always
 * contains it. The bound is what makes the scan *correct* as well as cheap:
 * it cannot reach a `savedAt` occurring later inside `file`.
 */
const SAVED_AT_SCAN_CHARS = 96;
const SAVED_AT_RE = /"savedAt"\s*:\s*(\d+)/;

/**
 * One stored session, validated - or null. A corrupt or invalid payload removes
 * **that key only**, so one bad entry cannot take a healthy tab's session with it.
 */
function readSession(key: string, validate: SongValidator): { file: SongFile; base: string | null } | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw) as Partial<SessionPayload>;
    const res = validate(payload.file);
    if (res.ok) return { file: res.file, base: readBase(payload.base) };
  } catch {
    // fall through to remove
  }
  removeKey(key);
  return null;
}

/** `savedAt` from the raw payload, or null if it isn't where write() puts it. */
function readSavedAt(raw: string): number | null {
  const m = SAVED_AT_RE.exec(raw.slice(0, SAVED_AT_SCAN_CHARS));
  if (!m) return null;
  const at = Number(m[1]);
  return Number.isFinite(at) ? at : null;
}

/** Structural view of the four chain lanes — playback ticks don't change it. */
function arrangementFingerprint(arr: Arrangement): string {
  return [arr.seq, arr.drum, arr.sampler, arr.motion]
    .map((l) => `${l.enabled ? 1 : 0}:${l.steps.join(',')}:${l.transpose.join(',')}`)
    .join('|');
}
