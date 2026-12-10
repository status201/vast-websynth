import { test, expect, type Page } from './fixtures';
import { gotoAndStart, busSet } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The DSP worklets make sound — in a real browser, through the real graph.
 *
 * Unit tests run every processor against a harness, and the rest of the suite
 * checks that the controls write their params, but nothing heard the worklets
 * themselves. Two of them fail *quietly* by design: a sync worklet that will not
 * load leaves the voices on their native oscillators
 * (oscillator-sync.md REQ-the-pair-is-built-on-first-use), and a reverse-delay
 * core that will not load leaves the delay's wet silent
 * (delay-types.md REQ-the-other-types-load-on-first-use). Either keeps every
 * other test green. And a worklet whose `process()` throws goes silent for good,
 * reported only by a `processorerror` event on its node.
 *
 * So each check is made to tell the worklet apart from its fallback, and each
 * fallback gets a negative control that blocks the worklet's file and asserts
 * the same measurement then fails — proof the positive check can fail at all.
 *
 * Levels are read from the pre-master analyser (`engine.analyserL`) as the
 * scope does, so the master limiter is not in the way. A NaN from a worklet does
 * reach it (checked when this spec was written), so "finite" is a real check.
 */

/**
 * Records every worklet module load, node built and processor error, from before
 * boot. `fail` names module files whose load is made to fail, for the negative
 * controls. It fails at `addModule` itself — where the app catches a failed load —
 * because neither `page.route` nor `context.route` intercepts a worklet's module
 * fetch in Chromium (both were tried).
 */
function recordWorklets(page: Page, fail: string[] = []): Promise<void> {
  return page.addInitScript((failing) => {
    const log = {
      modules: [] as { url: string; ok: boolean | null }[],
      nodes: {} as Record<string, number>,
      errors: [] as string[],
    };
    (window as any).__worklets = log;

    const addModule = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (url: string | URL, opts?: WorkletOptions) {
      const rec = { url: String(url), ok: null as boolean | null };
      log.modules.push(rec);
      if (failing.some((f) => rec.url.endsWith(f))) {
        rec.ok = false;
        return Promise.reject(new DOMException('blocked by worklet-sound.spec.ts', 'AbortError'));
      }
      return addModule.call(this, url, opts).then(
        () => { rec.ok = true; },
        (err: unknown) => { rec.ok = false; throw err; },
      );
    };

    // A subclass under the global name: the app constructs `new AudioWorkletNode`
    // at call time, so every node goes through here, and it is still a real one.
    const Native = window.AudioWorkletNode;
    class Recorded extends Native {
      constructor(ctx: BaseAudioContext, name: string, opts?: AudioWorkletNodeOptions) {
        super(ctx, name, opts); // throws if `name` was never registered
        log.nodes[name] = (log.nodes[name] ?? 0) + 1;
        this.addEventListener('processorerror', (e) => {
          log.errors.push(`${name}: ${(e as ErrorEvent).message || 'processorerror'}`);
        });
      }
    }
    (window as any).AudioWorkletNode = Recorded;
  }, fail);
}

type WorkletLog = { modules: { url: string; ok: boolean | null }[]; nodes: Record<string, number>; errors: string[] };
const workletLog = (page: Page): Promise<WorkletLog> => page.evaluate(() => (window as any).__worklets);
const nodesBuilt = async (page: Page, name: string): Promise<number> => (await workletLog(page)).nodes[name] ?? 0;

interface Reading {
  /** RMS over every finite sample read, in dBFS (−Infinity for silence). */
  rmsDb: number;
  peak: number;
  /** Samples that were NaN or ±Infinity. */
  nonFinite: number;
  /** Power-weighted mean frequency of the spectrum, Hz — a brightness figure. */
  centroid: number;
}

