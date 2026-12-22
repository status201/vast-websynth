import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Switch, MUTE_HOLD_MS, isMuteParam } from '../../src/ui/components/switch';
import { ParamBus, registerDefaults } from '../../src/state/params';
import styles from '../../src/ui/styles/switch.module.css';

/**
 * mute-hold.md. A mute toggles on press, and springs back on release if it was
 * held past MUTE_HOLD_MS — the drop-out move. jsdom has no PointerEvent, so a
 * finger is a MouseEvent carrying a pointerId.
 */
const finger = (type: string, id = 1, button = 0): MouseEvent => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button });
  Object.defineProperty(e, 'pointerId', { value: id });
  return e;
};

let bus: ParamBus;
const mk = (paramId = 'drum.t0.mute', label = 'mute'): Switch => {
  const sw = new Switch(bus, paramId, label);
  document.body.appendChild(sw.el);
  return sw;
};

beforeEach(() => {
  vi.useFakeTimers();
  bus = new ParamBus();
  registerDefaults(bus);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('a mute switch (mute-hold.md)', () => {
  it('every *.mute param takes the gesture; nothing else does', () => {
    for (const id of ['seq.t0.mute', 'drum.t3.mute', 'sampler.t1.mute', 'seq.mute', 'motion.t1.mute']) {
      expect(isMuteParam(id), id).toBe(true);
    }
    for (const id of ['seq.solo', 'fx.delay.on', 'drum.t0.choke']) expect(isMuteParam(id), id).toBe(false);
  });

  it('a tap toggles at press and stays (REQ-a-mute-acts-on-press)', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    expect(bus.get('drum.t0.mute')).toBe(1); // at press, before any release
    vi.advanceTimersByTime(MUTE_HOLD_MS - 1);
    sw.el.dispatchEvent(finger('pointerup'));
    expect(bus.get('drum.t0.mute')).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(bus.get('drum.t0.mute')).toBe(1);
  });

  it('a hold mutes only while held, and unmutes a muted track only while held (REQ-a-held-mute-is-momentary)', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    expect(bus.get('drum.t0.mute')).toBe(1);
    sw.el.dispatchEvent(finger('pointerup'));
    expect(bus.get('drum.t0.mute')).toBe(0);

    bus.set('drum.t0.mute', 1);
    sw.el.dispatchEvent(finger('pointerdown', 2));
    expect(bus.get('drum.t0.mute')).toBe(0);
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    sw.el.dispatchEvent(finger('pointercancel', 2)); // a cancel ends a hold like a release
    expect(bus.get('drum.t0.mute')).toBe(1);
  });

  it('a second finger on a held mute changes nothing; the first owns it', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown', 1));
    sw.el.dispatchEvent(finger('pointerdown', 2));
    expect(bus.get('drum.t0.mute')).toBe(1);
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    sw.el.dispatchEvent(finger('pointerup', 2));
    expect(bus.get('drum.t0.mute')).toBe(1); // still held by finger 1
    sw.el.dispatchEvent(finger('pointerup', 1));
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('the click after a press is not a second toggle; Enter still toggles (REQ-a-mute-acts-on-press)', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    sw.el.dispatchEvent(finger('pointerup'));
    sw.el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(bus.get('drum.t0.mute')).toBe(1);
    vi.advanceTimersByTime(1000);
    sw.el.click(); // Enter / Space on a focused button, or assistive technology
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('a lost release does not leave the mute deaf (REQ-a-held-mute-is-momentary, regression)', () => {
    const sw = mk();
    let captured = -1;
    sw.el.setPointerCapture = (id: number) => { captured = id; };
    sw.el.hasPointerCapture = (id: number) => id === captured;
    sw.el.dispatchEvent(finger('pointerdown', 1));
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    expect(bus.get('drum.t0.mute')).toBe(1);
    captured = -1; // detached mid-hold: the capture and the release are gone
    sw.el.dispatchEvent(finger('pointerdown', 2));
    // The old hold ended as a release (springs back to 0), then this press toggled.
    expect(bus.get('drum.t0.mute')).toBe(1);
    expect(sw.el.classList.contains(styles.held!)).toBe(false);
    sw.el.dispatchEvent(finger('pointerup', 2));
    expect(bus.get('drum.t0.mute')).toBe(1); // a tap: it stays
  });

  it('a disabled mute is inert to a press (touch-press.md REQ-a-disabled-control-never-presses)', () => {
    const sw = mk();
    sw.el.disabled = true;
    sw.el.dispatchEvent(finger('pointerdown'));
    sw.el.dispatchEvent(finger('pointerup'));
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('Enter straight after a pointer press still toggles: only a pointer click is swallowed', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    sw.el.dispatchEvent(finger('pointerup')); // under a chord: no click follows
    sw.el.click(); // Enter / Space / a script, detail 0, at once
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('a right-button press does nothing', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown', 1, 2));
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('a release leaves a value something else wrote during the hold (REQ-a-release-undoes-only-the-hold)', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    bus.set('drum.t0.mute', 0); // a song load, the other surface's switch
    bus.set('drum.t0.mute', 1); // …and back — the hold's own value is there again
    sw.el.dispatchEvent(finger('pointerup'));
    expect(bus.get('drum.t0.mute')).toBe(0); // still the hold's value: it springs back

    sw.el.dispatchEvent(finger('pointerdown', 2));
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    bus.set('drum.t0.mute', 0); // changed under the hold and left that way
    const set = vi.spyOn(bus, 'set');
    sw.el.dispatchEvent(finger('pointerup', 2));
    expect(set).not.toHaveBeenCalled();
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('a hold over a motion lane drops out, then gives both the lane and the author theirs back (REQ-a-pressed-mute-beats-a-motion-lane)', () => {
    const id = 'drum.t0.mute';
    const sw = mk();
    bus.hold('motion', id, 1); // authored unmuted; a lane has muted it
    sw.el.dispatchEvent(finger('pointerdown'));
    expect(bus.get(id)).toBe(0);
    vi.advanceTimersByTime(MUTE_HOLD_MS + 1000);
    bus.hold('motion', id, 1);
    expect(bus.get(id)).toBe(0); // the finger is still down
    sw.el.dispatchEvent(finger('pointerup'));
    bus.hold('motion', id, 1);
    expect(bus.get(id)).toBe(1); // the lane's next frame
    bus.letGo('motion', id);
    expect(bus.get(id)).toBe(0); // Stop
  });

  it('a switch destroyed mid-hold lets go of its param (edge)', () => {
    const sw = mk();
    sw.el.dispatchEvent(finger('pointerdown'));
    sw.destroy();
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    bus.hold('motion', 'drum.t0.mute', 0);
    expect(bus.get('drum.t0.mute')).toBe(0);
  });

  it('only mutes hold: a solo or an on switch held long toggles once, on release, and stays', () => {
    for (const id of ['seq.solo', 'fx.delay.on']) {
      const sw = mk(id, id);
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => sw.el });
      const before = bus.get(id);
      const e = finger('pointerdown');
      Object.defineProperty(e, 'pointerType', { value: 'touch' });
      sw.el.dispatchEvent(e);
      expect(bus.get(id), id).toBe(before);
      vi.advanceTimersByTime(MUTE_HOLD_MS * 2);
      const up = finger('pointerup');
      Object.defineProperty(up, 'pointerType', { value: 'touch' });
      sw.el.dispatchEvent(up);
      expect(bus.get(id), id).toBe(before >= 0.5 ? 0 : 1);
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  it('the hold is seen and said (REQ-the-hold-is-seen-and-said)', () => {
    const sw = mk();
    expect(sw.el.title).toMatch(/tap.*hold/i);
    expect(mk('fx.delay.on', 'Delay').el.title).toBe(''); // only a mute says it
    sw.el.dispatchEvent(finger('pointerdown'));
    expect(sw.el.classList.contains(styles.held!)).toBe(false);
    vi.advanceTimersByTime(MUTE_HOLD_MS);
    expect(sw.el.classList.contains(styles.held!)).toBe(true);
    sw.el.dispatchEvent(finger('pointerup'));
    expect(sw.el.classList.contains(styles.held!)).toBe(false);
    expect(sw.el.classList.contains(styles.mute!)).toBe(true); // touch-action: none
  });

  it('destroy removes the gesture', () => {
    const sw = mk();
    sw.destroy();
    sw.el.dispatchEvent(finger('pointerdown'));
    expect(bus.get('drum.t0.mute')).toBe(0);
  });
});
