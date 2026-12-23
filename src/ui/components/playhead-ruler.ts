import type { StudioApi } from '../studio-api';
import type { ParamBus } from '../../state/params';
import type { VisibilityGate } from './visibility-gate';
import { BANK_LABELS } from '../../state/patterns';
import { GRID_CELLS } from '../../state/meter';
import { beatOfCell, isBeatCell, laneCellAt, laneGrid, onLaneGridChange } from '../lane-grid';
import styles from '../styles/playhead-ruler.module.css';
import { UI_ICONS } from './ui-icons';
import { audibleTimeline } from '../audible';
import { onPress, PRESS_SLOP_PX } from '../press'; // touch-press.md
import { dragStillHeld } from './pointer-drag';
import { hideValueBubble, showValueBubble } from './value-bubble';

export type RulerLane = 'seq' | 'drum' | 'sampler' | 'motion';

/** Global state class marking the live step. Only ever set while PLAYING. */
export const AT_CLASS = 'playing';
/**
 * Global state class marking the cue — where Play will begin (transport-position.md
 * REQ-the-cue-and-the-playhead-are-two-marks). Global for the same reason `AT_CLASS` is: every other class here is
 * CSS-Module hashed, so E2E has nothing else to select. The name is already a
 * global state class in this app (the Play button's demo cue).
 */
export const CUE_CLASS = 'cue';

/**
 * The bank accessors behind the readout (REQ-the-readout-never-invents-bars), threaded in from `laneHooks` so
 * the letter uses the SAME source as the `BankBar` beside it and the two can
 * never disagree. Passed in rather than imported because `laneHooks` lives in the
 * scaffold, which imports *this* module.
 *
 * This is the **edit** bank, deliberately. The readout only names a bank while
 * nothing is chained, and a disabled lane plays its edit bank (`Arrangement`'s
 * `resolveLane`) — so edit *is* what sounds. `Arrangement.<lane>PlayBank` would
 * be the semantic-looking choice and the wrong one: it is a cached field
 * recomputed only on tick / seek / chain change, so it reads stale after a bank
 * click while the transport is stopped.
 */
export interface RulerLaneHooks {
  getBank(): number;
  onBankChange(fn: () => void): () => void;
}

export interface PlayheadRuler {
  /**
   * The 16 tick buttons' container. It carries **no grid of its own** — the
   * panel puts its own steps-grid class on it (`drum.cells`, `seq.stepRow`, …),
   * so the ticks inherit that grid's column count and gap and cannot drift out
   * of alignment with the steps below. See transport-position.md.
   */
  readonly cellsEl: HTMLElement;
  /**
   * The position readout — place it in the panel's row-label slot. `BANK A` with
   * no stepper while nothing is chained, `‹ BAR n/N ›` once bars exist (REQ-the-readout-never-invents-bars,
   * REQ-a-bar-stepper-only-where-bars-exist).
   */
  readonly barEl: HTMLElement;
  destroy(): void;
}

/** A press on the strip, and from the slop on the scrub it became. */
interface Scrub {
  readonly id: number;
  /** What was pressed: it holds the pointer capture. */
  readonly el: Element;
  readonly startX: number;
  /** The visible strip, in client px. Read once: a scroll under a drag cancels it. */
  readonly strip: { left: number; right: number; top: number; bottom: number };
  /** The cell under the pointer; null while this is still a press. */
  cell: number | null;
}

/**
 * The transport-position ruler that sits above a machine's step grid
 * (transport-position.md REQ-a-position-ruler-above-every-grid). Two jobs, both of which the grid playhead
 * cannot do:
 *
 *  - **Show where the transport is, unconditionally.** The cell highlight is
 *    hidden whenever the edit bank differs from the play bank or the lane is
 *    resting, and each machine's `onStep` is silent while that machine is
 *    switched off and while the transport is stopped — so it answers "is this
 *    bank's step sounding?", not "where are we?". This ruler rides the **clock**
 *    instead and is therefore always truthful.
 *  - **Move the playhead.** A click seeks to that 16th of the current bar, and a drag
 *    along the strip to wherever it is let go (REQ-a-drag-on-the-ruler-scrubs). The
 *    grid's own gestures are saturated (step-grid-editing.md REQ-the-ruler-is-separate-chrome), which is
 *    exactly why this is a separate target rather than a modifier down there.
 *
 * Two marks, never one (REQ-the-cue-and-the-playhead-are-two-marks): a solid **playhead** at the live step while
 * playing, and a **cue** ring at the step Play will begin from. Conflating them
 * meant a stopped ruler looked exactly like a running one, so clicking a tick
 * gave no "starts here" feedback at all.
 */
