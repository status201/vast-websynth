import { test, expect } from './fixtures';
import { gotoAndStart, startAudio } from './helpers';

/**
 * The Wave/Spectrum visualizer's Mono/Stereo toggle (specs/features/scope.md).
 * Asserts the toggle state machine + orthogonality with Wave/Spectrum, the
 * per-channel analyser data path via the dev-only `window.__synth.engine` bridge,
 * and the Spectrum peak-hold (max-dB line rises with sound, click-to-reset).
 */

/** The auto-gain mirrored onto the canvas dataset (null when absent/empty). */
const waveGain = (page: import('@playwright/test').Page): Promise<number | null> =>
  page.evaluate(() => {
    const v = document.querySelector<HTMLCanvasElement>('[data-testid="scope-canvas"]')
      ?.dataset.waveGain;
    return v === undefined || v === '' ? null : parseFloat(v);
  });

/**
 * The toggle's mono label, as an exact-match pattern rather than a string: a demo
 * song shares the word, and tests/no-shipped-demo-names.test.ts bans a quoted
 * token equal to any demo name.
 */
const MONO = /^Mono$/;

test.describe('scope mono/stereo', () => {
  test('channels toggle defaults to Mono and flips to Stereo and back', async ({ page }) => {
    await gotoAndStart(page);
    const chan = page.getByTestId('scope-channels-toggle');
    await expect(chan).toHaveText(MONO);
    await chan.click();
    await expect(chan).toHaveText('Stereo');
    await chan.click();
    await expect(chan).toHaveText(MONO);
  });

  test('Mono/Stereo is independent of Wave/Spectrum', async ({ page }) => {
    await gotoAndStart(page);
    const mode = page.getByTestId('scope-toggle');
    const chan = page.getByTestId('scope-channels-toggle');
    await expect(mode).toHaveText('Wave');
    await expect(chan).toHaveText(MONO);

    // Switch the view to Spectrum, then the channels to Stereo — neither resets
    // the other.
    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await chan.click();
    await expect(chan).toHaveText('Stereo');
    await expect(mode).toHaveText('Spectrum');
  });

  test('engine exposes distinct, working left/right analysers tapped pre-master', async ({ page }) => {
    await gotoAndStart(page);
    const info = await page.evaluate(() => {
      const e = (window as unknown as {
        __synth: { engine: { analyser: AnalyserNode; analyserL: AnalyserNode; analyserR: AnalyserNode } };
      }).__synth.engine;
      const isAnalyser = (n: unknown): boolean => n instanceof AnalyserNode;
      // Prove the L analyser is live: pulling time-domain data fills the buffer.
      const buf = new Uint8Array(e.analyserL.fftSize);
      e.analyserL.getByteTimeDomainData(buf);
      return {
        allAnalysers: isAnalyser(e.analyser) && isAnalyser(e.analyserL) && isAnalyser(e.analyserR),
        distinct: e.analyserL !== e.analyserR && e.analyserL !== e.analyser && e.analyserR !== e.analyser,
        fftMatches: e.analyserL.fftSize === e.analyser.fftSize && e.analyserR.fftSize === e.analyser.fftSize,
        bufLen: buf.length,
      };
    });
    expect(info.allAnalysers).toBe(true);
    expect(info.distinct).toBe(true);
    expect(info.fftMatches).toBe(true);
    expect(info.bufLen).toBe(1024);
  });

  test('Spectrum peak-hold rises with sound and resets on a graph click', async ({ page }) => {
    await gotoAndStart(page);
    const mode = page.getByTestId('scope-toggle');
    const canvas = page.getByTestId('scope-canvas');

    // The held peak dB mirrored onto the canvas dataset (null when absent/empty).
    const peakDb = (): Promise<number | null> =>
      page.evaluate(() => {
        const v = document.querySelector<HTMLCanvasElement>('[data-testid="scope-canvas"]')
          ?.dataset.peak;
        return v === undefined || v === '' ? null : parseFloat(v);
      });
    const play = (on: boolean): Promise<void> =>
      page.evaluate((down) => {
        const eng = (window as unknown as { __synth: { engine: {
          playNote(n: number, v?: number): void; releaseNote(n: number): void;
        } } }).__synth.engine;
        for (const n of [60, 64, 67]) down ? eng.playNote(n, 0.9) : eng.releaseNote(n);
      }, on);

    // Wave view exposes no peak readout.
    await expect(mode).toHaveText('Wave');
    expect(await peakDb()).toBeNull();

    // Spectrum + sound: the peak-hold climbs off the -70 dB floor.
    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await play(true);
    await page.waitForTimeout(400);
    const loud = await peakDb();
    expect(loud).not.toBeNull();
    expect(loud!).toBeGreaterThan(-65);

    // Release, let the tail die, then click the graph to reset — it drops back down.
    await play(false);
    await page.waitForTimeout(500);
    await canvas.click();
    await page.waitForTimeout(150);
    const afterReset = await peakDb();
    expect(afterReset!).toBeLessThan(loud!);

    // Switching back to Wave clears the readout entirely.
    await mode.click();
    await expect(mode).toHaveText('Wave');
    await page.waitForTimeout(100);
    expect(await peakDb()).toBeNull();
  });

  test('Zones is Spectrum-only and toggles the overlay (scope-spectrum.md REQ-a-zones-toggle)', async ({ page }) => {
    await gotoAndStart(page);
    const mode = page.getByTestId('scope-toggle');
    const zones = page.getByTestId('scope-zones-toggle');
    const canvasZones = (): Promise<string | null> =>
      page.evaluate(() => document.querySelector<HTMLCanvasElement>(
        '[data-testid="scope-canvas"]',
      )?.dataset.zones ?? null);

    // Wave: the button is not on the panel at all, and there is nothing to report.
    await expect(mode).toHaveText('Wave');
    await expect(zones).toBeHidden();
    expect(await canvasZones()).toBeNull();

    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await expect(zones).toBeVisible();
    expect(await canvasZones()).toBe('off');

    await zones.click();
    expect(await canvasZones()).toBe('on');

    // Back to Wave: hidden again, readout dropped.
    await mode.click();
    await expect(zones).toBeHidden();
    expect(await canvasZones()).toBeNull();
  });

  test('hovering the Spectrum reads out a frequency (scope-spectrum.md REQ-hovering-reads-out-a-frequency)', async ({ page }) => {
    await gotoAndStart(page);
    const mode = page.getByTestId('scope-toggle');
    const canvas = page.getByTestId('scope-canvas');
    const cursorHz = (): Promise<number | null> =>
      page.evaluate(() => {
        const v = document.querySelector<HTMLCanvasElement>('[data-testid="scope-canvas"]')
          ?.dataset.cursorHz;
        return v === undefined || v === '' ? null : parseFloat(v);
      });

    await mode.click();
    await expect(mode).toHaveText('Spectrum');

    const box = (await canvas.boundingBox())!;
    // A quarter of the way across sits low in the audible range on a log axis —
    // the assertion that would fail outright if the mapping were still linear.
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
    await page.waitForTimeout(120);
    const hz = await cursorHz();
    expect(hz).not.toBeNull();
    expect(hz!).toBeGreaterThan(20); // SPECTRUM_F_MIN — the left edge of the plot
    expect(hz!).toBeLessThan(400);   // a linear axis would read several kHz here

    // Leaving the canvas drops the readout.
    await page.mouse.move(box.x + box.width / 2, box.y - 40);
    await page.waitForTimeout(120);
    expect(await cursorHz()).toBeNull();
  });

  test('Wave exposes the applied auto-gain, and Spectrum clears it', async ({ page }) => {
    await gotoAndStart(page);
    const mode = page.getByTestId('scope-toggle');

    // Wave is the boot view; the gain appears on the first drawn frame and is
    // never below unity (a clipping signal is scaled 1:1, never shrunk).
    await expect(mode).toHaveText('Wave');
    await page.waitForTimeout(150);
    const gain = await waveGain(page);
    expect(gain).not.toBeNull();
    expect(gain!).toBeGreaterThanOrEqual(1);

    // Spectrum drops the readout (and freezes the gain).
    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await page.waitForTimeout(100);
    expect(await waveGain(page)).toBeNull();
  });

  // scope-health.md REQ-canvas-context-loss-is-survivable — a backgrounded tab can have its canvas backing store
  // reclaimed. The recovery is the pair of listeners, and this proves they are
  // wired in a real browser: the loop is still painting after the round trip.
  test('a lost and restored canvas context keeps drawing', async ({ page }) => {
    await gotoAndStart(page);
    const canvas = page.getByTestId('scope-canvas');

    // Without preventDefault the browser never restores a lost 2D context.
    const prevented = await canvas.evaluate((el) =>
      !el.dispatchEvent(new Event('contextlost', { cancelable: true })));
    expect(prevented).toBe(true);

    await canvas.evaluate((el) => { el.dispatchEvent(new Event('contextrestored')); });

    // Clear the dataset mirror the honest way (it only writes on change) and
    // watch it come back — which it can only do from a live frame.
    const mode = page.getByTestId('scope-toggle');
    await mode.click();                       // → Spectrum, clears waveGain
    await expect(mode).toHaveText('Spectrum');
    await mode.click();                       // → Wave
    await expect(mode).toHaveText('Wave');
    await expect
      .poll(async () => await waveGain(page), { timeout: 2000 })
      .toBeGreaterThanOrEqual(1);
  });

  // scope-health.md REQ-waiting-for-contextrestored-is-bounded/REQ-a-lost-context-is-escaped-by-replacing-the-canvas
  // — the twin of the case above, and the hole v12 left: here
  // the restore is deliberately NEVER given. `stop()` was the last thing that ever
  // happened to the panel, and no control could undo it. Note there is no
  // visibility change anywhere in this test: the tab is foregrounded throughout,
  // which is exactly the GPU-process-crash shape.
  test('a context that is never restored recovers on its own', async ({ page }) => {
    await gotoAndStart(page);
    const canvas = page.getByTestId('scope-canvas');

    const prevented = await canvas.evaluate((el) =>
      !el.dispatchEvent(new Event('contextlost', { cancelable: true })));
    expect(prevented).toBe(true);
    // ...and nothing answers it.

    // Clear the dataset mirror the honest way, then watch a live frame put it back.
    // Worst case is the restore window plus one watchdog period.
    const mode = page.getByTestId('scope-toggle');
    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await mode.click();
    await expect(mode).toHaveText('Wave');
    await expect
      .poll(async () => await waveGain(page), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);

    // The escape was a replacement element, in the same slot, still laid out.
    await expect(page.getByTestId('scope-canvas')).toHaveAttribute('data-rebuilds', '1');
    const box = await page.getByTestId('scope-canvas').boundingBox();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);
  });

  // scope-health.md REQ-a-watchdog-restarts-a-stalled-loop — the only case in the suite that backgrounds the page for
  // real rather than dispatching a synthetic event at it.
  test('the scope comes back from a real backgrounding', async ({ page, context }) => {
    await gotoAndStart(page);

    const mode = page.getByTestId('scope-toggle');
    await expect(mode).toHaveText('Wave');
    await expect.poll(async () => await waveGain(page), { timeout: 2000 }).not.toBeNull();

    // A second page in the same context takes the foreground, which is a genuine
    // visibilitychange for the first — then hand it back.
    const other = await context.newPage();
    await other.goto('about:blank');
    await other.bringToFront();
    await page.waitForTimeout(1500);
    await page.bringToFront();

    // Clear the mirror and watch a live frame rewrite it.
    await mode.click();
    await expect(mode).toHaveText('Spectrum');
    await mode.click();
    await expect(mode).toHaveText('Wave');
    await expect
      .poll(async () => await waveGain(page), { timeout: 5000 })
      .toBeGreaterThanOrEqual(1);

    await other.close();
  });
});

