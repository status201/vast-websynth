import { BANK_LABELS, MIN_BANK_COUNT, MAX_BANK_COUNT } from '../../../state/patterns';
import { UI_ICONS, iconLabel, type IconName } from '../../components/ui-icons';

/** Wording more than one help topic uses, so two topics cannot drift apart. */

/**
 * A control's glyph inside help copy, drawn rather than typed (iconography.md
 * REQ-a-control-glyph-is-inline-svg). `<strong>` because that is how this copy already marks a control's
 * name; the SVG is aria-hidden, so the label on the wrapper is what a screen
 * reader gets — without it the sentence would simply lose a word (iconography.md REQ-an-icon-is-aria-hidden).
 */
export const g = (name: IconName, label: string): string =>
  `<strong role="img" aria-label="${label}">${UI_ICONS[name]}</strong>`;

/** The Clear button, which wears a caret. Referred to in three topics. */
export const CLEAR_BTN = `<strong>${iconLabel('caretDown', 'Clear', 'after')}</strong>`;

/**
 * How a machine's banks grow, worded from the constants (banks.md
 * REQ-a-machine-owns-its-bank-count) — two topics say it, and both said "up to
 * eight" by hand until the ceiling moved: "4 banks (A–D) — tap + on the bank bar
 * for up to 16 (A–P)".
 */
export const BANK_GROWTH =
  `${MIN_BANK_COUNT} banks (<strong>A–${BANK_LABELS[MIN_BANK_COUNT - 1]}</strong>) — ` +
  `tap <strong>+</strong> on the bank bar for up to ${MAX_BANK_COUNT} ` +
  `(<strong>A–${BANK_LABELS[MAX_BANK_COUNT - 1]}</strong>)`;

/**
 * The step-grid gesture vocabulary (step-grid-editing.md), shared verbatim by the
 * seq / drum / sampler topics. One constant, not three paraphrases: the gestures
 * are identical on all three grids, and copy that drifts between machines is
 * worse than none. Motion states its own variant — it has no tap-toggle and its
 * Clear ▾ lists lanes rather than a selected row (onboarding.md REQ-help-copy-covers-the-gesture-model).
 */
export const GRID_GESTURES =
  '<p><strong>Editing faster:</strong> <strong>drag</strong> across the grid to paint a whole ' +
  'run at once — starting on a lit step erases instead of filling. <strong>Press and hold</strong> ' +
  'a step (or right-click it) to select it for editing <em>without</em> switching it off, and ' +
  '<strong>Delete</strong> clears the selected step. ' + CLEAR_BTN + ' wipes the whole bank ' +
  'or just the row you have selected, or <strong>shifts</strong> the bank one step left or right ' +
  '(it wraps around within the bar). <strong>Ctrl+Z</strong> undoes the last edit on the tab ' +
  'you are looking at — even a bulk clear comes back in one press — and <strong>Ctrl+Shift+Z</strong> ' +
  '(or the header\'s Redo) brings back what you undid.</p>';
