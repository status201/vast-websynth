import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart } from './helpers';

/**
 * The EQUALIZER section — `specs/features/equalizer.md`.
 *
 * One of these cases is the reason this file exists at all. REQ-the-drawn-curve-is-exact claims the
 * drawn curve is **exact**: `eqResponseDb` computes the RBJ coefficients that
 * `BiquadFilterNode` is specified to use, so the picture is the filter rather
 * than a model of it. jsdom has no biquads, so that claim is uncheckable in the
 * unit suite — here it is checked against a real one.
 */

/** Read a param off the dev bridge. */
const param = (page: Page, id: string): Promise<number> =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate((p) => (window as any).__synth.bus.get(p) as number, id);

const setParam = (page: Page, id: string, v: number): Promise<void> =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(([p, x]) => (window as any).__synth.bus.set(p, x), [id, v] as [string, number]);

/** The curve the panel drew, sampled at the eight band centres. */
const drawnCurve = (page: Page, lane: string): Promise<number[]> =>
  page.evaluate((l) => {
    const v = document.querySelector<HTMLElement>(`[data-testid="eq-graph-${l}"]`)
      ?.dataset.eqCurve;
    return v ? v.split(',').map(Number) : [];
  }, lane);

/** Wait for two animation frames, so a coalesced repaint has landed. */
const settleFrames = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((r) => {
    requestAnimationFrame(() => requestAnimationFrame(() => r()));
  }));

/** Open the section (it ships folded) and select a lane. */
async function openLane(page: Page, lane: 'seq' | 'drums' | 'sampler'): Promise<void> {
  const section = page.getByTestId('eq-section');
  if (await section.evaluate((el) => el.classList.contains('collapsed'))) {
    // Clicking a tab expands and activates in one gesture.
    await page.getByTestId(`tab-eq-${lane}`).click();
  }
  await page.getByTestId(`tab-eq-${lane}`).click();
  await expect(page.getByTestId(`panel-eq-${lane}`)).toBeVisible();
  // The graphs load on the first unfold (REQ-the-graph-loads-on-first-unfold).
  await expect(page.getByTestId(`eq-canvas-${lane}`)).toBeVisible();
}

