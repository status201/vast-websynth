import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onPress, PRESS_CLICK_GUARD_MS, PRESS_SLOP_PX } from '../../src/ui/press';
import { Switch } from '../../src/ui/components/switch';
import { ParamBus, registerDefaults } from '../../src/state/params';

/**
 * touch-press.md. Browsers turn a touch tap into a `click` only when it is the
 * only touch, so a click-wired MUTE was dead while the other hand held a chord
 * (issue #136). jsdom has no gesture pipeline — the dropped click itself is
 * e2e/multi-touch.spec.ts — so here the browser's part is played by hand: a tap
 * under a held chord is pointerdown + pointerup and *no* click; a lone tap is the
 * same plus the click that follows.
 */

/** jsdom has no layout: `elementFromPoint` answers whatever `hit` says. */
let hit: () => Element | null = () => null;
Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit() });

afterEach(() => {
  document.body.innerHTML = '';
  hit = () => null;
  vi.useRealTimers();
});

const ptr = (type: string, id: number, x = 10, y = 10, pointerType = 'touch'): PointerEvent => {
  const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  return e as PointerEvent;
};
/** The click a browser sends after a lone tap; a mouse or keyboard click otherwise. */
const click = (pointerType?: string, detail = 1): MouseEvent => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  if (pointerType !== undefined) Object.defineProperty(e, 'pointerType', { value: pointerType });
  return e;
};
const touchEnd = (): Event => new Event('touchend', { bubbles: true, cancelable: true });

function control(): { el: HTMLButtonElement; presses: number[] } {
  const el = document.createElement('button');
  document.body.appendChild(el);
  const presses: number[] = [];
  onPress(el, () => presses.push(presses.length + 1));
  hit = () => el;
  return { el, presses };
}

