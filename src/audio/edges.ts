import { DISCONNECT_DELAY_MS } from './effects/effect';

/**
 * A set of edges that exist only while their path can be heard (ADR-012,
 * voice-render-cost.md REQ-an-unused-modulation-source-is-not-connected,
 * cross-modulation.md REQ-cross-mod-disconnects-when-unused). Engaging connects at
 * once — before the caller's gain rises; disengaging waits for the gain to reach 0,
 * and a re-engage inside that window keeps the edges instead of racing the cut.
 */
export class Edges {
  private engaged = false;
  private connected = false;
  private timer: number | null = null;

  constructor(
    private readonly connect: () => void,
    private readonly disconnect: () => void,
    private readonly delayMs = DISCONNECT_DELAY_MS,
  ) {}

  set(on: boolean): void {
    if (on === this.engaged) return;
    this.engaged = on;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (on) {
      if (!this.connected) {
        this.connect();
        this.connected = true;
      }
      return;
    }
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.disconnect();
      this.connected = false;
    }, this.delayMs);
  }
}

/**
 * One modulation source and the summing params it reaches, connected only while the
 * source is in use. The params are named once, at boot.
 */
export class ModFeed {
  private readonly params: AudioParam[] = [];
  private readonly edges: Edges;

  constructor(source: AudioNode, delayMs?: number) {
    this.edges = new Edges(
      () => { for (const p of this.params) source.connect(p); },
      () => { for (const p of this.params) source.disconnect(p); },
      delayMs,
    );
  }

  /** Before the first `set(true)`: a live feed does not pick up a param added to it. */
  add(params: readonly AudioParam[]): void {
    this.params.push(...params);
  }

  set(on: boolean): void {
    this.edges.set(on);
  }
}
