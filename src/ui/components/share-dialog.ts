/**
 * The share window (specs/features/share-dialog.md): one link, three ways — a
 * QR code to scan, the URL to select, and Copy link
 * (REQ-one-window-shares-a-link). Song links and sound links both open it.
 *
 * A lazy chunk with the QR encoder in it (REQ-the-share-window-is-lazy): import
 * it through `loadSurface`, never statically from an entry-chunk module.
 */
import { Modal } from './modal';
import { createButton } from './button';
import { copyText, flashCopied } from '../clipboard';
import { renderQr } from './qr-canvas';
import switchStyles from '../styles/switch.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/share-dialog.module.css';

export interface ShareDialogOptions {
  /** The window's title, e.g. `Share "acid bass"`. */
  title: string;
  /** The link to share. */
  url: string;
}

export function openShareDialog(opts: ShareDialogOptions): void {
  const modal = new Modal({ title: opts.title });
  modal.body.dataset.testid = 'share-dialog';

  // The QR — or, past the largest QR's capacity, a sentence saying so
  // (REQ-a-link-too-long-for-a-qr-says-so).
  const canvas = document.createElement('canvas');
  canvas.className = styles.qr!;
  canvas.dataset.testid = 'share-qr';
  modal.body.appendChild(canvas);
  if (!renderQr(canvas, opts.url)) {
    canvas.remove();
    const note = document.createElement('p');
    note.className = styles.tooLong!;
    note.dataset.testid = 'share-qr-too-long';
    note.textContent =
      `This link is too long for a QR code (${opts.url.length.toLocaleString('en-US')} characters) — copy it instead.`;
    modal.body.appendChild(note);
  }

  // The URL, read-only: a tap selects it all, for a manual copy.
  const field = document.createElement('input');
  field.type = 'text';
  field.readOnly = true;
  field.value = opts.url;
  field.className = styles.url!;
  field.dataset.testid = 'share-url';
  field.setAttribute('aria-label', 'Link');
  field.addEventListener('focus', () => field.select());
  modal.body.appendChild(field);

  const actions = document.createElement('div');
  actions.className = dialogStyles.actions!;
  const copy = createButton({
    label: 'Copy link',
    className: switchStyles.root!,
    testId: 'share-copy',
    onClick: () => flashCopied(copy, 'Copy link', copyText(opts.url)),
  });
  actions.appendChild(copy);
  modal.body.appendChild(actions);

  modal.open();
}
