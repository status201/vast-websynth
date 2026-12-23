import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildWheels } from '../../src/ui/shell/wheels';
import { ParamBus, registerDefaults, VOICING_LABELS } from '../../src/state/params';

/**
 * The wheels box above the keyboard: PITCH, OCT and MOD, and right of MOD the
 * PRIO and LATCH switches (voicing.md REQ-priority-sits-beside-the-wheels),
 * PRIO dimmed in POLY (REQ-the-trigger-switches-dim-in-poly).
 */
const MONO = VOICING_LABELS.indexOf('mono');

// The strips size their thumb from a ResizeObserver, which jsdom lacks.
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => vi.unstubAllGlobals());

function build() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const el = buildWheels(bus);
  const prio = el.querySelector<HTMLElement>('[data-testid="seg-voicing.priority"]')!;
  const button = (i: number) => el.querySelector<HTMLButtonElement>(`[data-testid="seg-voicing.priority-${i}"]`)!;
  return { bus, el, prio, button };
}

describe('the wheels box (voicing.md REQ-priority-sits-beside-the-wheels)', () => {
  it('holds PITCH, OCT, MOD, then the priority switch under a PRIO label', () => {
    const { el, prio } = build();
    const order = [...el.children].map((c) =>
      (c as HTMLElement).dataset.testid ?? c.querySelector<HTMLElement>('[data-testid]')?.dataset.testid);
    expect(order).toEqual([
      'strip-master.pitchBend', 'strip-keyboard.transpose', 'strip-master.modWheel', 'seg-voicing.priority', 'seg-latch',
    ]);
    expect(prio.parentElement!.textContent).toMatch(/PRIO$/);
    expect([...prio.querySelectorAll('button')].map((b) => b.textContent?.toLowerCase())).toEqual(['lst', 'lo', 'hi']);
    expect([...prio.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['last', 'low', 'high']);
  });
});

describe('the Latch switch (note-latch.md REQ-latch-sits-beside-priority)', () => {
  it('stands On over Off under a LATCH label, follows the bus and sets it, in POLY too', () => {
    const { bus, el } = build();
    const latch = el.querySelector<HTMLElement>('[data-testid="seg-latch"]')!;
    const [on, off] = [...latch.querySelectorAll('button')];
    expect(latch.parentElement!.textContent).toBe('OnOffLATCH');
    expect(off!.classList.contains('active')).toBe(true);
    on!.click();
    expect(bus.latchOn).toBe(true);
    bus.setLatch(false); // Shift+H
    expect(off!.classList.contains('active')).toBe(true);
    expect(on!.classList.contains('active')).toBe(false);
  });
});

describe('the priority switch dims in Poly (voicing.md REQ-the-trigger-switches-dim-in-poly)', () => {
  it('is dimmed, disabled and says why while POLY (the default), and takes no click', () => {
    const { bus, prio, button } = build();
    expect(prio.getAttribute('aria-disabled')).toBe('true');
    expect(prio.title).toMatch(/mono only/i);
    button(2).click();
    expect(bus.get('voicing.priority')).toBe(0);
  });

  it('comes back in MONO with the stored value untouched, and sets priority', () => {
    const { bus, prio, button } = build();
    bus.set('voicing.priority', 1); // set by a preset while POLY
    bus.set('voicing.mode', MONO);
    expect(prio.getAttribute('aria-disabled')).toBe('false');
    expect(prio.hasAttribute('title')).toBe(false);
    expect(button(1).classList.contains('active')).toBe(true);
    button(2).click();
    expect(bus.get('voicing.priority')).toBe(2);
  });
});
