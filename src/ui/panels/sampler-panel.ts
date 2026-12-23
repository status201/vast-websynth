import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { PatternUndo } from '../../state/pattern-undo';
import type { UiBridge } from '../ui-bridge';
import { createUndoButtons } from '../components/undo-button';
import { Switch } from '../components/switch';
import { Knob, dimWhileModeSet } from '../components/knob';
import { createButton } from '../components/button';
import { ParamDropdown } from '../components/param-dropdown';
import { fxGroup, fxGroupParts, delayFxGroup, dirtFxGroup } from '../components/fx-group';
import { createFxSlot } from '../components/fx-slot-picker';
import { CHORUS_MODE_OVERRIDES } from '../../state/chorus';
import { StepButton } from '../components/step-button';
import {
  bankBarFor, wrapGridWithRestOverlay, wirePlayhead, playheadRulerFor, laneControlsFor, laneMeterControlsFor, GridCursor, clearMenuFor,
  samplerSlotClearRow, ejectSamplerFile, samplerSlotFilled, snapshotSamplerSlot, writeSamplerSlot,
  VisibilityGate, type MachinePanel,
} from './step-panel-scaffold';
import { attachGridGestures } from '../components/grid-gestures';
import type { RecordSoundOptions } from '../components/record-sound-modal';
import { alertDialog } from '../components/dialog';
import { buildFailureReportFor } from '../failure-report';
import { oversizedFileMessage } from '../../state/import-cap';
import { attachFileDropTarget } from '../file-drop';
import { loadSurface } from '../components/lazy-load-toast';
import { StepSettingsEditor, paintSamplerCell } from '../components/step-settings';
import { attachWheelSteps } from '../wheel-steps';
import { audioBufferToCaptured } from '../../dsp/captured-audio';
import { capturedToAudioBuffer } from '../../audio/recorder/audio-buffer';
import { showToast } from '../components/toast';
import { NOT_DOWNLOADED_YET, PLAY_OFFLINE_HINT } from '../offline-wording';
import { MIN_STRETCH_RATIO, MAX_STRETCH_RATIO, STEP_PITCH_MAX } from '../../state/limits';
import { SAMPLER_SLOT_COUNT, SLICE_LABELS, sliceCountAt, slotTag } from '../../state/patterns';
import { ALL_CELLS, bindLaneGrid, laneGrid } from '../lane-grid';
import panelStyles from '../styles/panel.module.css';
import drumStyles from '../styles/drum.module.css';
import samplerStyles from '../styles/sampler.module.css';
import editStyles from '../styles/step-settings.module.css';
import { UI_ICONS, iconLabel } from '../components/ui-icons';
import { onPress } from '../press';

/**
 * The sample studio (recorder, editor, metronome) is a large modal that a player reaching for the sampler
 * may never open, so it loads on the click that opens it
 * (runtime-performance.md REQ-boot-cost-matches-the-request). Both call sites go through here.
 */
async function openRecordSoundModal(
  engine: StudioApi,
  bridge: UiBridge,
  opts: Omit<RecordSoundOptions, 'toggleTransport'> = {},
): Promise<void> {
  // A missing chunk is reported with a retry rather than swallowed
  // (lazy-load-failure.md). The retry carries `opts`, so the "render into
  // this slot" door reopens on the same slot the click named.
  const m = await loadSurface(
    'the sound recorder',
    () => import('../components/record-sound-modal'),
    () => void openRecordSoundModal(engine, bridge, opts),
  );
  // The studio's Play is the header's own (transport-window.md
  // REQ-play-pause-is-not-a-second-truth) — injected here, once, for both doors.
  m?.openRecordSoundModal(engine, { ...opts, toggleTransport: () => bridge.toggleTransport() });
}

/**
 * Width of a slot row's control cluster — Load (or Del), name, ✎, FIT, mute.
 *
 * Wider than the drum panel's 130px because a sampler row carries a filename, and
 * wider again since the FIT button joined it (time-stretch.md REQ-the-slot-fit-button-is-a-quick-fit): at 210px
 * the name collapsed to about four characters, which is not a label.
 *
 * **The ruler row uses this too.** It used to take the drum panel's bare 130px
 * while the slot rows overrode to 210px, so the playhead ticks sat 80px left of
 * the steps they mark — the one thing `playheadRulerFor` asks the panel to get
 * right ("reusing each panel's real grid class is what keeps the ticks aligned
 * with the steps beneath them", transport-position.md REQ-a-position-ruler-above-every-grid). One constant, both
 * rows, so they cannot drift apart again.
 */
