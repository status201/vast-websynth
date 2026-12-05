import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openShareDialog } from '../../src/ui/components/share-dialog';

/** share-dialog.md — one link: a QR, the URL, Copy link. */

const q = <T extends HTMLElement>(id: string): T | null => document.querySelector(`[data-testid="${id}"]`);

describe('the share window', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    document.body.innerHTML = '';
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('shows the URL and a QR, and copies the URL (REQ-one-window-shares-a-link)', async () => {
    const url = 'https://synth.example/#preset=abc';
    openShareDialog({ title: 'Share "x"', url });
    expect(q('share-dialog')).not.toBeNull();
    expect(q<HTMLInputElement>('share-url')!.value).toBe(url);
    expect(q<HTMLInputElement>('share-url')!.readOnly).toBe(true);
    expect(q('share-qr')).not.toBeNull();
    expect(q('share-qr-too-long')).toBeNull();

    q<HTMLButtonElement>('share-copy')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
  });

  it('says a link too long for any QR is too long, and still copies it (REQ-a-link-too-long-for-a-qr-says-so)', async () => {
    const url = 'https://synth.example/#song=' + 'a'.repeat(4000);
    openShareDialog({ title: 'Share song', url });
    expect(q('share-qr')).toBeNull();
    expect(q('share-qr-too-long')!.textContent).toContain(url.length.toLocaleString('en-US'));

    q<HTMLButtonElement>('share-copy')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
  });
});
