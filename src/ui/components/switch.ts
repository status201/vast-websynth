import styles from '../styles/switch.module.css';
import type { ParamBus } from '../../state/params';
import { onPress } from '../press';

export class Switch {
  readonly el: HTMLButtonElement;
  private unsub: () => void = () => {};

  /**
   * `testId` overrides the default `switch-<paramId>`. Needed where the SAME
   * param is switchable from two surfaces — the lane mute/solo now appear both
   * on the Song tab and in the machine header (machine-status.md REQ-lane-controls-live-on-both-surfaces) — since
   * two elements sharing a testid break Playwright's strict mode. Both instances
   * stay in sync for free: each subscribes to the bus.
   */
  constructor(bus: ParamBus, paramId: string, label: string, testId?: string) {
    this.el = document.createElement('button');
    this.el.className = styles.root!;
    this.el.type = 'button';
    this.el.dataset.testid = testId ?? `switch-${paramId}`;
    const led = document.createElement('span');
    led.className = styles.led!;
    this.el.appendChild(led);
    const text = document.createElement('span');
    text.className = `${styles.label!} switch-label`;
    text.textContent = label;
    this.el.appendChild(text);

    // On its own finger's release, so a mute answers while a chord is held
    // (touch-press.md REQ-a-tap-lands-while-other-fingers-hold).
    onPress(this.el, () => {
      const cur = bus.get(paramId);
      bus.set(paramId, cur >= 0.5 ? 0 : 1);
    });

    this.unsub = bus.subscribe(paramId, (v) => {
      if (v >= 0.5) this.el.classList.add('on');
      else this.el.classList.remove('on');
    });
  }

  destroy(): void {
    this.unsub();
  }
}
