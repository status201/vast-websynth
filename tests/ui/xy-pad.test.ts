import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createXyPad } from '../../src/ui/components/xy-pad';
import { toNorm, fromNorm } from '../../src/utils/taper';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { XyPadStore } from '../../src/state/xy-pad';

function mkBus(): ParamBus {
  const bus = new ParamBus();
  registerDefaults(bus);
  return bus;
}

const RECT = { left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} };

/** Build a pad, append it, and give the surface a fixed 200x200 rect for drags. */
function mountPad(bus: ParamBus, xy: XyPadStore) {
  const pad = createXyPad(bus, xy);
  document.body.appendChild(pad.el);
  const surface = pad.el.querySelector('[data-testid="xypad-surface"]') as HTMLElement;
  surface.getBoundingClientRect = () => RECT as DOMRect;
  const dot = pad.el.querySelector('[data-testid="xypad-dot"]') as HTMLElement;
  return { pad, surface, dot };
}

/** Manual rAF harness — enqueue on request, flush on demand at a controllable clock. */
function installRaf() {
  let queue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let id = 0;
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queue.push({ id: ++id, cb }); return id; });
  vi.stubGlobal('cancelAnimationFrame', (h: number) => { queue = queue.filter((e) => e.id !== h); });
  vi.stubGlobal('performance', { now: () => now });
  return {
    setNow: (t: number) => { now = t; },
    flush: () => { const batch = queue; queue = []; for (const e of batch) e.cb(now); },
    /** Run the ramp to completion (one big time jump). */
    complete: () => { now = 1e6; const batch = queue; queue = []; for (const e of batch) e.cb(now); },
  };
}

