/**
 * The level meter on the EQ page (vu-meter.md): two bars, L and R, reading the
 * mix the scope draws. Loaded with the EQ graphs, never at boot
 * (REQ-the-meter-loads-with-the-graphs).
 */
import { onPaletteChange, paletteDerived, rgba } from '../theme-colors';
import { backingScale, onUiScaleChange } from '../ui-scale';

/** The scale, linear in dB (REQ-two-bars-on-a-db-scale). */
export const VU_FLOOR_DB = -60;
export const VU_TOP_DB = 6;
/** VU ballistics: a step settles to 99 % in about 300 ms, up and down alike. */
export const VU_TAU_MS = 65;
export const VU_PEAK_HOLD_MS = 1500;
export const VU_PEAK_FALL_DB_S = 20;
/** At most this often a frame (REQ-the-meter-works-only-when-seen). */
export const VU_FRAME_MS = 33;
/** How often a sleeping meter reads its analysers for sound — and nothing else. */
export const VU_WAKE_POLL_MS = 50;
/** A bar is never wider: a wide dock centres the pair rather than fattening it. */
export const VU_BAR_MAX_W = 24;

const FLOOR_LINEAR = 10 ** (VU_FLOOR_DB / 20);
const TICKS = [0, -6, -12, -24, -48] as const;
const LABEL_W = 22;
const SIDE = 4;
const TOP_PAD = 6;
const BOTTOM_PAD = 14;
const LABEL_FONT = '9px ui-monospace, monospace';
/** A label closer than this to the one above it is left out; its tick stays. */
const LABEL_GAP = 10;

/** A peak marker: the level it was set to, and when. */
export interface PeakState { readonly db: number; readonly at: number }

/** The window's RMS and sample peak, both linear. */
export function measureWindow(buf: Float32Array): { rms: number; peak: number } {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]!;
    sum += v * v;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  return { rms: buf.length ? Math.sqrt(sum / buf.length) : 0, peak };
}

/** One step of the bar's ballistics: exponential, `VU_TAU_MS` both ways. */
export function vuSmooth(level: number, target: number, dtMs: number): number {
  return target + (level - target) * Math.exp(-Math.max(0, dtMs) / VU_TAU_MS);
}

/** dBFS of a linear level, floored at `VU_FLOOR_DB`. */
export function dbOf(linear: number): number {
  return linear > FLOOR_LINEAR ? 20 * Math.log10(linear) : VU_FLOOR_DB;
}

/** Where the marker is drawn at `now`: held, then falling. */
export function peakNow(p: PeakState, now: number): number {
  const falling = Math.max(0, now - p.at - VU_PEAK_HOLD_MS) / 1000;
  return Math.max(VU_FLOOR_DB, p.db - falling * VU_PEAK_FALL_DB_S);
}

/**
 * Where the limiter starts to act, in the meter's output dB, or null while it is
 * off: DRIVE pushes the mix into it, so that is DRIVE under the ceiling
 * (REQ-the-meter-reads-the-output).
 */
export function limitingStartsDb(on: boolean, ceilingDb: number, driveDb: number): number | null {
  return on ? ceilingDb - driveDb : null;
}

/**
 * Where the meter turns hot: the limiter's ceiling while it is on, where limiting
 * starts; 0 dBFS with it off, where the output clips (REQ-the-meter-reads-the-output).
 */
export function hotDb(ceiling: number | null): number {
  return ceiling ?? 0;
}

/** A new window's peak: it takes the marker if it reaches where the marker is now. */
export function peakStep(p: PeakState, peakDb: number, now: number): PeakState {
  return peakDb >= peakNow(p, now) ? { db: peakDb, at: now } : p;
}

/** The meter's inks, from the screen tokens (ui-themes.md REQ-canvas-reads-the-screen-tokens). */
const colours = paletteDerived((p) => ({
  well: rgba(p.ink, 0.07),
  tick: rgba(p.ink, 0.3),
  label: rgba(p.ink, 0.7),
  bar: rgba(p.trace),
  hot: rgba(p.hot),
  peak: rgba(p.highlight),
}));

interface Channel {
  readonly analyser: AnalyserNode;
  buf: Float32Array<ArrayBuffer>;
  level: number;
  peak: PeakState;
}

export interface VuMeterOptions {
  left: AnalyserNode;
  right: AnalyserNode;
}

