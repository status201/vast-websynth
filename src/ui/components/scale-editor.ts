import type { ParamBus } from '../../state/params';
import type { PatternStore } from '../../state/patterns';
import {
  USER_SCALE_IDS, USER_SCALE_MAX_NOTES, isUserScaleId, maskOfSteps, onParams, stepsOfMask, userBankOf,
} from '../../state/user-scale';
import {
  DEGREE_LABELS, FIRST_USER_SCALE, NOTE_LABELS, SCALE_LABELS, flatName, scaleTones,
} from '../../utils/music';
import { MAX_SCALE_NAME_CHARS } from '../../state/limits';
import { createButton } from './button';
import { Dropdown } from './dropdown';
import { showToast, type ToastHandle } from './toast';
import { controlGroup } from '../panels/arp-panel';
import switchStyles from '../styles/switch.module.css';
import dropdownStyles from '../styles/dropdown.module.css';
import styles from '../styles/key.module.css';

/** What each semitone above the root is called, for the tooltip. */
const INTERVALS = [
  'root', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', '4th', 'tritone',
  '5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th',
];

/** The Start from list's resting entry: it is a menu of actions and holds no value. */
const FROM = 'Choose…';

/**
 * The KEY tab's editor for the user scale the player has chosen (user-scales.md
 * REQ-the-scale-editor-edits-the-chosen-bank): twelve interval toggles, each over its
 * degree and note, a name, a scale to start from, and Clear. Hidden while a built-in
 * scale is chosen.
 *
 * It reads `scale.type` through `bus.home`: a motion lane stepping through scales
 * moves the live value, and the bank must not change under the player's finger.
 */
