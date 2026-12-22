// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { AudioLifecycle } from '../../src/audio/lifecycle';
import { makeParam, type MockAudioParam } from './mock-audio-context';
import { masterGain } from '../../src/state/master-level';

/**
 * `AudioLifecycle.resume()` (Engine delegates to it) — the click-free start (audio-lifecycle.md
 * REQ-a-start-is-click-free/REQ-the-fade-never-dips-live-audio,
 * audio-lifecycle.md REQ-the-ramp-is-scheduled-before-the-await),
 * the context re-arm policy (REQ-foreground-return-rearms-the-context/REQ-statechange-must-not-fight-a-deliberate-suspend/REQ-an-unasked-suspension-is-recovered/REQ-a-bfcache-restore-counts-as-returning) and the recovery policy
 * (REQ-a-resume-that-does-not-take-is-retried/REQ-a-stuck-context-is-visible/REQ-the-glitch-fade-out-is-always-undone).
 *
 * A real `AudioLifecycle` is built by Engine around a live AudioContext, none
 * of which these methods need: they read `ctx` / `master` / `bus` /
 * `iosSession` / `media` and a handful of own fields. So — exactly as
 * `engine-seek.test.ts` does for the seek guard — they are invoked against a
 * structural stub built on `AudioLifecycle.prototype`, which pins the **production**
 * code rather than a re-implementation of it. Building it with `Object.create`
 * rather than by listing methods means the whole call graph is the real one:
 * `resume()` really does reach `runResume` → `armGestureResume` → `notifyBlocked`.
 */
interface CtxStub {
  state: string;
  currentTime: number;
  resume: ReturnType<typeof vi.fn>;
  suspend: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
}

/** Every stub built by a case, so its armed window listeners can be released. */
const built: AudioLifecycle[] = [];

afterEach(() => {
  for (const e of built) (e as unknown as { disarmGesture: (() => void) | null }).disarmGesture?.();
  built.length = 0;
  vi.useRealTimers();
});

function engineLike(
  over: {
    state?: string; volume?: number; expression?: number; ios?: boolean; playing?: boolean; everRan?: boolean;
  } = {},
) {
  // The production seed is 0 (REQ-nothing-is-audible-before-the-first-start) — the master is silent until a fade.
  const gain: MockAudioParam = makeParam(0);
  const ctx: CtxStub = {
    state: over.state ?? 'suspended',
    currentTime: 12.5, // frozen while suspended — the fade must be scheduled here
    resume: vi.fn(() => Promise.resolve()),
    suspend: vi.fn(() => Promise.resolve()),
    addEventListener: vi.fn(),
  };
  const iosSession = { active: over.ios ?? false, unlock: vi.fn() };
  const media = { unlock: vi.fn(), rearm: vi.fn() };
  // Field initialisers live in the constructor, which is exactly what this
  // sidesteps — so every own field the methods read is seeded here by hand.
  const engine = Object.assign(Object.create(AudioLifecycle.prototype) as object, {
    ctx,
    master: { gain },
    // Per id: the master level is volume² × expression² (midi-input.md
    // REQ-cc11-is-expression), and expression's default 1 keeps it volume².
    bus: { get: vi.fn((id: string) => (id === 'master.expression' ? over.expression ?? 1 : over.volume ?? 0.8)) },
    iosSession,
    media,
    clock: { playing: over.playing ?? false },
    deliberateSuspend: false,
    glitchMuted: false,
    fadeInFrom: -Infinity,
    glitchTimer: null,
    resumeAttempts: 0,
    blocked: false,
    // REQ-nothing-is-audible-before-the-first-start: an engine that has never run fades in even on a running context,
    // so every case asserting REQ-the-fade-never-dips-live-audio's "leave it alone" says so explicitly.
    everRan: over.everRan ?? false,
    autoplayAllowedFlag: false,
    disarmGesture: null,
    resuming: null,
    blockedListeners: new Set<(b: boolean) => void>(),
  }) as unknown as AudioLifecycle;
  built.push(engine);
  return {
    ctx,
    gain,
    engine,
    unlock: iosSession.unlock,
    mediaUnlock: media.unlock,
    resume: () => engine.resume(),
  };
}

/** Let the retry ladder (RESUME_VERIFY_MS + RESUME_RETRY_MS) run to its end. */
async function settle(p: Promise<void>): Promise<void> {
  await vi.runAllTimersAsync();
  await p;
}

