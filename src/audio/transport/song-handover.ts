import type { Clock, StepRouter } from './clock';
import { safeBarTicks } from '../../state/meter';

/**
 * When a playlist's song is done, and the landing of the next one
 * (playlist-playback.md; ADR-037). The engine half: it counts passes at the
 * song's wrap and, at the wrap that is due, calls the UI's `land()` **inside the
 * clock's router** — so the incoming song is applied before the wrap step is
 * emitted, and its step 0 (set by the apply funnel's own `seekTo(0)`) is the very
 * next step, on the unchanged grid.
 *
 * Built by the playlist when it loads, in a router slot the Engine hands out after
 * the loop's (`StudioApi.stepRouterSlot`), so none of it is on the boot path.
 *
 * It knows no songs: `land()` is the UI's, and returns whether it landed. A
 * `false` — the song is still downloading, the unsaved-work question is open —
 * means "play it again and try the next wrap" (REQ-passes-are-counted-at-the-wrap).
 */
export type HandoverPlan =
  | { at: 'wrap'; passes: number; land(): boolean }
  | { at: 'step'; step: number; land(): boolean };

export interface SongHandoverDeps {
  clock: Pick<Clock, 'step'>;
  /** The chain slot this router lives in (step-router-chain.ts). */
  setRouter(router: StepRouter | null): void;
  /** `Arrangement.songBars()` — 0 when no lane is chained (one bar then). */
  songBars(): number;
  /** `Engine.canSeek` (REQ-no-handover-while-a-seek-is-refused). */
  canSeek(): boolean;
  /** `TransportLoop.engaged` (REQ-a-loop-holds-the-playlist). */
  loopEngaged(): boolean;
  /** `StudioApi.barTicks` — the song's bar, read live so a meter change needs no push. */
  barTicks(): number;
}

export class SongHandover {
  private plan: HandoverPlan | null = null;
  /** Wraps crossed since the plan was armed. */
  private passes = 0;

  constructor(private readonly deps: SongHandoverDeps) {}

  get armed(): boolean { return this.plan !== null; }

  /**
   * Replace any plan. The pass count starts again (a song has just landed, or Next
   * was pressed) unless `keepCount` re-targets an armed `wrap` plan for the same
   * song — an edit to the list while it plays forgets no pass
   * (playlist-playback.md REQ-passes-are-counted-at-the-wrap).
   */
  arm(plan: HandoverPlan, keepCount = false): void {
    const keep = keepCount && plan.at === 'wrap' && this.plan?.at === 'wrap';
    this.plan = plan;
    if (!keep) this.passes = 0;
    this.deps.setRouter(this.route);
  }

  disarm(): void {
    if (!this.plan) return;
    this.plan = null;
    this.deps.setRouter(null);
  }

  /** Passes still to finish before a `wrap` plan lands (the one playing counts); `null` otherwise. */
  passesLeft(): number | null {
    const p = this.plan;
    return p?.at === 'wrap' ? Math.max(1, p.passes - this.passes) : null;
  }

  /** Change a `wrap` plan's passes without forgetting the ones already counted (an edit while it plays). */
  setPasses(passes: number): void {
    const p = this.plan;
    if (p?.at === 'wrap') this.plan = { ...p, passes };
  }

  private get barTicks(): number {
    return safeBarTicks(this.deps.barTicks());
  }

  /** One pass of the song in ticks; a song with no chain is one bar. */
  private songTicks(): number {
    return Math.max(1, this.deps.songBars()) * this.barTicks;
  }

  /**
   * 16ths from the clock's step to the next step this plan could land on, or
   * `null` unarmed. Read by the player to open a transition window
   * (REQ-three-transitions) — at the look-ahead's step, which is the step ramps
   * are written for.
   */
  ticksLeft(): number | null {
    const p = this.plan;
    if (!p) return null;
    const step = this.deps.clock.step;
    if (p.at === 'step') {
      const target = Math.ceil(Math.max(p.step, step) / this.barTicks) * this.barTicks;
      return Math.max(0, target - step);
    }
    const song = this.songTicks();
    const toWrap = song - (step % song);
    const more = Math.max(0, p.passes - this.passes - 1);
    return toWrap + more * song;
  }

  private readonly route = (next: number): number => {
    const p = this.plan;
    if (!p || next % this.barTicks !== 0) return next;
    if (!this.deps.canSeek() || this.deps.loopEngaged()) return next;
    let due: boolean;
    if (p.at === 'wrap') {
      if (next === 0 || next % this.songTicks() !== 0) return next;
      this.passes++;
      due = this.passes >= p.passes;
    } else {
      due = next >= p.step;
    }
    if (!due) return next;
    // The plan is spent before land() runs: land() arms the next song's plan.
    this.plan = null;
    let landed = false;
    try {
      landed = p.land();
    } finally {
      if (!landed && this.plan === null) this.plan = p; // not ready: the next wrap tries again
      if (this.plan === null) this.deps.setRouter(null);
    }
    // The apply funnel's seek moved the counter already; returning it makes no second jump.
    return landed ? this.deps.clock.step : next;
  };
}
