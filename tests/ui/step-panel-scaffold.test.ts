// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { bankBarFor, followPlayBank, wirePlayhead, VisibilityGate } from '../../src/ui/panels/step-panel-scaffold';
import { PatternStore } from '../../src/state/patterns';
import type { StudioApi } from '../../src/ui/studio-api';
import { TestClock } from '../audio/transport/test-clock';

/**
 * Minimal StudioApi — `bankBarFor` only reads `patterns` plus the lane's
 * arrangement state (the machine's `onStep` is never touched here; that is
 * `wirePlayhead`'s job). Same stub shape as tests/ui/rest-overlay.test.ts.
 */
function harness() {
  const patterns = new PatternStore();
  const arrangement = {
    seqPlayBank: 0,
    drumPlayBank: 0,
    samplerPlayBank: 0,
    motionPlayBank: 0,
    seqResting: false,
    drumResting: false,
    samplerResting: false,
    motionResting: false,
    onChange: () => () => {},
  };
  // The playhead paints when a step is HEARD (transport-position.md REQ-the-playhead-is-drawn-when-it-is-heard),
  // so wirePlayhead needs the audio clock and the transport to time it by.
  const ctx = { currentTime: 0 };
  const clock = new TestClock();
  const api = { patterns, arrangement, ctx, clock } as unknown as StudioApi;
  return { patterns, api, ctx, clock };
}

/** The bank buttons of a BankBar, in A..D order (Follow leads, Copy trails). */
function bankButtons(el: HTMLElement): HTMLButtonElement[] {
  return ([...el.querySelectorAll('button')] as HTMLButtonElement[]).slice(1, 5);
}

const filled = (b: HTMLButtonElement | undefined): boolean =>
  b?.classList.contains('filled') ?? false;

// banks.md REQ-content-dot-covers-every-lane — the content dot must count every lane a machine stores in a
// bank. Motion has three (XY anchors + tracks A/B); counting only the XY lane
// rendered a track-only bank as empty.
describe('bankBarFor content dot (banks.md REQ-content-dot-covers-every-lane)', () => {
  it('lights a motion bank whose A track holds steps but whose XY lane is empty', () => {
    const { patterns, api } = harness();
    patterns.setMotionEditBank(1);
    patterns.setMotionTrackStep(0, 4, { on: true, v: 0.75 });
    patterns.setMotionEditBank(0);

    const banks = bankButtons(bankBarFor(api, 'motion').el);
    expect(filled(banks[1])).toBe(true);
    expect(filled(banks[0])).toBe(false);
  });

  it('repaints on track edits, not just anchor edits', () => {
    const { patterns, api } = harness();
    const banks = bankButtons(bankBarFor(api, 'motion').el);
    expect(filled(banks[0])).toBe(false);

    patterns.setMotionTrackStep(1, 0, { on: true, v: 0.5 });
    expect(filled(banks[0])).toBe(true);

    patterns.setMotionTrackStep(1, 0, { on: false });
    expect(filled(banks[0])).toBe(false);
  });

  // REQ-a-bank-is-removed-only-when-unused, regression #262
  it('keeps a motion bank whose only work is its own X/Y, and says why', () => {
    const { patterns, api } = harness();
    Object.assign(api.arrangement, { chainReferences: () => false });
    patterns.addBank('motion');
    patterns.setMotionEditBank(4);
    const { el } = bankBarFor(api, 'motion');
    const minus = (): HTMLButtonElement =>
      [...el.querySelectorAll('button')].find((b) => /Remove bank|Bank E/.test(b.title))!;
    expect(minus().disabled).toBe(false);
    patterns.setMotionAssign({ x: 'filter.cutoff' });
    expect(minus().disabled).toBe(true);
    expect(minus().title).toContain('its own X/Y');
    expect(patterns.removeBank('motion')).toBe(false);
    patterns.setMotionAssign(null);
    expect(minus().disabled).toBe(false);
    expect(patterns.removeBank('motion')).toBe(true);
  });

  it('still lights an XY-only motion bank (no regression)', () => {
    const { patterns, api } = harness();
    const banks = bankButtons(bankBarFor(api, 'motion').el);

    patterns.setMotionStep(2, { on: true, x: 0.3, y: 0.6 });
    expect(filled(banks[0])).toBe(true);
  });

  it('leaves untouched motion banks dark', () => {
    const { api } = harness();
    const banks = bankButtons(bankBarFor(api, 'motion').el);
    expect(banks.map(filled)).toEqual([false, false, false, false]);
  });

  it('counts every sequencer track and every drum row', () => {
    const { patterns, api } = harness();
    const seq = bankButtons(bankBarFor(api, 'seq').el);
    // Track 2 only — the seq bank is track-major, so a per-track sweep is needed.
    patterns.setSeqStep(2, 0, { on: true });
    expect(filled(seq[0])).toBe(true);

    // Bank A ships with the default groove; the rest start empty.
    const drum = bankButtons(bankBarFor(api, 'drum').el);
    expect(filled(drum[0])).toBe(true);
    expect(filled(drum[3])).toBe(false);
  });
});