export class VuMeter {
  readonly el: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly chans: Channel[];
  private visible = false;
  /** The master stage's gain, linear: readings are scaled by it (REQ-the-meter-reads-the-output). */
  private gain = 1;
  /** The limiter's ceiling in dB, or null while it is off. */
  private ceiling: number | null = null;
  /** Has a box to draw in. Without a ResizeObserver (jsdom) there is no way to know, so assume one. */
  private sized = typeof ResizeObserver === 'undefined';
  /** In view. Without an IntersectionObserver (jsdom), assume so. */
  private onScreen = true;
  private rafId = 0;
  private poll = 0;
  private last = -1;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private ro: ResizeObserver | null = null;
  private io: IntersectionObserver | null = null;
  private readonly unsubs: Array<() => void> = [];

  constructor(opts: VuMeterOptions) {
    this.el = document.createElement('canvas');
    this.el.dataset.testid = 'eq-vu-canvas';
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', 'Output level, left and right');
    this.ctx = this.el.getContext('2d');
    this.chans = [opts.left, opts.right].map((analyser) => ({
      analyser,
      buf: new Float32Array(analyser.fftSize),
      level: 0,
      peak: { db: VU_FLOOR_DB, at: 0 },
    }));

    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => {
        this.measure();
        this.sized = this.cssW > 0 && this.cssH > 0;
        this.paint();
        this.sync();
      });
      this.ro.observe(this.el);
    }
    // It animates, so off screen means off duty too: a section scrolled out of view
    // (runtime-performance.md REQ-no-work-for-offscreen-dom).
    if (typeof IntersectionObserver !== 'undefined') {
      this.io = new IntersectionObserver((entries) => {
        this.onScreen = entries[entries.length - 1]!.isIntersecting;
        this.sync();
      });
      this.io.observe(this.el);
    }
    this.unsubs.push(onPaletteChange(() => this.paint()));
    this.unsubs.push(onUiScaleChange(() => { this.measure(); this.paint(); }));
    document.addEventListener('visibilitychange', this.sync);
    this.unsubs.push(() => document.removeEventListener('visibilitychange', this.sync));
  }

  /** Off duty while false (REQ-the-meter-works-only-when-seen). */
  setVisible(v: boolean): void {
    this.visible = v;
    this.sync();
  }

  /** The master stage's gain in dB: the meter reads the output, not the mix it taps. */
  setOffsetDb(db: number): void {
    this.gain = 10 ** (db / 20);
  }

  /** The limiter's ceiling while it is on, null while it is off: the line and the hot threshold. */
  setCeiling(db: number | null): void {
    if (db === this.ceiling) return;
    this.ceiling = db;
    this.paint();
  }

  /** Each bar's smoothed level (linear) and its marker, L then R. For tests. */
  get readings(): ReadonlyArray<{ readonly level: number; readonly peak: PeakState }> {
    return this.chans.map((c) => ({ level: c.level, peak: c.peak }));
  }

  /** Is a loop or a poll running? For tests and the debug readout. */
  get state(): 'off' | 'running' | 'asleep' {
    return this.rafId ? 'running' : this.poll ? 'asleep' : 'off';
  }

  destroy(): void {
    this.visible = false;
    this.halt();
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.ro?.disconnect();
    this.ro = null;
    this.io?.disconnect();
    this.io = null;
  }

  private active(): boolean {
    return this.visible && this.sized && this.onScreen && !document.hidden;
  }

  /** Start or stop to match `active()`; leaves a running loop or a poll alone. */
  private readonly sync = (): void => {
    if (!this.active()) { this.halt(); return; }
    if (!this.rafId && !this.poll) this.start();
  };

  private start(): void {
    this.clearPoll();
    this.last = -1;
    if (typeof requestAnimationFrame !== 'function') return;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private halt(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.clearPoll();
  }

  private clearPoll(): void {
    if (this.poll) { clearInterval(this.poll); this.poll = 0; }
  }

  private readonly frame = (now: number): void => {
    // Re-armed first, so one bad frame cannot end the loop.
    this.rafId = requestAnimationFrame(this.frame);
    if (this.last >= 0 && now - this.last < VU_FRAME_MS) return;
    const dt = this.last < 0 ? VU_FRAME_MS : now - this.last;
    this.last = now;
    let quiet = true;
    for (const c of this.chans) {
      const { rms, peak } = measureWindow(this.read(c));
      c.level = vuSmooth(c.level, rms * this.gain, dt);
      c.peak = peakStep(c.peak, dbOf(peak * this.gain), now);
      if (c.level > FLOOR_LINEAR || peakNow(c.peak, now) > VU_FLOOR_DB) quiet = false;
    }
    this.paint(now);
    // Nothing on the scale: stop drawing, and only listen (scope-health.md's sleep).
    if (quiet) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.poll = window.setInterval(this.onPoll, VU_WAKE_POLL_MS);
    }
  };

  /** The sleeping meter's only work: wake on a sample that would reach the scale. */
  private readonly onPoll = (): void => {
    if (!this.active()) { this.halt(); return; }
    for (const c of this.chans) {
      if (measureWindow(this.read(c)).peak * this.gain > FLOOR_LINEAR) { this.start(); return; }
    }
  };

  private read(c: Channel): Float32Array<ArrayBuffer> {
    // The performance tier changes the analysers' size live (performance-mode.md).
    if (c.buf.length !== c.analyser.fftSize) c.buf = new Float32Array(c.analyser.fftSize);
    c.analyser.getFloatTimeDomainData(c.buf);
    return c.buf;
  }

  /** The only place layout is read. */
  private measure(): void {
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    this.cssW = w;
    this.cssH = h;
    if (w === 0 || h === 0) return;
    this.dpr = backingScale(); // ui-scale.md REQ-canvases-stay-sharp-at-any-scale
    const bw = Math.round(w * this.dpr);
    const bh = Math.round(h * this.dpr);
    if (bw !== this.el.width) this.el.width = bw;
    if (bh !== this.el.height) this.el.height = bh;
  }

  private paint(now = performance.now()): void {
    const ctx = this.ctx;
    const w = this.cssW;
    const h = this.cssH;
    if (!ctx || w === 0 || h === 0) return;
    const col = colours();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const barW = Math.max(2, Math.min(VU_BAR_MAX_W, Math.floor((w - LABEL_W - 2 * SIDE) / 2)));
    const x0 = Math.round((w - (2 * barW + LABEL_W)) / 2);
    const xs = [x0, x0 + barW + LABEL_W];
    const top = TOP_PAD;
    const bottom = Math.max(top + 1, h - BOTTOM_PAD);
    const y = (db: number): number =>
      top + ((VU_TOP_DB - db) / (VU_TOP_DB - VU_FLOOR_DB)) * (bottom - top);
    const hot = hotDb(this.ceiling);
    const y0 = y(hot);

    // The scale, between the bars.
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mid = x0 + barW + LABEL_W / 2;
    let lastLabel = -Infinity;
    for (const t of TICKS) {
      const ty = Math.round(y(t)) + 0.5;
      ctx.fillStyle = col.tick;
      ctx.fillRect(x0 + barW + 1, ty, 3, 1);
      ctx.fillRect(x0 + barW + LABEL_W - 4, ty, 3, 1);
      if (ty - lastLabel < LABEL_GAP) continue;
      lastLabel = ty;
      ctx.fillStyle = col.label;
      ctx.fillText(String(t), mid, ty);
    }

    this.chans.forEach((c, i) => {
      const x = xs[i]!;
      ctx.fillStyle = col.well;
      ctx.fillRect(x, top, barW, bottom - top);
      // The bar: trace up to the hot threshold, hot above it.
      const ly = Math.max(top, y(dbOf(c.level))); // a level over the scale's top fills it, no further
      if (ly < bottom) {
        ctx.fillStyle = col.bar;
        ctx.fillRect(x, Math.max(ly, y0), barW, bottom - Math.max(ly, y0));
        if (ly < y0) {
          ctx.fillStyle = col.hot;
          ctx.fillRect(x, ly, barW, y0 - ly);
        }
      }
      // The limiter's ceiling: where limiting starts.
      if (this.ceiling !== null) {
        ctx.fillStyle = col.hot;
        ctx.fillRect(x, Math.round(y0), barW, 1);
      }
      // The held peak.
      const pdb = peakNow(c.peak, now);
      if (pdb > VU_FLOOR_DB) {
        ctx.fillStyle = pdb >= hot ? col.hot : col.peak;
        ctx.fillRect(x, Math.max(top, Math.round(y(pdb)) - 1), barW, 2);
      }
      ctx.fillStyle = col.label;
      ctx.fillText(i === 0 ? 'L' : 'R', x + barW / 2, bottom + BOTTOM_PAD / 2);
    });
  }
}