describe('onPress (touch-press.md)', () => {
  it('a tap lands while another finger is held elsewhere (REQ-a-tap-lands-while-other-fingers-hold, regression #136)', () => {
    const { el, presses } = control();
    const key = document.createElement('div');
    document.body.appendChild(key);
    key.dispatchEvent(ptr('pointerdown', 1, 300, 300)); // the chord's finger, held throughout
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2)); // and the browser sends no click: another touch is down
    expect(presses).toEqual([1]);
  });

  it('two fingers tapping the same control at once are two presses', () => {
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerdown', 3, 12, 12));
    el.dispatchEvent(ptr('pointerup', 3, 12, 12));
    el.dispatchEvent(ptr('pointerup', 2));
    expect(presses.length).toBe(2);
  });

  it('a lone tap presses once: its own click is swallowed but still bubbles (REQ-a-press-fires-exactly-once)', () => {
    const { el, presses } = control();
    const docClicks: Event[] = [];
    const onDoc = (e: Event): void => { docClicks.push(e); };
    document.addEventListener('click', onDoc);
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    const end = touchEnd();
    el.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(false); // the control is still under the finger
    el.dispatchEvent(click('touch'));
    document.removeEventListener('click', onDoc);
    expect(presses).toEqual([1]);
    // An open menu's outside-click dismissal still hears the tap.
    expect(docClicks.length).toBe(1);
  });

  it('a press that stopped its pointer event keeps the swallowed click to itself too', () => {
    const el = document.createElement('button');
    const parent = document.createElement('div');
    parent.appendChild(el);
    document.body.appendChild(parent);
    hit = () => el;
    onPress(el, (e) => e.stopPropagation());
    const parentClicks = vi.fn();
    parent.addEventListener('click', parentClicks);
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.dispatchEvent(click('touch'));
    expect(parentClicks).not.toHaveBeenCalled();
  });

  it('a press that changes what is under the finger cancels its ghost click (edge)', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const under = document.createElement('button'); // what the press puts there
    hit = () => el;
    onPress(el, () => { hit = () => under; });
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    const end = touchEnd();
    el.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
  });

  it('a click that lands on a dialog mounted late presses nothing there (regression)', () => {
    const { el, presses } = control();
    const row = document.createElement('button');
    let rowClicks = 0;
    row.addEventListener('click', () => { rowClicks++; });
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.dispatchEvent(touchEnd());
    document.body.appendChild(row); // the dialog, once its chunk is in
    row.dispatchEvent(click('touch'));
    expect([presses.length, rowClicks]).toEqual([1, 0]);
    // The next tap is its own gesture.
    row.dispatchEvent(ptr('pointerdown', 3));
    row.dispatchEvent(click('touch'));
    expect(rowClicks).toBe(1);
  });

  it('a new gesture is never taken for the last one\'s ghost click (edge)', () => {
    const { el } = control();
    const other = document.createElement('button');
    document.body.appendChild(other);
    let clicks = 0;
    other.addEventListener('click', () => { clicks++; });
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2)); // under a chord: no click follows
    other.dispatchEvent(click('', 0)); // Enter on another button
    other.dispatchEvent(ptr('pointerdown', 3));
    other.dispatchEvent(click('touch'));
    expect(clicks).toBe(2);
  });

  it('a press that removes the control cancels its ghost click (edge)', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    hit = () => el;
    onPress(el, () => el.remove());
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    const end = touchEnd();
    el.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
  });

  it('a mouse click and a keyboard click still press (REQ-a-press-fires-exactly-once)', () => {
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 1, 10, 10, 'mouse'));
    el.dispatchEvent(ptr('pointerup', 1, 10, 10, 'mouse')); // a mouse pointerup is not a press
    expect(presses).toEqual([]);
    el.dispatchEvent(click('mouse'));
    el.dispatchEvent(click('', 0)); // Enter / Space
    el.click(); // HTMLElement.click(), as the existing tests do
    expect(presses).toEqual([1, 2, 3]);
  });

  it('a mouse click right after a touch press is its own press, not an echo', () => {
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.dispatchEvent(click('mouse'));
    expect(presses).toEqual([1, 2]);
  });

  it('the click guard lapses after PRESS_CLICK_GUARD_MS', () => {
    vi.useFakeTimers();
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2)); // a tap under a chord: no click follows
    vi.advanceTimersByTime(PRESS_CLICK_GUARD_MS + 1);
    el.dispatchEvent(click('', 0)); // a later keyboard press
    expect(presses).toEqual([1, 2]);
  });

  it('a drag past the slop, a cancel, or a release outside does not press (REQ-a-drag-or-scroll-is-not-a-press)', () => {
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 2, 10, 10));
    el.dispatchEvent(ptr('pointermove', 2, 10, 10 + PRESS_SLOP_PX));
    el.dispatchEvent(ptr('pointermove', 2, 10, 10)); // coming back does not re-arm it
    el.dispatchEvent(ptr('pointerup', 2, 10, 10));

    el.dispatchEvent(ptr('pointerdown', 3));
    el.dispatchEvent(ptr('pointercancel', 3)); // the page took it as a scroll
    el.dispatchEvent(ptr('pointerup', 3));

    el.dispatchEvent(ptr('pointerdown', 4));
    hit = () => document.body; // lifted outside the control
    el.dispatchEvent(ptr('pointerup', 4));

    expect(presses).toEqual([]);
    // Under the slop is still a tap.
    hit = () => el;
    el.dispatchEvent(ptr('pointerdown', 5, 10, 10));
    el.dispatchEvent(ptr('pointermove', 5, 10 + PRESS_SLOP_PX - 1, 10));
    el.dispatchEvent(ptr('pointerup', 5, 10 + PRESS_SLOP_PX - 1, 10));
    expect(presses).toEqual([1]);
  });

  it('a disabled control is inert to a touch (REQ-a-disabled-control-never-presses, regression)', () => {
    const { el, presses } = control();
    el.disabled = true; // a bank's − while the Song chain still uses that bank
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.disabled = false;
    el.setAttribute('aria-disabled', 'true'); // a dimmed Segmented
    el.dispatchEvent(ptr('pointerdown', 3));
    el.dispatchEvent(ptr('pointerup', 3));
    expect(presses).toEqual([]);
  });

  it('the guard never eats a keyboard or scripted click after a chord tap (REQ-a-press-fires-exactly-once, regression)', () => {
    const { el, presses } = control();
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2)); // under a chord: no click of its own follows
    el.dispatchEvent(click('', 0)); // Space, at once
    el.click(); // the transport bridge's playBtn.click()
    expect(presses).toEqual([1, 2, 3]);
  });

  it('a cancelled ghost click clears the guard: nothing is left to swallow', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    hit = () => el;
    const h = vi.fn(() => { hit = () => document.body; }); // the press changes what is under the finger
    onPress(el, h);
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.dispatchEvent(touchEnd()); // cancels the browser's click
    hit = () => el;
    el.dispatchEvent(click('touch')); // a later, real tap's click with no pointer path (a11y)
    expect(h).toHaveBeenCalledTimes(2);
  });

  it('a pen press leaves no touchend cancel armed for the next touch', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    hit = () => el;
    onPress(el, () => { hit = () => document.body; });
    el.dispatchEvent(ptr('pointerdown', 2, 10, 10, 'pen'));
    el.dispatchEvent(ptr('pointerup', 2, 10, 10, 'pen'));
    // A later touch that ends without pressing (released outside).
    el.dispatchEvent(ptr('pointerdown', 3));
    el.dispatchEvent(ptr('pointerup', 3)); // hit is body: no press
    const end = touchEnd();
    el.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(false);
  });

  it('the disposer removes every listener', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    hit = () => el;
    const h = vi.fn();
    const off = onPress(el, h);
    off();
    el.dispatchEvent(ptr('pointerdown', 2));
    el.dispatchEvent(ptr('pointerup', 2));
    el.click();
    expect(h).not.toHaveBeenCalled();
  });
});

