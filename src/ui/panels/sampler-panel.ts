import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { PatternUndo } from '../../state/pattern-undo';
import type { UiBridge } from '../ui-bridge';
import { StepButton } from '../components/step-button';
import {
  wrapGridWithRestOverlay, wirePlayhead, playheadRulerFor, GridCursor, VisibilityGate, type MachinePanel,
} from './step-panel-scaffold';
import { buildSamplerHeader } from './sampler-header';
import { SLOT_CTRLS_WIDTH, createSlotControls, type SlotControls } from './sampler-slot-controls';
import { createSlotFiles, slotName } from './sampler-slot-files';
import { createSlotStrip } from './sampler-slot-strip';
import { attachGridGestures } from '../components/grid-gestures';
import { attachFileDropTarget } from '../file-drop';
import { StepSettingsEditor, paintSamplerCell } from '../components/step-settings';
import { attachWheelSteps } from '../wheel-steps';
import { STEP_PITCH_MAX } from '../../state/limits';
import { SAMPLER_SLOT_COUNT, sliceCountAt } from '../../state/patterns';
import { ALL_CELLS, bindLaneGrid, laneGrid } from '../lane-grid';
import panelStyles from '../styles/panel.module.css';
import drumStyles from '../styles/drum.module.css';
import samplerStyles from '../styles/sampler.module.css';
import editStyles from '../styles/step-settings.module.css';

/**
 * The Sampler tab: a header, one row of steps per slot, the selected slot's sound and
 * the selected step's settings. This file is the grid and what ties the parts together.
 */
