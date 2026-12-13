import type { Clock, StepRouter } from './clock';

/**
 * The clock's one router slot, shared (playlist-playback.md
 * REQ-the-handover-costs-nothing-unless-armed). Each owner takes a slot and sets
 * or clears its router there; slots route in creation order, and a later one
 * runs only when every earlier one left the step alone — the loop first, so a
 * loop's wrap is never mistaken for the song's (REQ-a-loop-holds-the-playlist).
 *
 * Nothing engaged installs nothing, and one engaged installs that router bare, so
 * the drain pays exactly what it paid before a second owner existed.
 */
export class StepRouterChain {
  private readonly routers: (StepRouter | null)[] = [];

  constructor(private readonly clock: Pick<Clock, 'setStepRouter'>) {}

  /** A new slot, after every existing one. Returns its setter. */
  slot(): (router: StepRouter | null) => void {
    const at = this.routers.length;
    this.routers.push(null);
    return (router) => {
      this.routers[at] = router;
      this.install();
    };
  }

  private install(): void {
    const live = this.routers.filter((r): r is StepRouter => r !== null);
    if (live.length <= 1) {
      this.clock.setStepRouter(live[0] ?? null);
      return;
    }
    this.clock.setStepRouter((next) => {
      for (const r of live) {
        const to = r(next);
        if (to !== next) return to;
      }
      return next;
    });
  }
}
