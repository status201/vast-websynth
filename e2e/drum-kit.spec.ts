import { readFileSync } from 'node:fs';
import { test, expect, type Page } from './fixtures';
import { gotoAndStart, startAudio, busGet, busSet } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The drum panel's per-drum sound design: a selected-drum tuning strip
 * (tune/decay/tone/drive/pan/vol + Reset), plus the header KIT dropdown and
 * Randomize button. All of it flows UI → bus.set, read back via the dev bridge.
 */
test.describe('drum kits & per-drum tuning', () => {
  test('the tuning strip exposes per-drum knobs and retargets on selection', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-drums').click();

    // Track 0 is selected by default → its channel knobs are present.
    await expect(page.getByTestId('knob-drum.t0.tone')).toBeVisible();
    await expect(page.getByTestId('knob-drum.t0.drive')).toBeVisible();
    await expect(page.getByTestId('knob-drum.t0.pan')).toBeVisible();

    // Clicking another drum's label retargets the strip to that track.
    await page.getByTestId('drum-track-2').click();
    await expect(page.getByTestId('knob-drum.t2.tone')).toBeVisible();
  });

  test('reset restores the selected track to its defaults', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-drums').click();

    await busSet(page, 'drum.t0.drive', 0.6);
    expect(await busGet(page, 'drum.t0.drive')).toBeCloseTo(0.6);

    // Track 0 is selected by default; Reset returns its params to defaults.
    await page.getByTestId('drum-reset').click();
    expect(await busGet(page, 'drum.t0.drive')).toBe(0);
  });

  test('randomize moves per-track params off their defaults', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-drums').click();

    await page.getByTestId('drum-randomize').click();
    const changed = await page.evaluate(() => {
      const bus = (window as any).__synth.bus;
      let n = 0;
      for (let i = 0; i < 8; i++) {
        for (const p of ['tune', 'decay', 'tone', 'drive', 'pan']) {
          const id = `drum.t${i}.${p}`;
          if (bus.get(id) !== bus.def(id).default) n++;
        }
      }
      return n;
    });
    expect(changed).toBeGreaterThan(0);
  });

  test('selecting a kit applies its per-track values', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-drums').click();

    const select = page.getByTestId('drum-kit');
    await select.click(); // open the popover
    await select.getByText('808', { exact: true }).click();

    // The 808 kit tunes the kick (track 0) down.
    await expect.poll(() => busGet(page, 'drum.t0.tune')).toBeLessThan(0);
  });
});

test.describe('saved drum kits (drum-kits.md)', () => {
  const KIT = 'Dub';
  const FX = 'fx.drum.reverb.mix';

  const pick = async (page: Page, name: string): Promise<void> => {
    await page.getByTestId('drum-kit').click();
    await page.getByTestId('drum-kit').getByText(name, { exact: true }).last().click();
  };

  /** Set a drum sound with its own reverb and save it. */
  const saveKit = async (page: Page): Promise<void> => {
    await page.getByTestId('tab-drums').click();
    await busSet(page, 'drum.t0.tune', 5);
    await busSet(page, FX, 0.4);
    await expect(page.getByTestId('drum-kit')).toContainText('Custom');
    await page.getByTestId('drum-kits-open').click();
    await page.getByTestId('kit-mgr-save').click();
    await page.getByTestId('dialog-input').fill(KIT);
    await page.getByTestId('dialog-confirm').click();
    await expect(page.getByTestId('kit-toast')).toContainText(KIT);
    await page.getByTestId('kit-mgr-close').click();
    await expect(page.getByTestId('drum-kit')).toContainText(KIT);
  };

  test('a saved kit survives a reload, brings its FX back, and can be undone', async ({ page }) => {
    await gotoAndStart(page);
    await saveKit(page);
    await page.reload();
    await startAudio(page);
    await page.getByTestId('tab-drums').click();

    await busSet(page, 'drum.t0.tune', -3);
    await busSet(page, FX, 0.1);
    await expect(page.getByTestId('drum-kit')).toContainText('Custom');
    await pick(page, KIT);
    expect(await busGet(page, 'drum.t0.tune')).toBeCloseTo(5);
    expect(await busGet(page, FX)).toBeCloseTo(0.4);
    await expect(page.getByTestId('drum-kit')).toContainText(KIT);

    await page.getByTestId('kit-toast').getByText('Undo').click();
    expect(await busGet(page, 'drum.t0.tune')).toBeCloseTo(-3);
    expect(await busGet(page, FX)).toBeCloseTo(0.1);
  });

  // drum-kit-authoring.md REQ-the-kits-window-has-an-ai-prompt
  test('an AI’s kit goes from the Kits window into the KIT menu', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-drums').click();
    await page.getByTestId('drum-kits-open').click();
    await page.getByTestId('kit-mgr-ai').click();
    await expect(page.getByRole('dialog', { name: 'Generate a drum kit with AI' })).toBeVisible();
    await expect(page.getByTestId('kit-manager')).not.toBeAttached();

    const file = { format: 'websynth-drum-kits', version: 1, name: 'AI', kits: { 'AI Dust': { 'drum.t0.tune': -4 } } };
    await page.getByTestId('paste-input').fill(`Here you go:\n\`\`\`json\n${JSON.stringify(file)}\n\`\`\`\nEnjoy!`);
    await page.getByTestId('paste-confirm').click();
    await expect(page.getByTestId('kit-import-row-AI Dust')).toContainText('new');
    await expect(page.getByTestId('paste-input')).toBeHidden();
    await page.getByTestId('kit-import-confirm').click();

    expect(await busGet(page, 'drum.t0.tune')).toBe(0); // an import is not heard
    await pick(page, 'AI Dust');
    expect(await busGet(page, 'drum.t0.tune')).toBe(-4);
  });

  test('a kit file makes the round trip', async ({ page }) => {
    await gotoAndStart(page);
    await saveKit(page);
    await page.getByTestId('drum-kits-open').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('kit-mgr-export-all').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.kits\.websynth\.json$/);
    const path = (await download.path())!;

    await page.getByTestId('kit-mgr-delete').click();
    await page.getByTestId('kit-delete-row').getByRole('button').click();
    await page.getByTestId('dialog-confirm').click();
    await expect(page.getByTestId('kit-delete-row')).toHaveCount(0);
    await page.getByTestId('kit-delete-back').click();

    await page.getByTestId('kit-mgr-file').setInputFiles({
      name: 'mine.kits.websynth.json', mimeType: 'application/json', buffer: readFileSync(path),
    });
    await expect(page.getByTestId(`kit-import-row-${KIT}`)).toContainText('new');
    await page.getByTestId('kit-import-confirm').click();
    await expect(page.getByTestId('drum-kit')).toContainText(KIT);
  });
});
