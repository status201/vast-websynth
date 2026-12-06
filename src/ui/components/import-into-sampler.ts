import styles from '../styles/import-into-sampler.module.css';
import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { BankSource } from '../../audio/recorder/bank-render';
import { capturedToAudioBuffer } from '../../audio/recorder/audio-buffer';
import { BANK_LABELS, slotOptionLabels, slotTag } from '../../state/patterns';
import { Dropdown } from './dropdown';
import { createButton } from './button';

/** What a machine panel tells the row about its own bank. */
export interface ImportRowOptions {
  source: BankSource;
  /** True when the edit bank has nothing to render. */
  isEmpty: () => boolean;
  /** Subscribe to changes that can flip `isEmpty` (a cell, a bank switch). */
  onContentChange: (fn: () => void) => void;
}

/** What the Render button says when it can render, per source. */
const READY_TITLE: Record<BankSource, string> = {
  seq: 'Render this bank (2 bars: tails bake into the loop) into the chosen sampler slot',
  drum: 'Render this drum bank (2 bars: tails bake into the loop) into the chosen sampler slot',
};

/**
 * The "Import into sampler" row (render-to-sampler.md REQ-the-sequencer-tab-hosts-import,
 * REQ-the-drums-tab-hosts-import): a slot dropdown, a Render button and a status
 * line. One builder for every source, so the Sequencer and Drums tabs cannot
 * drift apart. The render itself is `engine.bankRender.render(source)`; this row
 * only lands the result in the slot (REQ-the-slot-load-contract).
 */
export function buildImportRow(engine: StudioApi, bus: ParamBus, opts: ImportRowOptions): HTMLElement {
  const { source } = opts;
  const row = document.createElement('div');
  row.className = styles.importRow!;
  const label = document.createElement('div');
  label.className = styles.importLabel!;
  label.textContent = 'Import into sampler';
  row.appendChild(label);

  const slotOptions = (): string[] => slotOptionLabels(engine.patterns.sampleNames);
  const slotPicker = new Dropdown(slotOptions(), slotOptions()[0]);
  slotPicker.el.dataset.testid = `${source}-import-slot`;
  const selectedSlot = (): number => {
    const i = slotOptions().indexOf(slotPicker.value);
    return i < 0 ? 0 : i;
  };
  // Keep the option labels in step with slot names without losing the pick.
  engine.patterns.onSampleMetaChange(() => {
    const keep = selectedSlot();
    const opts = slotOptions();
    slotPicker.setOptions(opts);
    slotPicker.setValue(opts[keep] ?? opts[0]!);
  });
  row.appendChild(slotPicker.el);

  const status = document.createElement('span');
  status.className = styles.importStatus!;

  const renderBtn = createButton({
    label: 'Render',
    testId: `${source}-import-render`,
    onClick: () => { void doRender(); },
  });
  row.appendChild(renderBtn);
  row.appendChild(status);

  const editBank = (): number =>
    source === 'seq' ? engine.patterns.seqEditBank : engine.patterns.drumEditBank;

  async function doRender(): Promise<void> {
    if (renderBtn.disabled) return;
    const slot = selectedSlot();
    const bank = editBank();
    const bpm = Math.round(bus.get('transport.bpm'));
    status.textContent = '';
    try {
      const captured = await engine.bankRender.render(source);
      engine.sampler.setBuffer(slot, capturedToAudioBuffer(engine.ctx, captured));
      const name = `${source}-${BANK_LABELS[bank] ?? bank + 1}-${bpm}bpm`;
      engine.patterns.setSampleName(slot, name);
      status.textContent = `${name} → ${slotTag(slot)}`;
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : 'render failed';
    }
  }

  // Busy while either source renders (one tap, one render — REQ-one-tap-follows-the-source);
  // otherwise gated on bank content + sync mode: a slave doesn't own the clock,
  // and estimator BPM writes would break the bar-exact length.
  const refresh = (): void => {
    const rendering = engine.bankRender.isRendering();
    const mine = engine.bankRender.renderingSource() === source;
    const empty = opts.isEmpty();
    const slaved = engine.sync.activeMode === 'slave';
    renderBtn.disabled = rendering || empty || slaved;
    renderBtn.textContent = mine ? 'Rendering…' : 'Render';
    renderBtn.title = slaved
      ? 'Unavailable while slaved to an external clock'
      : empty
        ? 'Add steps to the bank first'
        : rendering && !mine
          ? 'Another bank is rendering'
          : READY_TITLE[source];
  };
  engine.bankRender.onState(refresh);
  opts.onContentChange(refresh);
  engine.sync.onStatus(refresh);
  refresh();
  return row;
}
