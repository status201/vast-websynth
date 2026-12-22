import type { BankSource } from './bank-render';
import type { ParamBus } from '../../state/params';
import type { LaneMixer } from '../lane-mixer';
import type { Arrangement } from '../transport/arrangement';
import type { Clock } from '../transport/clock';
import { LANE_IDS } from '../transport/lane-mix';

/** What a bank render's `prepare` reaches into — the Engine's parts, named. */
export interface BankRenderRig {
  bus: Pick<ParamBus, 'get'>;
  machines: Record<BankSource, { setEnabled(on: boolean): void }>;
  /** The node each source's audio is captured from (render-to-sampler.md REQ-one-tap-follows-the-source). */
  taps: Record<BankSource, AudioNode>;
  /** The render's `RecorderNode` input. */
  sink: AudioNode;
  laneMixer: Pick<LaneMixer, 'setMute' | 'setSolo'>;
  arrangement: Pick<Arrangement, 'seq' | 'drum' | 'setSeqChain' | 'setDrumChain' | 'seekTo'>;
  clock: Pick<Clock, 'playing' | 'step'>;
}

/**
 * Connect the source's tap and force the bank-render preconditions
 * (render-to-sampler.md REQ-render-preconditions-are-forced-then-restored,
 * REQ-one-tap-follows-the-source), and return the restore. Live state is
 * re-asserted from the bus, so a param change made *during* the ~2-bar render
 * is overwritten by its own pre-render value — acceptable for a modal-ish
 * action this short. The other lanes are left as they are: they keep monitoring.
 */
export function prepareBankRender(rig: BankRenderRig, source: BankSource): () => void {
  const { bus, laneMixer, arrangement } = rig;
  const machine = rig.machines[source];
  const tap = rig.taps[source];
  const setChain = (steps: number[], enabled: boolean): void => {
    if (source === 'seq') arrangement.setSeqChain(steps, enabled);
    else arrangement.setDrumChain(steps, enabled);
  };
  const on = bus.get(`${source}.on`) >= 0.5;
  const muted = bus.get(`${source}.mute`) >= 0.5;
  const solo = bus.get(`${source}.solo`) >= 0.5;
  const otherSolo = LANE_IDS.some((l) => l !== source && bus.get(`${l}.solo`) >= 0.5);
  const chainSteps = [...arrangement[source].steps];
  const chainEnabled = arrangement[source].enabled;

  tap.connect(rig.sink);
  machine.setEnabled(true);
  if (muted) laneMixer.setMute(source, false);
  // A solo elsewhere silences the un-soloed lane; *joining* the solo group
  // renders this lane audibly while the soloed lanes keep monitoring.
  if (otherSolo && !solo) laneMixer.setSolo(source, true);
  // An enabled chain advances banks per bar — pass 2 would render a different
  // bank. Disabled, the play bank follows the edit bank (the one on screen).
  setChain(chainSteps, false);

  return () => {
    machine.setEnabled(on);
    laneMixer.setMute(source, muted);
    laneMixer.setSolo(source, solo);
    setChain(chainSteps, chainEnabled);
    // A replaced chain restarts at slot 0; a run that began in the tail may start elsewhere.
    if (rig.clock.playing) arrangement.seekTo(rig.clock.step);
    tap.disconnect(rig.sink);
  };
}
