// midi-import.md REQ-an-import-lands-like-any-import, REQ-a-midi-file-opens-the-review,
// REQ-tempo-changes-ride-a-motion-track: a generated .mid through the Song panel's
// Import and through a window drop.
import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart, busGet } from './helpers';
import { notesFile, tempo } from '../tests/fixtures/smf';

const S = 24;
/**
 * Two 4/4 bars, the first at 133 BPM and the second at 140: a C-E-G line on
 * channel 1, kick and snare on channel 10, and one note in bar 2.
 */
const MIDI = Buffer.from(notesFile(
  [[0, S, 60, 0], [4 * S, S, 64, 0], [8 * S, S, 67, 0], [0, S, 36, 9], [8 * S, S, 38, 9], [16 * S, S, 60, 0]],
  96,
  [[0, tempo(133)], [16 * S, tempo(140)]],
));

const seqStep = (page: Page, step: number) =>
  page.evaluate((s) => {
    const cell = (window as any).__synth.patterns.seqBanks[0][0][s];
    return { on: cell.on as boolean, note: cell.note as number };
  }, step);

test('a .mid chosen with Import lands through the review, and Undo takes it back', async ({ page }) => {
  await gotoAndStart(page);
  const before = await busGet(page, 'transport.bpm');

  await page.getByTestId('song-import-file').setInputFiles({ name: 'Line.mid', mimeType: 'audio/midi', buffer: MIDI });
  await expect(page.getByTestId('midi-import-modal')).toBeVisible();
  await expect(page.getByTestId('midi-import-report')).toContainText('Synth:');
  await page.getByTestId('midi-import-confirm').click();

  await expect.poll(() => busGet(page, 'transport.bpm')).toBe(133);
  expect(await seqStep(page, 4)).toEqual({ on: true, note: 64 });
  expect(await busGet(page, 'seq.on')).toBe(1);
  expect(await busGet(page, 'drum.on')).toBe(1);
  // The tempo change rides motion track A, in step mode.
  expect(await busGet(page, 'motion.on')).toBe(1);
  expect(await busGet(page, 'motion.t0.slide')).toBe(0);

  await expect(page.getByTestId('song-undo-toast')).toBeVisible();
  await page.getByTestId('toast-action').click();
  await expect.poll(() => busGet(page, 'transport.bpm')).toBe(before);
});

test('a .mid dropped on the window opens the same review', async ({ page }) => {
  await gotoAndStart(page);
  const url = page.url();
  const dt = await page.evaluateHandle((bytes) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(bytes)], 'Line.mid', { type: 'audio/midi' }));
    return d;
  }, [...MIDI]);
  await page.dispatchEvent('body', 'dragenter', { dataTransfer: dt });
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dt });
  await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
  await expect(page.getByTestId('midi-import-modal')).toBeVisible();
  await page.getByTestId('midi-import-cancel').click();
  await expect(page.getByTestId('midi-import-modal')).toHaveCount(0);
  expect(page.url()).toBe(url);
});
