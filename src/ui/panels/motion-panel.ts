import type { ParamBus } from '../../state/params';
import type { XyPadStore } from '../../state/xy-pad';
import type { StudioApi } from '../studio-api';
import type { XyPadWindowController } from '../components/xy-pad-window';
import type { PatternUndo } from '../../state/pattern-undo';
import type { UiBridge } from '../ui-bridge';
import { createUndoButtons } from '../components/undo-button';
import { Switch } from '../components/switch';
import { Segmented } from '../components/segmented';
import { SegmentedGroup } from '../components/segmented-group';
import { MotionStepPad } from '../components/motion-step-pad';
import { motionGraphPoints } from '../components/motion-graph';
import {
  bankBarFor, wrapGridWithRestOverlay, wirePlayhead, playheadRulerFor, laneControlsFor, laneMeterControlsFor, clearMenuFor,
  VisibilityGate, type ClearRow, type GatedPanel,
} from './step-panel-scaffold';
import { appendMotionAxes, effectiveAxes } from './motion-axes';
import { dimWhileMuted, laneMuteSwitch } from './motion-lane';
import { createLaneGraph, drawLaneGraph } from './motion-lane-graph';
import { chainNeighbours } from './motion-neighbours';
import { createMotionReadouts, stepLabel } from './motion-readout';
import { buildMotionTrackRow } from './motion-track-row';
import { xyPadLaunchButton } from '../components/live-fx';
import { MOTION_TRACK_COUNT, MOTION_TRACK_LABELS, type MotionStep } from '../../state/patterns';
import { ALL_CELLS, bindLaneGrid, laneGrid, onLaneGridChange } from '../lane-grid';
import { MOTION_XY_LANE } from '../../state/motion-lanes';
import panelStyles from '../styles/panel.module.css';
import drumStyles from '../styles/drum.module.css';
import styles from '../styles/motion.module.css';

/**
 * Motion sequencer panel (specs/features/motion-sequencer.md): 16 mini XY
 * pads per bank — drag sets an anchor, double-click clears — with an SVG
 * polyline tracing the selected axis (Y default) across the steps, per-bank
 * axis-override dropdowns, Slide/Step mode, and the standard BankBar /
 * playhead / rest-overlay plumbing.
 */
