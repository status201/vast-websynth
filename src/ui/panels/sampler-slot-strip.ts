import type { ParamBus } from '../../state/params';
import { SLICE_LABELS } from '../../state/patterns';
import { createButton } from '../components/button';
import { Knob } from '../components/knob';
import { ParamDropdown } from '../components/param-dropdown';
import { Switch } from '../components/switch';
import type { StudioApi } from '../studio-api';
import drumStyles from '../styles/drum.module.css';
import samplerStyles from '../styles/sampler.module.css';
import editStyles from '../styles/step-settings.module.css';
import { slotName } from './sampler-slot-files';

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

export interface SlotStrip {
  readonly el: HTMLElement;
  /** Put a slot on the strip. */
  show(slot: number): void;
  /** Its file was loaded, renamed or removed. */
  refreshName(): void;
}

/**
 * The selected slot's sound: the drum panel's tuning strip, applied to a sampler slot
 * (sampler.md REQ-each-slot-has-a-channel/REQ-a-hit-plays-a-window-of-the-buffer).
 * One shared row driven by the selection cursor. Per-row knobs were the obvious
 * alternative and are the wrong one — the row controls are a fixed narrow width and would
 * have to hold nine knobs and a switch, eight times over.
 */
export function createSlotStrip(bus: ParamBus, engine: StudioApi): SlotStrip {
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
  let shown = -1;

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
  const refreshName = (): void => { stripLabel.textContent = `${slotName(engine, shown)} — sound`; };
  const show = (slot: number): void => {
    // The knobs bind per-slot paramIds, so the strip only needs rebuilding when the
    // selected SLOT changes — not on every step click within it.
    if (slot === shown) return;
    shown = slot;
    for (const k of stripCells) k.destroy();
    stripCells = [];
    stripRev?.destroy();
    stripMono?.destroy();
    stripChoke?.destroy();
    refreshName();
    // Only the CONTENTS of each cell are replaced; the cells themselves outlive
    // every slot change so the badges anchored to them stay put.
    SLOT_PARAMS.forEach(({ suffix, label }, i) => {
      const cell = knobCells[i];
      if (!cell) return;
      cell.replaceChildren();
      const knob = new Knob({ bus, paramId: `sampler.t${slot}.${suffix}`, label, size: 34 });
      stripCells.push(knob);
      cell.appendChild(knob.el);
    });
    revCell.replaceChildren();
    stripRev = new Switch(bus, `sampler.t${slot}.rev`, 'REV');
    stripRev.el.title = 'Play this slot backwards';
    revCell.appendChild(stripRev.el);
    monoCell.replaceChildren();
    stripMono = new Switch(bus, `sampler.t${slot}.poly`, 'MONO');
    stripMono.el.title = 'Retriggering this slot cuts its own previous hit';
    monoCell.appendChild(stripMono.el);
    chokePick.replaceChildren();
    stripChoke = new ParamDropdown(bus, `sampler.t${slot}.choke`, CHOKE_LABELS);
    chokePick.appendChild(stripChoke.el);
    stripSlices?.destroy();
    slicesPick.replaceChildren();
    stripSlices = new ParamDropdown(bus, `sampler.t${slot}.slices`, SLICE_LABELS, 'sampler-slices');
    slicesPick.appendChild(stripSlices.el);
  };
  const stripReset = createButton({
    label: 'Reset',
    testId: 'sampler-slot-reset',
    onClick: () => {
      // Same baseline a knob's double-tap uses: the loaded preset/song value, else
      // the default (param-reset-baseline.md).
      for (const { suffix } of SLOT_PARAMS) bus.reset(`sampler.t${shown}.${suffix}`);
      for (const suffix of ['rev', 'poly', 'choke', 'slices']) {
        bus.reset(`sampler.t${shown}.${suffix}`);
      }
    },
  });
  strip.appendChild(stripLabel);
  strip.appendChild(stripKnobs);
  strip.appendChild(stripReset);

  return { el: strip, show, refreshName };
}