describe('createXyPad', () => {
  const pads: Array<{ destroy(): void }> = [];
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { pads.forEach((p) => p.destroy()); pads.length = 0; vi.unstubAllGlobals(); });

  it('renders the surface, dot, hint and two assign dropdowns', () => {
    const bus = mkBus();
    const { pad } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    expect(pad.el.querySelector('[data-testid="xypad-surface"]')).not.toBeNull();
    expect(pad.el.querySelector('[data-testid="xypad-dot"]')).not.toBeNull();
    expect(pad.el.querySelector('[data-testid="xypad-hint"]')).not.toBeNull();
    expect(pad.el.querySelector('[data-testid="xypad-assign-x"]')).not.toBeNull();
    expect(pad.el.querySelector('[data-testid="xypad-assign-y"]')).not.toBeNull();
  });

  it('starts with the assign dropdowns collapsed and the gear toggles them', () => {
    const bus = mkBus();
    const pad = createXyPad(bus, new XyPadStore());
    pads.push(pad);
    document.body.appendChild(pad.el);
    document.body.appendChild(pad.gear); // the caller mounts the gear in the title bar

    // The .assign row wraps each dropdown in a <label>: dd.el -> label -> .assign.
    const assign = (pad.el.querySelector('[data-testid="xypad-assign-x"]') as HTMLElement)
      .parentElement!.parentElement!;

    // Starts collapsed.
    expect(assign.classList.contains('collapsed')).toBe(true);
    expect(pad.gear.getAttribute('aria-expanded')).toBe('false');

    // Click reveals.
    pad.gear.click();
    expect(assign.classList.contains('collapsed')).toBe(false);
    expect(pad.gear.getAttribute('aria-expanded')).toBe('true');

    // Click again hides.
    pad.gear.click();
    expect(assign.classList.contains('collapsed')).toBe(true);
    expect(pad.gear.getAttribute('aria-expanded')).toBe('false');
  });

  // motion-lane-mute.md REQ-a-lane-cannot-target-the-machine-or-itself: the base assignment is what
  // the motion XY lane drives, so the pickers offer only what that lane may target.
  it('the assign pickers leave out the motion switches and the XY lane\'s own mute', () => {
    const bus = mkBus();
    const { pad } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const dd = pad.el.querySelector('[data-testid="xypad-assign-x"]') as HTMLElement;
    dd.querySelector('button')!.click(); // options are built on open
    const opts = Array.from(dd.querySelectorAll('.dropdown-option')).map((o) => o.textContent);
    expect(opts).toContain('filter.cutoff');
    expect(opts).toContain('motion.t0.mute');
    for (const refused of ['motion.on', 'motion.mute', 'motion.xy.mute']) expect(opts).not.toContain(refused);
  });

  it('labels each axis with the assigned param short name and updates on reassign', () => {
    const bus = mkBus();
    const xy = new XyPadStore();
    const { pad } = mountPad(bus, xy);
    pads.push(pad);
    const xLabel = pad.el.querySelector('[data-testid="xypad-axis-x"]') as HTMLElement;
    const yLabel = pad.el.querySelector('[data-testid="xypad-axis-y"]') as HTMLElement;

    expect(xLabel.textContent).toBe('cutoff'); // filter.cutoff -> cutoff
    expect(yLabel.textContent).toBe('resonance'); // filter.resonance -> resonance

    xy.set({ x: 'lfo.rate' });
    expect(xLabel.textContent).toBe('rate');
  });

  it('dragging drives both assigned params through their tapers (Y inverted)', () => {
    const bus = mkBus();
    const { pad, surface } = mountPad(bus, new XyPadStore());
    pads.push(pad);

    // 75% across (x=150/200) and 75% UP (y=50/200 -> ny = 1 - 0.25 = 0.75).
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 150, clientY: 50 }));

    expect(bus.get('filter.cutoff')).toBe(fromNorm(bus.def('filter.cutoff')!, 0.75));
    expect(bus.get('filter.resonance')).toBe(fromNorm(bus.def('filter.resonance')!, 0.75)); // power taper honoured
  });

  it('springs both params back to their pre-gesture values on pointerup', () => {
    const raf = installRaf();
    const bus = mkBus();
    const { pad, surface } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const preCut = bus.get('filter.cutoff');
    const preRes = bus.get('filter.resonance');

    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 180, clientY: 20 }));
    expect(bus.get('filter.cutoff')).not.toBe(preCut); // moved during the gesture

    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.complete();

    expect(bus.get('filter.cutoff')).toBe(preCut);
    expect(bus.get('filter.resonance')).toBe(preRes);
  });

  it('restarting a gesture mid-ramp keeps the ORIGINAL pre (not a half-sprung value)', () => {
    const raf = installRaf();
    const bus = mkBus();
    const { pad, surface } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const pre0 = bus.get('filter.cutoff');

    // Gesture 1 → release → advance the ramp only halfway.
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.setNow(90); // half of the 180ms ramp
    raf.flush();
    const halfSprung = bus.get('filter.cutoff');
    expect(halfSprung).not.toBe(pre0); // genuinely mid-ramp

    // Gesture 2 starts before the ramp finished, then releases and completes.
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.complete();

    // Back to the TRUE starting point, proving pre survived the flurry.
    expect(bus.get('filter.cutoff')).toBe(pre0);
  });

  it('two-finger scroll nudges the dot, and leaving the pad springs it back', () => {
    const raf = installRaf();
    const bus = mkBus();
    const { pad, surface } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const preCut = bus.get('filter.cutoff');
    const cutDef = bus.def('filter.cutoff')!;

    // deltaX 400 * K(1/400) = +1 in normalized space -> clamps X to its max.
    surface.dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 0 }));
    expect(bus.get('filter.cutoff')).toBe(fromNorm(cutDef, 1));

    // A wheel gesture ends when the pointer leaves the surface -> spring back.
    surface.dispatchEvent(new MouseEvent('pointerleave', {}));
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(preCut);
  });

  // v4 regression. `pointerleave` was a wheel gesture's ONLY exit, and a removed
  // element never fires one — so two-finger scrolling the pad and then closing
  // the window left both assigned params parked at the swept value, for good.
  // The window calls `endGesture()` rather than `destroy()` because it keeps the
  // pad alive across closes so the axis assignment survives.
  it('ends a live wheel gesture on demand, for the window to call when it closes', () => {
    const raf = installRaf();
    const bus = mkBus();
    const { pad, surface } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const preCut = bus.get('filter.cutoff');
    const cutDef = bus.def('filter.cutoff')!;

    surface.dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 0 }));
    expect(bus.get('filter.cutoff')).toBe(fromNorm(cutDef, 1));

    // No pointerleave — the window is simply gone.
    pad.endGesture();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(preCut);
  });

  it('ending an idle pad is a no-op', () => {
    const bus = mkBus();
    const { pad } = mountPad(bus, new XyPadStore());
    pads.push(pad);
    const preCut = bus.get('filter.cutoff');

    pad.endGesture();
    pad.endGesture();

    expect(bus.get('filter.cutoff')).toBe(preCut);
  });

  it('reassigning the X axis via the store re-subscribes the dot to the new param', () => {
    const bus = mkBus();
    const xy = new XyPadStore();
    const { pad, dot } = mountPad(bus, xy);
    pads.push(pad);

    xy.set({ x: 'lfo.rate' });
    const lfoDef = bus.def('lfo.rate')!;
    bus.set('lfo.rate', lfoDef.max);
    expect(dot.style.left).toBe(`${toNorm(lfoDef, lfoDef.max) * 100}%`); // = 100%

    // The former X param (filter.cutoff) no longer drives the dot.
    const leftNow = dot.style.left;
    bus.set('filter.cutoff', bus.def('filter.cutoff')!.min);
    expect(dot.style.left).toBe(leftNow);
  });
});