export function buildMotionPanel(
  bus: ParamBus,
  engine: StudioApi,
  xy: XyPadStore,
  xyWin: XyPadWindowController,
  undo: PatternUndo,
  bridge: UiBridge,
): GatedPanel {
  const root = document.createElement('div');
  root.className = panelStyles.patternPanel!;
  const patterns = engine.patterns;

  // Which axis the graph traces — a local view state, never persisted (REQ-each-motion-step-is-a-mini-xy-pad).
  let view: 'x' | 'y' = 'y';

  // ---- Header ----
  const header = document.createElement('div');
  header.className = panelStyles.patternPanelHeader!;
  header.appendChild(new Switch(bus, 'motion.on', 'motion').el);
  // Chain / Mute / Solo, right after the machine switch — the same three
  // controls the Song tab's lane card carries (machine-status.md REQ-lane-controls-live-on-both-surfaces).
  header.appendChild(laneControlsFor(bus, engine, 'motion', bridge).el);
  header.appendChild(laneMeterControlsFor(bus, 'motion').el);

  // ---- XY lane header (REQ-each-motion-step-is-a-mini-xy-pad) ----
  // Everything that belongs to the XY lane rather than the machine: its
  // launcher, its graph projection toggle, its interpolation mode, the axes it
  // drives and the hint reading them back — one row, directly above its pads.
  const xyHeader = document.createElement('div');
  xyHeader.className = styles.xyHeader!;
  // Anchor for the short XY-lane help badge (info-badges.md REQ-the-motion-tab-carries-two-lane-badges).
  xyHeader.dataset.help = 'motion.xy';
  xyHeader.appendChild(xyPadLaunchButton(xyWin, 'motion-xypad'));

  const viewSel = new SegmentedGroup<'x' | 'y'>({
    testId: 'motion-view',
    options: (['x', 'y'] as const).map((axis) => ({
      value: axis,
      label: axis.toUpperCase(),
      testId: `motion-view-${axis}`,
      title: `Graph the ${axis.toUpperCase()} param across the bar`,
    })),
    value: view,
    onSelect: (axis) => {
      view = axis;
      redrawGraph();
      refreshAxes();
    },
  });
  xyHeader.appendChild(viewSel.el);
  xyHeader.appendChild(new Segmented(bus, 'motion.slide', ['STEP', 'SLIDE']).el);
  xyHeader.appendChild(laneMuteSwitch(bus, MOTION_XY_LANE));

  const readouts = createMotionReadouts(bus, engine.patterns);

  const bankBar = bankBarFor(engine, 'motion');
  header.appendChild(bankBar.el);
  header.append(...createUndoButtons(undo, 'motion'));
  // Motion keeps its own per-pad gestures (step-grid-editing.md REQ-motion-keeps-its-own-gesture) — this is
  // the bulk escape hatch, since clearing 16 anchors by double-tapping each is
  // exactly the tedium step-grid-editing.md REQ-clear-menu-clears-in-bulk exists to remove. The bank's axis override survives.
  // Motion has no selection cursor, so there is no "selected row" to clear.
  // Instead the menu lists every lane that currently holds steps — offering an
  // already-empty lane would be a dead item (ADR-014 law 1).
  // All three lanes, every time: dropping the empty ones is `clearMenuFor`'s job
  // now, so the rule reads the same on all four machines (step-grid-editing.md
  // REQ-clear-menu-clears-in-bulk). Motion just answers `hasContent` per lane.
  header.appendChild(clearMenuFor(engine, 'motion', undo, () => {
    const out: ClearRow[] = [{
      label: 'XY',
      hasContent: patterns.motion.some((st) => st.on),
      clear: () => patterns.clearMotionXy(),
    }];
    for (let t = 0; t < MOTION_TRACK_COUNT; t++) {
      const track = t;
      out.push({
        label: MOTION_TRACK_LABELS[track] ?? String(track + 1),
        hasContent: patterns.motionTrack(track)?.steps.some((st) => st.on) ?? false,
        clear: () => patterns.clearMotionTrack(track),
      });
    }
    return out;
  }));
  // Declared here rather than beside wirePlayhead below, because the ruler is
  // built before the pads and needs the same gate.
  const gate = new VisibilityGate();

  // ---- Transport-position ruler (transport-position.md REQ-a-position-ruler-above-every-grid) ----
  // The bar readout belongs to the machine header (position is transport-wide,
  // not an XY-lane setting); the ticks span the full width above the pads, which
  // have no left control column of their own. Outside the rest-overlay wrapper
  // on purpose: a rest bar dims the *pattern*, not where the transport is.
  const ruler = playheadRulerFor(engine, bus, 'motion', gate);
  header.appendChild(ruler.barEl);
  root.appendChild(header);
  // Populated further down by the axes block; placed here so it renders between
  // the machine header and the pads it belongs to.
  root.appendChild(xyHeader);
  ruler.cellsEl.classList.add(drumStyles.cells!);
  root.appendChild(ruler.cellsEl);

  // ---- Step grid: one row of 16 mini XY pads ----
  const cells = document.createElement('div');
  cells.className = drumStyles.cells!;
  const xyReadout = readouts.make('motion-readout-xy');
  /** Both axes at once, each with the value its parameter actually takes. */
  const xyReadoutText = (s: number, x: number, y: number): string => {
    const ax = effectiveAxes(engine, xy);
    const px = readouts.paramText(ax.x, x);
    const py = readouts.paramText(ax.y, y);
    return `${stepLabel(s)} · x ${x.toFixed(2)}${px ? ` (${px})` : ''}`
      + ` · y ${y.toFixed(2)}${py ? ` (${py})` : ''}`;
  };
  const pads: MotionStepPad[] = [];
  // Every cell is built; `bindLaneGrid` below decides which are live and where
  // the beat accents fall, so the meter owns both (meter.md REQ-accents-and-ruler-derive-from-the-meter/REQ-cells-beyond-the-length-are-hidden).
  for (let s = 0; s < ALL_CELLS; s++) {
    const step = s;
    const pad = new MotionStepPad({
      onSet: (px, py) => patterns.setMotionStep(step, { on: true, x: px, y: py }),
      onClear: () => patterns.setMotionStep(step, { on: false }),
      onGesture: (g) =>
        readouts.applyGesture(xyReadout, pads[step]!.el, g, (x, y) => xyReadoutText(step, x, y)),
    });
    pad.el.dataset.testid = `motion-step-${s}`;
    pad.setStep(patterns.motion[s]!);
    readouts.wireHover(pad.el, xyReadout, () => {
      const st = patterns.motion[step]!;
      return xyReadoutText(step, st.x, st.y);
    });
    cells.appendChild(pad.el);
    pads.push(pad);
  }

  // The selected-axis graph, drawn over the whole row (pointer-events: none).
  const graph = createLaneGraph('motion-graph');

  const { el: gridWrap, restOverlay } =
    wrapGridWithRestOverlay(engine, 'motion', bankBar, cells, graph);
  root.appendChild(gridWrap);
  dimWhileMuted(bus, MOTION_XY_LANE, gridWrap);

  /**
   * The lane's played length — the same `laneGrid` that sets `--steps` on the
   * three grids, so the curve is drawn over exactly the cells beneath it
   * (REQ-the-motion-graph-follows-the-lane). Read per redraw rather than captured: the meter changes under a
   * built panel.
   */
  const motionCells = (): number => laneGrid(bus, 'motion').cells;

  const redrawGraph = (): void => {
    // Mode-aware line (REQ-each-motion-step-is-a-mini-xy-pad): slide = anchor polyline; step = the true
    // jump-and-hold staircase, so the graph matches what valueAt will play.
    const mode = bus.get('motion.slide') >= 0.5 ? 'slide' : 'step';
    drawLaneGraph(
      graph, motionGraphPoints(patterns.motion, view, mode, chainNeighbours(engine, xy), motionCells()), motionCells(),
    );
  };

  // ---- Axes, in the XY lane header above ----
  const refreshAxesFor = appendMotionAxes(xyHeader, bus, engine, xy);
  const refreshAxes = (): void => refreshAxesFor(view);
  // Last in the row: the readout reads back what the pads below are doing, so it
  // sits after the controls that decide what those values mean.
  xyHeader.appendChild(xyReadout);

  const trackRows = Array.from({ length: MOTION_TRACK_COUNT }, (_, t) =>
    buildMotionTrackRow({ bus, engine, bankBar, gate, readouts }, t));
  for (const r of trackRows) root.appendChild(r.el);

  // Column count, live cells and beat accents for the XY lane and both A/B
  // lanes at once (meter.md REQ-accents-and-ruler-derive-from-the-meter/REQ-cells-beyond-the-length-are-hidden) — one binding, so the three rows and
  // the ruler above them can never end up drawing different bars. Not
  // unsubscribed: the panel is built once and lives as long as the page does.
  bindLaneGrid(
    bus,
    'motion',
    () => [cells, ...trackRows.map((r) => r.cells)],
    () => [pads, ...trackRows.map((r) => r.pads)],
  );

  // Repaint the A/B lanes only while they are on screen (REQ-the-ab-lane-repaint-is-gated-on-visibility). A repaint
  // clears and rebuilds an SVG polyline plus up to 16 circles and re-levels 16
  // pads, *per lane* — and `arrangement.onChange` below fires every bar during
  // playback, so off-screen that is pure waste (runtime-performance.md REQ-no-work-for-offscreen-dom).
  // A repaint asked for while hidden is coalesced into one on reveal, so the
  // lanes are never stale. Same idiom as the XY graph's `graphDirty` further
  // down; the two are deliberately separate flags because they redraw different
  // DOM, but they share the one gate.
  let tracksDirty = false;
  const repaintTracks = (): void => { for (const r of trackRows) r.repaint(); };
  const repaintTracksIfShown = (): void => {
    if (!gate.shown) { tracksDirty = true; return; }
    repaintTracks();
  };
  /**
   * One lane's repaint, for a signal that names the lane it changed.
   * `emitAllMotionTracks` fires the listener once PER LANE, so a handler that
   * repaints all of them turns a bank switch into MOTION_TRACK_COUNT² lane
   * repaints — and with Follow on, a bank switch is every bar
   * (REQ-a-folded-motion-lane-does-no-repaint). Off-screen it still coalesces into
   * the one whole-panel repaint on reveal, which is why the flag is shared.
   */
  const repaintTrackIfShown = (t: number): void => {
    if (!gate.shown) { tracksDirty = true; return; }
    trackRows[t]?.repaint();
  };
  gate.whenShown(() => {
    if (!tracksDirty) return;
    tracksDirty = false;
    repaintTracks();
  });

  /**
   * Re-derive the changed lane's fold from what it now holds, so a song that
   * uses lanes C and D never arrives with them hidden
   * (REQ-an-empty-motion-lane-starts-folded; lane-fold.md REQ-an-untouched-lane-re-derives-its-default). A lane the user
   * folded by hand is left alone, and this never folds anything.
   *
   * Per lane, not all of them: a bank switch and a song restore both emit this
   * once for EVERY lane (`emitAllMotionTracks`), and each emission names the
   * lane it is about, so revealing all four on each one would re-read storage
   * MOTION_TRACK_COUNT² times per bar for an answer that cannot have changed.
   */
  patterns.onMotionTrackChange((track) => {
    trackRows[track]?.reveal();
    repaintTrackIfShown(track);
  });
  // Per lane (REQ-set-steps-are-anchors): a track's staircase-vs-ramp follows its own param, so the
  // XY lane's STEP/SLIDE no longer redraws the tracks — and one lane's mode
  // redraws that lane, not its neighbours. Off-screen this coalesces
  // into the same reveal repaint as everything else — a per-lane redraw of a
  // panel nobody is looking at is the same waste as a per-bar one.
  for (let t = 0; t < MOTION_TRACK_COUNT; t++) {
    bus.subscribe(`motion.t${t}.slide`, () => repaintTrackIfShown(t));
  }
  // A bar advance is the one signal that really is about every lane: it moves
  // which banks border this one, and the carry each lane draws with it.
  engine.arrangement.onChange(repaintTracksIfShown);

  // ---- Wiring ----
  const paintAll = (bank: readonly MotionStep[]): void => {
    for (let s = 0; s < ALL_CELLS; s++) pads[s]!.setStep(bank[s]!);
    redrawGraph();
    refreshAxes();
  };

  // Light the playing column across all three lanes (XY + A + B), not just the XY
  // pads — the tracks were added later (v4) and were never wired in (REQ-single-param-lanes-below-the-xy-lane).
  const highlighter = wirePlayhead(
    engine, 'motion', [pads, ...trackRows.map((r) => r.pads)], restOverlay, gate,
  );

  // Re-project the graph only when it is on screen. `arrangement.onChange` below
  // fires every bar during playback, and this is an SVG rebuild — off-screen
  // that is pure waste (runtime-performance.md REQ-no-work-for-offscreen-dom). A redraw requested while
  // hidden is coalesced into one on reveal, so the graph is never stale.
  let graphDirty = false;
  const redrawGraphIfShown = (): void => {
    if (!gate.shown) { graphDirty = true; return; }
    redrawGraph();
  };
  gate.whenShown(() => {
    if (!graphDirty) return;
    graphDirty = false;
    redrawGraph();
  });

  patterns.onMotionBankChange((bank) => {
    highlighter.clear();
    paintAll(bank);
    // Deliberately no fold re-derive here. Every emitter that changes what the
    // lanes hold — the edit-bank switch, a bank copy, a song restore — follows
    // this with `emitAllMotionTracks`, which re-derives each lane above; the one
    // that does not (`setMotionAssign`) touches only the XY axis override and so
    // can never change a lane's answer.
  });
  patterns.onMotionChange((idx, step) => {
    pads[idx]?.setStep(step);
    redrawGraphIfShown();
  });
  xy.onChange(() => {
    refreshAxes();
    redrawGraphIfShown(); // a base reassignment can change which neighbours carry
  });
  // STEP/SLIDE changes the line's shape (staircase vs ramp) — re-project live.
  bus.subscribe('motion.slide', redrawGraphIfShown);
  // Chain edits (and each bar's advance) move which banks border this one.
  engine.arrangement.onChange(redrawGraphIfShown);
  // LEN / RATE / the meter change how many cells the curve is drawn over
  // (REQ-the-motion-graph-follows-the-lane), so all three lanes re-project — the column count `bindLaneGrid`
  // sets above is only half of following the meter. Fires once on bind, which
  // is harmless: the initial draws below are idempotent.
  onLaneGridChange(bus, 'motion', () => {
    redrawGraphIfShown();
    repaintTracksIfShown();
  });

  redrawGraph();
  refreshAxes();
  return { el: root, gate };
}
