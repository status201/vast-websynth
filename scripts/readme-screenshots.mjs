// Retake the README screenshots from the running app.
//
// Drives the dev server in Playwright's bundled Chromium (headless, so no
// scrollbars) at 1920×1080, DPR 1. Run manually and commit the output:
//
//   node scripts/readme-screenshots.mjs [--demo <name>] [--bar <n>] [--url <app url>]
//                                       [--only <shot,shot>]
//
// --only takes shot names (hero, machines, eq, sequencer, motion, help, studio,
// wave) and retakes just those, so adding one shot does not churn every committed PNG.
//
// Outputs (public/), each 1920×1080. Every shot pins its theme: the app's
// default look follows the system (Auto), and a retake must not change look
// because a default did (ui-themes.md).
//   vast-websynth.png               Classic: the demo loaded but stopped, Play's
//                                   green cue caught lit, pattern row folded,
//                                   C4 F4 G4 held from the computer keyboard and
//                                   the scope on Wave at a full swing
//   vast-websynth-drum-machine.png  Vibrant: stopped at --bar, Drum Machine tab,
//                                   with the Transport (widened to the whole song),
//                                   Live FX and XY pad windows open
//   vast-websynth-song-tab.png      Race: the same, on the Song tab
//   vast-websynth-eq-scope.png      Dark at 67% UI scale: the demo playing,
//                                   machines folded, the scope at its full height
//                                   on Spectrum, the EQUALIZER unfolded on its
//                                   Sequencer tab, and G4 D5 A5 A#5 shown lit
//                                   (for the picture; the song feeds the scope)
//   vast-websynth-sequencer.png     Jungle: 1985-2 playing bar 15, FX open, the
//                                   Sequencer tab following the playhead, the
//                                   Transport window at the foot of the frame
//   vast-websynth-motion-machine.png Light: Gankogui stopped at bar 1, FX folded,
//                                   the Motion tab with its XY pad and A/B lanes
//   vast-websynth-help-badges.png   Race: Bunk stopped, FX folded, the Sequencer
//                                   tab, info badges on and AMP ENV's help open
//   vast-websynth-sample-studio.png Race: Take Me On stopped, slot 1's EDIT
//                                   opening the sample studio on its Vocoder tool
//   vast-websynth-wave-editor.png   Race at 150% UI scale: no demo, the pipes
//                                   preset, the wave editor open on OSC 1
//
// Framing is judged by eye — look at every shot before committing it.

import { statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startDevServer, bootApp } from './lib/bench-app.mjs';
import { flag } from './lib/cli.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicDir = root + 'public/';
const PORT = 5191;

const DEMO = flag('demo', 'Nocturne');
/** The Sequencer shot's demo and bar: a full bank, chords on three tracks under
 *  the lead, caught on the bar's sixth step. */
const SEQ_DEMO = '1985-2';
const SEQ_BAR = 15;
const SEQ_READOUT = '15.06';
/** The help shot loads its own demo: busy on every lane. */
const HELP_DEMO = 'Bunk';
/** The Motion shot's demo: its bar-1 bank fills the XY pad and two lanes. */
const MOTION_DEMO = 'Gankogui';
/** The sample studio's demo: slot 1 holds a drum break to edit. */
const STUDIO_DEMO = 'Take Me On';
/** The wave editor's sound: a drawing on each oscillator. */
const WAVE_PRESET = 'pipes';
const ONLY = flag('only', null)?.split(',');
const wanted = (name) => !ONLY || ONLY.includes(name);
const BAR = Number(flag('bar', '9'));

const VIEWPORT = { width: 1920, height: 1080 };
/** Where the machine panel's bottom edge sits in the two scrolled shots. */
const PANEL_BOTTOM_Y = 1068;
/** Top-left of each floating window in the two scrolled shots. The XY pad is
 *  placed by its right edge, so it hugs the panel's right side at any width.
 *  TRANSPORT is widened until its bar strip shows the whole song, and LIVE FX
 *  then follows its right edge, so a longer or shorter demo reflows the row. */