/**
 * The resize handle (scope.md REQ-a-scope-resize-handle/REQ-the-scope-height-persists).
 * It drags the shared bottom row (the scope row's minimum since scope v18),
 * so the PITCH/OCT/MOD wheel strips grow with the scope — that shared row is the
 * whole mechanism, and the strip assertion is what pins it.
 */
test.describe('scope resize', () => {
  const SCOPE_H_DEFAULT = 130;
  const SCOPE_H_MAX = 260;

  /** Drag the grip `dy` px upward (positive = taller). */
  async function dragHandle(page: import('@playwright/test').Page, dy: number): Promise<void> {
    const handle = page.getByTestId('scope-resize-handle');
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Two steps: the first move starts the stroke, the second lands it — a
    // single jump can outrun the rAF-coalesced write.
    await page.mouse.move(x, y - dy / 2);
    await page.mouse.move(x, y - dy);
    await page.mouse.up();
  }

  /** `--scope-h` is written inline on `.bottom` — the one element that carries it. */
  const rowHeight = (page: import('@playwright/test').Page): Promise<number> =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[style*="--scope-h"]');
      return el ? parseInt(el.style.getPropertyValue('--scope-h'), 10) : Number.NaN;
    });

  test('dragging the handle grows the scope and the wheel strips with it', async ({ page }) => {
    await gotoAndStart(page);
    const canvas = page.getByTestId('scope-canvas');
    const strip = page.getByTestId('strip-master.modWheel');

    expect(await rowHeight(page)).toBe(SCOPE_H_DEFAULT);
    const canvasBefore = (await canvas.boundingBox())!.height;
    const stripBefore = (await strip.boundingBox())!.height;

    await dragHandle(page, 60);

    expect(await rowHeight(page)).toBe(SCOPE_H_DEFAULT + 60);
    const canvasAfter = (await canvas.boundingBox())!.height;
    const stripAfter = (await strip.boundingBox())!.height;
    // Both live in the resized row, so both gain the full 60px.
    expect(canvasAfter - canvasBefore).toBeCloseTo(60, 0);
    expect(stripAfter - stripBefore).toBeCloseTo(60, 0);
  });

  test('the height stops at twice the default, and survives a reload', async ({ page }) => {
    await gotoAndStart(page);
    // Drag well past the ceiling — it clamps rather than running away.
    await dragHandle(page, 400);
    expect(await rowHeight(page)).toBe(SCOPE_H_MAX);

    await page.reload();
    await startAudio(page);

    expect(await rowHeight(page)).toBe(SCOPE_H_MAX);
    await expect(page.getByTestId('scope-resize-handle'))
      .toHaveAttribute('aria-valuenow', String(SCOPE_H_MAX));
  });

  test('double-clicking the grip resets the height', async ({ page }) => {
    await gotoAndStart(page);
    await dragHandle(page, 80);
    expect(await rowHeight(page)).toBe(SCOPE_H_DEFAULT + 80);

    await page.getByTestId('scope-resize-handle').dblclick();
    expect(await rowHeight(page)).toBe(SCOPE_H_DEFAULT);
  });
});

