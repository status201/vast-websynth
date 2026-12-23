/**
 * Shared harness for the two cascade tools (specs/features/css-cascade-layers.md):
 * starts a server, boots the app at a viewport, drives it into a named UI state,
 * and freezes every animation so two captures of the same state are identical.
 *
 * `fingerprint.mjs` runs against `vite preview` — the shipped bundle, in the
 * shipped CSS order, which is the order that actually has to stay put.
 * `conflicts.mjs` runs against `vite dev`, where every module is its own
 * `<style data-vite-dev-id>` and a rule can be traced back to the file it came from.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chromium, firefox } from 'playwright';

/** Desktop wide, the two compact breakpoints the shell is laid out around, a tablet and a phone. */
export const VIEWPORTS = [
  { name: 'w1920', width: 1920, height: 1080 },
  { name: 'w1280', width: 1280, height: 900 },
  { name: 'w1140', width: 1140, height: 900 },
  { name: 'w900', width: 900, height: 1100 },
  { name: 'w390', width: 390, height: 844 },
];

/** Viewports the lazily-loaded dialogs are captured at — one wide, one phone. */
const MODAL_VIEWPORTS = ['w1280', 'w390'];

const tab = (id) => async (page) => {
  // The pattern row boots folded on a compact viewport; unfold it first.
  const row = page.getByTestId('pattern-row');
  if (await row.evaluate((el) => el.classList.contains('collapsed'))) {
    await row.locator('[aria-expanded]').first().click();
  }
  await page.getByTestId(`tab-${id}`).click();
};

const click = (testid) => async (page) => { await page.getByTestId(testid).click(); };

/** A header button, which below 720px sits behind the hamburger (responsive-header.md). */
const headerClick = (testid) => async (page) => {
  const btn = page.getByTestId(testid);
  if (!(await btn.isVisible())) await page.getByTestId('header-menu').click();
  await btn.click();
};

const songTab = tab('song');

/** A quarter second of a 220 Hz sine as a 16-bit mono WAV: a sound for a sampler slot, the same on every run. */
function toneWav() {
  const rate = 44100;
  const n = rate / 4;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * 12000), 44 + i * 2);
  return b;
}

/**
 * Every state is captured from a fresh page load, so no state can bleed into
 * the next. `only` limits a state to some viewports; absent means all of them.
 */
export const STATES = [
  { name: 'boot', steps: [] },
  { name: 'header-menu-open', only: ['w390'], steps: [click('header-menu')] },
  {
    name: 'fx-toggled',
    steps: [async (page) => { await page.getByTestId('fx').locator('[aria-expanded]').first().click(); }],
  },
  {
    name: 'pattern-row-toggled',
    steps: [async (page) => { await page.getByTestId('pattern-row').locator('[aria-expanded]').first().click(); }],
  },
  ...['key', 'seq', 'drums', 'sampler', 'motion', 'song'].map((id) => ({ name: `tab-${id}`, steps: [tab(id)] })),
  { name: 'scope-spectrum', steps: [click('scope-toggle'), click('scope-zones-toggle'), click('scope-channels-toggle')] },
  { name: 'eq-toggled', steps: [async (page) => { await page.getByTestId('eq-section').locator('[aria-expanded]').first().click(); }] },
  // A step machine switched on arms the Play button's green cue (play-button-blink.md).
  { name: 'play-cue', steps: [tab('seq'), async (page) => { await page.getByTestId('panel-seq').locator('[role="switch"], button').first().click(); }] },
  // Every floating window, open and minimised. Their consumers lay out the
  // window's own body, so a minimised window is exactly where one module's state
  // rule meets another's layout class (floating-window.md
  // REQ-a-collapsed-body-stays-hidden) — a state no other capture renders.
  ...[
    ['livefx', 'livefx-open', 'livefx-window'],
    ['mod', 'perf-mod', 'mod-window'],
    ['transport', 'transport-open', 'transport-window'],
    ['record', 'song-record', 'record-window'],
    ['xypad', 'perf-xypad', 'xypad-window'],
  ].flatMap(([name, opener, win]) => [
    { name: `window-${name}`, only: MODAL_VIEWPORTS, steps: [songTab, click(opener), wait(win)] },
    {
      name: `window-${name}-minimised`,
      only: MODAL_VIEWPORTS,
      steps: [songTab, click(opener), wait(win), async (page) => { await page.getByTestId(win).getByLabel('Minimise').click(); }],
    },
  ]),
  // The sample studio, a sheet of its own: its record screen, and its edit screen over a loaded slot.
  { name: 'modal-studio-record', only: MODAL_VIEWPORTS, steps: [tab('sampler'), click('sampler-record'), wait('rec-screen-record')] },
  {
    name: 'modal-studio-edit',
    only: MODAL_VIEWPORTS,
    steps: [
      tab('sampler'),
      async (page) => {
        await page.getByTestId('sampler-file-0').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: toneWav() });
      },
      click('sampler-edit-0'),
      wait('rec-screen-edit'),
    ],
  },
  { name: 'widgets', only: ['w1280'], steps: [click('scope-widgets-toggle'), wait('widget-area')] },
  { name: 'modal-preset-manager', only: MODAL_VIEWPORTS, steps: [headerClick('preset-save'), wait('preset-manager')] },
  { name: 'modal-about', only: MODAL_VIEWPORTS, steps: [headerClick('about-button'), wait('play-offline-button')] },
  { name: 'modal-perf', only: MODAL_VIEWPORTS, steps: [headerClick('perf-settings'), wait('perf-mode')] },
  { name: 'modal-export', only: MODAL_VIEWPORTS, steps: [songTab, click('song-export'), wait('export-modal')] },
  { name: 'modal-export-audio', only: MODAL_VIEWPORTS, steps: [songTab, click('song-export-audio'), wait('export-audio-modal')] },
  { name: 'modal-paste', only: MODAL_VIEWPORTS, steps: [songTab, click('song-paste'), wait('paste-modal')] },
];

