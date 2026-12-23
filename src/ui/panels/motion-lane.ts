import { motionLaneMuteId, motionTargetAllowed } from '../../state/motion-lanes';
import type { ParamBus } from '../../state/params';
import { Switch } from '../components/switch';
import styles from '../styles/motion.module.css';

// What the XY lane and the four tracks share (motion-panel.md REQ-a-motion-lane-header-carries-its-mute).

/** A lane's mute: the drum/seq row's own `Switch`, minting `switch-<id>`. */
export const laneMuteSwitch = (bus: ParamBus, lane: number): HTMLElement =>
  new Switch(bus, motionLaneMuteId(lane), 'mute').el;
/**
 * Fade `body` while its lane is muted. It follows the bus rather than the
 * switch, so a mute another lane writes (REQ-a-lane-can-mute-another-lane)
 * shows too. Faded, not inert: a muted lane is still authored.
 */
export function dimWhileMuted(bus: ParamBus, lane: number, body: HTMLElement): void {
  bus.subscribe(motionLaneMuteId(lane), (v) => body.classList.toggle(styles.laneMuted!, v >= 0.5));
}

/** What `lane`'s pickers offer: everything it may drive
 *  (motion-lane-mute.md REQ-a-lane-cannot-target-the-machine-or-itself). */
export const laneTargets = (bus: ParamBus, lane: number): string[] =>
  bus.ids().slice().sort().filter((id) => motionTargetAllowed(lane, id));
