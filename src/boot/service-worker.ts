import { onTakeover } from '../ui/components/version-skew-toast';
import { watchForTakeover } from '../utils/live-version';

/** Register the offline worker, in a build only. */
export function registerServiceWorker(): void {
  // Offline support — PRODUCTION-ONLY: the dev server (and Playwright, which
  // drives it) must never run under a service worker or HMR breaks. The `?v=`
  // query names the cache and makes each release a fresh registration URL.
  // Deferred to `load` to stay off the boot critical path — but boot() is
  // async, so `load` may have ALREADY fired by this line; check readyState or
  // the listener (and the registration) would silently never run.
  // See pwa-install.md REQ-service-worker-is-registered.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const register = () =>
      void navigator.serviceWorker.register(`/sw.js?v=${__APP_VERSION__}`).catch(() => {});
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register);
    // A newer release's worker claiming this tab has just purged our cache, so
    // later fetches of this release's files will start failing: say so, once
    // (version-skew.md REQ-a-takeover-by-a-newer-worker-is-announced).
    watchForTakeover(navigator.serviceWorker, (v) => onTakeover(v));
  }
}
