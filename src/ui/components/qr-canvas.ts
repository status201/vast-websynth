/**
 * A camera-scannable QR on a canvas: the WiFi pairing code
 * (webrtc-sync REQ-pairing-is-serverless-and-non-trickle) and the share window
 * (share-dialog.md REQ-the-share-qr-is-scannable) draw through this one
 * renderer. It pulls in the vendored encoder, so it is only ever imported from
 * lazy chunks (share-dialog.md REQ-the-share-window-is-lazy).
 */
import { qrcode } from '../../vendor/qr';
import { viewportWidth } from '../ui-scale';

// 1 device-px per module + a 4-module quiet zone, then CSS-upscaled to
// QR_MAX_PX (never downscaled) so a dense code stays camera-scannable.
const QR_QUIET = 4;
const QR_MAX_PX = 420;

/**
 * Paint a QR of `text` onto `canvas` (auto version, EC level L) so it is
 * **camera-scannable** (webrtc-sync REQ-pairing-is-serverless-and-non-trickle). The bitmap is drawn at **one
 * device-pixel per module** plus a 4-module quiet zone, then CSS-**upscaled**
 * (never downscaled) with `image-rendering: pixelated` to a viewport-responsive
 * display size — crisp, square modules with plenty of pixels each. Exported for
 * the regression test. Hidden on overflow (text too long for any version), and
 * then `false`, so a caller can say so (share-dialog.md REQ-a-link-too-long-for-a-qr-says-so).
 */
export function renderQr(canvas: HTMLCanvasElement, text: string): boolean {
  try {
    const qr = qrcode(0, 'L');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const dim = count + QR_QUIET * 2; // 1px/module + quiet zone on all sides
    canvas.width = dim;
    canvas.height = dim;

    // Upscale a small crisp bitmap to a large display box — do NOT draw a big
    // bitmap and clamp it down (the v1 bug: ~2 px/module, unscannable).
    const vw = typeof window !== 'undefined' ? viewportWidth() : QR_MAX_PX; // local px (ui-scale.md)
    const displayPx = Math.min(QR_MAX_PX, Math.round(vw * 0.92));
    canvas.style.width = `${displayPx}px`;
    canvas.style.height = `${displayPx}px`;
    canvas.style.imageRendering = 'pixelated';

    const ctx = canvas.getContext('2d');
    if (!ctx) return true; // jsdom / no 2d context — paste still works, sizing already set
    // Literal black on white in every theme: a scanner needs the contrast
    // (ui-themes.md REQ-the-pairing-qr-stays-black-on-white).
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(QR_QUIET + c, QR_QUIET + r, 1, 1);
      }
    }
    canvas.style.display = 'block';
    return true;
  } catch {
    canvas.style.display = 'none'; // too long for a QR — copy-paste covers it
    return false;
  }
}