describe('createXyPad with an effective-axes source (motion-panel.md REQ-the-xy-window-axes-follow-motion)', () => {
  /** Manual EffectiveXy stub the test drives directly. */
  function stubEffective(initial: { x: string; y: string }) {
    let value = { ...initial };
    const listeners = new Set<(a: { x: string; y: string }) => void>();
    return {
      get: () => ({ ...value }),
      onChange(cb: (a: { x: string; y: string }) => void) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      emit(next: { x: string; y: string }) {
        value = { ...next };
        for (const l of listeners) l({ ...next });
      },
    };
  }

  it('axes labels + dot follow the effective source; the gear dropdowns keep the base', () => {
    const bus = mkBus();
    const xy = new XyPadStore(); // base: filter.cutoff x filter.resonance
    const eff = stubEffective({ x: 'fx.delay.time', y: 'fx.delay.mix' });
    const pad = createXyPad(bus, xy, eff);
    document.body.appendChild(pad.el);

    const xLabel = pad.el.querySelector('[data-testid="xypad-axis-x"]')!;
    const yLabel = pad.el.querySelector('[data-testid="xypad-axis-y"]')!;
    expect(xLabel.textContent).toBe('time');
    expect(yLabel.textContent).toBe('mix');
    // The gear dropdowns still show the BASE assignment.
    expect(pad.el.querySelector('[data-testid="xypad-assign-x"]')!.textContent).toContain('filter.cutoff');

    // The dot tracks the effective params...
    const dot = pad.el.querySelector('[data-testid="xypad-dot"]') as HTMLElement;
    const delayDef = bus.def('fx.delay.time')!;
    bus.set('fx.delay.time', delayDef.max);
    expect(dot.style.left).toBe('100%');

    // ...and re-follows when the effective pair changes (bank crossed / motion off).
    eff.emit({ x: 'filter.cutoff', y: 'filter.resonance' });
    expect(xLabel.textContent).toBe('cutoff');
    const cutoffDef = bus.def('filter.cutoff')!;
    bus.set('filter.cutoff', cutoffDef.min);
    expect(dot.style.left).toBe('0%');

    pad.destroy();
  });
});

