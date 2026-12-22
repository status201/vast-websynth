import type { ParamBus } from '../../state/params';
import { NOTE_PRIORITY_LABELS } from '../../state/params';
import { Strip } from '../components/strip';
import { Segmented } from '../components/segmented';
import { SegmentedGroup } from '../components/segmented-group';
import bottomStyles from '../styles/bottom.module.css';
import stripStyles from '../styles/strip.module.css';

/** What the priority switch shows: `NOTE_PRIORITY_LABELS`, short enough to stand
 *  beside LATCH (voicing.md REQ-priority-sits-beside-the-wheels). */
const PRIORITY_TEXT = ['LST', 'LO', 'HI'];

/**
 * The wheels box left of the scope: the PITCH, OCT and MOD strips, and right of
 * MOD the note-priority switch (PRIO) and Latch (LATCH), stacked segments over a
 * label — the playing controls a player reaches for while holding keys
 * (voicing.md REQ-priority-sits-beside-the-wheels, note-latch.md
 * REQ-latch-sits-beside-priority). Priority means nothing to a poly voice, so POLY
 * dims it in place (voicing.md REQ-the-trigger-switches-dim-in-poly).
 */
export function buildWheels(bus: ParamBus): HTMLElement {
  const wheels = document.createElement('div');
  wheels.className = bottomStyles.wheels!;
  wheels.appendChild(new Strip({ bus, paramId: 'master.pitchBend', label: 'PITCH', springBack: true }).el);
  wheels.appendChild(new Strip({ bus, paramId: 'keyboard.transpose', label: 'OCT' }).el);
  wheels.appendChild(new Strip({ bus, paramId: 'master.modWheel', label: 'MOD' }).el);

  const priority = new Segmented(bus, 'voicing.priority', PRIORITY_TEXT);
  priority.el.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-label', NOTE_PRIORITY_LABELS[i]!));
  wheels.appendChild(stackedSwitch(priority.el, 'PRIO'));

  const latch = new SegmentedGroup<boolean>({
    testId: 'seg-latch',
    options: [
      { value: true, label: 'On', testId: 'seg-latch-on', title: 'Keep notes sounding after you let go (Shift+H)' },
      { value: false, label: 'Off', testId: 'seg-latch-off', title: 'Let go of the latched notes (Shift+H)' },
    ],
    onSelect: (on) => bus.setLatch(on),
  });
  bus.onLatch((on) => latch.set(on));
  wheels.appendChild(stackedSwitch(latch.el, 'LATCH'));

  bus.subscribe('voicing.mode', (v) => {
    priority.setDisabled(v >= 0.5, 'Mono only: choose MONO in the header to use note priority');
  });
  return wheels;
}

/** A segmented switch as a column beside the strips, its label under it as theirs is. */
function stackedSwitch(group: HTMLElement, text: string): HTMLElement {
  const el = document.createElement('div');
  el.className = bottomStyles.stackedSwitch!;
  const label = document.createElement('div');
  label.className = stripStyles.label!;
  label.textContent = text;
  el.append(group, label);
  return el;
}
