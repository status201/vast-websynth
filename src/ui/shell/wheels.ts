import type { ParamBus } from '../../state/params';
import { NOTE_PRIORITY_LABELS } from '../../state/params';
import { Strip } from '../components/strip';
import { Segmented } from '../components/segmented';
import bottomStyles from '../styles/bottom.module.css';
import stripStyles from '../styles/strip.module.css';

/**
 * The wheels box left of the scope: the PITCH, OCT and MOD strips, and right of
 * MOD the LAST | LOW | HIGH note-priority switch, stacked, under a PRIO label —
 * the playing controls a player reaches for while holding keys
 * (voicing.md REQ-priority-sits-beside-the-wheels). Priority means nothing to a
 * poly voice, so POLY dims it in place (voicing.md REQ-the-trigger-switches-dim-in-poly).
 */
export function buildWheels(bus: ParamBus): HTMLElement {
  const wheels = document.createElement('div');
  wheels.className = bottomStyles.wheels!;
  wheels.appendChild(new Strip({ bus, paramId: 'master.pitchBend', label: 'PITCH', springBack: true }).el);
  wheels.appendChild(new Strip({ bus, paramId: 'keyboard.transpose', label: 'OCT' }).el);
  wheels.appendChild(new Strip({ bus, paramId: 'master.modWheel', label: 'MOD' }).el);

  const prio = document.createElement('div');
  prio.className = bottomStyles.priority!;
  const priority = new Segmented(bus, 'voicing.priority', NOTE_PRIORITY_LABELS);
  const label = document.createElement('div');
  label.className = stripStyles.label!;
  label.textContent = 'PRIO';
  prio.append(priority.el, label);
  wheels.appendChild(prio);

  bus.subscribe('voicing.mode', (v) => {
    priority.setDisabled(v >= 0.5, 'Mono only: choose MONO in the header to use note priority');
  });
  return wheels;
}
