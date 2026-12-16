/**
 * Runs before every test file (vite.config.ts `setupFiles`); a no-op under `node`.
 *
 * jsdom 31.1 added two browser APIs that a unit test cannot use as they stand, so
 * both are removed and the code under test takes its "API absent" path:
 *
 * - **Pointer capture.** It only knows jsdom's own simulated mouse. A dispatched
 *   `pointerdown` makes no active pointer, so `setPointerCapture()` always throws
 *   `NotFoundError` and `hasPointerCapture()` always answers false, which reads as
 *   "this drag is dead" (`src/ui/components/pointer-drag.ts`). A test about capture
 *   puts its own stand-in on the element.
 * - **`matchMedia`.** It answers for a made-up 1024 x 768 light-scheme device. A test
 *   that depends on the device says which one, with `vi.stubGlobal('matchMedia', …)`.
 */
if (typeof Element !== 'undefined') {
  const proto = Element.prototype as Partial<Element>;
  delete proto.setPointerCapture;
  delete proto.releasePointerCapture;
  delete proto.hasPointerCapture;
  delete (globalThis as { matchMedia?: unknown }).matchMedia;
}
