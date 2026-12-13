import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import { createWindowController, windowDoor, type WindowController } from './window-controller';
import { Knob } from './knob';
import { loadFloatingWindow } from './floating-window-load';
import { loadSurface } from './lazy-load-toast';
import switchStyles from '../styles/switch.module.css';
import { createDjButton, createPopOutButton } from './button';
import { SegmentedGroup } from './segmented-group';
import styles from '../styles/song-panel.module.css';

/**
 * The live "DJ" FX controls (Fill, Stutter + bar size, Drop, Tape Stop) shared by
 * the Song panel and the LIVE FX floating window, plus that window and its launcher.
 * Extracted so both surfaces render the *same* controls from one source (DRY). All
 * momentary controls drive the engine-owned `Performance` (`engine.perf.*`); the DJ
 * Filter knob (added by each caller) drives the `fx.djfilter` param. See
 * `specs/features/live-fx-window.md` and `specs/features/performance.md`.
 */

/**
 * Press-and-hold button: on while any finger is on it, off when the last one
 * lifts (live-fx-window.md REQ-a-momentary-holds-until-the-last-finger-lifts) — a
 * second finger landing on a held Fill and lifting again must not cut it short.
 */
function momentary(label: string, on: () => void, off: () => void, testid: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${switchStyles.root!} ${styles.djBtn!}`;
  b.textContent = label;
  b.dataset.testid = testid;
  const held = new Set<number>();
  // A finger's release is heard on the window, live only while a finger is held
  // (runtime-performance.md REQ-global-listeners-live-only-for-a-gesture): if the
  // button leaves the DOM mid-hold (its window closes), the release no longer
  // reaches it, and a release it never heard would keep the effect on for good.
  const end = (e: PointerEvent): void => {
    if (!held.delete(e.pointerId ?? 0) || held.size > 0) return;
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (b.classList.contains('on')) { b.classList.remove('on'); off(); }
  };
  const start = (e: PointerEvent): void => {
    e.preventDefault();
    if (held.size === 0) {
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    }
    held.add(e.pointerId ?? 0);
    if (!b.classList.contains('on')) { b.classList.add('on'); on(); }
  };
  b.addEventListener('pointerdown', start);
  b.addEventListener('pointerleave', end);
  // On the button too, for a release dispatched to it outside any document; the
  // second hearing of one release is a no-op, since `end` acts once per finger.
  b.addEventListener('pointerup', end);
  b.addEventListener('pointercancel', end);
  return b;
}

/** A plain DJ-styled toggle button (used by the XY Pad / LIVE FX launchers). */
/**
 * Build the momentary DJ controls: `[Fill, Stutter(+size), Drop, Tape Stop]`.
 * `testIdPrefix` (default `'perf'`) namespaces every testid so a second instance
 * (the LIVE FX window, `'livefx'`) can coexist with the Song panel's without id
 * collisions. The DJ Filter knob is added by each caller (it needs `bus`).
 */
export function buildLiveFxControls(engine: StudioApi, opts: { testIdPrefix?: string } = {}): HTMLElement[] {
  const p = opts.testIdPrefix ?? 'perf';
  const controls: HTMLElement[] = [];

  controls.push(momentary('Fill', () => engine.perf.setFill(true), () => engine.perf.setFill(false), `${p}-fill`));

  const stutterWrap = document.createElement('div');
  stutterWrap.className = styles.stutter!;
  stutterWrap.appendChild(momentary('Stutter',
    () => engine.perf.setStutter(true), () => engine.perf.setStutter(false), `${p}-stutter`));
  const sizes = new SegmentedGroup<number>({
    className: styles.stutterSize!,
    options: ([['1', 1], ['1/8', 2], ['1/4', 4]] as Array<[string, number]>).map(([label, n]) => ({
      value: n, label, testId: `${p}-stutter-size-${n}`,
    })),
    value: 2,
    onSelect: (n) => engine.perf.setStutterSize(n),
  });
  stutterWrap.appendChild(sizes.el);
  controls.push(stutterWrap);

  controls.push(momentary('Drop', () => engine.perf.setDrop(true), () => engine.perf.setDrop(false), `${p}-drop`));
  controls.push(momentary('Tape Stop',
    () => engine.perf.setTapeStop(true), () => engine.perf.setTapeStop(false), `${p}-tapestop`));
  return controls;
}

/**
 * A "XY Pad" launcher button wired to the shared window controller. Multiple
 * buttons (Song panel + LIVE FX window) share one controller, so they toggle a
 * single window and all reflect its open state (`.on`).
 */
export function xyPadLaunchButton(win: WindowController, testId: string): HTMLButtonElement {
  return windowDoor(win, createDjButton('XY Pad', testId));
}

/**
 * The LIVE FX window: the DJ controls usable off the Song tab — a DJ Filter knob,
 * the shared momentary controls, and an XY Pad launcher (sharing `xyWin`). One per
 * app (floating-window.md REQ-one-controller-many-doors), built lazily and kept
 * alive across closes.
 */
export function createLiveFxWindowController(
  engine: StudioApi,
  bus: ParamBus,
  xyWin: WindowController,
): WindowController {
  const ctl: WindowController = createWindowController(async (closed) => {
    const fw = await loadSurface('the LIVE FX window', loadFloatingWindow, () => void ctl.toggle());
    if (!fw) return null;
    const win = new fw.FloatingWindow({
      title: 'LIVE FX',
      testId: 'livefx-window',
      onClose: closed,
    });
    win.body.className += ` ${styles.djFxWindow!}`;
    win.body.appendChild(new Knob({ bus, paramId: 'fx.djfilter', label: 'DJ FLT' }).el);
    for (const c of buildLiveFxControls(engine, { testIdPrefix: 'livefx' })) win.body.appendChild(c);
    win.body.appendChild(xyPadLaunchButton(xyWin, 'livefx-xypad'));
    return win;
  });
  return ctl;
}

/** The LIVE FX launcher (Song panel) — `livefx-open`, the row's section title. */
export function liveFxLaunchButton(win: WindowController): HTMLButtonElement {
  return windowDoor(win, createPopOutButton('LIVE FX', 'livefx-open'));
}

/**
 * The MOD launcher — the mod matrix's door, and the sibling of `xyPadLaunchButton`
 * above. Both live here so they wear the same faceplate button, and both take a
 * shared controller so every door toggles the SAME window rather than spawning a
 * second (specs/features/mod-matrix.md, floating-window.md REQ-floating-window-reopens).
 *
 * It sits in this row because the row is where *assignable controller* launchers
 * already live: the XY Pad beside it is itself a modulation controller whose
 * assignment saves with the song.
 */
export function modMatrixLaunchButton(
  win: WindowController, testId: string,
): HTMLButtonElement {
  const b = createDjButton('MOD', testId);
  b.title = 'Modulation matrix';
  return windowDoor(win, b);
}
