/**
 * Wakeup source for the transport clock. The scheduling logic stays on the
 * main thread (`clock.ts`); only the periodic wakeup is abstracted so it can
 * run in a Worker — worker timers are exempt from background-tab timer
 * throttling and keep firing through main-thread jank (rAF work, GC), which
 * otherwise starves the look-ahead horizon and bunches hits on mobile.
 */
export interface TickTimer {
  /** Fire `cb` every `intervalMs` until `stop()`. Restarts if already running. */
  start(cb: () => void, intervalMs: number): void;
  stop(): void;
}

/** Bundled by Vite, which needs `new Worker(new URL(…))` spelled out like this. */
const spawnWorker = (): Worker =>
  new Worker(new URL('./clock-timer-worker.ts', import.meta.url), { type: 'module' });

/** `setInterval` in a dedicated Worker. */
export class WorkerTimer implements TickTimer {
  private worker: Worker | null = null;
  private cb: (() => void) | null = null;
  private ms = 0;
  /** Set for good once the worker is lost (transport.md REQ-a-lost-timer-worker-falls-back). */
  private fallback: TimeoutTimer | null = null;

  start(cb: () => void, intervalMs: number): void {
    this.cb = cb;
    this.ms = intervalMs;
    if (this.fallback) {
      this.fallback.start(cb, intervalMs);
      return;
    }
    if (!this.worker) {
      this.worker = spawnWorker();
      // A wakeup may still be in flight after stop(); cb is nulled then.
      this.worker.onmessage = () => { this.cb?.(); };
      this.worker.onerror = () => this.loseWorker();
    }
    this.worker.postMessage({ cmd: 'start', ms: intervalMs });
  }

  stop(): void {
    this.cb = null;
    this.worker?.postMessage({ cmd: 'stop' });
    this.fallback?.stop();
  }

  /** Its script did not load, which is only known after `start()` has returned. */
  private loseWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.fallback = new TimeoutTimer();
    if (this.cb) this.fallback.start(this.cb, this.ms);
  }
}

/** Main-thread `setTimeout` loop — fallback where `Worker` is unavailable. */
export class TimeoutTimer implements TickTimer {
  private id: number | null = null;
  private running = false;

  start(cb: () => void, intervalMs: number): void {
    this.stop();
    this.running = true;
    const arm = (): void => {
      this.id = window.setTimeout(() => {
        if (!this.running) return;
        cb();
        if (this.running) arm(); // cb may have called stop()
      }, intervalMs);
    };
    arm();
  }

  stop(): void {
    this.running = false;
    if (this.id !== null) {
      clearTimeout(this.id);
      this.id = null;
    }
  }
}

/** Fetch the worker's script before the first Play asks for it, so it is there offline
 *  (pwa-install.md REQ-deferred-chunks-are-warmed-on-idle). The first wakeup says it loaded. */
export function warmTickWorker(): void {
  if (typeof Worker === 'undefined') return;
  const w = spawnWorker();
  w.onmessage = () => w.terminate();
  w.onerror = () => w.terminate();
  w.postMessage({ cmd: 'start', ms: 1 });
}

/** Worker-backed when the platform supports it, else the main-thread loop. */
export function defaultTickTimer(): TickTimer {
  return typeof Worker !== 'undefined' ? new WorkerTimer() : new TimeoutTimer();
}