function wait(testid) {
  return async (page) => { await page.getByTestId(testid).first().waitFor({ state: 'visible' }); };
}

/** The (state, viewport) pairs a full run captures; `filter` keeps the ids holding any of its comma-separated parts. */
export function plan(filter) {
  const parts = filter?.split(',');
  const out = [];
  for (const state of STATES) {
    for (const vp of VIEWPORTS) {
      if (state.only && !state.only.includes(vp.name)) continue;
      const id = `${state.name}@${vp.name}`;
      if (parts && !parts.some((p) => id.includes(p))) continue;
      out.push({ id, state, vp });
    }
  }
  return out;
}

/**
 * Start a Vite server and resolve its base URL once it answers. The child is
 * returned so the caller can kill it; `--strictPort` makes a stale server on the
 * same port a loud failure rather than a silent run against old code.
 */
export async function startServer(kind, port) {
  const args = kind === 'preview'
    ? ['vite', 'preview', '--port', String(port), '--strictPort']
    : ['vite', '--port', String(port), '--strictPort'];
  const url = `http://localhost:${port}`;
  // Something already answering here would be measured instead of this tree —
  // typically a server orphaned by a run that crashed.
  if (await fetch(url).then(() => true, () => false)) {
    throw new Error(`${url} is already in use — stop that server, or pass --port`);
  }
  const child = spawn('npx', args, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // Never leave the server behind, even when the run dies on an exception.
  const reap = () => stopServer(child);
  process.once('exit', reap);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { reap(); process.exit(130); });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`vite ${kind} exited:\n${log}`);
    try {
      const r = await fetch(url);
      if (r.ok) return { url, child };
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  // Not child.kill(): that reaches only the npx wrapper, and marks the child
  // killed so the exit reaper skips the tree-kill and vite lives on.
  stopServer(child);
  throw new Error(`vite ${kind} did not answer on ${url}:\n${log}`);
}

export function stopServer(child) {
  if (child.exitCode !== null || child.killed) return;
  // npx runs vite as a grandchild, so the whole tree has to go. Synchronous,
  // because it must also work from a process 'exit' handler.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
  child.killed = true;
}

export async function launch(browserName = 'chromium') {
  const type = browserName === 'firefox' ? firefox : chromium;
  return type.launch({
    args: browserName === 'firefox' ? [] : ['--autoplay-policy=no-user-gesture-required'],
    firefoxUserPrefs: browserName === 'firefox' ? { 'media.autoplay.default': 0 } : undefined,
  });
}

/**
 * Boot the app at `vp`, run `state`'s steps, and freeze it. A fresh context per
 * call: empty storage, so nothing a previous state persisted (a fold, a tab)
 * leaks in. The same three flags e2e sets keep the tour, Performance mode and
 * the empty-play hint out of the picture.
 *
 * The UI theme is pinned (Dark unless `theme` says otherwise): the app's
 * default look is not Dark, and a capture must not change because a default
 * did (specs/features/ui-themes.md REQ-a-token-move-is-proven-by-fingerprint).
 */
export async function openState(browser, url, state, vp, theme = 'dark') {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const page = await context.newPage();
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('websynth.onboarding.done', '1');
      localStorage.setItem('websynth.perf', 'off');
      localStorage.setItem('websynth.hint.emptyplay', '1');
      localStorage.setItem('websynth.ui.theme', t);
    } catch { /* ignore */ }
  }, theme);
  await page.goto(url);
  await page.getByTestId('app-header').waitFor({ state: 'visible' });
  const start = page.getByRole('button', { name: 'Tap to start' });
  if (await start.count() > 0) await start.click();
  // The dock and the Sampler and Motion panels are built after the first paint, in
  // idle time: a capture that does not wait has them on one run and not on the next.
  for (const id of ['dock-tiles', 'sampler-record', 'motion-view']) {
    await page.getByTestId(id).waitFor({ state: 'attached' });
  }
  for (const step of state.steps) await step(page);
  await settle(page);
  return { page, close: () => context.close() };
}

/**
 * Let layout settle, then pin every animation: a finite one (a transition, a
 * one-shot keyframe) is finished, so its END value is what gets compared; an
 * infinite one (the attract pulse, a blinking LED) is paused at time 0.
 * Done through the Web Animations API rather than an injected stylesheet,
 * because an injected stylesheet would itself take part in the cascade under test.
 */
export async function settle(page) {
  // Lazy chunks and the async reads behind a dialog (the About card's offline
  // status, a storage estimate) land after the click that asked for them; a
  // capture taken before they do measures the race, not the cascade.
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        const timing = a.effect?.getComputedTiming();
        if (timing && timing.iterations === Infinity) {
          a.pause();
          a.currentTime = 0;
        } else {
          try { a.finish(); } catch { a.cancel(); }
        }
      }
    });
  }
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

/** Run `fn` over `items` with at most `n` in flight. */
export async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}