const WINDOWS = [
  { testId: 'transport-window', left: 36, top: 202, fitStrip: true },
  { testId: 'livefx-window', after: 'transport-window', gap: 8, top: 205 },
  { testId: 'xypad-window', right: 1885, top: 155 },
];

// ------------------------------------------------------------- dev server

const urlFlag = flag('url', null);
const server = urlFlag ? null : await startDevServer({ root, port: PORT, tag: 'readme-screenshots' });
const url = urlFlag ?? server.url;

// ------------------------------------------------------------------ steps

/** A booted page with the demo loaded, the pattern row open on the Song tab.
 *  `prefs` are extra workspace entries seeded into storage before boot; the
 *  theme is Dark unless they say otherwise. A `null` demo leaves the app as it
 *  boots. */
async function openApp(browser, prefs = {}, demo = DEMO) {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  // The bench boot, with Performance mode off, the pattern row open and the
  // Dark theme unless `prefs` say otherwise.
  await bootApp(page, url, {
    tier: 'off',
    storage: { 'websynth.ui.collapsed.pattern': '0', 'websynth.ui.theme': 'dark', ...prefs },
  });
  if (demo === null) return page;

  await page.getByTestId('tab-song').click();
  const btn = page.getByTestId(`song-demo-${demo}`);
  if (await btn.count() === 0) throw new Error(`no demo named "${demo}" (check the Song panel's Demos row)`);
  if (!(await btn.isVisible())) await page.getByTestId('song-demo-more').click();
  await btn.click();
  await page.locator(`[data-testid="demo-loaded-info"][aria-label="About ${demo}"]`)
    .waitFor({ state: 'attached', timeout: 30_000 });

  // Leave the page as a visitor would see it: the demo row folded again, and
  // no "Loaded …" toast over the keyboard.
  const more = page.getByTestId('song-demo-more');
  if (await more.count() > 0 && (await more.textContent())?.trim() === 'Less') await more.click();
  // The toast lands a beat after the song does, so wait for it rather than look.
  await page.getByTestId('toast-dismiss').click({ timeout: 5000 }).catch(() => {});
  return page;
}

/** The body is the page's scroller, not the window (see e2e page-scrollbar.spec.ts). */
const scrollTo = (page, y) => page.evaluate((top) => {
  for (const el of [document.scrollingElement, document.documentElement, document.body]) {
    if (el) el.scrollTop = Math.max(0, top);
  }
}, y);

/** Scroll so `testId`'s bottom edge lands on `viewportY`. */
async function scrollBottomTo(page, testId, viewportY) {
  const delta = await page.getByTestId(testId).evaluate((el) => el.getBoundingClientRect().bottom);
  const now = await page.evaluate(() => document.body.scrollTop || document.documentElement.scrollTop);
  await scrollTo(page, now + delta - viewportY);
}

/** Drag a floating window by its title bar so its corner lands on the target:
 *  across by `left`, `right`, `after` another window or `centre`; down by `top`
 *  or `bottom`. */
async function placeWindow(page, { testId, left, right, centre, after, gap = 0, top, bottom }) {
  const win = page.getByTestId(testId);
  await win.waitFor({ state: 'visible' });
  const box = await win.boundingBox();
  const bar = await win.locator(':scope > :first-child').boundingBox();
  if (!box || !bar) throw new Error(`${testId} has no bounding box`);
  let targetLeft = left ?? (centre === undefined ? right - box.width : centre - box.width / 2);
  const targetTop = top ?? bottom - box.height;
  if (after) {
    const prev = await page.getByTestId(after).boundingBox();
    if (!prev) throw new Error(`${after} has no bounding box`);
    targetLeft = prev.x + prev.width + gap;
  }
  // Grab the bar's middle — clear of the − and × buttons at its ends. Each
  // window is placed as soon as it opens, before the next can cover its bar.
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + targetLeft - box.x, y + targetTop - box.y, { steps: 8 });
  await page.mouse.up();
}