describe('AudioLifecycle.resume fade-in (click-free start)', () => {
  it('ramps the master up from silence over the fade', async () => {
    const { ctx, gain, resume } = engineLike({ volume: 0.8 });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();

    expect(gain.cancelScheduledValues).toHaveBeenCalledWith(12.5);
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 12.5);
    // Target is the master-volume law (v²) with the output trim, matching the bus subscription.
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(masterGain(0.8, 1), 12.5 + 0.15);
    expect(ctx.resume).toHaveBeenCalled();
  });

  // midi-input.md REQ-cc11-is-expression — the fade lands where volume AND expression say.
  it('fades to volume² × expression², so a held-back pedal is not overridden at start', async () => {
    const { ctx, gain, resume } = engineLike({ volume: 0.8, expression: 0.5 });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(masterGain(0.8, 0.5), 12.5 + 0.15);
  });

  // REQ-a-start-is-click-free (regression): a linear ramp lands on its own value
  // whatever is scheduled inside it, so a change made during the fade was lost,
  // and one made while the first resume was pending never reached the gain.
  it('lands a volume change made during the fade as the fade ends', async () => {
    const { ctx, gain, engine, resume } = engineLike({ volume: 0.5 });
    let during = 0;
    ctx.resume.mockImplementation(() => {
      engine.retargetMaster();                 // the first resume is still pending
      during = gain.setTargetAtTime.mock.calls.length;
      ctx.state = 'running';
      return Promise.resolve();
    });
    await resume();
    expect(during).toBe(1);
    ctx.currentTime = 12.5 + 0.08;             // half way up
    engine.retargetMaster();
    expect(gain.setTargetAtTime).toHaveBeenLastCalledWith(masterGain(0.5, 1), 12.5 + 0.15, expect.any(Number));
    ctx.currentTime = 20;                      // and at once from then on
    engine.retargetMaster();
    expect(gain.setTargetAtTime).toHaveBeenLastCalledWith(masterGain(0.5, 1), 20, expect.any(Number));
  });

  it('schedules the ramp BEFORE the resume is awaited (REQ-the-ramp-is-scheduled-before-the-await)', async () => {
    const order: string[] = [];
    const { gain, ctx, resume } = engineLike();
    gain.setValueAtTime.mockImplementation(() => { order.push('fade'); });
    ctx.resume.mockImplementation(() => {
      order.push('resume');
      ctx.state = 'running';
      return Promise.resolve();
    });
    await resume();
    // currentTime is frozen while suspended, so a ramp laid down first is
    // guaranteed to cover the very first rendered blocks.
    expect(order).toEqual(['fade', 'resume']);
  });

  it('unlocks both platform sessions inside the gesture', async () => {
    const { ctx, unlock, mediaUnlock, resume } = engineLike();
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();
    expect(unlock).toHaveBeenCalled();      // iOS session category
    expect(mediaUnlock).toHaveBeenCalled(); // Android Media Session keep-alive
  });

  it('recovers the interrupted state too (iOS), not just suspended', async () => {
    const { ctx, gain, resume } = engineLike({ state: 'interrupted', ios: true });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();
    expect(ctx.resume).toHaveBeenCalled();
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 12.5);
  });

  it('leaves a RUNNING context alone — no dip, no second resume (REQ-the-fade-never-dips-live-audio)', async () => {
    // `everRan` is the point: REQ-the-fade-never-dips-live-audio is about a resume *during a session*. The
    // first one on a context created running is REQ-nothing-is-audible-before-the-first-start's job, below.
    const { ctx, gain, unlock, resume } = engineLike({ state: 'running', everRan: true });
    await resume();
    expect(gain.cancelScheduledValues).not.toHaveBeenCalled();
    expect(gain.setValueAtTime).not.toHaveBeenCalled();
    expect(gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(unlock).toHaveBeenCalled(); // the session calls still run
  });

  it('leaves a closed context alone', async () => {
    const { ctx, gain, resume } = engineLike({ state: 'closed' });
    await resume();
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(gain.setValueAtTime).not.toHaveBeenCalled();
  });

  it('does not reject when the browser refuses the resume', async () => {
    vi.useFakeTimers();
    const { ctx, resume } = engineLike();
    ctx.resume.mockRejectedValue(new Error('gesture required'));
    await expect(settle(resume())).resolves.toBeUndefined();
  });
});