test.describe('EQUALIZER section', () => {
  test('ships folded, opens on a tab click, and switches lane', async ({ page }) => {
    await gotoAndStart(page);
    const section = page.getByTestId('eq-section');
    await expect(section).toHaveClass(/collapsed/);
    await expect(page.getByTestId('panel-eq-seq')).toBeHidden();

    await page.getByTestId('tab-eq-drums').click();
    await expect(section).not.toHaveClass(/collapsed/);
    await expect(page.getByTestId('panel-eq-drums')).toBeVisible();

    await page.getByTestId('tab-eq-sampler').click();
    await expect(page.getByTestId('panel-eq-sampler')).toBeVisible();
    await expect(page.getByTestId('panel-eq-drums')).toBeHidden();
  });

  test('the header reads EQUALIZER over the three lanes, in caps', async ({ page }) => {
    await gotoAndStart(page);
    const bar = page.getByTestId('eq-section').locator('> div').first();

    // The source text is title-case; the caps come from CSS, and
    // `text-transform` never touches `textContent` — so asserting the rendered
    // capitals means asserting the property that produces them.
    await expect(bar).toContainText('Equalizer');
    for (const t of ['Sequencer', 'Drum Machine', 'Sampler']) {
      await expect(bar).toContainText(t);
    }

    const cased = await bar.evaluate((el) => {
      const title = el.firstElementChild as HTMLElement;
      const tab = el.querySelector<HTMLElement>('[data-testid="tab-eq-seq"]')!;
      return {
        title: getComputedStyle(title).textTransform,
        tab: getComputedStyle(tab).textTransform,
        order: title.textContent,
      };
    });
    expect(cased.title).toBe('uppercase');
    expect(cased.tab).toBe('uppercase');
    // …and the title is the bar's first child, ahead of every tab (REQ-the-eq-section-is-a-folded-tab-container).
    expect(cased.order).toBe('Equalizer');
  });

  test('the switch engages the lane and lights its tab lamp', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'drums');

    const lamp = page.getByTestId('tab-eq-drums').locator('span').first();
    await expect(lamp).toHaveAttribute('data-state', 'off');

    await page.getByTestId('switch-fx.drum.eq.on').click();
    expect(await param(page, 'fx.drum.eq.on')).toBe(1);
    // Engaged but flat — the state that would otherwise be invisible (REQ-the-eq-tab-led-only-indicates).
    await expect(lamp).toHaveAttribute('data-state', 'muted');

    await setParam(page, 'fx.drum.eq.b2', -8);
    await expect(lamp).toHaveAttribute('data-state', 'on');
  });

  test('a preset writes the curve and engages the EQ (REQ-eq-presets-are-a-table-of-bus-writes)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');
    expect(await param(page, 'fx.eq.on')).toBe(0);

    await page.getByTestId('eq-preset-seq').locator('button').first().click();
    await page.getByRole('button', { name: 'Hiss Removal', exact: true }).click();

    expect(await param(page, 'fx.eq.on')).toBe(1);
    expect(await param(page, 'fx.eq.lp')).toBeLessThan(20000);
    expect(await param(page, 'fx.eq.b6')).toBeLessThan(0);
  });

  test('dragging the graph writes band gains (REQ-the-curve-is-drawn-by-dragging)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');

    const canvas = page.getByTestId('eq-canvas-seq');
    const box = (await canvas.boundingBox())!;
    // A sweep across the middle of the plot, below the zero line.
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.75, { steps: 8 });
    await page.mouse.up();

    const gains = await Promise.all(
      [2, 3, 4, 5].map((i) => param(page, `fx.eq.b${i}`)),
    );
    expect(gains.some((g) => g < -1), `drew nothing: ${gains.join(',')}`).toBe(true);
  });

  test('a wheel over the graph writes nothing (REQ-the-curve-is-drawn-by-dragging)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');
    await setParam(page, 'fx.eq.b3', -6);

    const canvas = page.getByTestId('eq-canvas-seq');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -240);

    expect(await param(page, 'fx.eq.b3')).toBe(-6);
  });

  /**
   * REQ-the-drawn-curve-is-exact, the pin that matters: build the very same filter chain in a real
   * `OfflineAudioContext` and ask the browser what its response is. If the
   * drawing and the audio ever disagree, the panel is confidently lying about
   * what the instrument sounds like — and nothing else in the suite can see it.
   */
  test('the drawn curve matches a real BiquadFilterNode within 0.5 dB', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');

    // A curve that exercises both shelves, several peaks, a non-default WIDTH
    // and both filters — i.e. every stage the response math has to get right.
    const curve: Record<string, number> = {
      'fx.eq.b0': 7, 'fx.eq.b1': -9, 'fx.eq.b2': 4, 'fx.eq.b3': -12,
      'fx.eq.b4': 6, 'fx.eq.b5': -5, 'fx.eq.b6': 3, 'fx.eq.b7': -8,
      'fx.eq.width': 2.5, 'fx.eq.hp': 60, 'fx.eq.lp': 12000,
    };
    for (const [id, v] of Object.entries(curve)) await setParam(page, id, v);
    // The graph coalesces a burst of writes into one frame (REQ-the-graph-computes-from-bus-values), so the
    // mirror is a frame behind the last `set`. Let two land before reading it.
    await settleFrames(page);

    const drawn = await drawnCurve(page, 'seq');
    expect(drawn, 'the graph published no curve').toHaveLength(8);

    const measured = await page.evaluate(async (settings) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sampleRate = (window as any).__synth.engine.ctx.sampleRate as number;
      const bands: Array<[number, BiquadFilterType]> = [
        [60, 'lowshelf'], [150, 'peaking'], [400, 'peaking'], [900, 'peaking'],
        [2000, 'peaking'], [5000, 'peaking'], [8000, 'peaking'], [12000, 'highshelf'],
      ];
      const ctx = new OfflineAudioContext(1, 128, sampleRate);
      const stages: BiquadFilterNode[] = [];

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = settings.hp;
      hp.Q.value = 0.7;
      stages.push(hp);

      bands.forEach(([hz, type], i) => {
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = hz;
        f.gain.value = settings.gains[i]!;
        if (type === 'peaking') f.Q.value = settings.width;
        stages.push(f);
      });

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = settings.lp;
      lp.Q.value = 0.7;
      stages.push(lp);

      // Series filters multiply in magnitude, i.e. sum in dB.
      const at = new Float32Array(bands.map(([hz]) => hz));
      const mag = new Float32Array(at.length);
      const phase = new Float32Array(at.length);
      const total = new Array<number>(at.length).fill(0);
      for (const s of stages) {
        s.getFrequencyResponse(at, mag, phase);
        for (let i = 0; i < at.length; i++) total[i]! += 20 * Math.log10(mag[i]!);
      }
      return total;
    }, { gains: [7, -9, 4, -12, 6, -5, 3, -8], width: 2.5, hp: 60, lp: 12000 });

    const diffs = drawn.map((d, i) => d - measured[i]!);
    const report = diffs
      .map((d, i) => `b${i}: drawn ${drawn[i]!.toFixed(2)} vs measured ${measured[i]!.toFixed(2)} (${d >= 0 ? '+' : ''}${d.toFixed(2)})`)
      .join('\n');
    expect(Math.max(...diffs.map(Math.abs)), '\n' + report).toBeLessThan(0.5);
  });

  /**
   * REQ-the-eq-page-mirrors-the-scope-row. The EQ page reuses the bottom row's own grid, so its graph should
   * sit exactly under the scope. Only a browser can see this: the alignment is
   * the product of a shared custom property, a grid, two paddings and a border,
   * and every one of those is invisible to a jsdom assertion.
   */
  test('the graph lines up with the scope above it (REQ-the-eq-page-mirrors-the-scope-row)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');

    const eq = (await page.getByTestId('eq-canvas-seq').boundingBox())!;
    const scope = (await page.getByTestId('scope-canvas').boundingBox())!;

    // The two dark screens, not the panels around them — the edges a reader
    // actually sees. One pixel of slack: the EQ page sits inside a bordered
    // section and the scope does not.
    expect(Math.abs(eq.x - scope.x), `eq ${eq.x} vs scope ${scope.x}`)
      .toBeLessThanOrEqual(1);
    // …and so do the right edges: the meter takes the column under the dock.
    expect(Math.abs(eq.x + eq.width - (scope.x + scope.width)), `eq right ${eq.x + eq.width} vs scope right ${scope.x + scope.width}`)
      .toBeLessThanOrEqual(1);
  });

  test('the meter is as wide as the dock above it (vu-meter.md REQ-the-meter-sits-under-the-dock)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');
    await expect(page.getByTestId('eq-vu-canvas')).toBeVisible();
    const vu = (await page.getByTestId('eq-vu-seq').boundingBox())!;
    // The dock's column, not the dock: the column is what the EQ's grid mirrors.
    const col = (await page.getByTestId('dock').locator('xpath=..').boundingBox())!;
    // Within the section's own 1px border, as the control column is.
    expect(Math.abs(vu.x - col.x), `vu ${vu.x} vs dock ${col.x}`).toBeLessThanOrEqual(1);
    expect(Math.abs(vu.x + vu.width - (col.x + col.width))).toBeLessThanOrEqual(1);
  });

  test('the control column is exactly the wheels\' width (REQ-the-eq-page-mirrors-the-scope-row)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');

    const wheels = (await page.getByTestId('strip-master.pitchBend')
      .locator('xpath=..').boundingBox())!;
    const controls = (await page.getByTestId('switch-fx.eq.on')
      .locator('xpath=..').locator('xpath=..').boundingBox())!;

    // Same left edge and same width as the PITCH/OCT/MOD box, to the pixel the
    // section's own border costs.
    expect(Math.abs(controls.x - wheels.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(controls.width - wheels.width)).toBeLessThanOrEqual(1);
  });

  test('resizing the scope resizes the EQ graph with it (REQ-the-eq-page-mirrors-the-scope-row)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');
    const before = (await page.getByTestId('eq-canvas-seq').boundingBox())!.height;

    // Write the property the resize grip writes, on the element it writes it to.
    await page.evaluate(() => {
      const section = document.querySelector('[data-testid="eq-section"]')!;
      (section.parentElement as HTMLElement).style.setProperty('--scope-h', '220px');
    });

    await expect.poll(async () =>
      (await page.getByTestId('eq-canvas-seq').boundingBox())!.height,
    ).toBeGreaterThan(before + 60);

    // …and the two screens are still the same height as each other.
    const eq = (await page.getByTestId('eq-canvas-seq').boundingBox())!;
    const scope = (await page.getByTestId('scope-canvas').boundingBox())!;
    expect(Math.abs(eq.height - scope.height)).toBeLessThanOrEqual(2);
  });

  /**
   * info-badges.md REQ-the-equalizer-carries-seven-badges + REQ-a-container-must-tell-badges-when-it-hides (v27). Neither opening the section (absorbed by
   * the keyboard row) nor a lane switch (three pages of one height) resizes the
   * body, so the badges only follow either if the section and its page shells are
   * observed — without them this fails at the unfold. The tab is therefore
   * clicked from inside the page: Playwright's own click scrolls its target into
   * view first, and that scroll would reflow the badges and pass with the bug
   * present.
   */
  test('info badges: the section, then each lane’s graph and knob row', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('info-badges').click();

    // Folded, as it ships — the section badge must already be reachable.
    await page.getByTestId('eq-section').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('eq-section')).toHaveClass(/collapsed/);
    await expect(page.getByTestId('info-badge-eq')).toBeVisible();
    await expect(page.getByTestId('info-badge-eq.graph.seq')).toBeHidden();

    await openLane(page, 'seq');
    await page.getByTestId('panel-eq-seq').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('info-badge-eq.graph.seq')).toBeVisible();
    await expect(page.getByTestId('info-badge-eq.knobs.seq')).toBeVisible();
    await expect(page.getByTestId('info-badge-eq.graph.drums')).toBeHidden();
    await expect(page.getByTestId('info-badge-eq.knobs.drums')).toBeHidden();

    await page.getByTestId('tab-eq-drums').evaluate((el) => (el as HTMLElement).click());
    await expect(page.getByTestId('info-badge-eq.graph.drums')).toBeVisible();
    await expect(page.getByTestId('info-badge-eq.knobs.drums')).toBeVisible();
    await expect(page.getByTestId('info-badge-eq.graph.seq')).toBeHidden();
    await expect(page.getByTestId('info-badge-eq.knobs.seq')).toBeHidden();

    await page.getByTestId('info-badge-eq.graph.drums').click();
    const modal = page.locator('.modal, [role="dialog"]').first();
    await expect(modal).toContainText('SIB');
    await expect(modal).toContainText('sibilance');
  });

  test('every lane keeps its own curve', async ({ page }) => {
    await gotoAndStart(page);
    await setParam(page, 'fx.eq.b1', -10);
    await setParam(page, 'fx.drum.eq.b6', 8);

    expect(await param(page, 'fx.drum.eq.b1')).toBe(0);
    expect(await param(page, 'fx.sampler.eq.b1')).toBe(0);
    expect(await param(page, 'fx.eq.b6')).toBe(0);
  });
});