/**
 * Widen a resizable window until its bar strip shows every bar: drag its grip
 * well past the end, and the grip's live bounds clamp it to exactly "controls +
 * whole strip" (transport-window.md REQ-the-window-width-is-resizable). The
 * width is remembered in this page's storage only — a fresh browser context.
 */
async function fitStrip(page, testId) {
  const grip = await page.getByTestId(`${testId}-resize`).boundingBox();
  if (!grip) throw new Error(`${testId} has no resize grip`);
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 800, y, { steps: 8 });
  await page.mouse.up();
}

/** Jump to `bar` (1-based) on the open Transport window's bar strip. */
async function goToBar(page, bar) {
  const cell = page.locator('[data-testid^="transportw-scrub-"]').filter({ hasText: new RegExp(`^${bar}$`) });
  if (await cell.count() === 0) throw new Error(`the song has no bar ${bar}`);
  await cell.first().click();
}

/** With the transport playing: let the spectrum fill in, then catch a chord —
 *  wait until three or more keys are lit by the playing notes (keyboard.ts
 *  marks them `.seq`), so the scope shows a full band rather than one bass note. */
async function catchChord(page) {
  await page.waitForTimeout(4000);
  await page.waitForFunction(
    () => [...document.querySelectorAll('.seq')].filter((el) => /key/i.test(el.className)).length >= 3,
    null, { timeout: 30_000, polling: 50 },
  ).catch(() => console.warn('readme-screenshots: no chord within 30 s — shooting anyway'));
}

/** The EQ shot's lit keys — shown, not played: G4 D5 A5 A#5. */
const EQ_KEYS = [67, 74, 81, 82];

/**
 * Light `notes` on the keyboard for the picture only: each gets the held-key
 * class (`.active`, keyboard.ts) without a note being sounded, and the keys the
 * playing song lights (`.seq`) are cleared and kept clear, so the keyboard
 * shows exactly these. The song still feeds the scope and the EQ.
 */
async function showKeys(page, notes) {
  const missing = await page.evaluate((notes) => {
    const lost = notes.filter((n) => !document.querySelector(`[data-note="${n}"]`));
    const unSeq = (el) => el.classList.contains('seq') && el.dataset.note !== undefined && el.classList.remove('seq');
    document.querySelectorAll('[data-note]').forEach(unSeq);
    new MutationObserver((records) => records.forEach((r) => unSeq(r.target)))
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    for (const n of notes) document.querySelector(`[data-note="${n}"]`)?.classList.add('active');
    return lost;
  }, notes);
  if (missing.length) throw new Error(`the keyboard has no key for note(s) ${missing.join(', ')}`);
}

/** Judge a hero take *in the screenshot*, decoded in the page since Node has
 *  no PNG decoder here:
 *  - `swing`: how far the Wave trace swings — its whole vertical extent, top to
 *    bottom, as a fraction of the scope's height. A held chord draws a few
 *    smooth cycles, which a per-column measure would score near zero however
 *    tall they are.
 *  - `ledLit`: whether Play's LED shows its green cue — the centre pixel of the
 *    LED is the cue colour. The DOM can say the cue is frozen lit while a take
 *    caught early under load still shows the dark LED, so only the image counts.
 *  Both colours are read from the page's theme tokens (ui-themes.md), so the
 *  judge works in whatever theme the shot pins. */
async function judgeTake(page, png, { scope, led }) {
  return page.evaluate(async ({ b64, scope, led }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const px = (r) => ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height));

    // Resolve a colour token through a probe.
    const token = (name) => {
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      probe.style.color = `var(${name})`;
      const rgb = getComputedStyle(probe).color.match(/rgba?\(([^)]+)\)/)[1].split(',').slice(0, 3).map(Number);
      probe.remove();
      return rgb;
    };
    const near = (d, i, rgb, tol) => Math.hypot(d[i] - rgb[0], d[i + 1] - rgb[1], d[i + 2] - rgb[2]) < tol;
    const traceRgb = token('--screen-trace');
    const trace = (d, i) => near(d, i, traceRgb, 70);
    const centre = ctx.getImageData(Math.round(led.x + led.width / 2), Math.round(led.y + led.height / 2), 1, 1).data;
    const ledLit = near(centre, 0, token('--led-good'), 60);
    const s = px(scope);
    let top = s.height;
    let bottom = -1;
    for (let x = 0; x < s.width; x += 2) {
      for (let y = 0; y < s.height; y++) {
        if (trace(s.data, (y * s.width + x) * 4)) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
      }
    }
    return { swing: bottom >= 0 ? (bottom - top) / s.height : 0, ledLit };
  }, { b64: png.toString('base64'), scope, led });
}

