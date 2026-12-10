import { test as base, expect, type Page } from '@playwright/test';

/**
 * The suite's `test`: Playwright's own, plus one automatic check — **no test may
 * leave an uncaught exception behind in any page it opened, and no AudioWorklet
 * processor may crash.** Every spec imports `test`/`expect` from here rather than
 * from `@playwright/test` (`tests/e2e-fixtures-import.test.ts` enforces it).
 *
 * Without it only `smoke.spec.ts` listened for `pageerror`, so an exception
 * thrown in an event handler, a timer or an animation frame passed silently
 * anywhere else unless it happened to break the one value a test asserted.
 * Chromium reports unhandled promise rejections through the same event, so
 * those count too.
 *
 * A worklet whose `process()` throws is quieter still: the browser stops that
 * node for good (it outputs silence from then on) and says so only with a
 * `processorerror` event on the node, which no page error ever reports. So every
 * page gets an init script, before the app's own code, that rethrows that event
 * as an uncaught error naming the processor — and from there it is a page error
 * like any other, with the same allowlist.
 *
 * Every page in the test's context is watched, including ones a spec opens
 * itself (`context.newPage()` — the two-tab and WebRTC specs), and across
 * reloads. The check runs at teardown, so it names every error at once rather
 * than the first.
 *
 * A spec that provokes an error on purpose says which, narrowly:
 *
 *   test.use({ allowedPageErrors: [/the expected message/] });
 */

/**
 * Runs in the page before any app script. The app constructs `new
 * AudioWorkletNode(...)` through the global name at call time, so a subclass
 * installed under that name sees every node, and each one is still the real
 * thing. The error is thrown from the event listener, which the browser reports
 * as uncaught — that is what turns it into a `pageerror`.
 */
function reportWorkletCrashes(): void {
  const Native = window.AudioWorkletNode;
  if (!Native) return;
  class CrashReporting extends Native {
    constructor(ctx: BaseAudioContext, name: string, opts?: AudioWorkletNodeOptions) {
      super(ctx, name, opts);
      this.addEventListener('processorerror', (e) => {
        throw new Error(`AudioWorklet processor "${name}" crashed: ${(e as ErrorEvent).message || 'processorerror'}`);
      });
    }
  }
  (window as unknown as { AudioWorkletNode: typeof AudioWorkletNode }).AudioWorkletNode = CrashReporting;
}

export const test = base.extend<{ allowedPageErrors: RegExp[]; _noPageErrors: void }>({
  allowedPageErrors: [[], { option: true }],

  // Overridden rather than added to, so the script is in place before the
  // `page` fixture (or a spec's `context.newPage()`) opens a single page.
  context: async ({ context }, use) => {
    await context.addInitScript(reportWorkletCrashes);
    await use(context);
  },

  _noPageErrors: [async ({ context, allowedPageErrors }, use) => {
    const errors: string[] = [];
    const watch = (page: Page): void => {
      page.on('pageerror', (err) => {
        const text = err.stack || err.message;
        if (!allowedPageErrors.some((re) => re.test(text))) errors.push(text);
      });
    };
    context.pages().forEach(watch);
    context.on('page', watch);

    await use();

    expect(errors, 'uncaught exceptions or crashed worklets in the page (e2e/fixtures.ts)').toEqual([]);
  }, { auto: true }],
});

export { expect };
export type * from '@playwright/test';
