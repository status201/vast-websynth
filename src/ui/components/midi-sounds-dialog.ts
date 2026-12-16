import { Presets } from '../../state/preset';
import type { PresetSession } from '../../state/preset-session';
import { onPress } from '../press';
import { Dropdown } from './dropdown';
import { Modal } from './modal';
import { UI_ICONS } from './ui-icons';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/midi-programs.module.css';

/**
 * Assign… (midi-program-change.md REQ-a-sound-is-taught-by-sending-its-program):
 * while it is open, a program change takes the sound chosen now instead of
 * switching to another.
 */
export interface MidiSoundsDialogOptions {
  session: PresetSession;
  /** Program 0..127 → preset name; edited in place, then `save()`d. */
  sounds: Map<number, string>;
  save(): void;
  /** The header's own pick, so the selector follows. */
  pickPreset(name: string): void;
  onClose(): void;
}

export interface SoundTeacher {
  teach(program: number): void;
}

export function openMidiSoundsDialog(opts: MidiSoundsDialogOptions): SoundTeacher {
  const { session, sounds } = opts;

  const message = document.createElement('p');
  message.className = dialogStyles.message!;
  message.textContent = 'Choose a sound, then send a program change from your keyboard. '
    + 'From then on that program brings up that sound.';

  const picker = new Dropdown(Presets.list());
  picker.el.dataset.testid = 'midi-sounds-pick';
  picker.onChange((name) => opts.pickPreset(name));
  const row = document.createElement('div');
  row.className = styles.sound!;
  const soundLabel = document.createElement('span');
  soundLabel.className = styles.label!;
  soundLabel.textContent = 'Sound:';
  row.append(soundLabel, picker.el);

  const status = document.createElement('p');
  status.className = styles.status!;
  status.dataset.testid = 'midi-sounds-status';
  status.setAttribute('role', 'status');

  const list = document.createElement('div');
  list.className = styles.list!;
  list.dataset.testid = 'midi-sounds-list';

  /** Why the sound chosen now cannot be taught, or null when it can. */
  const refusal = (): string | null => {
    const name = session.label;
    const saved = Presets.list().includes(name) && session.songSound?.name !== name;
    if (saved && !session.dirty) return null;
    const why = saved ? `“${name}” has changes that are not saved` : `“${name}” is not a saved sound`;
    return `${why}. Save it with the Preset’s Save button first, or choose another sound here.`;
  };
  const paintSound = (): void => {
    picker.setValue(session.display);
    status.textContent = refusal() ?? `Waiting for a program change for “${session.label}”…`;
  };

  const paintList = (): void => {
    const known = new Set(Presets.list());
    list.replaceChildren(...[...sounds].sort(([a], [b]) => a - b).map(([program, name]) => {
      const n = program + 1;
      const r = document.createElement('div');
      r.className = styles.row!;
      r.dataset.testid = `midi-sounds-row-${n}`;
      const number = document.createElement('span');
      number.className = styles.number!;
      number.textContent = String(n);
      const label = document.createElement('span');
      label.className = styles.name!;
      label.textContent = name;
      if (!known.has(name)) {
        r.classList.add(styles.dead!);
        r.title = `“${name}” is no longer there`;
      }
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.className = styles.forget!;
      forget.dataset.testid = `midi-sounds-forget-${n}`;
      forget.innerHTML = UI_ICONS.close;
      forget.title = `Forget program ${n}`;
      forget.setAttribute('aria-label', `Forget program ${n}, ${name}`);
      onPress(forget, () => {
        sounds.delete(program);
        opts.save();
        paintList();
      });
      r.append(number, label, forget);
      return r;
    }));
  };

  let offSession = (): void => {};
  const modal = new Modal({
    title: 'MIDI programs',
    closeButton: true,
    closeTestId: 'midi-sounds-close',
    onClose: () => {
      offSession();
      picker.destroy();
      opts.onClose();
    },
  });
  modal.body.append(message, row, status, list);
  offSession = session.subscribe(paintSound);
  paintList();
  modal.open();

  return {
    teach(program) {
      const no = refusal();
      if (no !== null) { status.textContent = no; return; }
      sounds.set(program, session.label);
      opts.save();
      paintList();
      status.textContent = `Program ${program + 1} now brings up “${session.label}”.`;
    },
  };
}