/**
 * REQ-a-resume-that-does-not-take-is-retried/REQ-a-stuck-context-is-visible — a resume is verified, not trusted. Fake timers throughout:
 * both the 400 ms verification race and the 150 ms retry gap are real waits.
 */
describe('AudioLifecycle.resume recovery (REQ-a-resume-that-does-not-take-is-retried/REQ-a-stuck-context-is-visible)', () => {
  it('retries, then arms a gesture fallback when the resume keeps failing', async () => {
    vi.useFakeTimers();
    const { ctx, engine, resume } = engineLike();
    ctx.resume.mockRejectedValue(new Error('gesture required'));
    const seen: boolean[] = [];
    engine.onAudioBlocked((b) => seen.push(b));

    await settle(resume());

    expect(ctx.resume).toHaveBeenCalledTimes(3); // first attempt + RESUME_RETRIES
    expect(engine.audioRecovery).toEqual({ blocked: true, attempts: 1, gestureArmed: true });
    expect(seen).toEqual([true]);
  });

  it('gives up on a resume whose promise never settles, rather than hanging', async () => {
    vi.useFakeTimers();
    const { ctx, engine, resume } = engineLike();
    // Android's refusal is not always a rejection — sometimes it is silence.
    ctx.resume.mockReturnValue(new Promise(() => { /* never settles */ }));

    await settle(resume());

    expect(ctx.resume).toHaveBeenCalledTimes(3);
    expect(engine.audioRecovery.gestureArmed).toBe(true);
  });

  it('brings the audio back on the next tap anywhere, once (REQ-a-resume-that-does-not-take-is-retried)', async () => {
    vi.useFakeTimers();
    const { ctx, engine, resume } = engineLike();
    ctx.resume.mockRejectedValue(new Error('gesture required'));
    const seen: boolean[] = [];
    engine.onAudioBlocked((b) => seen.push(b));
    await settle(resume());
    expect(engine.audioRecovery.gestureArmed).toBe(true);

    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    window.dispatchEvent(new Event('pointerdown'));
    await vi.runAllTimersAsync();

    expect(engine.audioRecovery).toEqual({ blocked: false, attempts: 0, gestureArmed: false });
    expect(seen).toEqual([true, false]);

    // One-shot: the sibling listeners went with the one that fired, so a second
    // tap on an already-running context does nothing at all.
    const calls = ctx.resume.mock.calls.length;
    window.dispatchEvent(new Event('pointerdown'));
    await vi.runAllTimersAsync();
    expect(ctx.resume).toHaveBeenCalledTimes(calls);
  });

  it('does not stack a second armed listener while one is waiting', async () => {
    vi.useFakeTimers();
    const { ctx, engine, resume } = engineLike();
    ctx.resume.mockRejectedValue(new Error('gesture required'));
    const seen: boolean[] = [];
    engine.onAudioBlocked((b) => seen.push(b));
    await settle(resume());
    await settle(resume());
    // Two failed runs, but the user is only told once.
    expect(seen).toEqual([true]);
    expect(engine.audioRecovery.attempts).toBe(2);
  });

  it('serialises concurrent resumes into one run', async () => {
    vi.useFakeTimers();
    const { ctx, resume } = engineLike();
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    const a = resume();
    const b = resume();
    await vi.runAllTimersAsync();
    await Promise.all([a, b]);
    // A visibilitychange landing mid-retry must join the run in flight, not
    // start a competing one that re-ramps the master under it.
    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });
});