export function buildSamplerPanel(
  bus: ParamBus,
  engine: StudioApi,
  undo: PatternUndo,
  bridge: UiBridge,
): MachinePanel {
  const root = document.createElement('div');
  root.className = panelStyles.patternPanel!;

  const { el: header, bankBar } = buildSamplerHeader(bus, engine, undo, bridge, () => cursor.selRow);
  root.appendChild(header);

  // Declared here rather than beside wirePlayhead below, because the ruler is
  // built before the grid and needs the same gate.
  const gate = new VisibilityGate();

  // ---- Transport-position ruler (transport-position.md REQ-a-position-ruler-above-every-grid) ----
  // Outside the rest-overlay wrapper on purpose: a rest bar dims the *pattern*,
  // but where the transport is stays readable.
  const ruler = playheadRulerFor(engine, bus, 'sampler', gate);
  const rulerRow = document.createElement('div');
  rulerRow.className = drumStyles.row!;
  const rulerCtrls = document.createElement('div');
  rulerCtrls.className = drumStyles.rowCtrls!;
  rulerCtrls.style.width = SLOT_CTRLS_WIDTH;
  rulerCtrls.appendChild(ruler.barEl);
  rulerRow.appendChild(rulerCtrls);
  ruler.cellsEl.classList.add(drumStyles.cells!);
  rulerRow.appendChild(ruler.cellsEl);
  root.appendChild(rulerRow);

  // ---- Slot rows ----
  const grid = document.createElement('div');
  grid.className = drumStyles.grid!;
  const { el: gridWrap, restOverlay } = wrapGridWithRestOverlay(engine, 'sampler', bankBar, grid);
  root.appendChild(gridWrap);

  const stepBtns: StepButton[][] = [];
  const cellRows: HTMLElement[] = [];
  const controls: SlotControls[] = [];
  const files = createSlotFiles(engine, (slot) => controls[slot]?.refresh());
  const strip = createSlotStrip(bus, engine);

  // Selection cursor for the per-step edit row (one cell across the grid).
  const cursor = new GridCursor(stepBtns, () => {
    renderSelected();
    strip.show(cursor.selRow);
    editor.refresh();
  });
  const setSelected = (sl: number, st: number): void => cursor.set(sl, st);
  /** The slot's SLICES as a count (1 = off), for the labels and the Slice readout. */
  const sliceCount = (slot: number): number => sliceCountAt(bus.get(`sampler.t${slot}.slices`));
  /** Step a cell's pitch lock, clamped to the editor's own range. */
  const bumpPitch = (slot: number, step: number, by: number): void => {
    const cur = engine.patterns.sampler[slot]?.[step]?.pitch ?? 0;
    const next = Math.max(-STEP_PITCH_MAX, Math.min(STEP_PITCH_MAX, cur + by));
    if (next !== cur) engine.patterns.setSamplerCell(slot, step, { pitch: next });
  };

  for (let t = 0; t < SAMPLER_SLOT_COUNT; t++) {
    const slot = t;
    const row = document.createElement('div');
    row.className = drumStyles.row!;

    const slotControls = createSlotControls(bus, engine, bridge, slot, files);
    controls.push(slotControls);
    row.appendChild(slotControls.el);
    // The whole lane takes a dropped sound — controls and cells
    // (sampler-slot-drop.md REQ-a-slot-row-takes-a-dropped-sound).
    attachFileDropTarget(row, {
      kind: 'audio',
      activeClass: samplerStyles.dropping!,
      onFile: (f) => void files.drop(slot, f),
    });

    const cells = document.createElement('div');
    cells.className = drumStyles.cells!;
    cellRows.push(cells);
    const trackBtns: StepButton[] = [];
    // Every cell is built; `bindLaneGrid` below decides which are live and where
    // the beat accents fall, so the meter owns both (meter.md REQ-accents-and-ruler-derive-from-the-meter/REQ-cells-beyond-the-length-are-hidden).
    for (let s = 0; s < ALL_CELLS; s++) {
      const cell = engine.patterns.sampler[slot]![s]!;
      const sb = new StepButton('');
      sb.el.dataset.testid = `sampler-step-${slot}-${s}`;
      sb.el.classList.add(StepButton.drumCellClass);
      paintSamplerCell(sb, cell, sliceCount(slot));
      // The seq grid's wheel, retuning the step's pitch lock instead of a note
      // (sampler-step-locks.md REQ-the-wheel-steps-a-cells-pitch). By distance and
      // only once aimed at (wheel-steps.md), like every wheel on a step.
      attachWheelSteps(sb.el, (dir, e) => {
        setSelected(slot, s);
        bumpPitch(slot, s, dir * (e.shiftKey ? 12 : 1));
      });
      cells.appendChild(sb.el);
      trackBtns.push(sb);
    }
    stepBtns.push(trackBtns);
    row.appendChild(cells);
    grid.appendChild(row);
  }

  // Column count, live cells and beat accents, all from the meter. Bound after
  // the rows exist, because it paints immediately. Not unsubscribed: the panel
  // is built once and lives as long as the page does.
  bindLaneGrid(bus, 'sampler', () => cellRows, () => stepBtns);
  const refreshFits = (): void => { for (const c of controls) c.refreshFit(); };
  bus.onTempo(refreshFits);
  for (const id of ['transport.beats', 'transport.beatUnit']) bus.subscribe(id, refreshFits);

  // The shared gesture model (step-grid-editing.md): tap toggles, drag paints,
  // long-press / right-click selects only. Attached after the rows are built so
  // every cell exists, and before the first repaint.
  attachGridGestures({
    cells: stepBtns.map((row) => row.map((sb) => sb.el)),
    isOn: (sl, s) => engine.patterns.sampler[sl]?.[s]?.on ?? false,
    onToggle: (sl, s, on) => engine.patterns.setSamplerCell(sl, s, { on }),
    onSelect: setSelected,
    heldClass: StepButton.heldClass,
  });
  // Keyboard reach (step-grid-editing.md REQ-a-trigger-grid-is-reachable-by-keyboard).
  cursor.enableKeyboard({
    isOn: (sl, s) => engine.patterns.sampler[sl]?.[s]?.on ?? false,
    onToggle: (sl, s, on) => engine.patterns.setSamplerCell(sl, s, { on }),
    cols: () => laneGrid(bus, 'sampler').cells,
    rowLabel: (sl) => slotName(engine, sl),
  });

  root.appendChild(strip.el);

  // ---- Per-step edit row (shared component; below the grid) ----
  const editor = new StepSettingsEditor({
    testidPrefix: 'sampler',
    get: () => engine.patterns.sampler[cursor.selRow]?.[cursor.selCol],
    set: (p) => engine.patterns.setSamplerCell(cursor.selRow, cursor.selCol, p),
    // The step's locks (sampler-step-locks.md REQ-the-edit-row-carries-pitch-and-slice).
    sampler: {
      get: () => engine.patterns.sampler[cursor.selRow]?.[cursor.selCol],
      set: (p) => engine.patterns.setSamplerCell(cursor.selRow, cursor.selCol, p),
      sliceCount: () => sliceCount(cursor.selRow),
    },
  });
  const selectedLabel = document.createElement('div');
  selectedLabel.className = editStyles.selectedLabel!;
  const renderSelected = () => {
    const name = slotName(engine, cursor.selRow);
    selectedLabel.textContent = `${name} · step ${cursor.selCol + 1}`;
  };
  editor.el.insertBefore(selectedLabel, editor.el.firstChild);
  root.appendChild(editor.el);
  setSelected(0, 0);

  const highlighter = wirePlayhead(engine, 'sampler', stepBtns, restOverlay, gate);

  // Full bank repaint (bank switch / song restore)
  engine.patterns.onSamplerBankChange((bank) => {
    highlighter.clear();
    for (let s = 0; s < SAMPLER_SLOT_COUNT; s++) {
      for (let i = 0; i < ALL_CELLS; i++) {
        const sb = stepBtns[s]?.[i];
        if (sb) paintSamplerCell(sb, bank[s]![i]!, sliceCount(s));
      }
    }
    editor.refresh();
  });

  // Live step edit updates
  engine.patterns.onSamplerChange((slot, step, cell) => {
    const sb = stepBtns[slot]?.[step];
    if (sb) paintSamplerCell(sb, cell, sliceCount(slot));
    if (slot === cursor.selRow && step === cursor.selCol) editor.refresh();
  });

  // A slot's SLICES changes which part every locked step plays, so its row's
  // labels and the edit row's readout follow it (sampler-step-locks.md
  // REQ-a-locked-cell-says-what-it-plays). Subscribed once, for the page's life.
  for (let slot = 0; slot < SAMPLER_SLOT_COUNT; slot++) {
    bus.subscribe(`sampler.t${slot}.slices`, () => {
      const row = engine.patterns.sampler[slot];
      stepBtns[slot]?.forEach((sb, i) => {
        const cell = row?.[i];
        if (cell) paintSamplerCell(sb, cell, sliceCount(slot));
      });
      if (slot === cursor.selRow) editor.refresh();
    });
  }

  // Filename / load-state changes
  engine.patterns.onSampleMetaChange((slot) => {
    controls[slot]?.refresh();
    if (slot === cursor.selRow) {
      renderSelected();
      strip.refreshName();
    }
  });

  return {
    el: root,
    gate,
    clearSelectedStep: () => engine.patterns.setSamplerCell(cursor.selRow, cursor.selCol, { on: false }),
  };
}