describe('HOLD (xy-pad.md REQ-hold-parks-the-pad)', () => {
  const pads: Array<{ destroy(): void }> = [];
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { pads.forEach((p) => p.destroy()); pads.length = 0; vi.unstubAllGlobals(); });

  function rig() {
    const raf = installRaf();
    const bus = mkBus();
    const xy = new XyPadStore();
    const m = mountPad(bus, xy);
    pads.push(m.pad);
    const hold = m.pad.el.querySelector('[data-testid="xypad-hold"]') as HTMLButtonElement;
    const cut = bus.def('filter.cutoff')!;
    const res = bus.def('filter.resonance')!;
    /** Drag to (nx, ny) in normalized space and let go. */
    const dragTo = (nx: number, ny: number): void => {
      m.surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: nx * 200, clientY: (1 - ny) * 200 }));
      m.surface.dispatchEvent(new MouseEvent('pointerup', {}));
    };
    return { raf, bus, xy, ...m, hold, cut, res, dragTo };
  }

  it('starts off, and toggles aria-pressed', () => {
    const { hold } = rig();
    expect(hold.getAttribute('aria-pressed')).toBe('false');
    hold.click();
    expect(hold.getAttribute('aria-pressed')).toBe('true');
    hold.click();
    expect(hold.getAttribute('aria-pressed')).toBe('false');
  });

  it('a released drag stays parked; HOLD off springs it back', () => {
    const { raf, bus, hold, cut, res, dragTo } = rig();
    const preCut = bus.get('filter.cutoff');
    const preRes = bus.get('filter.resonance');
    hold.click();
    dragTo(0.75, 0.75);
    raf.setNow(1000); // well past the 180 ms spring-back
    raf.flush();
    expect(bus.get('filter.cutoff')).toBe(fromNorm(cut, 0.75));
    expect(bus.get('filter.resonance')).toBe(fromNorm(res, 0.75));

    hold.click();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(preCut);
    expect(bus.get('filter.resonance')).toBe(preRes);
  });

  describe('across a change of axes (regression)', () => {
    const CUT = 'filter.cutoff';
    const RES = 'filter.resonance';
    const MIX = 'fx.delay.mix';
    const TIME = 'fx.delay.time';

    function parkedRig() {
      const r = rig();
      const start = Object.fromEntries([CUT, RES, MIX, TIME].map((id) => [id, r.bus.get(id)]));
      r.hold.click();
      r.dragTo(0.75, 0.75);
      const at = (id: string, n: number): number => fromNorm(r.bus.def(id)!, n);
      const expectAtStart = (...ids: string[]): void => {
        expect(ids.map((id) => r.bus.get(id))).toEqual(ids.map((id) => start[id]));
      };
      return { ...r, start, at, expectAtStart };
    }

    it('the old params stay parked, and HOLD off sends every one home', () => {
      const { raf, bus, xy, dot, hold, dragTo, start, at, expectAtStart } = parkedRig();
      xy.set({ x: MIX }); // resonance is still the Y axis
      expect(bus.get(CUT)).toBe(at(CUT, 0.75));
      expect(bus.get(RES)).toBe(at(RES, 0.75));
      expect(dot.style.left).toBe(`${toNorm(bus.def(MIX)!, start[MIX]!) * 100}%`);

      dragTo(0.6, 0.4);
      expect(bus.get(MIX)).toBe(at(MIX, 0.6));
      expect(bus.get(CUT)).toBe(at(CUT, 0.75));
      expect(bus.snapshot()).toMatchObject({ [CUT]: start[CUT], [RES]: start[RES], [MIX]: start[MIX] });

      hold.click();
      raf.complete();
      expectAtStart(CUT, RES, MIX);
      expect([CUT, RES, MIX].some((id) => bus.isHeld('pad', id))).toBe(false);
    });

    it('HOLD off right after the change still sends them home', () => {
      const { raf, xy, hold, expectAtStart } = parkedRig();
      xy.set({ x: TIME, y: MIX });
      hold.click();
      raf.complete();
      expectAtStart(CUT, RES, TIME, MIX);
    });

    it('axes that come back are still parked, from the true start', () => {
      const { raf, bus, xy, hold, dragTo, at, expectAtStart } = parkedRig();
      xy.set({ x: TIME, y: MIX });
      xy.set({ x: CUT, y: RES });
      expect(bus.get(CUT)).toBe(at(CUT, 0.75));
      dragTo(0.25, 0.25);
      expect(bus.get(CUT)).toBe(at(CUT, 0.25));
      hold.click();
      raf.complete();
      expectAtStart(CUT, RES);
    });

    it('a live drag ends where it is', () => {
      const { bus, xy, surface, at, expectAtStart } = parkedRig();
      surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
      xy.set({ x: TIME, y: MIX });
      surface.dispatchEvent(new MouseEvent('pointermove', { clientX: 20, clientY: 20 }));
      expect(bus.get(CUT)).toBe(at(CUT, 0.5));
      expectAtStart(TIME, MIX);
    });

    it('with HOLD off it lets go at once', () => {
      const { bus, xy, surface } = rig();
      const pre = bus.get(CUT);
      surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 100 }));
      expect(bus.get(CUT)).not.toBe(pre);
      xy.set({ x: TIME });
      expect(bus.get(CUT)).toBe(pre);
    });

    it('an edit or a load takes a param left behind back', () => {
      const { raf, bus, xy, hold, expectAtStart } = parkedRig();
      xy.set({ x: TIME, y: MIX });
      bus.set(CUT, 77);
      hold.click();
      raf.complete();
      expect(bus.get(CUT)).toBe(77);
      expectAtStart(RES);

      hold.click();
      bus.hold('pad', TIME, 0.5);
      xy.set({ x: CUT });
      bus.restore({ [TIME]: 0.3 });
      hold.click();
      raf.complete();
      expect(bus.get(TIME)).toBe(0.3);
    });

    it('a gesture over the way home drops them there, never half way', () => {
      const { raf, bus, xy, hold, dragTo, expectAtStart } = parkedRig();
      xy.set({ x: TIME, y: MIX });
      raf.setNow(1000);
      hold.click(); // on its way home
      raf.setNow(1050);
      raf.flush();
      hold.click();
      dragTo(0.5, 0.5);
      expectAtStart(CUT, RES);
      expect(bus.isHeld('pad', TIME)).toBe(true);
    });

    it('closing the window and destroy let go of all of them', () => {
      const a = parkedRig();
      a.xy.set({ x: TIME, y: MIX });
      a.pad.endGesture();
      a.raf.complete();
      a.expectAtStart(CUT, RES);

      const b = parkedRig();
      b.xy.set({ x: TIME, y: MIX });
      b.pad.destroy();
      b.expectAtStart(CUT, RES);
    });
  });

  it('re-parking keeps the true start', () => {
    const { raf, bus, hold, cut, dragTo } = rig();
    const pre0 = bus.get('filter.cutoff');
    hold.click();
    dragTo(0.75, 0.5);
    dragTo(0.25, 0.5);
    expect(bus.get('filter.cutoff')).toBe(fromNorm(cut, 0.25));
    hold.click();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(pre0);
  });

  it('a wheel sweep parks too', () => {
    const { raf, bus, surface, hold, cut } = rig();
    hold.click();
    surface.dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 0 }));
    surface.dispatchEvent(new MouseEvent('pointerleave', {}));
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(fromNorm(cut, 1));
  });

  it('HOLD off during a drag takes effect at the release (edge)', () => {
    const { raf, bus, surface, hold } = rig();
    const pre0 = bus.get('filter.cutoff');
    hold.click();
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 180, clientY: 20 }));
    hold.click(); // off, mid-drag: nothing yet
    expect(bus.get('filter.cutoff')).not.toBe(pre0);
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(pre0);
  });

  it('endGesture() releases a park and leaves HOLD on', () => {
    const { raf, bus, pad, hold, dragTo } = rig();
    const pre0 = bus.get('filter.cutoff');
    hold.click();
    dragTo(0.75, 0.75);
    pad.endGesture();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(pre0);
    expect(hold.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('a held param saves its return value (xy-pad.md REQ-a-held-param-saves-its-return-value)', () => {
  const pads: Array<{ destroy(): void }> = [];
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { pads.forEach((p) => p.destroy()); pads.length = 0; vi.unstubAllGlobals(); });

  function rig() {
    const raf = installRaf();
    const bus = mkBus();
    bus.set('filter.cutoff', 60);
    const m = mountPad(bus, new XyPadStore());
    pads.push(m.pad);
    const hold = m.pad.el.querySelector('[data-testid="xypad-hold"]') as HTMLButtonElement;
    const park = (): void => {
      hold.click();
      m.surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 190, clientY: 100 }));
      m.surface.dispatchEvent(new MouseEvent('pointerup', {}));
    };
    return { raf, bus, ...m, hold, park };
  }

  it('a capture while parked stores the return value; the live value stays', () => {
    const { raf, bus, hold, park } = rig();
    park();
    const live = bus.get('filter.cutoff');
    expect(live).not.toBe(60);
    expect(bus.snapshot()['filter.cutoff']).toBe(60);
    expect(bus.get('filter.cutoff')).toBe(live);

    hold.click();
    raf.complete();
    bus.set('filter.cutoff', 70);
    expect(bus.snapshot()['filter.cutoff']).toBe(70); // nothing held: live again
  });

  it('a drag held still is not what a capture stores (regression)', () => {
    const { bus, surface } = rig();
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 190, clientY: 100 }));
    expect(bus.get('filter.cutoff')).not.toBe(60);
    expect(bus.snapshot()['filter.cutoff']).toBe(60);
  });

  it('a knob turned on a parked param becomes the return value', () => {
    const { raf, bus, hold, park } = rig();
    park();
    bus.set('filter.cutoff', 80); // the knob: an ordinary edit
    expect(bus.snapshot()['filter.cutoff']).toBe(80);
    hold.click();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(80);
  });

  it('a song loaded while parked is not undone by HOLD off (edge)', () => {
    const { raf, bus, hold, park } = rig();
    park();
    bus.restore({ ...bus.snapshot(), 'filter.cutoff': 40 }); // a load: bulk apply
    hold.click();
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(40);
  });

  it('a song loaded while parked is heard as authored, and HOLD stays lit (param-holds.md REQ-a-load-ends-the-holds)', () => {
    const { bus, hold, park } = rig();
    park();
    bus.restore({ 'filter.cutoff': 40 });
    expect(bus.get('filter.cutoff')).toBe(40);
    expect(hold.getAttribute('aria-pressed')).toBe('true');
  });

  it('an edit during the spring-back stands (edge)', () => {
    const { raf, bus, surface } = rig();
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 190, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.setNow(60);
    raf.flush();
    bus.set('filter.cutoff', 75);
    raf.setNow(90);
    raf.flush();
    expect(bus.get('filter.cutoff')).toBe(75);
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(75);
  });

  it('a gesture never fires the change signal (REQ-pad-use-is-not-an-edit)', () => {
    const { raf, bus, surface } = rig();
    const edits = vi.fn();
    bus.onChange(edits);
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 190, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointerup', {}));
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(60);
    expect(edits).not.toHaveBeenCalled();
  });

  it('names a one-letter param by its group, so a macro axis reads as one', () => {
    installRaf();
    const xy = new XyPadStore();
    const { pad } = mountPad(mkBus(), xy);
    pads.push(pad);
    xy.set({ x: 'macro.a' });
    expect(pad.el.querySelector('[data-testid="xypad-axis-x"]')!.textContent).toBe('macro a');
  });

  it('destroy() lets go of a parked param', () => {
    const { bus, pad, park } = rig();
    park();
    pad.destroy();
    pads.length = 0;
    bus.set('filter.cutoff', 90);
    expect(bus.snapshot()['filter.cutoff']).toBe(90);
  });
});

