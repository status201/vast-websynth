import type { RecordSoundOptions } from '../components/record-sound-modal';
import { loadSurface } from '../components/lazy-load-toast';
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';

/**
 * The sample studio (recorder, editor, metronome) is a large modal that a player reaching for the sampler
 * may never open, so it loads on the click that opens it
 * (runtime-performance.md REQ-boot-cost-matches-the-request). Both call sites go through here.
 */
export async function openRecordSoundModal(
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