/** The hero's chord, held from the computer keyboard: the QWERTY bottom row
 *  starts at C4 (shortcuts.ts `baseOctave`), so Z V B are C4 F4 G4. */
const HERO_CHORD = [{ key: 'z', note: 60 }, { key: 'v', note: 65 }, { key: 'b', note: 67 }];

/**
 * Hold the chord and wait until the keyboard lights every key of it — a held
 * key carries `.active` (keyboard.ts), read from the DOM: judging it from the
 * image's colours mistook the black keys' drop shadow for a lit key. Nothing
 * plays but the chord, so it stays lit for every take.
 */
async function holdChord(page) {
  for (const { key } of HERO_CHORD) await page.keyboard.down(key);
  await page.waitForFunction(
    (notes) => notes.every((n) => document.querySelector(`[data-note="${n}"]`)?.classList.contains('active')),
    HERO_CHORD.map((c) => c.note), { timeout: 5000 },
  );
}

/**
 * Catch Play's green cue lit. While stopped with a demo freshly loaded, the
 * LED's lit face flashes on a 0.4 s infinite animation (header.module.css
 * `ledFlash`, lit for the first half) — far shorter than a full-page
 * screenshot, so timing the take against it is a coin toss. Instead the
 * animation is paused in its lit half: the take shows the cue exactly as it
 * looks lit, and every retry below shows it the same.
 */
async function freezeCueLit(page) {
  await page.locator('[data-testid="transport-play"].cue').waitFor({ timeout: 5000 });
  const frozen = await page.evaluate(() => {
    const flash = document.getAnimations().find((a) => /ledFlash/.test(a.animationName ?? ''));
    if (!flash) return false;
    flash.pause();
    flash.currentTime = 100;
    return true;
  });
  if (!frozen) throw new Error('Play has no green cue animation to catch lit');
}

/**
 * Shoot the hero for `windowMs` and keep, of the takes that show Play's cue
 * lit, the one whose Wave trace swings furthest *in the image* — the scope
 * redraws every frame and the held chord still moves under the filter's LFO,
 * so a check before the screenshot proves nothing about it. Held, Nocturne's
 * chord spans 0.70–0.85 of the scope, so `minSwing` is a floor that warns, not
 * a target that stops early.
 */
async function shootWave(page, file, { minSwing = 0.35, windowMs = 20_000 } = {}) {
  const scope = await page.getByTestId('scope-canvas').boundingBox();
  const led = await page.locator('[data-testid="transport-play"] .switch-led').boundingBox();
  if (!scope || !led) throw new Error('the scope or the Play LED has no bounding box');
  const deadline = Date.now() + windowMs;
  let best = null;
  do {
    const png = await page.screenshot();
    const { swing, ledLit } = await judgeTake(page, png, { scope, led });
    if (ledLit && (!best || swing > best.swing)) best = { png, swing };
  } while (Date.now() < deadline);
  if (!best) throw new Error(`no take in ${windowMs / 1000} s showed Play's cue lit`);
  if (best.swing < minSwing) console.warn(`readme-screenshots: best wave swing ${best.swing.toFixed(2)} < ${minSwing}`);
  writeFileSync(publicDir + file, best.png);
  console.log(`wrote public/${file} (${best.png.length} bytes, swing ${best.swing.toFixed(2)})`);
}

async function shoot(page, file) {
  // Two frames, so the last click's paint is on screen.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: publicDir + file });
  console.log(`wrote public/${file} (${statSync(publicDir + file).size} bytes)`);
}

// ------------------------------------------------------------------ shots