describe('the arrow keys (xy-pad.md REQ-the-arrow-keys-move-the-dot)', () => {
  const pads: Array<{ destroy(): void }> = [];
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { pads.forEach((p) => p.destroy()); pads.length = 0; vi.unstubAllGlobals(); });

  function rig() {
    const raf = installRaf();
    const bus = mkBus();
    const m = mountPad(bus, new XyPadStore());
    pads.push(m.pad);
    const cut = bus.def('filter.cutoff')!;
    const res = bus.def('filter.resonance')!;
    bus.set('filter.cutoff', fromNorm(cut, 0.5));
    bus.set('filter.resonance', fromNorm(res, 0.5));
    const key = (type: 'keydown' | 'keyup', k: string, opts: KeyboardEventInit = {}): KeyboardEvent => {
      const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...opts });
      m.surface.dispatchEvent(e);
      return e;
    };
    const nx = (): number => toNorm(cut, bus.get('filter.cutoff'));
    const ny = (): number => toNorm(res, bus.get('filter.resonance'));
    return { raf, bus, ...m, cut, res, key, nx, ny };
  }

  it('is a named tab stop', () => {
    const { surface } = rig();
    expect(surface.tabIndex).toBe(0);
    expect(surface.getAttribute('role')).toBe('group');
    expect(surface.getAttribute('aria-roledescription')).toBe('XY pad');
    expect(surface.getAttribute('aria-label')).toBe('XY pad: cutoff and resonance');
  });

  it('sweeps 5 % a press (1 % with Shift) and springs back when the last arrow lifts', () => {
    const { raf, bus, key, nx, ny } = rig();
    const preCut = bus.get('filter.cutoff');
    const preRes = bus.get('filter.resonance');
    key('keydown', 'ArrowRight');
    key('keydown', 'ArrowRight', { repeat: true });
    key('keydown', 'ArrowRight', { repeat: true });
    key('keydown', 'ArrowUp', { shiftKey: true });
    expect(nx()).toBeCloseTo(0.65, 6);
    expect(ny()).toBeCloseTo(0.51, 6);
    key('keyup', 'ArrowRight');
    raf.flush();
    expect(nx()).toBeCloseTo(0.65, 6); // ArrowUp is still down: still touching
    key('keyup', 'ArrowUp');
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(preCut);
    expect(bus.get('filter.resonance')).toBe(preRes);
  });

  it('under HOLD, taps step the dot and leave it there', () => {
    const { raf, pad, key, nx } = rig();
    (pad.el.querySelector('[data-testid="xypad-hold"]') as HTMLButtonElement).click();
    key('keydown', 'ArrowRight'); key('keyup', 'ArrowRight');
    key('keydown', 'ArrowRight'); key('keyup', 'ArrowRight');
    raf.complete();
    expect(nx()).toBeCloseTo(0.6, 6);
  });

  it('consumes its arrows and lets every other key through', () => {
    const { key } = rig();
    const heard: string[] = [];
    window.addEventListener('keydown', (e) => heard.push(e.key));
    const arrow = key('keydown', 'ArrowRight', { shiftKey: true });
    expect(arrow.defaultPrevented).toBe(true);
    const letter = key('keydown', 'a');
    expect(letter.defaultPrevented).toBe(false);
    const ctrlArrow = key('keydown', 'ArrowLeft', { ctrlKey: true });
    expect(ctrlArrow.defaultPrevented).toBe(false);
    expect(heard).toEqual(['a', 'ArrowLeft']);
  });

  it('losing focus mid-sweep is the lift', () => {
    const { raf, bus, surface, key } = rig();
    const pre = bus.get('filter.cutoff');
    key('keydown', 'ArrowRight');
    expect(bus.get('filter.cutoff')).not.toBe(pre);
    surface.dispatchEvent(new FocusEvent('blur'));
    raf.complete();
    expect(bus.get('filter.cutoff')).toBe(pre);
  });

  it('a drag owns the gesture: arrows during it are consumed and ignored', () => {
    const { bus, surface, key } = rig();
    surface.dispatchEvent(new MouseEvent('pointerdown', { clientX: 150, clientY: 100 }));
    const during = bus.get('filter.cutoff');
    const e = key('keydown', 'ArrowRight');
    expect(e.defaultPrevented).toBe(true);
    expect(bus.get('filter.cutoff')).toBe(during);
  });
});