export function buildPlayheadRuler(
  api: StudioApi,
  bus: ParamBus,
  lane: RulerLane,
  gate?: VisibilityGate,
  hooks?: RulerLaneHooks,
): PlayheadRuler {
  // The grid this lane is drawing right now (meter.md REQ-accents-and-ruler-derive-from-the-meter/REQ-each-machine-has-a-loop-length). Re-read on
  // any meter change rather than captured, so the ticks, the accents and the
  // playhead all move together and cannot end up describing different bars.
  let grid = laneGrid(bus, lane);
  const cellsEl = document.createElement('div');
  cellsEl.dataset.testid = `ruler-${lane}`;
  cellsEl.setAttribute('role', 'group');
  cellsEl.setAttribute('aria-label', 'Transport position');

  // --- Readout: `BANK A` (nothing chained) or `‹ BAR n/N ›` (REQ-the-readout-never-invents-bars/REQ-a-bar-stepper-only-where-bars-exist) ---
  const barEl = document.createElement('div');
  barEl.className = styles.barGroup!;

  const mkNav = (glyph: string, delta: -1 | 1): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = styles.barNav!;
    b.dataset.testid = `ruler-${lane}-bar-${delta < 0 ? 'prev' : 'next'}`;
    b.innerHTML = glyph;
    onPress(b, () => {
      const pos = position();
      const bars = api.arrangement.songBars();
      // Preserve the 16th — the whole point of this control, since Shift+arrows
      // zero it (REQ-a-bar-stepper-only-where-bars-exist). Clamp inside the song rather than wandering past it.
      const ticks = api.barTicks;
      const bar = Math.floor(pos / ticks) + delta;
      const max = bars > 0 ? bars - 1 : bar;
      api.seekTo(Math.min(Math.max(0, bar), max) * ticks + (pos % ticks));
    });
    return b;
  };
  const prevBtn = mkNav(UI_ICONS.chevronLeft, -1);
  const nextBtn = mkNav(UI_ICONS.chevronRight, 1);
  const label = document.createElement('div');
  label.className = styles.bar!;
  label.dataset.testid = `ruler-${lane}-bar`;
  barEl.append(prevBtn, label, nextBtn);

  // Every cell is built once; the ones past the lane's length are hidden rather
  // than removed, so a meter change is a class flip and never a DOM rebuild
  // (meter.md REQ-cells-beyond-the-length-are-hidden — the grid below does exactly the same).
  const ticks: HTMLButtonElement[] = [];
  for (let i = 0; i < GRID_CELLS; i++) {
    const t = document.createElement('button');
    t.type = 'button';
    t.className = styles.tick!;
    t.dataset.testid = `ruler-${lane}-${i}`;
    // Not while another finger scrubs, nor for the click a mouse scrub ends in.
    onPress(t, () => { if (!clickSpent && scrub?.cell == null) seekToCell(i); });
    ticks.push(t);
    cellsEl.appendChild(t);
  }

  /**
   * Seek within the bar currently displayed, so it lands where the user is looking
   * even when the song is many bars in. A cell of THIS lane, which at a coarser rate
   * is several 16ths wide.
   */
  const seekToCell = (i: number): void => {
    const ticksPerBar = api.barTicks;
    const perCell = grid.bar / Math.max(1, grid.cells);
    api.seekTo(Math.floor(position() / ticksPerBar) * ticksPerBar + Math.round(i * perCell));
  };

  // --- Scrub (REQ-a-drag-on-the-ruler-scrubs): the ring follows, one seek on release ---
  let scrub: Scrub | null = null;
  let clickSpent = false;
  cellsEl.style.touchAction = 'pan-y'; // sideways is ours, vertical still scrolls the page

  /** End the gesture without seeking. Returns the cell it was on, if it had become a scrub. */
  const endScrub = (): number | null => {
    const cell = scrub?.cell ?? null;
    scrub = null;
    if (cell !== null) { hideValueBubble(); paint(); }
    return cell;
  };
  const onDown = (e: PointerEvent): void => {
    if (e.button > 0 || !api.canSeek()) return;
    if (scrub && scrub.id !== e.pointerId && dragStillHeld(scrub.el, scrub.id)) return;
    endScrub();
    const first = ticks[0]!.getBoundingClientRect();
    const last = ticks[grid.cells - 1]!.getBoundingClientRect();
    const el = e.target as Element;
    scrub = {
      id: e.pointerId, el, startX: e.clientX, cell: null,
      strip: { left: first.left, right: last.right, top: first.top, bottom: first.bottom },
    };
    // On the tick itself, so a mouse click still lands on it and stays a tap.
    el.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent): void => {
    if (scrub?.id !== e.pointerId) return;
    if (scrub.cell === null && Math.abs(e.clientX - scrub.startX) < PRESS_SLOP_PX) return;
    const { left, right } = scrub.strip;
    const at = Math.floor(((e.clientX - left) / Math.max(1, right - left)) * grid.cells);
    const cell = Math.min(Math.max(0, at), grid.cells - 1);
    if (cell === scrub.cell) return;
    scrub.cell = cell;
    paint();
    const beat = beatOfCell(cell, grid);
    showValueBubble(ticks[cell]!, `${beat === null ? '' : `Beat ${beat} · `}Step ${cell + 1}`);
  };
  const onUp = (e: PointerEvent): void => {
    if (scrub?.id !== e.pointerId) return;
    const { top, bottom } = scrub.strip;
    const cell = endScrub();
    if (cell !== null || e.clientY < top || e.clientY > bottom) {
      // The mouse's click follows in this same task, and would seek again.
      clickSpent = true;
      setTimeout(() => { clickSpent = false; }, 0);
    }
    if (cell !== null) seekToCell(cell);
  };
  const onCancel = (e: PointerEvent): void => { if (scrub?.id === e.pointerId) endScrub(); };
  cellsEl.addEventListener('pointerdown', onDown);
  cellsEl.addEventListener('pointermove', onMove);
  cellsEl.addEventListener('pointerup', onUp);
  cellsEl.addEventListener('pointercancel', onCancel);
  cellsEl.addEventListener('lostpointercapture', onCancel);

  /**
   * Redraw the strip's structure: which cells exist, and which start a beat.
   * Runs only on a meter change, never per tick.
   */
  const renderGrid = (): void => {
    grid = laneGrid(bus, lane);
    cellsEl.style.setProperty('--steps', String(grid.cells));
    ticks.forEach((t, i) => {
      const live = i < grid.cells;
      t.hidden = !live;
      // `classList.toggle`, never a `className` rewrite: the playhead and cue
      // marks are classes on these same buttons, and a structural redraw that
      // wiped them would leave the strip blank until the next tick moved them.
      t.classList.toggle(styles.beat!, live && isBeatCell(i, grid));
      // Only the beat columns are labelled — sixteen numerals do not fit at tick
      // width — so the title names the beat too, not a second numbering (REQ-a-refused-seek-says-so).
      const beat = beatOfCell(i, grid);
      t.textContent = live && beat !== null && isBeatCell(i, grid) ? String(beat) : '';
    });
  };

  // The step being HEARD, not the one being scheduled up to 100 ms ahead of it
  // (REQ-the-playhead-is-drawn-when-it-is-heard).
  const audible = audibleTimeline(api);
  /** Playing: the live step. Stopped: the cue, i.e. where Play will begin. */
  const position = (): number => (api.clock.playing ? audible.step : api.clock.cue);

  let paintedAt = -1;
  let paintedCue = -1;
  let paintedLabel = '';
  let paintedNav: boolean | null = null;

  const paint = (): void => {
    // The live playhead exists only while playing: a stopped strip must not look
    // like a running one (REQ-the-cue-and-the-playhead-are-two-marks).
    const loop = api.arrangement.loopTicks(lane);
    const at = api.clock.playing ? laneCellAt(audible.step, grid, loop) : -1;
    if (at !== paintedAt) {
      ticks[paintedAt]?.classList.remove(AT_CLASS);
      ticks[at]?.classList.add(AT_CLASS);
      paintedAt = at;
    }
    // The cue always shows where Play/resume begins — including while playing,
    // where it is the mark Stop → Play will return to. A scrub carries it along.
    const cue = scrub?.cell ?? laneCellAt(api.clock.cue, grid, loop);
    if (cue !== paintedCue) {
      ticks[paintedCue]?.classList.remove(CUE_CLASS);
      ticks[cue]?.classList.add(CUE_CLASS);
      paintedCue = cue;
    }

    // Readout. `songBars() === 0` means no lane is chained, so the song is one
    // bank looping and a bar number would be fiction (REQ-the-readout-never-invents-bars).
    const bars = api.arrangement.songBars();
    let text: string;
    if (bars === 0) {
      const bank = hooks ? BANK_LABELS[hooks.getBank()] ?? '?' : '?';
      text = `Bank <b>${bank}</b>`;
    } else {
      const bar = Math.floor(position() / api.barTicks) % bars;
      text = `Bar <b>${bar + 1}</b>/${bars}`;
    }
    if (text !== paintedLabel) {
      paintedLabel = text;
      label.innerHTML = text;
    }
    const showNav = bars > 0;
    if (showNav !== paintedNav) {
      paintedNav = showNav;
      prevBtn.hidden = !showNav;
      nextBtn.hidden = !showNav;
    }
  };

  // Cheap enough to run per tick (at most two class writes), but pointless while
  // the panel is off screen — the gate is the same one wirePlayhead obeys, and
  // revealing replays the live position rather than a stale column
  // (transport-position.md REQ-the-ruler-costs-nothing-off-screen).
  const sync = (): void => { if (!gate || gate.shown) paint(); };

  const unsubs: (() => void)[] = [
    audible.onStep(sync),
    api.clock.onSeek(sync),
    api.clock.onStart(sync),
    api.clock.onStop(sync),
    // The readout's mode and bank letter live outside the clock: enabling a chain
    // flips BANK -> BAR, and the play bank moves with the arrangement and with the
    // user's own bank clicks. Both are low-frequency (never per tick).
    api.arrangement.onChange(sync),
  ];
  if (hooks) unsubs.push(hooks.onBankChange(sync));
  if (gate) unsubs.push(gate.whenShown(paint));

  // Whether a seek is even allowed moves under us (sync mode, a capture starting
  // or ending). All three are low-frequency, so refresh the affordance from them
  // rather than testing canSeek() on every tick.
  const refreshEnabled = (): void => {
    const can = api.canSeek();
    if (!can) endScrub();
    cellsEl.classList.toggle(styles.off!, !can);
    barEl.classList.toggle(styles.off!, !can);
    // Don't keep promising a move that is refused (REQ-a-refused-seek-says-so). The buttons stay
    // un-`disabled`: the refusal is Engine.seekTo's silent no-op, not the DOM's.
    const why = 'Moving the playhead is unavailable right now';
    ticks.forEach((t, i) => {
      t.setAttribute('aria-disabled', String(!can));
      const beat = beatOfCell(i, grid);
      t.title = can
        ? (beat !== null
          ? `Move the playhead to beat ${beat} of this bar`
          : `Move the playhead to step ${i + 1} of this bar`)
        : why;
    });
    for (const [b, dir] of [[prevBtn, 'previous'], [nextBtn, 'next']] as const) {
      b.setAttribute('aria-disabled', String(!can));
      b.title = can ? `Move the playhead to the ${dir} bar, same step` : why;
    }
  };
  unsubs.push(
    api.sync.onStatus(refreshEnabled),
    api.recorder.onPhase(refreshEnabled),
    api.bankRender.onState(refreshEnabled),
  );
  // A meter or lane-length change restructures the strip. Subscribed last, after
  // both painters exist, and it fires immediately — so this call is also the
  // first render, and the two below only repeat it.
  unsubs.push(onLaneGridChange(bus, lane, () => {
    endScrub(); // its strip is gone
    renderGrid();
    refreshEnabled();
    paint();
  }));
  refreshEnabled();
  paint();

  return {
    cellsEl,
    barEl,
    destroy(): void { endScrub(); for (const u of unsubs) u(); },
  };
}