/**
 * Off-screen repaint gating (runtime-performance.md REQ-no-work-for-offscreen-dom). TabContainer hides
 * inactive panels with a class, so all four stay subscribed and would otherwise
 * sweep a playhead every 16th against DOM nobody can see. The risk the gate
 * introduces is *staleness*, so that is what these pin.
 */
describe('VisibilityGate', () => {
  it('starts shown, so a panel built before its TabContainer is never dark', () => {
    expect(new VisibilityGate().shown).toBe(true);
  });

  it('fires whenShown only on a hidden→shown edge', () => {
    const gate = new VisibilityGate();
    let shows = 0;
    gate.whenShown(() => { shows++; });

    gate.set(true); // already shown — not an edge
    expect(shows).toBe(0);
    gate.set(false);
    expect(gate.shown).toBe(false);
    expect(shows).toBe(0);
    gate.set(false); // repeat — not an edge
    expect(shows).toBe(0);
    gate.set(true);
    expect(shows).toBe(1);
  });

  it('stops calling a disposed listener', () => {
    const gate = new VisibilityGate();
    let shows = 0;
    const off = gate.whenShown(() => { shows++; });
    gate.set(false);
    gate.set(true);
    expect(shows).toBe(1);
    off();
    gate.set(false);
    gate.set(true);
    expect(shows).toBe(1);
  });
});