/** Read the pre-master analyser for `ms`, folding every frame into one reading. */
async function listen(page: Page, ms = 300): Promise<Reading> {
  const r = await page.evaluate(async (dur) => {
    const e = (window as any).__synth.engine;
    const a: AnalyserNode = e.analyserL;
    const binHz = e.ctx.sampleRate / a.fftSize;
    const td = new Float32Array(a.fftSize);
    const fd = new Float32Array(a.frequencyBinCount);
    let sum = 0; let n = 0; let peak = 0; let nonFinite = 0; let cNum = 0; let cDen = 0;
    const end = performance.now() + dur;
    while (performance.now() < end) {
      a.getFloatTimeDomainData(td);
      for (const v of td) {
        if (!Number.isFinite(v)) { nonFinite++; continue; }
        sum += v * v; n++;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      a.getFloatFrequencyData(fd);
      for (let i = 0; i < fd.length; i++) {
        const db = fd[i]!;
        if (!Number.isFinite(db)) continue;
        const p = 10 ** (db / 10);
        cNum += p * i * binHz; cDen += p;
      }
      await new Promise((res) => setTimeout(res, 30));
    }
    return { ms: n ? sum / n : 0, peak, nonFinite, centroid: cDen ? cNum / cDen : 0 };
  }, ms);
  return { rmsDb: 10 * Math.log10(r.ms), peak: r.peak, nonFinite: r.nonFinite, centroid: r.centroid };
}

const NOTE = 48;
const hold = (page: Page): Promise<void> =>
  page.evaluate((n) => (window as any).__synth.engine.playNote(n, 0.9), NOTE);

/** Comfortably above silence: a held note reads about −26 to −33 dBFS here. */
const AUDIBLE_DB = -60;

/** A reading that is sound, finite and not blown up — or what is wrong with it. */
function faults(r: Reading): string[] {
  const out: string[] = [];
  if (r.nonFinite > 0) out.push(`${r.nonFinite} non-finite samples`);
  if (!(r.rmsDb > AUDIBLE_DB)) out.push(`silent (${r.rmsDb.toFixed(1)} dBFS)`);
  if (r.peak >= 1) out.push(`peak ${r.peak.toFixed(3)} — blown up`);
  return out;
}

const fmt = (r: Reading): string =>
  `${r.rmsDb.toFixed(1)} dBFS, peak ${r.peak.toFixed(3)}, centroid ${Math.round(r.centroid)} Hz`;

test.describe('the voice filter worklet', () => {
  test('every filter model sounds: finite, audible and bounded', async ({ page }) => {
    await recordWorklets(page);
    await gotoAndStart(page);

    // Boot awaits this module, so a failure would not get this far — but the
    // node count says every voice really runs through it.
    const log = await workletLog(page);
    expect(log.modules.find((m) => m.url.includes('ladder-filter'))?.ok).toBe(true);
    expect(log.nodes['ladder-filter'] ?? 0).toBeGreaterThan(0);

    const models = await page.evaluate(() =>
      (window as any).__synth.bus.def('filter.model').labels as string[]);
    await hold(page);
    await page.waitForTimeout(200);

    const bad: string[] = [];
    for (let m = 0; m < models.length; m++) {
      await busSet(page, 'filter.model', m);
      await page.waitForTimeout(150);
      const r = await listen(page, 250);
      const f = faults(r);
      if (f.length) bad.push(`${models[m]}: ${f.join(', ')} (${fmt(r)})`);
    }
    expect(bad, 'filter models that did not sound right').toEqual([]);
    expect((await workletLog(page)).errors).toEqual([]);
  });
});

/**
 * OSC 2 alone, the filter wide open and SYNC far up: hard sync to a slave three
 * octaves up is unmistakably brighter than the plain oscillator. The native
 * fallback cannot do that — SYNC reaches nothing until a pair exists — so
 * "brighter" is what proves the sync worklet is the sound.
 */
async function syncSetup(page: Page): Promise<Reading> {
  await busSet(page, 'filter.cutoff', 130);
  await busSet(page, 'osc1.level', 0);
  await busSet(page, 'osc2.level', 1);
  await busSet(page, 'osc2.syncPitch', 36);
  await hold(page);
  await page.waitForTimeout(300);
  return listen(page);
}

/** Brighter than this many times the unsynced centroid counts as synced (measured ~4.6× hard, ~3.8× soft). */
const SYNC_BRIGHTER = 2;

test.describe('the oscillator-sync worklet', () => {
  test('hard and soft sync brighten the sound through the pair', async ({ page }) => {
    await recordWorklets(page);
    await gotoAndStart(page);
    expect(await nodesBuilt(page, 'sync-osc')).toBe(0); // built on first use, never at boot

    const off = await syncSetup(page);
    expect(faults(off), fmt(off)).toEqual([]);

    await busSet(page, 'osc2.sync', 1); // hard
    await expect.poll(() => nodesBuilt(page, 'sync-osc')).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    const hard = await listen(page);
    expect(faults(hard), fmt(hard)).toEqual([]);
    expect(hard.centroid, `hard ${fmt(hard)} vs off ${fmt(off)}`).toBeGreaterThan(off.centroid * SYNC_BRIGHTER);

    await busSet(page, 'osc2.sync', 2); // soft
    await page.waitForTimeout(300);
    const soft = await listen(page);
    expect(faults(soft), fmt(soft)).toEqual([]);
    expect(soft.centroid, `soft ${fmt(soft)} vs off ${fmt(off)}`).toBeGreaterThan(off.centroid * SYNC_BRIGHTER);

    expect((await workletLog(page)).errors).toEqual([]);
  });

  test('negative control: without its worklet, sync plays native and is no brighter', async ({ page }) => {
    await recordWorklets(page, ['/worklets/sync-osc.js']);
    await gotoAndStart(page);

    const off = await syncSetup(page);
    await busSet(page, 'osc2.sync', 1);
    await expect.poll(async () =>
      (await workletLog(page)).modules.find((m) => m.url.includes('sync-osc'))?.ok).toBe(false);
    await page.waitForTimeout(400);
    const hard = await listen(page);

    expect(await nodesBuilt(page, 'sync-osc')).toBe(0);
    expect(faults(hard), fmt(hard)).toEqual([]); // still playing — natively
    expect(hard.centroid, `hard ${fmt(hard)} vs off ${fmt(off)}`).toBeLessThan(off.centroid * SYNC_BRIGHTER);
  });
});

/**
 * At MIX 1 the delay's dry is gone, so everything heard is the wet. Feedback 0
 * and REVERSE chosen before any note means the DIGITAL line never held audio to
 * spill while the reverse core loads: whatever sounds is the reverse worklet.
 */
async function reverseSetup(page: Page): Promise<void> {
  await busSet(page, 'fx.delay.on', 1);
  await busSet(page, 'fx.delay.mix', 1);
  await busSet(page, 'fx.delay.feedback', 0);
  const reverse = await page.evaluate(() =>
    ((window as any).__synth.bus.def('fx.delay.type').labels as string[]).indexOf('REVERSE'));
  expect(reverse).toBeGreaterThan(0);
  await busSet(page, 'fx.delay.type', reverse);
}

test.describe('the reverse-delay worklet', () => {
  test('REVERSE at full mix sounds, and the sound is the reverse core', async ({ page }) => {
    await recordWorklets(page);
    await gotoAndStart(page);
    await reverseSetup(page);
    await expect.poll(() => nodesBuilt(page, 'reverse-delay')).toBeGreaterThan(0);

    await hold(page);
    await page.waitForTimeout(1000); // a window of TIME (0.35 s) before the first reversed one
    const r = await listen(page);
    expect(faults(r), fmt(r)).toEqual([]);
    expect((await workletLog(page)).errors).toEqual([]);
  });

  test('negative control: without its worklet, the same wet is silent', async ({ page }) => {
    await recordWorklets(page, ['/worklets/reverse-delay.js']);
    await gotoAndStart(page);
    await reverseSetup(page);
    await expect.poll(async () =>
      (await workletLog(page)).modules.find((m) => m.url.includes('reverse-delay'))?.ok).toBe(false);

    await hold(page);
    await page.waitForTimeout(1000);
    const r = await listen(page);
    expect(await nodesBuilt(page, 'reverse-delay')).toBe(0);
    expect(r.rmsDb, fmt(r)).toBeLessThan(AUDIBLE_DB);
  });
});