/** REQ-the-glitch-fade-out-is-always-undone — the watchdog's fade to zero is undone by whatever brings us back. */
describe('AudioLifecycle.resume glitch-mute restore (REQ-the-glitch-fade-out-is-always-undone)', () => {
  it('restores the master on a context that came back running by itself', async () => {
    const { gain, engine, resume } = engineLike({ state: 'running', volume: 0.8 });
    (engine as unknown as { glitchMuted: boolean }).glitchMuted = true;

    await resume();

    // Not a dip: the gain is at 0, so this ramps 0 → target exactly as a real
    // resume would. Without it the context is running and silent.
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 12.5);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(masterGain(0.8, 1), 12.5 + 0.15);
    expect((engine as unknown as { glitchMuted: boolean }).glitchMuted).toBe(false);
  });

  it('a volume change during the glitch fade-out leaves it alone (regression #262)', async () => {
    const { ctx, gain, engine, resume } = engineLike({ volume: 0.8 });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();
    ctx.currentTime = 20;
    (engine as unknown as { suspendForGlitch: () => void }).suspendForGlitch();
    gain.setTargetAtTime.mockClear();
    engine.retargetMaster();
    expect(gain.setTargetAtTime).not.toHaveBeenCalled();
    await resume();
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(masterGain(0.8, 1), 20 + 0.15);
  });

  it('a volume change while the resume from a glitch mute is pending is kept', async () => {
    const { ctx, gain, engine, resume } = engineLike({ volume: 0.8 });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();
    ctx.currentTime = 20;
    (engine as unknown as { suspendForGlitch: () => void }).suspendForGlitch();
    ctx.state = 'suspended';
    const back = resume();      // the ramp is scheduled; ctx.resume() has not settled
    gain.setTargetAtTime.mockClear();
    engine.retargetMaster();
    expect(gain.setTargetAtTime).toHaveBeenCalledWith(masterGain(0.8, 1), 20 + 0.15, expect.any(Number));
    await back;
  });

  it('anchors the glitch fade at the level the schedule has reached, never at .value (ADR-027, regression)', async () => {
    const { ctx, gain, engine, resume } = engineLike({ volume: 0.8 });
    ctx.resume.mockImplementation(() => { ctx.state = 'running'; return Promise.resolve(); });
    await resume();                     // fade-in 0 -> masterGain(0.8) starts at 12.5
    gain.setValueAtTime.mockClear();
    ctx.currentTime = 12.5 + 0.075;     // half way up the 150 ms fade
    (engine as unknown as { suspendForGlitch: () => void }).suspendForGlitch();
    const [v, at] = gain.setValueAtTime.mock.calls[0] as [number, number];
    expect(at).toBe(12.575);
    expect(v).toBeCloseTo(masterGain(0.8, 1) / 2, 6); // the mock's .value stays 0 — reading it would anchor at 0
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 12.575 + 0.06);
  });

  it('still leaves a running context with no outstanding mute completely alone', async () => {
    const { gain, resume } = engineLike({ state: 'running', everRan: true });
    await resume();
    expect(gain.setValueAtTime).not.toHaveBeenCalled();
  });
});

/**
 * The context the browser hands us (audio-lifecycle.md REQ-nothing-is-audible-before-the-first-start/REQ-the-gesture-is-required-only-when-required). An
 * autoplay-permitted browser creates the context already `running`, which used
 * to route the very first `resume()` down REQ-the-fade-never-dips-live-audio's "leave it alone" branch — so
 * the fade that exists to swallow the stream-start transient never ran on
 * exactly the machines that reported the click.
 */
describe('a context created already running (REQ-nothing-is-audible-before-the-first-start/REQ-the-gesture-is-required-only-when-required)', () => {
  it('fades in the FIRST time even though the context is running', async () => {
    const { gain, ctx, resume } = engineLike({ state: 'running', volume: 0.8 });
    await resume();

    // Not a dip: the master is seeded at 0, so this ramps 0 → target exactly as
    // a real resume would.
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 12.5);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(masterGain(0.8, 1), 12.5 + 0.15);
    expect(ctx.resume).not.toHaveBeenCalled(); // already running — nothing to resume
  });

  it('fades only once — the second resume of the session leaves it alone', async () => {
    const { gain, resume } = engineLike({ state: 'running' });
    await resume();
    gain.setValueAtTime.mockClear();
    await resume();
    expect(gain.setValueAtTime).not.toHaveBeenCalled();
  });

  it('does not touch a CLOSED context, however many times it has run', async () => {
    const { gain, resume } = engineLike({ state: 'closed' });
    await resume();
    expect(gain.setValueAtTime).not.toHaveBeenCalled();
  });

});

/**
 * The other half of REQ-nothing-is-audible-before-the-first-start lives in the constructor and in `subscribeParams`,
 * neither of which the structural stub above can reach — building either needs a
 * real AudioContext and the whole param table. So they are pinned at the source,
 * the same technique `no-unanchored-cancel.test.ts` uses for a rule no behavioural
 * test can see. Both lines are one edit away from silently undoing the fix: a
 * master seeded at anything but 0, or a `master.volume` write before the first
 * start, puts the app straight back to rendering at full gain behind the modal.
 */
