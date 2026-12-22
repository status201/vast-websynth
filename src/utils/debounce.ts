/**
 * One debounced write that can be stopped (shared-helpers.md
 * REQ-a-stopped-debounce-owes-its-run). Both autosaves are one: each edit pushes the
 * write back, a page being hidden runs it early, and a workspace import or a factory
 * reset stops it while the store underneath is replaced (workspace.md).
 */
export class Debounce {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** A run came due while stopped; resuming arms it. */
  private owed = false;

  constructor(private readonly run: () => void, private readonly ms: number) {}

  get suspended(): boolean {
    return this.stopped;
  }

  /** Run after `ms` of quiet, or once resumed. */
  arm(): void {
    if (this.stopped) { this.owed = true; return; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.run();
    }, this.ms);
  }

  /** Drop the pending run. Returns whether there was one, for a caller that does it now. */
  cancel(): boolean {
    if (this.timer === undefined) return false;
    clearTimeout(this.timer);
    this.timer = undefined;
    return true;
  }

  /** Nothing runs until the returned function is called; a pending run is owed, not lost. */
  suspend(): () => void {
    if (this.cancel()) this.owed = true;
    this.stopped = true;
    return () => {
      this.stopped = false;
      if (!this.owed) return;
      this.owed = false;
      this.arm();
    };
  }
}
