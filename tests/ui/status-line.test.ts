import { describe, it, expect } from 'vitest';
import { createStatusLine } from '../../src/ui/components/status-line';
import styles from '../../src/ui/styles/status-line.module.css';

/** The shared status line (specs/features/status-line.md). */
describe('createStatusLine', () => {
  it('is announced, and carries its test id (REQ-a-status-line-is-announced)', () => {
    const { el } = createStatusLine('x-status');
    expect(el.dataset.testid).toBe('x-status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toBe('');
  });

  it('replaces the tone with the text (REQ-a-tone-lasts-one-message)', () => {
    const line = createStatusLine('x');
    line.say('Done', 'ok');
    expect(line.el.classList.contains(styles.ok!)).toBe(true);
    line.say('Failed', 'bad');
    expect(line.el.classList.contains(styles.ok!)).toBe(false);
    expect(line.el.classList.contains(styles.bad!)).toBe(true);
    line.say('Working…');
    expect(line.el.className).toBe(styles.root!);
    expect(line.el.textContent).toBe('Working…');
  });
});