const SLOT_CTRLS_WIDTH = '240px';

export function buildSamplerPanel(
  bus: ParamBus,
  engine: StudioApi,
  undo: PatternUndo,
  bridge: UiBridge,
): MachinePanel {
  const root = document.createElement('div');
  root.className = panelStyles.patternPanel!;

  // ---- Header ----
  const header = document.createElement('div');
  header.className = panelStyles.patternPanelHeader!;
  header.appendChild(new Switch(bus, 'sampler.on', 'sampler').el);
  // Chain / Mute / Solo, right after the machine switch — the same three
  // controls the Song tab's lane card carries (machine-status.md REQ-lane-controls-live-on-both-surfaces).
  header.appendChild(laneControlsFor(bus, engine, 'sampler', bridge).el);
  header.appendChild(laneMeterControlsFor(bus, 'sampler').el);
  // LEVEL into the sampler chain, MASTER after it (channel-strip.md REQ-the-strip-is-on-the-lane-surfaces).
  header.appendChild(new Knob({ bus, paramId: 'sampler.level', label: 'LEVEL' }).el);
  header.appendChild(new Knob({ bus, paramId: 'sampler.master', label: 'MASTER' }).el);
  const bankBar = bankBarFor(engine, 'sampler');
  header.appendChild(bankBar.el);
  header.append(...createUndoButtons(undo, 'sampler'));
  // The row item is labelled with the slot's filename, so it removes the file
  // too — steps, name and buffer (sampler.md REQ-clear-ejects-the-slot). `Clear bank` stays
  // step-only: names are shared by every bank.
  header.appendChild(clearMenuFor(engine, 'sampler', undo,
    () => [samplerSlotClearRow(engine, undo, cursor.selRow)],
    () => laneGrid(bus, 'sampler').cells));

  // The FX cluster's last child, pushed right: it ends the header's last line
  // without reserving a column beside the rows above it, and becomes the last
  // full-width row on a phone (responsive-machine-header.md REQ-the-record-button-ends-the-header).
  const recBtn = document.createElement('button');
  recBtn.type = 'button';
  recBtn.className = `${samplerStyles.rec!}`;
  recBtn.dataset.testid = 'sampler-record';
  recBtn.innerHTML = iconLabel('mic', 'Record a sound');
  recBtn.title = 'Record a sound from your microphone, then edit it and load it into a slot';
  recBtn.addEventListener('click', () => void openRecordSoundModal(engine, bridge));

  // One cluster so the header breaks between machine controls and FX rather
  // than mid-cluster (responsive-machine-header.md).
  const fx = document.createElement('div');
  fx.className = `${panelStyles.fxCluster!} ${samplerStyles.fxCluster!}`;
  fx.appendChild(dirtFxGroup(bus, 'fx.sampler.dist'));
  // PHASER, FLANGER and CHORUS share one group's place, chosen from a caret by
  // the title, in chain order (fx-slot-picker.md REQ-the-slot-lists-its-effects-in-chain-order).
  const phaserHost = document.createElement('span');
  // The Phaser's face, which the Flanger shares (flanger.md REQ-the-flanger-shares-the-phaser-slot).
  const sweepKnobs = (prefix: string) =>
    ([['rate', 'RATE'], ['depth', 'DEPTH'], ['feedback', 'FB'], ['mix', 'MIX']] as const)
      .map(([k, label]) => ({ id: `${prefix}.${k}`, label }));
  const phaser = fxGroupParts(bus, 'PHASER', 'fx.sampler.phaser', sweepKnobs('fx.sampler.phaser'), {
    afterTitle: phaserHost,
  });
  const flangerHost = document.createElement('span');
  const flanger = fxGroupParts(bus, 'FLANGER', 'fx.sampler.flanger', sweepKnobs('fx.sampler.flanger'), {
    afterTitle: flangerHost,
  });
  const chorusHost = document.createElement('span');
  const chorus = fxGroupParts(bus, 'CHORUS', 'fx.sampler.chorus', [
    { id: 'fx.sampler.chorus.rate', label: 'RATE' },
    { id: 'fx.sampler.chorus.depth', label: 'DEPTH' },
    { id: 'fx.sampler.chorus.mode', label: 'MODE' },
    { id: 'fx.sampler.chorus.mix', label: 'MIX' },
  ], { afterTitle: chorusHost });
  dimWhileModeSet(bus, 'fx.sampler.chorus', CHORUS_MODE_OVERRIDES, chorus.knobs);
  fx.append(phaser.el, flanger.el, chorus.el);
  createFxSlot(bus, [
    { prefix: 'fx.sampler.phaser', title: 'Phaser', el: phaser.el, caretHost: phaserHost, titleEl: phaser.label },
    { prefix: 'fx.sampler.flanger', title: 'Flanger', el: flanger.el, caretHost: flangerHost, titleEl: flanger.label },
    { prefix: 'fx.sampler.chorus', title: 'Chorus', el: chorus.el, caretHost: chorusHost, titleEl: chorus.label },
  ]);
  fx.appendChild(delayFxGroup(bus, 'fx.sampler.delay'));
  fx.appendChild(fxGroup(bus, 'REVERB', 'fx.sampler.reverb', [
    { id: 'fx.sampler.reverb.size', label: 'SIZE' },
    { id: 'fx.sampler.reverb.damp', label: 'DAMP' },
    { id: 'fx.sampler.reverb.mix', label: 'MIX' },
  ]));
  // Last, mirroring the sampler chain order (sidechain-ducking.md REQ-the-ducker-is-last-in-the-chain).
  fx.appendChild(fxGroup(bus, 'DUCK', 'fx.sampler.duck', [
    // The synth DUCK's order (sidechain-ducking.md REQ-ducking-adds-no-new-gesture).
    { id: 'fx.sampler.duck.amount', label: 'AMT' },
    { id: 'fx.sampler.duck.src', label: 'SRC' },
    { id: 'fx.sampler.duck.vel', label: 'VEL' },
    { id: 'fx.sampler.duck.release', label: 'REL' },
    { id: 'fx.sampler.duck.attack', label: 'ATK' },
  ]));
  fx.appendChild(recBtn);
  header.appendChild(fx);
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
  const labels: HTMLButtonElement[] = [];
  const loadBtns: HTMLButtonElement[] = [];
  const delBtns: HTMLButtonElement[] = [];
  const editBtns: HTMLButtonElement[] = [];
  const fitBtns: HTMLButtonElement[] = [];

  /**
   * The nearest musical length for a clip, among quarter-bar to four bars
   * (time-stretch.md REQ-the-slot-fit-button-is-a-quick-fit), or `null` when none is reachable inside the stretch
   * limits.
   *
   * Nearest, deliberately, rather than "one bar": a 3.9-bar loop forced into one
   * bar is a 0.26x smear, and the one-click action has no dialog in which to warn
   * about that. Picking the closest length instead keeps the ratio near 1 wherever
   * the clip was already roughly musical, which is the case this button exists for.
   */
  const fitPlan = (buf: AudioBuffer | null): { frames: number; label: string; ratio: number } | null => {
    if (!buf || buf.length === 0) return null;
    const sixteenth = engine.clock.sixteenthDuration();
    const bar = Math.max(1, engine.barTicks);
    if (!Number.isFinite(sixteenth) || sixteenth <= 0) return null;

    const options: { bars: number; label: string }[] = [
      { bars: 0.25, label: '¼ bar' },
      { bars: 0.5, label: '½ bar' },
      { bars: 1, label: '1 bar' },
      { bars: 2, label: '2 bars' },
      { bars: 4, label: '4 bars' },
    ];
    let best: { frames: number; label: string; ratio: number } | null = null;
    for (const o of options) {
      const frames = Math.round(o.bars * bar * sixteenth * buf.sampleRate);
      if (frames <= 0) continue;
      const ratio = frames / buf.length;
      if (ratio < MIN_STRETCH_RATIO || ratio > MAX_STRETCH_RATIO) continue;
      if (!best || Math.abs(Math.log(ratio)) < Math.abs(Math.log(best.ratio))) {
        best = { frames, label: o.label, ratio };
      }
    }
    return best;
  };

  /**
   * Retime a slot to its nearest musical length, and offer the previous audio back
   * (time-stretch.md REQ-the-quick-fit-is-reversible). No confirm: a confirm would defeat a one-click
   * action, and the toast makes it reversible instead. The clip keeps its name —
   * same sound, new timing — which also avoids sampler.md REQ-a-slots-audio-matches-its-label evicting the audio
   * this just wrote.
   *
   * The DSP is loaded on the click that needs it, like the editor modal above
   * (runtime-performance.md REQ-boot-cost-matches-the-request): most players never press this.
   */
  const quickFit = async (slot: number): Promise<void> => {
    const prev = engine.sampler.buffers[slot] ?? null;
    const plan = fitPlan(prev);
    if (!prev || !plan) return;

    let m: typeof import('../../dsp/time-stretch');
    try {
      m = await import('../../dsp/time-stretch');
    } catch {
      // Deliberately NOT `showLazyLoadFailure`: this import sits inside an
      // *operation*, not behind a surface that opens, and
      // lazy-load-failure.md REQ-lazy-scope-is-surfaces-not-operations keeps those with their own feature and their
      // own sentence — "Couldn't open the time-stretcher" describes nothing the
      // user asked for. Same shape as the `lamejs` and `jsqr` deferrals.
      showToast({
        message: navigator.onLine
          ? "Couldn't fit the clip — the download failed."
          : `Couldn't fit the clip — ${NOT_DOWNLOADED_YET}. ${PLAY_OFFLINE_HINT}`,
        actionLabel: 'Retry',
        testId: 'fit-load-failed-toast',
        onAction: () => void quickFit(slot),
      });
      return;
    }
    // The slot may have been reloaded or cleared while the chunk was in flight.
    if (engine.sampler.buffers[slot] !== prev) return;

    const out = m.fitToFrames(audioBufferToCaptured(prev), plan.frames, 'rhythmic');
    const fitted = capturedToAudioBuffer(engine.ctx, out);
    engine.sampler.setBuffer(slot, fitted);
    refreshLabel(slot);
    showToast({
      message: `Fitted to ${plan.label} · ${plan.ratio.toFixed(2)}x`,
      actionLabel: 'Undo',
      testId: 'fit-toast',
      onAction: () => {
        // Only the fit this toast offers (time-stretch.md REQ-the-quick-fit-is-reversible): a file loaded,
        // recorded or cleared here since would otherwise be overwritten by the
        // old clip, under the new file's name.
        if (engine.sampler.buffers[slot] !== fitted) return;
        engine.sampler.setBuffer(slot, prev);
        refreshLabel(slot);
      },
    });
  };

  // Selection cursor for the per-step edit row (one cell across the grid).
  const cursor = new GridCursor(stepBtns, () => {
    renderSelected();
    renderSlotStrip();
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

  const refreshLabel = (slot: number): void => {
    const lbl = labels[slot];
    if (!lbl) return;
    const name = engine.patterns.sampleNames[slot] ?? null;
    const loaded = engine.sampler.buffers[slot] != null;
    lbl.textContent = name ?? `${slotTag(slot)} …`;
    lbl.classList.toggle('needs-reload', name != null && !loaded);
    lbl.title = name
      ? (loaded ? 'Click to audition' : 'Reload this audio file (not saved in songs)')
      : 'Load a WAV/MP3 file, or drop one on this row';
    // Load while empty, Del once the slot holds anything — a missing file's name
    // included (sampler.md REQ-a-filled-slot-offers-del-not-load).
    const filled = name != null || loaded;
    const loadBtn = loadBtns[slot];
    if (loadBtn) loadBtn.style.display = filled ? 'none' : '';
    const delBtn = delBtns[slot];
    if (delBtn) {
      delBtn.style.display = filled ? '' : 'none';
      delBtn.title = `Remove ${name ?? 'this sound'} from the slot (its steps stay)`;
    }
    const editBtn = editBtns[slot];
    if (editBtn) editBtn.style.display = loaded ? '' : 'none';

    const fitBtn = fitBtns[slot];
    if (fitBtn) fitBtn.style.display = loaded ? '' : 'none'; // as the edit button
    refreshFit(slot);
  };

  /** FIT states what it will actually do, and the target moves with the tempo, the
   *  meter and the clip (time-stretch.md REQ-the-slot-fit-button-is-a-quick-fit). */
  const refreshFit = (slot: number): void => {
    const fitBtn = fitBtns[slot];
    const buf = engine.sampler.buffers[slot];
    if (!fitBtn || !buf) return; // hidden
    const plan = fitPlan(buf);
    fitBtn.disabled = plan == null;
    const title = plan
      ? `Fit to ${plan.label} — ${plan.ratio.toFixed(2)}x, pitch unchanged`
      : `This clip is more than ${MAX_STRETCH_RATIO}x away from every bar length `
        + 'at this tempo — open the editor to pick a target.';
    if (fitBtn.title !== title) fitBtn.title = title; // a playlist's Sweep moves the tempo every 16th
  };

  /** Per slot, the newest Load's ticket (sampler.md REQ-slots-are-filled-by-load-or-record). */
  const loadTickets: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);

  /**
   * The one Load path (sampler-slot-drop.md REQ-a-dropped-sound-takes-the-load-path): the
   * row's file picker and a file dropped on the row both come through here, so
   * they size, race and refuse alike. Resolves to the written buffer and the
   * slot as it was, or `null` when the file was refused or a newer action won.
   */
  const loadSlotFile = async (
    slot: number, f: File,
  ): Promise<{ buf: AudioBuffer; restore: () => void; replaced: boolean } | null> => {
    // Sized before it is read (untrusted-input.md REQ-a-file-is-sized-before-it-is-read):
    // `arrayBuffer()` would buffer a 2 GB pick whole before decode could refuse it.
    const oversized = oversizedFileMessage(f);
    if (oversized) {
      await alertDialog({
        title: 'Load failed',
        message: oversized,
        copyable: buildFailureReportFor('Load failed', oversized, f.name),
        copyLabel: 'Copy error',
      });
      return null;
    }
    // The last file picked wins, not the last decode to finish
    // (sampler.md REQ-slots-are-filled-by-load-or-record): a second Load before the first decoded
    // used to be overwritten by it if the first happened to finish later.
    const ticket = ++loadTickets[slot]!;
    try {
      const buf = await engine.ctx.decodeAudioData(await f.arrayBuffer());
      if (loadTickets[slot] !== ticket) return null;
      // Snapshotted at the write, not the drop: what a drop's Undo gives back is
      // what this write replaced (sampler-slot-drop.md REQ-a-drop-on-a-filled-slot-can-be-undone).
      const replaced = samplerSlotFilled(engine, slot);
      const restore = snapshotSamplerSlot(engine, slot);
      writeSamplerSlot(engine, slot, buf, f.name);
      return { buf, restore, replaced };
    } catch {
      if (loadTickets[slot] !== ticket) return null; // a newer pick owns the slot and its error
      await alertDialog({
        title: 'Load failed',
        message: 'Unsupported or corrupt audio file.',
        copyable: buildFailureReportFor('Load failed', 'Unsupported or corrupt audio file.', f.name),
        copyLabel: 'Copy error',
      });
      return null;
    }
  };

  /** A sound dropped on a slot's row (sampler-slot-drop.md REQ-a-slot-row-takes-a-dropped-sound). */
  const dropIntoSlot = async (slot: number, f: File): Promise<void> => {
    const done = await loadSlotFile(slot, f);
    if (!done?.replaced) return; // an empty slot's label changing is the feedback, as for Load
    showToast({
      message: `Loaded ${f.name} into ${slotTag(slot)}`,
      actionLabel: 'Undo',
      testId: 'sampler-drop-toast',
      onAction: () => {
        // Only while the slot still holds the dropped sound: a later Load, drop
        // or recording stays (REQ-a-drop-on-a-filled-slot-can-be-undone).
        if (engine.sampler.buffers[slot] !== done.buf) return;
        ++loadTickets[slot]!;
        done.restore();
        refreshLabel(slot);
      },
    });
  };

  for (let t = 0; t < SAMPLER_SLOT_COUNT; t++) {
    const slot = t;
    const row = document.createElement('div');
    row.className = drumStyles.row!;

    const ctrls = document.createElement('div');
    ctrls.className = drumStyles.rowCtrls!;
    ctrls.style.width = SLOT_CTRLS_WIDTH;

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'audio/*,.wav,.mp3';
    fileInput.style.display = 'none';
    fileInput.dataset.testid = `sampler-file-${slot}`;
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (f) void loadSlotFile(slot, f);
    });

    const loadBtn = document.createElement('button');
    loadBtn.className = samplerStyles.load!;
    loadBtn.dataset.testid = `sampler-load-${slot}`;
    loadBtn.textContent = 'Load';
    loadBtn.title = 'Load a WAV/MP3 file into this slot';
    loadBtn.addEventListener('click', () => fileInput.click());
    loadBtns[slot] = loadBtn;
    ctrls.appendChild(loadBtn);

    // Ejects the file, never the steps, so a replacement drops into the pattern
    // (sampler.md REQ-a-filled-slot-offers-del-not-load). Undo, not a confirm:
    // the buffer is still referenced, so taking it back costs nothing.
    const delBtn = document.createElement('button');
    delBtn.className = samplerStyles.load!;
    delBtn.dataset.testid = `sampler-del-${slot}`;
    delBtn.textContent = 'Del';
    delBtn.style.display = 'none';
    delBtn.addEventListener('click', () => {
      const removed = slotName(slot); // read before the eject clears the name
      // The newest action wins: a decode still in flight must not refill the slot.
      ++loadTickets[slot]!;
      const restore = ejectSamplerFile(engine, slot);
      refreshLabel(slot);
      if (!restore) return;
      showToast({
        message: `Removed ${removed}`,
        actionLabel: 'Undo',
        testId: 'sampler-del-toast',
        onAction: () => {
          // Only into a slot still empty: a file loaded or recorded since stays.
          if (samplerSlotFilled(engine, slot)) return;
          ++loadTickets[slot]!;
          restore();
          refreshLabel(slot);
        },
      });
    });
    delBtns[slot] = delBtn;
    ctrls.appendChild(delBtn);

    const label = document.createElement('button');
    label.className = samplerStyles.name!;
    label.dataset.testid = `sampler-name-${slot}`;
    // A name with audio auditions; one without opens the picker — the reload
    // its .needs-reload title promises (REQ-a-filled-slot-offers-del-not-load).
    onPress(label, () => { // touch-press.md: audition under a held chord too
      if (engine.sampler.buffers[slot] != null) engine.sampler.triggerSlot(slot, 0.9);
      else fileInput.click();
    });
    labels[slot] = label;
    ctrls.appendChild(label);

    const editBtn = document.createElement('button');
    editBtn.className = samplerStyles.edit!;
    editBtn.dataset.testid = `sampler-edit-${slot}`;
    editBtn.innerHTML = UI_ICONS.edit;
    editBtn.title = 'Edit this sample';
    editBtn.style.display = 'none';
    editBtn.addEventListener('click', () => {
      const buf = engine.sampler.buffers[slot];
      if (!buf) return;
      void openRecordSoundModal(engine, bridge, { slot, source: audioBufferToCaptured(buf) });
    });
    editBtns[slot] = editBtn;
    ctrls.appendChild(editBtn);

    const fitBtn = document.createElement('button');
    fitBtn.className = samplerStyles.fit!;
    fitBtn.dataset.testid = `sampler-fit-${slot}`;
    fitBtn.textContent = 'FIT';
    fitBtn.style.display = 'none';
    fitBtn.addEventListener('click', () => void quickFit(slot));
    fitBtns[slot] = fitBtn;
    ctrls.appendChild(fitBtn);

    const mute = new Switch(bus, `sampler.t${slot}.mute`, 'mute');
    mute.el.classList.add(drumStyles.mute!);
    ctrls.appendChild(mute.el);

    ctrls.appendChild(fileInput);
    row.appendChild(ctrls);
    // The whole lane takes a dropped sound — controls and cells
    // (sampler-slot-drop.md REQ-a-slot-row-takes-a-dropped-sound).
    attachFileDropTarget(row, {
      kind: 'audio',
      activeClass: samplerStyles.dropping!,
      onFile: (f) => void dropIntoSlot(slot, f),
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

    refreshLabel(slot);
  }

  // Column count, live cells and beat accents, all from the meter. Bound after
  // the rows exist, because it paints immediately. Not unsubscribed: the panel
  // is built once and lives as long as the page does.
  bindLaneGrid(bus, 'sampler', () => cellRows, () => stepBtns);
  const refreshFits = (): void => { for (let s = 0; s < SAMPLER_SLOT_COUNT; s++) refreshFit(s); };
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
    rowLabel: (sl) => engine.patterns.sampleNames[sl] ?? slotTag(sl),
  });

  // ---- Selected-slot strip (sound design for the selected slot) ----
  // The drum panel's tuning strip, applied to a sampler slot
  // (sampler.md REQ-each-slot-has-a-channel/REQ-a-hit-plays-a-window-of-the-buffer):
  // one shared row driven by the selection cursor. Per-row knobs were the obvious
  // alternative and are the wrong one — the row controls are a fixed narrow width and would
  // have to hold nine knobs and a switch, eight times over.
  // `help` pins an info badge to this control's CELL (info-badges.md REQ-the-sampler-strip-carries-five-badges). Only
  // the controls a player cannot guess carry one, and each covers its neighbours:
  // START speaks for END, DECAY for ATK, TONE for RES.
  const SLOT_PARAMS: { suffix: string; label: string; help?: string }[] = [
    { suffix: 'pitch', label: 'PITCH', help: 'sampler.pitch' },
    { suffix: 'start', label: 'START', help: 'sampler.window' },
    { suffix: 'end', label: 'END' },
    { suffix: 'attack', label: 'ATK' },
    { suffix: 'decay', label: 'DECAY', help: 'sampler.env' },
    { suffix: 'tone', label: 'TONE', help: 'sampler.tone' },
    { suffix: 'res', label: 'RES' },
    { suffix: 'pan', label: 'PAN' },
    { suffix: 'vol', label: 'VOL' },
  ];
  const CHOKE_LABELS = ['off', '1', '2', '3', '4'];
  const slotName = (slot: number): string => engine.patterns.sampleNames[slot] ?? slotTag(slot);

  const strip = document.createElement('div');
  strip.className = drumStyles.tuning!;
  const stripLabel = document.createElement('div');
  stripLabel.className = editStyles.selectedLabel!;
  const stripKnobs = document.createElement('div');
  stripKnobs.className = samplerStyles.slotKnobs!;
  let stripCells: Knob[] = [];
  let stripRev: Switch | null = null;
  let stripMono: Switch | null = null;
  let stripChoke: ParamDropdown | null = null;
  let stripSlot = -1;

  /**
   * One persistent cell per control, built ONCE and never replaced.
   *
   * The controls inside are rebuilt on every slot change — a `Knob` binds its
   * paramId at construction — but the cells are not, and that is the whole point:
   * `InfoBadges` resolves each anchor when the badges are switched on and then
   * *keeps the element*. A badge pinned to `knob-sampler.t0.pitch` would be
   * holding a detached node the moment the cursor moved to another slot, measure
   * 0x0, and silently vanish (info-badges.md REQ-the-sampler-strip-carries-five-badges).
   */
  const cellFor = (help?: string): HTMLElement => {
    const cell = document.createElement('div');
    cell.className = samplerStyles.slotCell!;
    if (help) cell.dataset.help = help;
    stripKnobs.appendChild(cell);
    return cell;
  };
  const knobCells = SLOT_PARAMS.map((p) => cellFor(p.help));
  const revCell = cellFor();
  const monoCell = cellFor();
  const chokeCell = cellFor();
  const slicesCell = cellFor();
  // A dropdown, not a knob: a choke group is a name, not a quantity, and a knob
  // that landed between "2" and "3" would be a lie about what it sets.
  const chokeLabel = document.createElement('span');
  chokeLabel.className = drumStyles.kitLabel!;
  chokeLabel.textContent = 'CHOKE';
  // The badge anchors here rather than on the cell, and covers MONO beside it.
  chokeLabel.dataset.help = 'sampler.choke';
  chokeLabel.title = 'Slots sharing a group cut each other — open hat / closed hat';
  const chokePick = document.createElement('div');
  chokePick.className = samplerStyles.chokePick!;
  chokeCell.append(chokeLabel, chokePick);
  // SLICES — a count on a short list, so a dropdown like CHOKE beside it
  // (sampler-step-locks.md REQ-slices-sit-on-the-slot-strip).
  const slicesLabel = document.createElement('span');
  slicesLabel.className = drumStyles.kitLabel!;
  slicesLabel.textContent = 'SLICES';
  slicesLabel.title = "Cut this slot into equal parts for a step's Slice to pick";
  const slicesPick = document.createElement('div');
  slicesPick.className = samplerStyles.chokePick!;
  slicesCell.append(slicesLabel, slicesPick);
  let stripSlices: ParamDropdown | null = null;
  function renderSlotStrip(): void {
    // The knobs bind per-slot paramIds, so the strip only needs rebuilding when the
    // selected SLOT changes — not on every step click within it.
    if (cursor.selRow === stripSlot) return;
    stripSlot = cursor.selRow;
    for (const k of stripCells) k.destroy();
    stripCells = [];
    stripRev?.destroy();
    stripMono?.destroy();
    stripChoke?.destroy();
    stripLabel.textContent = `${slotName(cursor.selRow)} — sound`;
    // Only the CONTENTS of each cell are replaced; the cells themselves outlive
    // every slot change so the badges anchored to them stay put.
    SLOT_PARAMS.forEach(({ suffix, label }, i) => {
      const cell = knobCells[i];
      if (!cell) return;
      cell.replaceChildren();
      const knob = new Knob({ bus, paramId: `sampler.t${cursor.selRow}.${suffix}`, label, size: 34 });
      stripCells.push(knob);
      cell.appendChild(knob.el);
    });
    revCell.replaceChildren();
    stripRev = new Switch(bus, `sampler.t${cursor.selRow}.rev`, 'REV');
    stripRev.el.title = 'Play this slot backwards';
    revCell.appendChild(stripRev.el);
    monoCell.replaceChildren();
    stripMono = new Switch(bus, `sampler.t${cursor.selRow}.poly`, 'MONO');
    stripMono.el.title = 'Retriggering this slot cuts its own previous hit';
    monoCell.appendChild(stripMono.el);
    chokePick.replaceChildren();
    stripChoke = new ParamDropdown(bus, `sampler.t${cursor.selRow}.choke`, CHOKE_LABELS);
    chokePick.appendChild(stripChoke.el);
    stripSlices?.destroy();
    slicesPick.replaceChildren();
    stripSlices = new ParamDropdown(bus, `sampler.t${cursor.selRow}.slices`, SLICE_LABELS, 'sampler-slices');
    slicesPick.appendChild(stripSlices.el);
  }
  const stripReset = createButton({
    label: 'Reset',
    testId: 'sampler-slot-reset',
    onClick: () => {
      // Same baseline a knob's double-tap uses: the loaded preset/song value, else
      // the default (param-reset-baseline.md).
      for (const { suffix } of SLOT_PARAMS) bus.reset(`sampler.t${cursor.selRow}.${suffix}`);
      for (const suffix of ['rev', 'poly', 'choke', 'slices']) {
        bus.reset(`sampler.t${cursor.selRow}.${suffix}`);
      }
    },
  });
  strip.appendChild(stripLabel);
  strip.appendChild(stripKnobs);
  strip.appendChild(stripReset);
  root.appendChild(strip);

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
    const name = slotName(cursor.selRow);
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
    refreshLabel(slot);
    if (slot === cursor.selRow) {
      renderSelected();
      stripLabel.textContent = `${slotName(slot)} — sound`;
    }
  });

  return {
    el: root,
    gate,
    clearSelectedStep: () => engine.patterns.setSamplerCell(cursor.selRow, cursor.selCol, { on: false }),
  };
}
