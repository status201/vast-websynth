import styles from '../styles/switch.module.css';
import type { ParamBus } from '../../state/params';
import { onPress, PRESS_CLICK_GUARD_MS, isInert } from '../press';
import { dragStillHeld } from './pointer-drag';

/** Held this long, a mute springs back on release (mute-hold.md REQ-a-held-mute-is-momentary). */
export const MUTE_HOLD_MS = 500;

/** Whether a switch on this param takes the mute gesture — every mute, by its id. */
export function isMuteParam(paramId: string): boolean {
  return /\.mute$/.test(paramId);
}

/**
 * A mute: toggles on press, springs back on release if held past
 * `MUTE_HOLD_MS` (mute-hold.md). It acts on `pointerdown`, not on release, so a
 * drop-out lands on the beat (REQ-a-mute-acts-on-press); the click that follows a
 * pointer press is swallowed, and a click with no press before it (Enter, Space,
 * assistive technology) toggles. Returns a disposer.
 */
function wireMuteHold(el: HTMLElement, bus: ParamBus, paramId: string): () => void {
  let hold: { pointerId: number; home: number; set: number; long: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  let swallowClick = false;
  let swallowTimer: ReturnType<typeof setTimeout> | undefined;
  const flip = (v: number): number => (v >= 0.5 ? 0 : 1);

  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || isInert(el)) return;
    // A hold whose pointer no longer holds capture lost its release (the switch
    // was detached mid-hold, an OS gesture): end it as a release, or the mute
    // would ignore every later press (REQ-a-held-mute-is-momentary).
    if (hold && !dragStillHeld(el, hold.pointerId)) release(hold);
    if (hold) return; // a second finger on a held mute changes nothing
    el.setPointerCapture?.(e.pointerId); // its release reaches us wherever the finger goes
    // The authored mute, not a motion lane's: that is what a drop-out puts back,
    // and the lane waits for the release (REQ-a-pressed-mute-beats-a-motion-lane).
    const home = bus.home(paramId);
    const set = flip(bus.get(paramId));
    bus.touch(paramId);
    bus.set(paramId, set);
    const h = { pointerId: e.pointerId, home, set, long: false, timer: setTimeout(() => {
      h.long = true;
      el.classList.add(styles.held!);
    }, MUTE_HOLD_MS) };
    hold = h;
  };
  const onUp = (e: PointerEvent): void => {
    if (!hold || e.pointerId !== hold.pointerId) return;
    release(hold);
  };
  function release(h: NonNullable<typeof hold>): void {
    hold = null;
    clearTimeout(h.timer);
    el.classList.remove(styles.held!);
    // REQ-a-release-undoes-only-the-hold: spring back only over the hold's own value.
    if (h.long && (bus.get(paramId) >= 0.5) === (h.set >= 0.5)) bus.set(paramId, h.home);
    bus.untouch(paramId);
    // The browser's click for this press, if one comes, is not a second toggle.
    swallowClick = true;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => { swallowClick = false; }, PRESS_CLICK_GUARD_MS);
  }
  const onClick = (e: MouseEvent): void => {
    // Only a pointer's own click is swallowed: Enter / Space and a script's
    // el.click() carry detail 0 and always toggle.
    if (swallowClick && e.detail > 0) { swallowClick = false; return; }
    bus.set(paramId, flip(bus.get(paramId)));
  };

  el.classList.add(styles.mute!);
  el.title = 'Tap to mute, hold to mute only while held';
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('lostpointercapture', onUp);
  el.addEventListener('click', onClick);
  return () => {
    if (hold) {
      clearTimeout(hold.timer);
      bus.untouch(paramId);
      hold = null;
    }
    clearTimeout(swallowTimer);
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeEventListener('lostpointercapture', onUp);
    el.removeEventListener('click', onClick);
  };
}

export class Switch {
  readonly el: HTMLButtonElement;
  private unsub: () => void = () => {};
  private unwire: () => void = () => {};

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

    // A mute toggles on press and holds for a drop-out (mute-hold.md); every
    // other switch acts on its own finger's release, so it answers while a
    // chord is held (touch-press.md REQ-a-tap-lands-while-other-fingers-hold).
    this.unwire = isMuteParam(paramId)
      ? wireMuteHold(this.el, bus, paramId)
      : onPress(this.el, () => {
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
    this.unwire();
  }
}
