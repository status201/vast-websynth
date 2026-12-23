import type { ParamBus } from '../../state/params';
import { motionTargetAllowed, motionTrackLane } from '../../state/motion-lanes';
import { MOTION_TRACK_LABELS, MOTION_TRACK_STEP_DEFAULTS, motionTrackIsEmpty } from '../../state/patterns';
import type { BankBar } from '../components/bank-bar';
import { Dropdown } from '../components/dropdown';
import { createLaneFold } from '../components/lane-fold';
import { motionGraphPoints1D, motionLevels1D } from '../components/motion-graph';
import { MotionStepPad } from '../components/motion-step-pad';
import { Segmented } from '../components/segmented';
import { ALL_CELLS, laneGrid } from '../lane-grid';
import type { StudioApi } from '../studio-api';
import styles from '../styles/motion.module.css';
import { dimWhileMuted, laneMuteSwitch, laneTargets } from './motion-lane';
import { createLaneGraph, drawLaneGraph } from './motion-lane-graph';
import { trackNeighbours } from './motion-neighbours';
import { EMPTY_READOUT, stepLabel, type MotionReadouts } from './motion-readout';
import { wrapGridWithRestOverlay, type VisibilityGate } from './step-panel-scaffold';

const NONE = '— none —';
/** `websynth.ui.collapsed.motiontrack.<i>` (lane-fold.md "Persistence"). */
const foldKey = (t: number): string => `websynth.ui.collapsed.motiontrack.${t}`;

interface TrackRowDeps {
  bus: ParamBus;
  engine: StudioApi;
  /** The panel's: its Follow decides whether a rest dims the lane. */
  bankBar: BankBar;
  gate: VisibilityGate;
  readouts: MotionReadouts;
}

export interface TrackRow {
  el: HTMLElement;
  repaint: () => void;
  pads: MotionStepPad[];
  cells: HTMLElement;
  reveal: () => void;
}

/**
 * One extra single-param lane, A to D (REQ-extra-single-param-tracks-per-bank/REQ-single-param-lanes-below-the-xy-lane).
 * One row per track: a param picker plus 16 level cells sharing the XY pads'
 * gesture family (drag = set, double-tap = clear) via MotionStepPad's level
 * mode, and the same mode-aware polyline so slide interpolation and the
 * bar-line carry stay visible while authoring.
 */
