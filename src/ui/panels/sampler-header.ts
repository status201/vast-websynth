import { CHORUS_MODE_OVERRIDES } from '../../state/chorus';
import type { ParamBus } from '../../state/params';
import type { PatternUndo } from '../../state/pattern-undo';
import type { BankBar } from '../components/bank-bar';
import { fxGroup, fxGroupParts, delayFxGroup, dirtFxGroup } from '../components/fx-group';
import { createFxSlot } from '../components/fx-slot-picker';
import { Knob, dimWhileModeSet } from '../components/knob';
import { Switch } from '../components/switch';
import { iconLabel } from '../components/ui-icons';
import { createUndoButtons } from '../components/undo-button';
import { laneGrid } from '../lane-grid';
import type { StudioApi } from '../studio-api';
import panelStyles from '../styles/panel.module.css';
import samplerStyles from '../styles/sampler.module.css';
import type { UiBridge } from '../ui-bridge';
import { openRecordSoundModal } from './sample-studio-door';
import { bankBarFor, clearMenuFor, laneControlsFor, laneMeterControlsFor, samplerSlotClearRow } from './step-panel-scaffold';

/** The Sampler tab's header: machine controls, then the FX cluster and the record button. */
export function buildSamplerHeader(
  bus: ParamBus,
  engine: StudioApi,
  undo: PatternUndo,
  bridge: UiBridge,
  selectedSlot: () => number,
): { el: HTMLElement; bankBar: BankBar } {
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
    () => [samplerSlotClearRow(engine, undo, selectedSlot())],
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
  return { el: header, bankBar };
}