describe('a Switch under a held chord (touch-press.md, regression #136)', () => {
  it('toggles once from a touch tap while another pointer is down', () => {
    const b = new ParamBus();
    registerDefaults(b);
    // A plain switch; a mute has its own press-time gesture (mute-hold.md).
    const sw = new Switch(b, 'fx.delay.on', 'Delay');
    document.body.appendChild(sw.el);
    hit = () => sw.el;
    const before = b.get('fx.delay.on');
    document.body.dispatchEvent(ptr('pointerdown', 1, 300, 300)); // the chord
    sw.el.dispatchEvent(ptr('pointerdown', 2));
    expect(b.get('fx.delay.on')).toBe(before); // on release, not on press
    sw.el.dispatchEvent(ptr('pointerup', 2));
    expect(b.get('fx.delay.on')).toBe(before >= 0.5 ? 0 : 1);
  });
});

// The live controls by source: none may wire a raw click listener, or it is dead
// under a held chord again. A new tappable control belongs in touch-press.md's
// source list and here.
describe('the live controls go through onPress (touch-press.md)', () => {
  const src = (rel: string): string =>
    readFileSync(fileURLToPath(new URL('../../' + rel, import.meta.url)), 'utf8');
  const spec = src('specs/features/touch-press.md');
  const files = [...spec.matchAll(/^ {2}- (src\/\S+\.ts)/gm)].map((m) => m[1]!)
    .filter((f) => f !== 'src/ui/press.ts');
  // Panels keep direct click wiring for their dialog and file-chore buttons
  // (REQ-a-tap-lands-while-other-fingers-hold names them); the components may not.
  const fullyMigrated = files.filter((f) => f.startsWith('src/ui/components/'));

  it('the spec lists the files', () => {
    expect(files.length).toBeGreaterThan(15);
  });
  for (const file of fullyMigrated) {
    it(`${file} wires no raw click listener on a control`, () => {
      const s = src(file);
      expect(s).toContain('onPress(');
      // Not presses: document-level listeners (a menu's outside-click dismissal),
      // and a listener that only stops the click (the dropdown's filter field,
      // which must not close its own menu).
      // And the mute's own keyboard path, which swallows the click after a pointer
      // press (mute-hold.md REQ-a-mute-acts-on-press).
      const raw = [...s.matchAll(/(\S+)\.addEventListener\(\s*'click',\s*([^\n]*)/g)]
        .filter((m) => m[1] !== 'document' && !/^\(e\) => e\.stopPropagation\(\)\);/.test(m[2]!))
        .filter((m) => !(file.endsWith('switch.ts') && m[2]!.startsWith('onClick);')))
        .map((m) => m[1]!);
      expect(raw).toEqual([]);
    });
  }
  it('the panels press their note ± and audition labels through onPress', () => {
    expect(src('src/ui/panels/seq-panel.ts')).toMatch(/onPress\(downBtn,[\s\S]*onPress\(upBtn,/);
    expect(src('src/ui/panels/drum-panel.ts')).toMatch(/onPress\(label,/);
    expect(src('src/ui/panels/sampler-slot-controls.ts')).toMatch(/onPress\(label,/);
    expect(src('src/ui/panels/step-panel-scaffold.ts')).toMatch(/onPress\(toggle,/);
    expect(src('src/ui/panels/motion-axes.ts')).toMatch(/onPress\(resetBtn,/);
    expect(src('src/ui/shell/scope-panel.ts')).toMatch(/onPress\(b,/);
  });

  // The closed list (REQ-a-tap-lands-while-other-fingers-hold). A file joins it only
  // with a reason why nobody taps the control while holding a chord.
  const RAW_CLICK_FILES: Record<string, string> = {
    'press.ts': 'onPress itself',
    'components/chip-reorder.ts': 'swallows the click after a drag',
    'components/demo-library.ts': 'dialog',
    'components/dropdown.ts': 'outside-click dismissal and the filter field',
    'components/export-song-modal.ts': 'dialog',
    'components/floating-window.ts': 'a window\'s minimise and close',
    'components/menu-anchor.ts': 'outside-click dismissal',
    'components/modal.ts': 'dialog',
    'components/preset-manager-modal.ts': 'dialog',
    'components/record-screen.ts': 'dialog',
    'components/record-sound-modal.ts': 'dialog',
    'components/scope.ts': 'the canvas: clears the spectrum\'s peak-hold',
    'components/switch.ts': 'the mute\'s keyboard path',
    'components/theme-picker.ts': 'dialog',
    'components/xy-pad-window.ts': 'the XY pad\'s settings',
    'components/xy-pad.ts': 'the XY pad\'s gear',
    'onboarding/help-widgets.ts': 'help',
    'onboarding/info-badges.ts': 'help',
    'panels/sampler-header.ts': 'opens a dialog',
    'panels/sampler-slot-controls.ts': 'file chores',
    'panels/song-panel.ts': 'file chores',
    'signal-flow/signal-flow-modal.ts': 'dialog',
  };
  it('no other UI file wires a raw click listener (#266, regression)', () => {
    const dir = 'src/ui/'; // not inline: Vite rewrites a literal new URL()
    const root = fileURLToPath(new URL('../../' + dir, import.meta.url));
    const raw = (readdirSync(root, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && /addEventListener\(\s*'click'/.test(src(dir + f)));
    expect(raw.sort()).toEqual(Object.keys(RAW_CLICK_FILES).sort());
  });
});
