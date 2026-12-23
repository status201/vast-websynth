import { audioBufferToCaptured } from '../../dsp/captured-audio';
import { MAX_STRETCH_RATIO } from '../../state/limits';
import type { ParamBus } from '../../state/params';
import { slotTag } from '../../state/patterns';
import { Switch } from '../components/switch';
import { UI_ICONS } from '../components/ui-icons';
import { onPress } from '../press';
import type { StudioApi } from '../studio-api';
import drumStyles from '../styles/drum.module.css';
import samplerStyles from '../styles/sampler.module.css';
import type { UiBridge } from '../ui-bridge';
import { openRecordSoundModal } from './sample-studio-door';
import { fitPlan, quickFit } from './sampler-fit';
import type { SlotFiles } from './sampler-slot-files';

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
export const SLOT_CTRLS_WIDTH = '240px';

export interface SlotControls {
  readonly el: HTMLElement;
  /** Repaint from the slot: its name, and which of its buttons apply. */
  refresh(): void;
  /** Repaint FIT alone, for a tempo or meter change. */
  refreshFit(): void;
}

/** The left end of a slot's row: Load or Del, its name, edit, FIT and mute. */
export function createSlotControls(
  bus: ParamBus, engine: StudioApi, bridge: UiBridge, slot: number, files: SlotFiles,
): SlotControls {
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
    if (f) void files.load(slot, f);
  });

  const loadBtn = document.createElement('button');
  loadBtn.className = samplerStyles.load!;
  loadBtn.dataset.testid = `sampler-load-${slot}`;
  loadBtn.textContent = 'Load';
  loadBtn.title = 'Load a WAV/MP3 file into this slot';
  loadBtn.addEventListener('click', () => fileInput.click());
  ctrls.appendChild(loadBtn);

  // Ejects the file, never the steps, so a replacement drops into the pattern
  // (sampler.md REQ-a-filled-slot-offers-del-not-load). Undo, not a confirm:
  // the buffer is still referenced, so taking it back costs nothing.
  const delBtn = document.createElement('button');
  delBtn.className = samplerStyles.load!;
  delBtn.dataset.testid = `sampler-del-${slot}`;
  delBtn.textContent = 'Del';
  delBtn.style.display = 'none';
  delBtn.addEventListener('click', () => files.remove(slot));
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
  ctrls.appendChild(editBtn);

  const fitBtn = document.createElement('button');
  fitBtn.className = samplerStyles.fit!;
  fitBtn.dataset.testid = `sampler-fit-${slot}`;
  fitBtn.textContent = 'FIT';
  fitBtn.style.display = 'none';
  fitBtn.addEventListener('click', () => void quickFit(engine, slot, refresh));
  ctrls.appendChild(fitBtn);

  const mute = new Switch(bus, `sampler.t${slot}.mute`, 'mute');
  mute.el.classList.add(drumStyles.mute!);
  ctrls.appendChild(mute.el);

  ctrls.appendChild(fileInput);

  const refresh = (): void => {
    const name = engine.patterns.sampleNames[slot] ?? null;
    const loaded = engine.sampler.buffers[slot] != null;
    label.textContent = name ?? `${slotTag(slot)} …`;
    label.classList.toggle('needs-reload', name != null && !loaded);
    label.title = name
      ? (loaded ? 'Click to audition' : 'Reload this audio file (not saved in songs)')
      : 'Load a WAV/MP3 file, or drop one on this row';
    // Load while empty, Del once the slot holds anything — a missing file's name
    // included (sampler.md REQ-a-filled-slot-offers-del-not-load).
    const filled = name != null || loaded;
    loadBtn.style.display = filled ? 'none' : '';
    delBtn.style.display = filled ? '' : 'none';
    delBtn.title = `Remove ${name ?? 'this sound'} from the slot (its steps stay)`;
    editBtn.style.display = loaded ? '' : 'none';
    fitBtn.style.display = loaded ? '' : 'none'; // as the edit button
    refreshFit();
  };

  /** FIT states what it will actually do, and the target moves with the tempo, the
   *  meter and the clip (time-stretch.md REQ-the-slot-fit-button-is-a-quick-fit). */
  const refreshFit = (): void => {
    const buf = engine.sampler.buffers[slot];
    if (!buf) return; // hidden
    const plan = fitPlan(engine, buf);
    fitBtn.disabled = plan == null;
    const title = plan
      ? `Fit to ${plan.label} — ${plan.ratio.toFixed(2)}x, pitch unchanged`
      : `This clip is more than ${MAX_STRETCH_RATIO}x away from every bar length `
        + 'at this tempo — open the editor to pick a target.';
    if (fitBtn.title !== title) fitBtn.title = title; // a playlist's Sweep moves the tempo every 16th
  };

  refresh();
  return { el: ctrls, refresh, refreshFit };
}