export function buildMotionTrackRow(
  { bus, engine, bankBar, gate, readouts }: TrackRowDeps, track: number,
): TrackRow {
  const { patterns } = engine;
  const row = document.createElement('div');
  // The first track carries the one divider — A and B are the same kind of
  // lane, so only the XY lane above is fenced off (REQ-each-motion-step-is-a-mini-xy-pad).
  row.className = styles.trackRow! + (track === 0 ? ` ${styles.laneDivider!}` : '');
  // The shared A/B help badge anchors here, on the first track's row
  // (info-badges.md REQ-the-motion-tab-carries-two-lane-badges).
  if (track === 0) row.dataset.help = 'motion.tracks';

  const ctrls = document.createElement('div');
  ctrls.className = styles.trackHeader!;

  const picker = new Dropdown([NONE, ...laneTargets(bus, motionTrackLane(track))], NONE);
  picker.el.dataset.testid = `motion-trk-${track}-param`;
  picker.onChange((id) => {
    patterns.setMotionTrackParam(track, id === NONE ? null : id);
    // Assigning a lane you cannot see would be a write with no feedback, so
    // picking a param opens it. Clearing back to NONE deliberately does NOT
    // re-fold: the fold is a gesture with a remembered answer, not a
    // projection of the lane's content (REQ-an-empty-motion-lane-starts-folded).
    if (id !== NONE) fold.expand();
  });
  ctrls.appendChild(picker.el);
  // This lane's own interpolation mode (REQ-set-steps-are-anchors/REQ-single-param-lanes-below-the-xy-lane). Segmented mints
  // `seg-motion.t<i>.slide` itself, so there is no testid to hand-maintain.
  ctrls.appendChild(new Segmented(bus, `motion.t${track}.slide`, ['STEP', 'SLIDE']).el);
  // In the header, so a folded lane can still be muted (REQ-a-motion-lane-header-carries-its-mute).
  ctrls.appendChild(laneMuteSwitch(bus, motionTrackLane(track)));
  const readout = readouts.make(`motion-readout-trk-${track}`);
  ctrls.appendChild(readout);
  row.appendChild(ctrls);

  // Normalized first — that is the number you match against the other lane —
  // then what the parameter actually reads (REQ-a-motion-steps-value-is-readable-without-hovering).
  const readoutText = (s: number, v: number): string => {
    const pt = readouts.paramText(patterns.motionTrack(track)?.param, v);
    return `${stepLabel(s)} · ${v.toFixed(2)}${pt ? ` · ${pt}` : ''}`;
  };

  const cells = document.createElement('div');
  // Wider-gap grid than the XY lane's (styles.trackCells vs drumStyles.cells),
  // so the tracks read as a distinct lane (REQ-each-motion-step-is-a-mini-xy-pad/REQ-single-param-lanes-below-the-xy-lane).
  cells.className = styles.trackCells!;
  const pads: MotionStepPad[] = [];
  /** What each cell shows: its anchor, or the curve there (null: nothing plays).
   *  Refilled by `paintBody`, read by hover (REQ-an-unset-level-cell-shows-the-curve). */
  let shown: ReadonlyArray<number | null> = [];
  for (let sIdx = 0; sIdx < ALL_CELLS; sIdx++) {
    const step = sIdx;
    const pad = new MotionStepPad({
      mode: 'level',
      onSet: (_x, y) => patterns.setMotionTrackStep(track, step, { on: true, v: y }),
      // Clearing returns the cell to the default step (level included), so a
      // cleared cell reads like an untouched one instead of keeping its old
      // parked height (motion-panel.md REQ-single-param-lanes-below-the-xy-lane).
      onClear: () => patterns.setMotionTrackStep(track, step, { ...MOTION_TRACK_STEP_DEFAULTS }),
      // Only y is meaningful on a level cell, so only y reaches the readout.
      onGesture: (g) =>
        readouts.applyGesture(readout, pads[step]!.el, g, (_x, y) => readoutText(step, y)),
    });
    pad.el.dataset.testid = `motion-trk-${track}-step-${sIdx}`;
    readouts.wireHover(pad.el, readout, () => {
      const v = shown[step];
      return v == null ? `${stepLabel(step)} · ${EMPTY_READOUT}` : readoutText(step, v);
    });
    cells.appendChild(pad.el);
    pads.push(pad);
  }

  const graph = createLaneGraph(`motion-trk-${track}-graph`);

  const grid = document.createElement('div');
  grid.className = styles.trackGrid!;
  grid.appendChild(cells);
  grid.appendChild(graph);
  // Dim this track lane while the motion lane rests, like the XY lane above
  // (arrangement-rest.md REQ-a-resting-machine-tab-shows-it). The overlay self-wires to arrangement.onChange
  // + bankBar.onFollowChange, so it needs no extra refresh plumbing; the header
  // (ctrls) stays outside the dim so the param picker remains usable.
  const { el: gridWrap } = wrapGridWithRestOverlay(engine, 'motion', bankBar, grid);
  // This is what a fold hides — the cells and the graph, never the header
  // above them (lane-fold.md REQ-a-lane-fold-hides-the-body-not-the-header).
  gridWrap.classList.add(styles.trackBody!);
  row.appendChild(gridWrap);
  dimWhileMuted(bus, motionTrackLane(track), gridWrap);

  /**
   * What the lane IS — the half of the repaint that survives a fold
   * (lane-fold.md REQ-a-lane-fold-hides-the-body-not-the-header). Every control
   * here stays on screen while the body is away, so every one of them has to
   * keep tracking the store.
   */
  const paintHeader = (): void => {
    const t = patterns.motionTrack(track);
    if (!t) return;
    const assigned = !!t.param;
    picker.setValue(t.param ?? NONE);
    // A loaded song can name a target this lane may not drive; the machine
    // refuses it, so the picker says so rather than reading as a live lane
    // (REQ-a-motion-lane-header-carries-its-mute).
    const refused = assigned && !motionTargetAllowed(motionTrackLane(track), t.param!);
    picker.setDimmed(refused);
    picker.el.title = refused ? `${t.param} cannot be driven by this lane — pick another parameter` : '';
    // Only the CELLS go inert — never the row, which holds the param picker.
    // Disabling that is the one thing that would make an unassigned track
    // impossible to assign (ADR-014 law 2: no dead ends).
    row.classList.toggle(styles.trackDim!, !assigned);
    // An unassigned lane has no value to convert, so it reports none. An
    // assigned one keeps whatever the readout was last showing — that
    // stickiness is what makes two lanes comparable (REQ-a-motion-steps-value-is-readable-without-hovering).
    if (!assigned) readout.textContent = EMPTY_READOUT;
  };

  /** What the lane HOLDS — 16 pad levels plus a rebuilt polyline. This is the
   *  expensive half, and the half a fold hides (REQ-a-folded-motion-lane-does-no-repaint). */
  const paintBody = (): void => {
    const t = patterns.motionTrack(track);
    if (!t) return;
    const assigned = !!t.param;
    const mode = bus.get(`motion.t${track}.slide`) >= 0.5 ? 'slide' : 'step';
    const neighbours = trackNeighbours(engine, track, t.param);
    const laneCells = laneGrid(bus, 'motion').cells;
    // An unset cell fills to the curve, from the same samples the line is
    // drawn through (REQ-an-unset-level-cell-shows-the-curve).
    shown = motionLevels1D(t.steps, mode, neighbours, laneCells);
    for (let i = 0; i < ALL_CELLS; i++) {
      pads[i]!.setLevel(t.steps[i]!.on, shown[i] ?? 0, t.param);
      pads[i]!.setInert(!assigned);
    }
    drawLaneGraph(graph, motionGraphPoints1D(t.steps, mode, neighbours, laneCells), laneCells);
  };

  // The per-lane half of the repaint gate (REQ-a-folded-motion-lane-does-no-repaint). A folded lane has
  // even less to show than an off-screen one, and four lanes double exactly
  // the per-bar work REQ-the-ab-lane-repaint-is-gated-on-visibility was written to bound. Nested inside
  // the panel's gate, not replacing it: the panel asks "is the tab showing",
  // the lane asks "am I open", and a repaint needs both.
  let dirty = false;
  const repaint = (): void => {
    // The header is painted either way. A folded lane still shows it, so a
    // picker reading "— none —" over a lane that is driving a param is worse
    // than a hidden one: the next pick from it would silently overwrite the
    // assignment a song just made (lane-fold.md REQ-a-lane-fold-hides-the-body-not-the-header).
    paintHeader();
    if (fold.folded) { dirty = true; return; }
    dirty = false;
    paintBody();
  };

  // Built last so `paintBody`/`dirty` are already in scope, then moved to the
  // head of the header row where the lane's label belongs.
  const fold = createLaneFold({
    label: MOTION_TRACK_LABELS[track] ?? String(track + 1),
    storeKey: foldKey(track),
    row,
    foldedClass: styles.folded!,
    foldClass: styles.trackFold!,
    testId: `motion-trk-${track}-fold`,
    title: (folded) => (folded ? 'Show this lane' : 'Hide this lane'),
    // A lane is "empty" — and so folds by default — with no param AND no anchors. The predicate itself
    // is the store's (`motionTrackIsEmpty`), not a third copy of it: the exporter's "is this worth
    // writing" test, `motionTrackDepth`'s "how deep is this bank" test and this one are the same
    // question, and a lane that folded on a different answer than the one that serializes it would be
    // a drift nobody would think to look for.
    defaultFolded: () => motionTrackIsEmpty(patterns.motionTrack(track)),
    onChange: (folded) => {
      // Catch up on the way open — but only if anyone can see it. An unfold
      // can come from `reveal()` during a song load on another tab, and
      // painting there would step straight over the panel's own gate; that
      // case is already covered, because whatever changed set `tracksDirty`.
      if (folded || !dirty || !gate.shown) return;
      repaint();
    },
  });
  ctrls.prepend(fold.el);

  return { el: row, repaint, pads, cells, reveal: () => fold.reveal() };
}