describe('REQ-nothing-is-audible-before-the-first-start at the source', () => {
  // From `process.cwd()`, the convention every source-reading suite that ALSO
  // imports from `src/` uses (`param-wiring.test.ts`, `song-validate.test.ts`):
  // in such a file Vite rewrites `import.meta.url` to a non-file scheme, which is
  // why `no-unanchored-cancel.test.ts` can resolve from it and this cannot.
  const src = readFileSync(resolve(process.cwd(), 'src/audio/engine.ts'), 'utf8');

  it('seeds the master bus silent', () => {
    expect(src).toMatch(/this\.master\.gain\.value = 0;/);
    expect(src).not.toMatch(/this\.master\.gain\.value = (?!0;)/);
  });

  it('sends both master subscriptions through the lifecycle, which gates them', () => {
    for (const id of ['volume', 'expression']) {
      expect(src).toContain(`bus.subscribe('master.${id}', () => this.lifecycle.retargetMaster());`);
    }
  });

  it('writes nothing before the first fade is scheduled', () => {
    const { engine, gain } = engineLike();
    engine.retargetMaster();
    expect(gain.setTargetAtTime).not.toHaveBeenCalled();
  });
});

/**
 * REQ-post-gesture-work-is-deferred — the one-shot gesture arming, extracted from `armGestureResume` so the
 * auto-start path can defer Web MIDI and the Android keep-alive to the next real
 * touch instead of demanding a dedicated tap. Registered on the real jsdom
 * `window`, so each case disarms what it armed.
 */
