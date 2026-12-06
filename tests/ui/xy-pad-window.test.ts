import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createXyPadWindowController } from '../../src/ui/components/xy-pad-window';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { XyPadStore } from '../../src/state/xy-pad';
import { installLocalStorageMock } from '../storage-mock';

/**
 * xy-pad.md REQ-hold-parks-the-pad: closing the window releases a park (and
 * HOLD stays on for the next open); minimising keeps it parked.
 */

const RECT = { left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} };
const q = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;

describe('the XY Pad window and a parked pad', () => {
  let now = 0;
  let queue: FrameRequestCallback[] = [];
  const completeRamp = (): void => {
    now += 1000;
    while (queue.length) { const batch = queue; queue = []; for (const cb of batch) cb(now); }
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    installLocalStorageMock();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queue.push(cb); return queue.length; });
    vi.stubGlobal('cancelAnimationFrame', () => { queue = []; });
    vi.stubGlobal('performance', { now: () => now });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function openParked() {
    const bus = new ParamBus();
    registerDefaults(bus);
    const win = createXyPadWindowController(bus, new XyPadStore());
    await win.toggle();
    const surface = q('[data-testid="xypad-surface"]');
    surface.getBoundingClientRect = () => RECT as DOMRect;
    const pre = bus.get('filter.cutoff');
    q('[data-testid="xypad-hold"]').click();
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 190, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    const parkedAt = bus.get('filter.cutoff');
    expect(parkedAt).not.toBe(pre);
    return { bus, win, pre, parkedAt };
  }

  it('minimising keeps the pad parked', async () => {
    const { bus, win, parkedAt } = await openParked();
    q('[data-testid="xypad-window"] button[aria-label="Minimise"]').click();
    completeRamp();
    expect(win.isOpen()).toBe(true);
    expect(bus.get('filter.cutoff')).toBe(parkedAt);
  });

  it('closing springs it back, and HOLD is still on when it reopens', async () => {
    const { bus, win, pre } = await openParked();
    await win.toggle(); // close
    completeRamp();
    expect(bus.get('filter.cutoff')).toBe(pre);
    await win.toggle(); // reopen
    expect(q('[data-testid="xypad-hold"]').getAttribute('aria-pressed')).toBe('true');
  });

  // xy-pad.md REQ-the-pad-loads-on-first-open: two taps during the import build one window.
  it('two quick toggles build one window', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const win = createXyPadWindowController(bus, new XyPadStore());
    await Promise.all([win.toggle(), win.toggle()]);
    expect(document.querySelectorAll('[data-testid="xypad-window"]').length).toBe(1);
  });
});