/**
 * section-title.md — the one heading FX, MACHINES and EQUALIZER share. It lives
 * here because the Equalizer's title is where it started; the claims are about
 * real layout (where the icons land, what overflows), which jsdom cannot give.
 */
test.describe('section headings', () => {
  const SECTIONS = { fx: 'fx', machines: 'pattern-row', eq: 'eq-section' } as const;

  /** For each section's bar: its heading's icon x, text visibility, and the bar's fit. */
  const headings = (page: Page) => page.evaluate((ids) => {
    const out: Record<string, {
      text: string; iconX: number; labelW: number; barH: number; overflow: number;
    }> = {};
    for (const [key, id] of Object.entries(ids)) {
      const bar = document.querySelector(`[data-testid="${id}"]`)!.firstElementChild as HTMLElement;
      const heading = bar.firstElementChild as HTMLElement;
      out[key] = {
        text: heading.textContent ?? '',
        iconX: heading.querySelector('svg.ui-icon')!.getBoundingClientRect().left,
        labelW: heading.querySelector('.icon-label')!.getBoundingClientRect().width,
        barH: bar.getBoundingClientRect().height,
        overflow: bar.scrollWidth - bar.clientWidth,
      };
    }
    return out;
  }, SECTIONS);

  test('each section wears its heading, and the icons line up (REQ-one-equalizer-per-lane, REQ-one-q-knob-over-the-bands)', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await gotoAndStart(page);
    const h = await headings(page);
    expect(h.fx!.text).toBe('FX');
    expect(h.machines!.text).toBe('Machines');
    expect(h.eq!.text).toBe('Equalizer');

    expect(Math.abs(h.fx!.iconX - h.machines!.iconX)).toBeLessThanOrEqual(1);
    expect(Math.abs(h.eq!.iconX - h.machines!.iconX)).toBeLessThanOrEqual(1);
    // The FX bar carries its own 1px top border; the tab bars sit under their
    // panel's. Within a pixel is the same bar to the eye.
    expect(Math.abs(h.fx!.barH - h.machines!.barH)).toBeLessThanOrEqual(1);
    expect(Math.abs(h.eq!.barH - h.machines!.barH)).toBeLessThanOrEqual(1);

    // Below 992px --side-margin drops to 8px; a literal on the FX section once
    // left its icon 14px right of the others there.
    await page.setViewportSize({ width: 900, height: 900 });
    const narrow = await headings(page);
    expect(Math.abs(narrow.fx!.iconX - narrow.machines!.iconX)).toBeLessThanOrEqual(1);
    expect(Math.abs(narrow.eq!.iconX - narrow.machines!.iconX)).toBeLessThanOrEqual(1);
  });

  test('MACHINES shows its word only where the tabs leave room (REQ-the-eq-is-a-no-op-by-default)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoAndStart(page);
    const wide = await headings(page);
    expect(wide.machines!.labelW, 'the word is shown').toBeGreaterThan(40);
    expect(wide.machines!.overflow, 'and the row still fits').toBe(0);

    await page.setViewportSize({ width: 1140, height: 900 });
    const compact = await headings(page);
    // Visually hidden, not removed: the accessible name survives.
    expect(compact.machines!.labelW).toBeLessThanOrEqual(1);
    expect(compact.machines!.text).toBe('Machines');
    // FX and EQUALIZER have room at every width and keep their words.
    expect(compact.eq!.labelW).toBeGreaterThan(40);
    expect(compact.fx!.labelW).toBeGreaterThan(10);
  });

  test('no machine tab wraps its label just above the 992px step (REQ-the-eq-is-a-no-op-by-default v3)', async ({ page }) => {
    await gotoAndStart(page);
    /** Tallest tab in each tabbed bar, and the machine tabs' font size. */
    const tabs = () => page.evaluate(() => {
      const tallest = (id: string): number => Math.max(...[
        ...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"] > :first-child button[data-testid^="tab-"]`),
      ].map((t) => t.getBoundingClientRect().height));
      const first = document.querySelector<HTMLElement>('[data-testid="tab-arp"]')!;
      return { machines: tallest('pattern-row'), eq: tallest('eq-section'), fontSize: getComputedStyle(first).fontSize };
    });

    // Inside the band that used to wrap (993-1027px measured): a wrapped label
    // makes that tab ~12px taller than the equalizer's single-line tabs.
    await page.setViewportSize({ width: 1010, height: 900 });
    const narrow = await tabs();
    expect(narrow.machines).toBeLessThanOrEqual(narrow.eq + 1);
    expect(narrow.fontSize).toBe('10px');

    // …and the full-size type is back where the row has room for it.
    await page.setViewportSize({ width: 1080, height: 900 });
    const wide = await tabs();
    expect(wide.fontSize).toBe('11px');
    expect(wide.machines).toBeLessThanOrEqual(wide.eq + 1);
  });

  test('a heading dims while its section is folded (REQ-eq-params-come-from-one-factory)', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await gotoAndStart(page);

    /** The heading's colour, and the two tokens resolved the same way, so the
     *  comparison survives a theme retune rather than pinning an rgb literal. */
    const read = (id: string) => page.evaluate((testId) => {
      const resolve = (v: string): string => {
        const probe = document.createElement('span');
        probe.style.color = `var(${v})`;
        document.body.appendChild(probe);
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      };
      const bar = document.querySelector(`[data-testid="${testId}"]`)!.firstElementChild!;
      return {
        heading: getComputedStyle(bar.firstElementChild!).color,
        text: resolve('--text'),
        dim: resolve('--text-dim'),
      };
    }, id);

    // The equalizer ships folded.
    const folded = await read('eq-section');
    expect(folded.text, 'the two tokens must differ for this to mean anything').not.toBe(folded.dim);
    expect(folded.heading).toBe(folded.dim);

    await page.getByTestId('tab-eq-seq').click();
    expect((await read('eq-section')).heading).toBe(folded.text);

    // FX follows its own fold, not the equalizer's. It ships open above 1280px.
    const fxOpen = await read('fx');
    expect(fxOpen.heading).toBe(fxOpen.text);
    await page.getByTestId('fx').click({ position: { x: 200, y: 10 } });
    expect((await read('fx')).heading).toBe(fxOpen.dim);
    expect((await read('eq-section')).heading, 'the equalizer stays open').toBe(fxOpen.text);
  });

  // section-title.md REQ-folded-selected-tab-dims — selected but folded: the yellow burns low, the LEDs don't move.
  test("a folded row's selected tab dims to the dim yellow and its LEDs stay as they are (REQ-the-eq-declares-a-longer-drain)", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await gotoAndStart(page);
    const row = page.getByTestId('pattern-row');
    await expect(row).not.toHaveClass(/collapsed/); // the pattern row ships open above the compact width

    const read = () => page.evaluate(() => {
      const resolve = (v: string): string => {
        const probe = document.createElement('span');
        probe.style.color = `var(${v})`;
        document.body.appendChild(probe);
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      };
      const bar = document.querySelector('[data-testid="pattern-row"]')!.firstElementChild!;
      const active = bar.querySelector<HTMLElement>('button.active')!;
      const leds = [...bar.querySelectorAll<HTMLElement>('button[data-testid^="tab-"] > span:first-child:not(:only-child)')]
        .map((l) => { const s = getComputedStyle(l); return `${s.backgroundColor}|${s.boxShadow}`; });
      return {
        tab: getComputedStyle(active).color,
        glow: getComputedStyle(active).textShadow,
        leds,
        bright: resolve('--accent-secondary'),
        dim: resolve('--accent-secondary-dim'),
        headingDim: resolve('--text-dim'),
      };
    });

    const open = await read();
    expect(open.leds.length, 'the machine tabs carry LEDs').toBeGreaterThan(0);
    expect(open.tab).toBe(open.bright);
    expect(open.dim, 'the tab dim is not the heading dim').not.toBe(open.headingDim);

    // A raw mouse click at the heading, as the fold test below explains: the
    // heading is pointer-events:none, and the click falls through to the bar.
    const foldRow = async (): Promise<void> => {
      const box = (await row.locator('> div').first().locator('> span').first().boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    await foldRow();
    await expect(row).toHaveClass(/collapsed/);
    const folded = await read();
    expect(folded.tab).toBe(open.dim);
    expect(folded.glow).toBe('none');
    expect(folded.leds, 'a fold never touches a lamp').toEqual(open.leds);

    await foldRow();
    await expect(row).not.toHaveClass(/collapsed/);
    expect((await read()).tab).toBe(open.bright);
  });

  test('a click on a heading still folds its section', async ({ page }) => {
    await gotoAndStart(page);
    const section = page.getByTestId('eq-section');
    const heading = section.locator('> div').first().locator('> span').first();
    await heading.scrollIntoViewIfNeeded();
    const before = await section.evaluate((el) => el.classList.contains('collapsed'));
    // A raw mouse click at the heading, not `heading.click()`: the heading is
    // pointer-events:none by design, which Playwright's actionability check
    // refuses — and the whole point is that the click falls through to the bar.
    const box = (await heading.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await section.evaluate((el) => el.classList.contains('collapsed'))).toBe(!before);
  });
});


test.describe('EQUALIZER section on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('no meter, and the graph still ends where the scope does (REQ-the-eq-page-mirrors-the-scope-row)', async ({ page }) => {
    await gotoAndStart(page);
    await openLane(page, 'seq');
    // No dock on a phone (shortcut-dock.md REQ-the-dock-hides-on-a-phone), so no column under it.
    await expect(page.getByTestId('eq-vu-seq')).toBeHidden();
    const eq = (await page.getByTestId('eq-canvas-seq').boundingBox())!;
    const scope = (await page.getByTestId('scope-canvas').boundingBox())!;
    expect(Math.abs(eq.x - scope.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(eq.x + eq.width - (scope.x + scope.width))).toBeLessThanOrEqual(1);
  });
});
