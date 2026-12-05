/**
 * The one way into the share window (share-dialog.md
 * REQ-the-share-window-is-lazy): the window and its QR encoder are a lazy chunk,
 * loaded through `loadSurface`, so a failed fetch says so and offers a retry
 * (lazy-load-failure.md REQ-every-lazy-trigger-reports).
 */
import { loadSurface } from './lazy-load-toast';

export function showShareWindow(title: string, url: string): void {
  void loadSurface('Share', () => import('./share-dialog'), () => showShareWindow(title, url))
    .then((m) => m?.openShareDialog({ title, url }));
}