// scope-spectrum.md REQ-zero-db-is-the-top-of-the-graph — 0 dB at the top is a full-scale sine at the
// output, so a sine's held peak reads its level in dBFS and agrees with the VU meter's
// sample peak (vu-meter.md). It read about 16 dB high when the scale was the analyser's
// default range relabelled. At an output offset of 0 the output is the mix; at VOL 0.8
// it is the mix plus the trim plus the volume law (ADR-038).
test('a sine reads its level in dBFS on the Spectrum, as the meter does', async ({ page }) => {
  await gotoAndStart(page);
  await page.getByTestId('scope-toggle').click(); // Spectrum
  const read = await page.evaluate(async () => {
    const e = (window as any).__synth.engine;
    const bus = (window as any).__synth.bus;
    // masterGain = volume² · 10^(9/20) = 1: an output offset of 0.
    bus.set('master.volume', 10 ** (-9 / 40));
    const ctx: AudioContext = e.ctx;
    const osc = ctx.createOscillator();
    osc.frequency.value = 1000;
    const g = ctx.createGain();
    g.gain.value = 0.1; // -20 dBFS
    osc.connect(g).connect(e.preMaster);
    osc.start();
    await new Promise((r) => setTimeout(r, 1500));
    const buf = new Float32Array(e.analyserL.fftSize);
    e.analyserL.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    const canvas = document.querySelector('[data-testid="scope-canvas"]') as HTMLElement;
    const label = canvas.dataset.peak;
    // Turned up, the held peak snaps up by the new offset.
    bus.set('master.volume', 0.8);
    await new Promise((r) => setTimeout(r, 500));
    const louder = canvas.dataset.peak;
    osc.stop();
    return { sample: 20 * Math.log10(peak), spectrum: Number(label), louder: Number(louder) };
  });
  expect(read.sample).toBeCloseTo(-20, 1);
  expect(Math.abs(read.spectrum - -20), `spectrum read ${read.spectrum} dB`).toBeLessThanOrEqual(1.5);
  const offset = 9 + 40 * Math.log10(0.8); // outputOffsetDb(0.8, 1), about +5.1
  expect(read.louder - read.spectrum, `louder read ${read.louder} dB`).toBeCloseTo(offset, 0);
});
