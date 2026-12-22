import styles from '../styles/status-line.module.css';

/**
 * The line under an action that says what it is doing and how it ended
 * (specs/features/status-line.md). Used by the About card's Play offline and Workspace
 * sections and by the workspace import review.
 */
export type StatusTone = 'ok' | 'bad' | null;

export interface StatusLine {
  readonly el: HTMLElement;
  /** Replace the text, and its colour with it: no tone is the plain line. */
  say(text: string, tone?: StatusTone): void;
}

export function createStatusLine(testId: string): StatusLine {
  const el = document.createElement('p');
  el.className = styles.root!;
  el.dataset.testid = testId;
  el.setAttribute('aria-live', 'polite');
  return {
    el,
    say(text, tone = null) {
      el.textContent = text;
      el.classList.toggle(styles.ok!, tone === 'ok');
      el.classList.toggle(styles.bad!, tone === 'bad');
    },
  };
}