export function buildScaleEditor(bus: ParamBus, patterns: PatternStore): HTMLElement {
  const el = document.createElement('div');
  el.className = styles.editor!;
  el.dataset.testid = 'scale-editor';

  const chosenBank = (): number => userBankOf(Math.round(bus.home('scale.type')));
  const stepsOf = (bank: number): readonly number[] => stepsOfMask(bus.get(USER_SCALE_IDS[bank]!));

  const toggle = (step: number): void => {
    const bank = chosenBank();
    if (bank < 0) return;
    const steps = stepsOf(bank);
    bus.set(USER_SCALE_IDS[bank]!, maskOfSteps(
      steps.includes(step) ? steps.filter((s) => s !== step) : [...steps, step],
    ));
  };

  const row = document.createElement('div');
  row.className = styles.steps!;
  row.setAttribute('role', 'group');
  /** One column per interval, so a wrapped row keeps each label under its own toggle
   *  (REQ-each-toggle-says-its-degree-and-note). */
  const columns = INTERVALS.map((_, step) => {
    const col = document.createElement('div');
    col.className = styles.stepColumn!;
    const b = createButton({
      label: step === 0 ? 'R' : String(step),
      className: `${switchStyles.root!} ${styles.step!}`,
      testId: `scale-editor-${step}`,
      onClick: () => toggle(step),
    });
    const label = (kind: 'degree' | 'note'): HTMLElement => {
      const l = document.createElement('span');
      l.className = styles.stepLabel!;
      l.setAttribute('aria-hidden', 'true'); // the toggle's title has the note and the interval
      l.dataset.testid = `scale-editor-${kind}-${step}`;
      return l;
    };
    const degree = label('degree');
    degree.textContent = DEGREE_LABELS[step]!;
    const note = label('note');
    col.append(b, degree, note);
    row.appendChild(col);
    return { col, b, note };
  });
  const notes = controlGroup('Semitones above the root', row);
  el.appendChild(notes);

  const name = document.createElement('input');
  name.type = 'text';
  name.className = styles.name!;
  name.maxLength = MAX_SCALE_NAME_CHARS;
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.placeholder = 'Name…';
  name.dataset.testid = 'scale-editor-name';
  /** The bank the field is showing: a blur may land after another one was chosen. */
  let nameBank = -1;
  const showName = (): void => { name.value = patterns.scaleNames[nameBank] ?? ''; };
  const commitName = (): void => {
    if (nameBank < 0) return;
    patterns.setScaleName(nameBank, name.value);
    showName(); // as it was stored: cleaned and trimmed
  };
  name.addEventListener('blur', commitName);
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') showName();
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      name.blur();
    }
  });
  el.appendChild(controlGroup('Name', name));

  let undoToast: ToastHandle | null = null;
  // The notes it would put back are the song's that has just gone
  // (REQ-a-load-ends-the-editors-pending-work).
  bus.onBulkApply((ids) => { if (ids.some(isUserScaleId)) undoToast?.dismiss(); });

  /** Replace a bank's notes and name, with one press of Undo to put both back
   *  (REQ-a-user-scale-can-start-from-a-built-in). */
  const replace = (bank: number, mask: number, newName: string | null, message: string): void => {
    const id = USER_SCALE_IDS[bank]!;
    const before = { mask: bus.get(id), name: patterns.scaleNames[bank] ?? null };
    bus.set(id, mask);
    patterns.setScaleName(bank, newName);
    undoToast = showToast({
      message,
      testId: 'scale-editor-toast',
      actionLabel: 'Undo',
      onAction: () => {
        bus.set(id, before.mask);
        patterns.setScaleName(bank, before.name);
      },
    });
  };

  const from = new Dropdown([FROM, ...SCALE_LABELS.slice(1, FIRST_USER_SCALE)], FROM);
  from.el.classList.add(dropdownStyles.compact!);
  from.el.dataset.testid = 'scale-editor-from';
  from.setDisabledOptions([FROM]);
  from.onChange((label) => {
    from.setValue(FROM);
    const bank = chosenBank();
    const type = SCALE_LABELS.indexOf(label);
    if (bank < 0 || type < 1) return;
    replace(bank, maskOfSteps(scaleTones(0, type)), patterns.scaleNames[bank] ?? null,
      `${SCALE_LABELS[FIRST_USER_SCALE + bank]} now holds ${label}`);
  });
  const clear = createButton({
    label: 'Clear',
    testId: 'scale-editor-clear',
    title: 'Remove every note and the name from this scale',
    onClick: () => {
      const bank = chosenBank();
      if (bank >= 0) replace(bank, 0, null, `${SCALE_LABELS[FIRST_USER_SCALE + bank]} cleared`);
    },
  });
  // Beside the list, not a group of its own: it has no label to line up under.
  const startOver = document.createElement('div');
  startOver.className = styles.startOver!;
  startOver.append(from.el, clear);
  el.appendChild(controlGroup('Start from', startOver));

  /** What is painted: a motion lane stepping `scale.type` lands here on every step,
   *  and nearly always changes nothing the editor shows. */
  let painted = '';
  const paint = (): void => {
    const bank = chosenBank();
    const id = USER_SCALE_IDS[bank];
    const state = id ? `${bank} ${bus.get(id)} ${bus.get('scale.root')} ${patterns.scaleNames[bank] ?? ''}` : 'none';
    if (state === painted) return;
    painted = state;
    el.classList.toggle('hidden', bank < 0);
    if (bank !== nameBank) {
      // The field still holds the bank that was on show; its blur, if one is due,
      // must not land on this one.
      if (document.activeElement === name) commitName();
      nameBank = bank;
      showName();
    }
    if (bank < 0) return;
    const steps = stepsOf(bank);
    const full = steps.length >= USER_SCALE_MAX_NOTES;
    const root = Math.round(bus.get('scale.root'));
    row.setAttribute('aria-label', `Notes in ${SCALE_LABELS[FIRST_USER_SCALE + bank]}`);
    columns.forEach(({ col, b, note: noteLabel }, step) => {
      const on = step === 0 || steps.includes(step);
      const blocked = full && !on;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = step === 0 || blocked;
      const noteName = NOTE_LABELS[(root + step) % 12]!;
      col.classList.toggle('on', on);
      noteLabel.textContent = noteName;
      const flat = flatName(root, step);
      if (flat) noteLabel.title = `Also written ${flat}: the ${DEGREE_LABELS[step]} of ${NOTE_LABELS[root]}`;
      else noteLabel.removeAttribute('title');
      const note = `${noteName} — ${INTERVALS[step]}`;
      b.title = step === 0 ? `${note}, always in the scale`
        : blocked ? `${note}. All twelve notes would be chromatic` : note;
    });
    clear.disabled = steps.length === 0 && !patterns.scaleNames[bank];
  };
  onParams(bus, ['scale.type', 'scale.root', ...USER_SCALE_IDS], paint);
  // The authored scale can move while a lane holds the live one, which fires no
  // `scale.type` listener of its own (param-holds.md REQ-an-edit-moves-the-home).
  bus.onChange((id) => { if (id === 'scale.type') paint(); });
  // Also while the field has focus: a loaded song renames the bank under it, and a blur
  // would store the old text in the new song (REQ-a-load-ends-the-editors-pending-work).
  patterns.onScaleNameChange(() => { showName(); paint(); });
  return el;
}
