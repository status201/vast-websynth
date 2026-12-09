import { test as base, expect, type Page } from '@playwright/test';

/**
 * The suite's `test`: Playwright's own, plus one automatic check — **no test may
 * leave an uncaught exception behind in any page it opened.** Every spec imports
 * `test`/`expect` from here rather than from `@playwright/test`
 * (`tests/e2e-fixtures-import.test.ts` enforces it).
 *
 * Without it only `smoke.spec.ts` listened for `pageerror`, so an exception
 * thrown in an event handler, a timer or an animation frame passed silently
 * anywhere else unless it happened to break the one value a test asserted.
 * Chromium reports unhandled promise rejections through the same event, so
 * those count too.
 *
 * Every page in the test's context is watched, including ones a spec opens
 * itself (`context.newPage()` — the two-tab and WebRTC specs). The check runs at
 * teardown, so it names every error at once rather than the first.
 *
 * A spec that provokes an error on purpose says which, narrowly:
 *
 *   test.use({ allowedPageErrors: [/the expected message/] });
 */
export const test = base.extend<{ allowedPageErrors: RegExp[]; _noPageErrors: void }>({
  allowedPageErrors: [[], { option: true }],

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

    expect(errors, 'uncaught exceptions in the page (e2e/fixtures.ts)').toEqual([]);
  }, { auto: true }],
});

export { expect };
export type * from '@playwright/test';