describe('AudioLifecycle.onFirstGesture (REQ-post-gesture-work-is-deferred)', () => {
  it('runs once on the next gesture and removes every listener', () => {
    const { engine } = engineLike();
    const fn = vi.fn();
    engine.onFirstGesture(fn);

    window.dispatchEvent(new Event('pointerdown'));
    expect(fn).toHaveBeenCalledTimes(1);

    // A second gesture — of a different type, so `once` alone would not cover it
    // — must find nothing armed.
    window.dispatchEvent(new Event('keydown'));
    window.dispatchEvent(new Event('pointerdown'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('can be disarmed before any gesture arrives', () => {
    const { engine } = engineLike();
    const fn = vi.fn();
    engine.onFirstGesture(fn)();
    window.dispatchEvent(new Event('pointerdown'));
    expect(fn).not.toHaveBeenCalled();
  });

  it('disarming twice is harmless', () => {
    const { engine } = engineLike();
    const disarm = engine.onFirstGesture(vi.fn());
    disarm();
    expect(() => disarm()).not.toThrow();
  });
});

/**
 * The re-arm listeners (audio-lifecycle.md REQ-foreground-return-rearms-the-context/REQ-statechange-must-not-fight-a-deliberate-suspend/REQ-an-unasked-suspension-is-recovered/REQ-a-bfcache-restore-counts-as-returning).
 * Registered on the real jsdom `document`/`window`, so each case builds its own
 * stub and asserts on that stub's spy — handlers from earlier cases keep talking
 * to their own.
 */
function rearmLike(over: { state?: string; ios?: boolean; glitchMuted?: boolean; everRan?: boolean } = {}) {
  const ctx = {
    state: over.state ?? 'suspended',
    addEventListener: vi.fn(),
  };
  const resume = vi.fn(() => Promise.resolve());
  const media = { unlock: vi.fn(), rearm: vi.fn() };
  const engine = Object.assign(Object.create(AudioLifecycle.prototype) as object, {
    ctx,
    resume,
    iosSession: { active: over.ios ?? false },
    media,
    deliberateSuspend: false,
    glitchMuted: over.glitchMuted ?? false,
    glitchTimer: null,
    // The automatic re-arms stay out of the way until audio has run once.
    everRan: over.everRan ?? true,
  }) as unknown as AudioLifecycle;
  (engine as unknown as { installContextRearm: () => void }).installContextRearm();
  return { ctx, resume, media, engine };
}

const becomeVisible = (): void => {
  document.dispatchEvent(new Event('visibilitychange'));
};

/** The handler `installContextRearm` registered on the context, if any. */
function statechangeHandler(ctx: { addEventListener: ReturnType<typeof vi.fn> }): () => void {
  const call = ctx.addEventListener.mock.calls.find((c) => c[0] === 'statechange');
  expect(call).toBeDefined();
  return call![1] as () => void;
}

describe('AudioLifecycle context re-arm', () => {
  it('resumes a context the OS suspended while the page was hidden (Android)', () => {
    const { resume } = rearmLike({ state: 'suspended' });
    becomeVisible();
    expect(resume).toHaveBeenCalled();
  });

  it('does nothing on return when the context kept running', () => {
    const { resume } = rearmLike({ state: 'running' });
    becomeVisible();
    expect(resume).not.toHaveBeenCalled();
  });

  it('re-arms the Android keep-alive on the way back too (media-session REQ-session-rearms-on-foreground)', () => {
    const { media } = rearmLike({ state: 'running' });
    becomeVisible();
    expect(media.rearm).toHaveBeenCalled();
  });

  it('re-arms unconditionally on iOS, so the silent loop is replayed', () => {
    const { resume } = rearmLike({ state: 'running', ios: true });
    becomeVisible();
    expect(resume).toHaveBeenCalled();
  });

  it('resumes a running-but-muted context so the glitch fade is undone (REQ-the-glitch-fade-out-is-always-undone)', () => {
    const { resume } = rearmLike({ state: 'running', glitchMuted: true });
    becomeVisible();
    expect(resume).toHaveBeenCalled();
  });

  it('cancels a watchdog suspend that has not landed yet (REQ-the-glitch-fade-out-is-always-undone)', () => {
    const { engine } = rearmLike({ state: 'running' });
    const priv = engine as unknown as { glitchTimer: ReturnType<typeof setTimeout> | null };
    priv.glitchTimer = setTimeout(() => { /* the pending suspend */ }, 1000);
    becomeVisible();
    // Coming back inside the fade window must call the suspend off, or it lands
    // on a page that is already in the foreground.
    expect(priv.glitchTimer).toBeNull();
  });

  it('also re-arms from pageshow, which a bfcache restore fires (REQ-a-bfcache-restore-counts-as-returning)', () => {
    const { resume } = rearmLike({ state: 'suspended' });
    window.dispatchEvent(new Event('pageshow'));
    expect(resume).toHaveBeenCalled();
  });

  // REQ-an-unasked-suspension-is-recovered — the listener now exists everywhere; what protects the Debug panel's
  // Suspend is the intent flag, not the absence of the listener.
  it('installs a statechange listener on every platform, not just iOS', () => {
    const { ctx } = rearmLike();
    expect(ctx.addEventListener).toHaveBeenCalledWith('statechange', expect.any(Function));
  });

  it('recovers an OS suspend that arrives while the page is visible', () => {
    const { ctx, resume } = rearmLike({ state: 'suspended' });
    statechangeHandler(ctx)();
    expect(resume).toHaveBeenCalled();
  });

  // The initial `pageshow`/`visibilitychange` must not fire a resume over the
  // Tap-to-start modal — a refusal there is expected, not a fault to report.
  it('stays out of the way before audio has ever run', () => {
    const { ctx, resume } = rearmLike({ state: 'suspended', everRan: false });
    becomeVisible();
    window.dispatchEvent(new Event('pageshow'));
    statechangeHandler(ctx)();
    expect(resume).not.toHaveBeenCalled();
  });

  it('leaves a deliberate suspend suspended (REQ-statechange-must-not-fight-a-deliberate-suspend)', () => {
    const { ctx, resume, engine } = rearmLike({ state: 'suspended' });
    (engine as unknown as { deliberateSuspend: boolean }).deliberateSuspend = true;
    statechangeHandler(ctx)();
    expect(resume).not.toHaveBeenCalled();
  });
});

describe('AudioLifecycle.suspendForDebug (REQ-an-unasked-suspension-is-recovered)', () => {
  it('marks the suspend deliberate, and any resume clears that', async () => {
    const { ctx, engine } = engineLike({ state: 'running' });
    const priv = engine as unknown as { deliberateSuspend: boolean };

    await engine.suspendForDebug();
    expect(ctx.suspend).toHaveBeenCalled();
    expect(priv.deliberateSuspend).toBe(true);

    await engine.resume();
    expect(priv.deliberateSuspend).toBe(false);
  });

  it('does not reject when the context is already gone', async () => {
    const { ctx, engine } = engineLike({ state: 'running' });
    ctx.suspend.mockRejectedValue(new Error('closed'));
    await expect(engine.suspendForDebug()).resolves.toBeUndefined();
  });
});
