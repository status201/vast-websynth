import type { ParamBus } from '../state/params';
import type { Voice } from './voice';
import type { OscPairPolicy } from './osc-pair-policy';
import type { Harmonics } from '../state/wave-shapes';
import {
  DRAW_WAVE, FIRST_CUSTOM_WAVE, SHAPE_POINTS, drawPointId, oscWaveIndex, type DrawOsc,
} from '../state/osc-waves';

type Shapes = typeof import('../state/wave-shapes');
type WaveVoice = Pick<Voice, 'osc1' | 'osc2'>;

/** The least time between two rebuilds of a drawing under the pen, ms (REQ-redraws-are-coalesced). */
export const REDRAW_MS = 80;

/** What one oscillator plays, and the rebuild it is waiting for. */
interface Slot {
  wave: number;
  queued: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  drawnAt: number;
}

/** A built shape: what the native nodes play, and what the pair's tables are made from. */
interface Shape {
  native: PeriodicWave;
  harmonics: Harmonics;
}

const newSlot = (): Slot => ({ wave: 2, queued: false, timer: null, drawnAt: -Infinity });

/**
 * Which wave OSC 1 and OSC 2 play (custom-waves.md). A basic wave goes straight to
 * the voices. A custom one is built here, once for all of them, after the shape
 * module has loaded.
 */
export class CustomWaves {
  private readonly slots: Record<DrawOsc, Slot> = { osc1: newSlot(), osc2: newSlot() };
  private readonly builtIn = new Map<number, Shape>();
  private loading: Promise<Shapes> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly bus: Pick<ParamBus, 'get'>,
    private readonly voices: readonly WaveVoice[],
    private readonly pairs: Pick<OscPairPolicy, 'setShape' | 'setWave'>,
    private readonly importShapes: () => Promise<Shapes> = () => import('../state/wave-shapes'),
  ) {}

  /** `osc{1,2}.wave`. */
  setWave(osc: DrawOsc, x: number): void {
    const s = this.slots[osc];
    s.wave = oscWaveIndex(x);
    // First: a wave that frees the pair must not reach the native nodes on its way there
    // (cross-modulation.md REQ-an-fm-carrier-with-a-pulse-width-runs-in-the-pair).
    this.pairs.setWave(osc, s.wave);
    if (s.wave < FIRST_CUSTOM_WAVE) for (const v of this.voices) v[osc].setWave(s.wave);
    else this.queue(osc);
  }

  /** A point or the edge of this oscillator's drawing moved. */
  redraw(osc: DrawOsc): void {
    const s = this.slots[osc];
    if (s.wave !== DRAW_WAVE || s.queued || s.timer !== null) return;
    const wait = s.drawnAt + REDRAW_MS - performance.now();
    if (wait <= 0) this.queue(osc);
    else s.timer = setTimeout(() => { s.timer = null; this.queue(osc); }, wait);
  }

  /** Apply in a microtask, so a preset's wave and its 32 points land as one. */
  private queue(osc: DrawOsc): void {
    const s = this.slots[osc];
    if (s.queued) return;
    s.queued = true;
    this.loading ??= this.importShapes();
    this.loading.then(
      (shapes) => { s.queued = false; this.apply(osc, shapes); },
      (err: unknown) => {
        s.queued = false;
        this.loading = null;
        console.warn('[waves] the wave shapes failed to load; the oscillator keeps its wave', err);
      },
    ).catch((err: unknown) => {
      console.warn('[waves] building a wave failed; the oscillator keeps its wave', err);
    });
  }

  private apply(osc: DrawOsc, shapes: Shapes): void {
    const s = this.slots[osc];
    // Left for a basic wave while this was loading.
    if (s.wave < FIRST_CUSTOM_WAVE) return;
    const shape = s.wave === DRAW_WAVE ? this.drawn(osc, shapes) : this.shared(s.wave, shapes);
    if (!shape) return;
    this.pairs.setShape(osc, s.wave, () => shapes.shapeTables(shape.harmonics));
    for (const v of this.voices) v[osc].setShape(s.wave, shape.native);
  }

  private drawn(osc: DrawOsc, shapes: Shapes): Shape {
    this.slots[osc].drawnAt = performance.now();
    const points = Array.from({ length: SHAPE_POINTS }, (_, i) => this.bus.get(drawPointId(osc, i)));
    return this.build(shapes.pointsToHarmonics(points, Math.round(this.bus.get(`${osc}.drawEdge`))));
  }

  private shared(wave: number, shapes: Shapes): Shape | null {
    let w = this.builtIn.get(wave);
    if (!w) {
      const h = shapes.builtInShape(wave);
      if (!h) return null;
      this.builtIn.set(wave, (w = this.build(h)));
    }
    return w;
  }

  /** Normalization off: the shape already has its level (REQ-every-shape-is-levelled). */
  private build(h: Harmonics): Shape {
    return { native: this.ctx.createPeriodicWave(h.re, h.im, { disableNormalization: true }), harmonics: h };
  }
}
