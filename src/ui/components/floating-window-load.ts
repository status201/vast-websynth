/**
 * The one door onto `FloatingWindow` from boot code (floating-window.md
 * REQ-the-shell-loads-with-the-first-window): no window is open at boot, so the
 * shell and its stylesheet are a lazy chunk, loaded by the first window a door
 * opens. Memoized; a failed load is forgotten so the next press retries.
 */
type FloatingWindowModule = typeof import('./floating-window');

let pending: Promise<FloatingWindowModule> | null = null;

export function loadFloatingWindow(): Promise<FloatingWindowModule> {
  return pending ??= import('./floating-window').catch((e: unknown) => {
    pending = null;
    throw e;
  });
}