const [transportWin, liveFxWin, xyWin] = WINDOWS;
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  // 1 — the hero: the demo loaded but not played, so Play shows its green
  // "press play" cue; at the top, pattern row folded, a C–F–G chord held by
  // hand and the scope on Wave (its default) — shot 4 shows the Spectrum, so
  // between them both views are seen.
  if (wanted('hero')) {
    const page = await openApp(browser, { 'websynth.ui.theme': 'classic' });
    await page.locator('[data-testid="pattern-row"] [aria-label="Collapse panel"]').first().click();
    await scrollTo(page, 0);
    // The fold arrow just clicked keeps focus, and its ring would sit in the
    // shot; the chord's keys reach the window either way.
    await page.evaluate(() => document.activeElement?.blur());
    await holdChord(page);
    // Past the attack and decay, onto the sustain.
    await page.waitForTimeout(1000);
    await freezeCueLit(page);
    await shootWave(page, 'vast-websynth.png');
    for (const { key } of HERO_CHORD) await page.keyboard.up(key);
    await page.close();
  }

  // 2 + 3 — stopped at BAR, the three windows open, scrolled to the machine
  // panel. Each in its own theme, so each gets its own page.
  const MACHINE_SHOTS = [
    { tab: 'drums', theme: 'vibrant', file: 'vast-websynth-drum-machine.png' },
    { tab: 'song', theme: 'race', file: 'vast-websynth-song-tab.png' },
  ];
  for (const m of wanted('machines') ? MACHINE_SHOTS : []) {
    const page = await openApp(browser, { 'websynth.ui.theme': m.theme });
    await page.getByTestId('transport-open').click();
    await placeWindow(page, transportWin);
    if (transportWin.fitStrip) await fitStrip(page, transportWin.testId);
    await goToBar(page, BAR);
    await page.getByTestId('livefx-open').click();
    await placeWindow(page, liveFxWin);
    await page.getByTestId('perf-xypad').click();
    await placeWindow(page, xyWin);

    await page.getByTestId(`tab-${m.tab}`).click();
    await scrollBottomTo(page, 'pattern-row', PANEL_BOTTOM_Y);
    await shoot(page, m.file);
    await page.close();
  }

  // 4 — the analysis pair: playing, machines folded, the scope at its ceiling
  // (src/state/scope-height.ts SCOPE_H_MAX, seeded as the stored preference)
  // on Spectrum, and the EQUALIZER unfolded on its Sequencer tab, scrolled so
  // the keyboard's bottom edge sits where the machine panel's does above. At
  // 67% UI scale (ui-scale.md, seeded as the stored preference) the whole rack
  // fits the frame and the wider keyboard fills its foot.
  if (wanted('eq')) {
    const page = await openApp(browser, {
      'websynth.ui.scale': '67',
      'websynth.ui.scope.height': '260',
      'websynth.ui.collapsed.eq': '0',
    });
    await page.locator('[data-testid="pattern-row"] [aria-label="Collapse panel"]').first().click();
    await page.getByTestId('tab-eq-seq').click();
    await page.getByTestId('scope-toggle').click();
    await page.getByTestId('transport-play').click();
    await catchChord(page);
    await showKeys(page, EQ_KEYS);
    await scrollBottomTo(page, 'keyboard', PANEL_BOTTOM_Y);
    await shoot(page, 'vast-websynth-eq-scope.png');
    await page.close();
  }

  // 5 — the step sequencer (sequencer.md): Jungle, 1985-2 playing, the FX
  // row open, the Sequencer tab following the playhead (FOLLOW is on by default),
  // at the top of the page. The Transport window sits at the foot of the frame,
  // over the scope, clear of the step settings.
  if (wanted('sequencer')) {
    const page = await openApp(browser, {
      'websynth.ui.theme': 'jungle',
      'websynth.ui.collapsed.fx': '0',
    }, SEQ_DEMO);
    // The button that opens the window is on the Song tab, where the demo left us.
    await page.getByTestId('transport-open').click();
    await page.getByTestId('tab-seq').click();
    await scrollTo(page, 0);
    await placeWindow(page, { testId: 'transport-window', centre: VIEWPORT.width / 2, bottom: PANEL_BOTTOM_Y });
    await goToBar(page, SEQ_BAR);
    await page.getByTestId('transport-play').click();
    // No hover or focus ring in the shot.
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForFunction(
      (at) => document.querySelector('[data-testid="transportw-readout"]')?.textContent?.trim() === at,
      SEQ_READOUT, { timeout: 15_000 },
    );
    await shoot(page, 'vast-websynth-sequencer.png');
    await page.close();
  }

  // 6 — the Motion tab, in Light: Gankogui as loaded — stopped at bar 1 — with
  // FX folded, so the lanes get the room; bar 1's bank fills the XY pad and both
  // A and B lanes. Scrolled so the machine panel's bottom edge sits where it does
  // in shots 2 and 3.
  if (wanted('motion')) {
    const page = await openApp(browser, {
      'websynth.ui.theme': 'light',
      'websynth.ui.collapsed.fx': '1',
    }, MOTION_DEMO);
    await page.getByTestId('tab-motion').click();
    await scrollBottomTo(page, 'pattern-row', PANEL_BOTTOM_Y);
    await shoot(page, 'vast-websynth-motion-machine.png');
    await page.close();
  }

  // 7 — help (onboarding.md): Race, Bunk loaded and stopped, FX folded, the
  // Sequencer tab, at the top; the info badges on and AMP ENV's opened, so its
  // help modal with the live envelope graph sits over the dimmed badges.
  if (wanted('help')) {
    const page = await openApp(browser, {
      'websynth.ui.theme': 'race',
      'websynth.ui.collapsed.fx': '1',
    }, HELP_DEMO);
    await page.getByTestId('tab-seq').click();
    await scrollTo(page, 0);
    await page.getByTestId('info-badges').click();
    await page.getByTestId('info-badge-ampenv').click();
    await page.getByRole('dialog', { name: 'Amp Envelope (ADSR)' }).waitFor({ state: 'visible' });
    // Let the modal's entrance settle before the frame is taken.
    await page.waitForTimeout(500);
    await shoot(page, 'vast-websynth-help-badges.png');
    await page.close();
  }

  // 8 — the sample studio (sample-recorder.md, vocoder.md): Race, Take Me On
  // loaded and stopped, the Sampler tab, slot 1's EDIT opening the studio on
  // its Edit screen with the Vocoder tool picked.
  if (wanted('studio')) {
    const page = await openApp(browser, { 'websynth.ui.theme': 'race' }, STUDIO_DEMO);
    await page.getByTestId('tab-sampler').click();
    await page.getByTestId('sampler-edit-0').click();
    await page.getByTestId('rec-screen-edit').waitFor({ state: 'visible' });
    await page.getByTestId('ptab-sample-vocoder').click();
    await page.getByTestId('voc-page').waitFor({ state: 'visible' });
    // Clear the tab's focus ring and let the modal's entrance settle.
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(500);
    await shoot(page, 'vast-websynth-sample-studio.png');
    await page.close();
  }

  // 9 — the wave editor (wave-editor.md): Race at 150% UI scale, the factory
  // preset whose two oscillators are both drawn, FX and machines folded, and the
  // editor right of both OSC panels so their DRAW buttons and MORPH knobs show.
  if (wanted('wave')) {
    const page = await openApp(browser, {
      'websynth.ui.theme': 'race',
      'websynth.ui.scale': '150',
      'websynth.ui.collapsed.fx': '1',
      'websynth.ui.collapsed.pattern': '1',
    }, null);
    const preset = page.getByTestId('preset-select');
    await preset.getByRole('button').first().click();
    await preset.getByRole('button', { name: WAVE_PRESET, exact: true }).click();
    await page.getByTestId('seg-osc1.wave-4').click();
    await placeWindow(page, { testId: 'wave-editor', left: 957, top: 0 });
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(500);
    await shoot(page, 'vast-websynth-wave-editor.png');
    await page.close();
  }
} finally {
  await browser.close();
  server?.stop();
}
