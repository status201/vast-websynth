/**
 * One owner per automated param (specs/features/param-holds.md, ADR-040).
 *
 * Motion, the XY Pad and Tape Stop each move a param for a while and give it back.
 * This keeps the one value they all return to and says which of them is heard. It
 * is pure bookkeeping: `ParamBus` owns one and does the writing.
 */

/** Who can hold a param, topmost first (REQ-the-top-hold-is-heard). */
export type HoldLayer = 'tape' | 'pad' | 'motion';

/** How long a write with no release to wait for — a wheel, a key, a MIDI CC —
 *  counts as a hand on the control (REQ-a-hand-on-the-control-beats-motion). */
export const HAND_IDLE_MS = 500;

/** NaN = that layer is not holding. Plain numbers, so moving a hold allocates nothing. */
interface Hold {
  home: number;
  tape: number;
  pad: number;
  motion: number;
  /** When the param was last edited, ms. */
  handAt: number;
}

const heldBy = (v: number): boolean => !Number.isNaN(v);

const topOf = (h: Hold): number => {
  if (heldBy(h.tape)) return h.tape;
  if (heldBy(h.pad)) return h.pad;
  return heldBy(h.motion) ? h.motion : h.home;
};

export class ParamHolds {
  /** A record exists only while some layer holds the param. */
  private readonly holds = new Map<string, Hold>();
  /** Fingers down per param. Apart from the holds: a finger may land first. */
  private readonly touched = new Map<string, number>();

  constructor(private readonly now: () => number) {}

  /** Nothing is held: the bus's fast path (REQ-an-unheld-param-costs-nothing). */
  get empty(): boolean {
    return this.holds.size === 0;
  }

  has(id: string): boolean {
    return this.holds.has(id);
  }

  isHeld(layer: HoldLayer, id: string): boolean {
    const h = this.holds.get(id);
    return h !== undefined && heldBy(h[layer]);
  }

  /** The authored value, or `live` when nothing holds the param. */
  home(id: string, live: number): number {
    return this.holds.get(id)?.home ?? live;
  }

  /** What `layer` letting go would land on now. */
  under(layer: HoldLayer, id: string, live: number): number {
    const h = this.holds.get(id);
    if (!h) return live;
    if (layer === 'tape' && heldBy(h.pad)) return h.pad;
    if (layer !== 'motion' && heldBy(h.motion)) return h.motion;
    return h.home;
  }

  /** `layer` claims or moves the param; the value to be heard. */
  hold(layer: HoldLayer, id: string, v: number, live: number): number {
    let h = this.holds.get(id);
    if (layer === 'motion' && this.handOn(id, h)) return live;
    if (!h) {
      h = { home: live, tape: NaN, pad: NaN, motion: NaN, handAt: -Infinity };
      this.holds.set(id, h);
    }
    h[layer] = v;
    return topOf(h);
  }

  /** `layer` lets go; the value to be heard. The hold is gone before the caller
   *  writes it (REQ-a-hold-is-dropped-before-the-write). */
  letGo(layer: HoldLayer, id: string, live: number): number {
    const h = this.holds.get(id);
    if (!h) return live;
    h[layer] = NaN;
    this.dropIfFree(id, h);
    return topOf(h);
  }

  /** A user's edit (REQ-an-edit-moves-the-home); the value to be heard. */
  edit(id: string, v: number): number {
    const h = this.holds.get(id);
    if (!h) return v;
    h.home = v;
    h.pad = NaN;
    if (heldBy(h.motion)) h.motion = v;
    h.handAt = this.now();
    this.dropIfFree(id, h);
    return topOf(h);
  }

  /** A load set the param (REQ-a-load-ends-the-holds); the value to be heard. */
  load(id: string, v: number): number {
    const h = this.holds.get(id);
    if (!h) return v;
    h.home = v;
    h.pad = NaN;
    h.motion = NaN;
    this.dropIfFree(id, h);
    return topOf(h);
  }

  touch(id: string): void {
    this.touched.set(id, (this.touched.get(id) ?? 0) + 1);
  }

  /** The finger is the hand, so its lift ends the idle time too. */
  untouch(id: string): void {
    const n = (this.touched.get(id) ?? 0) - 1;
    if (n > 0) {
      this.touched.set(id, n);
      return;
    }
    this.touched.delete(id);
    const h = this.holds.get(id);
    if (h) h.handAt = -Infinity;
  }

  /** Report every held param at its home (REQ-a-capture-stores-the-home). */
  writeHomes(out: Record<string, number>): void {
    for (const [id, h] of this.holds) out[id] = h.home;
  }

  private handOn(id: string, h: Hold | undefined): boolean {
    return this.touched.has(id) || (h !== undefined && this.now() - h.handAt < HAND_IDLE_MS);
  }

  private dropIfFree(id: string, h: Hold): void {
    if (!heldBy(h.tape) && !heldBy(h.pad) && !heldBy(h.motion)) this.holds.delete(id);
  }
}