describe('wirePlayhead visibility gating (runtime-performance.md REQ-no-work-for-offscreen-dom)', () => {
  /** A one-row grid of fake cells plus a step emitter and a refresh counter. */
  function playheadHarness() {
    const { patterns, api } = harness();
    let emit: ((idx: number) => void) | undefined;
    (api as unknown as { seq: unknown }).seq = {
      onStep: (fn: (i: number) => void) => { emit = fn; return () => {}; },
    };
    const playing: boolean[] = Array(16).fill(false);
    const row = playing.map((_, i) => ({ setPlaying: (p: boolean) => { playing[i] = p; } }));
    let refreshes = 0;
    const restOverlay = { el: document.createElement('div'), refresh: () => { refreshes++; } };
    const gate = new VisibilityGate();
    wirePlayhead(api, 'seq', [row], restOverlay, gate);
    return {
      patterns,
      gate,
      step: (i: number) => emit!(i),
      lit: () => playing.indexOf(true),
      refreshes: () => refreshes,
    };
  }

  it('paints while visible', () => {
    const h = playheadHarness();
    h.step(5);
    expect(h.lit()).toBe(5);
    expect(h.refreshes()).toBeGreaterThan(0);
  });

  it('does no work at all while hidden', () => {
    const h = playheadHarness();
    h.step(3);
    const before = h.refreshes();

    h.gate.set(false);
    for (let i = 4; i < 12; i++) h.step(i);
    expect(h.lit()).toBe(3);          // frozen where it was
    expect(h.refreshes()).toBe(before); // and the overlay was never touched
  });

  it('lands on the CURRENT step when revealed, not the one it left on', () => {
    const h = playheadHarness();
    h.step(2);
    h.gate.set(false);
    for (let i = 3; i <= 9; i++) h.step(i);
    h.gate.set(true);
    expect(h.lit()).toBe(9);
    expect(h.refreshes()).toBeGreaterThan(1);
  });

  it('revealing before any step has played paints nothing (edge)', () => {
    const h = playheadHarness();
    h.gate.set(false);
    h.gate.set(true);
    expect(h.lit()).toBe(-1);
  });

  // transport-position.md REQ-the-playhead-is-drawn-when-it-is-heard (v8, regression): the step was lit
  // the moment the clock scheduled it, up to 100 ms before it sounded.
  describe('timing', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('lights a step when it is heard, not when it is scheduled', () => {
      vi.useFakeTimers();
      const { api, ctx, clock } = harness();
      let emit: ((idx: number, when: number) => void) | undefined;
      (api as unknown as { seq: unknown }).seq = {
        onStep: (fn: (i: number, w: number) => void) => { emit = fn; return () => {}; },
      };
      const playing: boolean[] = Array(16).fill(false);
      const row = playing.map((_, i) => ({ setPlaying: (p: boolean) => { playing[i] = p; } }));
      wirePlayhead(api, 'seq', [row], { el: document.createElement('div'), refresh: () => {} });

      clock.fireStart(0);
      emit!(3, 0.08); // scheduled 80 ms ahead
      expect(playing.indexOf(true)).toBe(-1);
      ctx.currentTime = 0.08;
      vi.advanceTimersByTime(80);
      expect(playing.indexOf(true)).toBe(3);

      // A bar's last step: reported while its bank plays, heard after the
      // arrangement has scheduled the next bar's bank. It still lights.
      emit!(15, 0.15);
      (api.arrangement as unknown as { seqPlayBank: number }).seqPlayBank = 1;
      ctx.currentTime = 0.15;
      vi.advanceTimersByTime(70);
      expect(playing.indexOf(true)).toBe(15);
      (api.arrangement as unknown as { seqPlayBank: number }).seqPlayBank = 0;

      emit!(4, 0.2);
      clock.fireStop(); // a stop drops the pending paint
      ctx.currentTime = 0.3;
      vi.advanceTimersByTime(300);
      expect(playing.indexOf(true)).toBe(15);
    });
  });

  it('without a gate it behaves exactly as before', () => {
    const { patterns, api } = harness();
    let emit: ((idx: number) => void) | undefined;
    (api as unknown as { drums: unknown }).drums = {
      onStep: (fn: (i: number) => void) => { emit = fn; return () => {}; },
    };
    void patterns;
    const playing: boolean[] = Array(16).fill(false);
    const row = playing.map((_, i) => ({ setPlaying: (p: boolean) => { playing[i] = p; } }));
    wirePlayhead(api, 'drum', [row], { el: document.createElement('div'), refresh: () => {} });
    emit!(7);
    expect(playing.indexOf(true)).toBe(7);
  });
});

// runtime-performance.md REQ-a-hidden-panel-is-built-after-boot: what Follow does before
// the bank bar exists (banks.md REQ-follow-tracks-the-play-bank).
describe('followPlayBank', () => {
  it('keeps the edit bank on the play bank until it is stopped', () => {
    const { patterns, api } = harness();
    const listeners = new Set<() => void>();
    const arrangement = api.arrangement as unknown as { samplerPlayBank: number; onChange: unknown };
    arrangement.onChange = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
    const play = (bank: number): void => { arrangement.samplerPlayBank = bank; listeners.forEach((l) => l()); };
    const stop = followPlayBank(api, 'sampler');
    play(1);
    expect(patterns.samplerEditBank).toBe(1);
    expect(patterns.motionEditBank).toBe(0);
    stop();
    play(2);
    expect(patterns.samplerEditBank).toBe(1);
  });
});
