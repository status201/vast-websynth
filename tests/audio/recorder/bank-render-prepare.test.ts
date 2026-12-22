import { describe, it, expect, vi } from 'vitest';
import { prepareBankRender, type BankRenderRig } from '../../../src/audio/recorder/bank-render-prepare';
import type { ChainLane } from '../../../src/audio/transport/arrangement';

/** A node that records what it is connected to, so the tap can be asserted. */
function fakeNode(name: string, log: string[]) {
  return {
    connect: vi.fn(() => { log.push(`${name}.connect`); }),
    disconnect: vi.fn(() => { log.push(`${name}.disconnect`); }),
  } as unknown as AudioNode & { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
}

function rig(params: Record<string, number>) {
  const log: string[] = [];
  const lane = (steps: number[], enabled: boolean): ChainLane => ({ steps, enabled, transpose: steps.map(() => 0) });
  const arrangement = {
    seq: lane([0, 1], true),
    drum: lane([2, 3], true),
    setSeqChain: vi.fn((steps: number[], enabled: boolean) => { arrangement.seq = lane(steps, enabled); }),
    setDrumChain: vi.fn((steps: number[], enabled: boolean) => { arrangement.drum = lane(steps, enabled); }),
    seekTo: vi.fn(),
  };
  const r = {
    bus: { get: (id: string) => params[id] ?? 0 },
    machines: { seq: { setEnabled: vi.fn() }, drum: { setEnabled: vi.fn() } },
    taps: { seq: fakeNode('synthPan', log), drum: fakeNode('drumOut', log) },
    sink: fakeNode('sink', log),
    laneMixer: { setMute: vi.fn(), setSolo: vi.fn() },
    arrangement,
    clock: { playing: false, step: 0 },
  };
  return { r, log, rig: r as unknown as BankRenderRig };
}

describe('prepareBankRender', () => {
  // render-to-sampler REQ-one-tap-follows-the-source: the sink hears the rendered
  // source alone, and only for the render.
  it('connects only the drum tap for a drum render, and disconnects it on restore', () => {
    const { r, log, rig: g } = rig({});
    const restore = prepareBankRender(g, 'drum');
    expect(log).toEqual(['drumOut.connect']);
    expect(r.taps.drum.connect).toHaveBeenCalledWith(r.sink);
    restore();
    expect(log).toEqual(['drumOut.connect', 'drumOut.disconnect']);
    expect(r.taps.drum.disconnect).toHaveBeenCalledWith(r.sink);
    expect(r.taps.seq.connect).not.toHaveBeenCalled();
  });

  // REQ-render-preconditions-are-forced-then-restored, for the drum source.
  it('forces the drums on, audible and unchained, then restores all three', () => {
    const { r, rig: g } = rig({ 'drum.on': 0, 'drum.mute': 1, 'seq.solo': 1 });
    const restore = prepareBankRender(g, 'drum');
    expect(r.machines.drum.setEnabled).toHaveBeenLastCalledWith(true);
    expect(r.laneMixer.setMute).toHaveBeenLastCalledWith('drum', false);
    // seq is soloed, so the drums join the solo group rather than stay silent.
    expect(r.laneMixer.setSolo).toHaveBeenLastCalledWith('drum', true);
    expect(r.arrangement.drum).toMatchObject({ steps: [2, 3], enabled: false });
    // The sequencer's lane is left alone: it keeps monitoring.
    expect(r.machines.seq.setEnabled).not.toHaveBeenCalled();
    expect(r.arrangement.setSeqChain).not.toHaveBeenCalled();

    restore();
    expect(r.machines.drum.setEnabled).toHaveBeenLastCalledWith(false);
    expect(r.laneMixer.setMute).toHaveBeenLastCalledWith('drum', true);
    expect(r.laneMixer.setSolo).toHaveBeenLastCalledWith('drum', false);
    expect(r.arrangement.drum).toMatchObject({ steps: [2, 3], enabled: true });
  });

  it('a sequencer render taps synthPan and juggles the seq lane only', () => {
    const { r, log, rig: g } = rig({ 'seq.on': 1, 'drum.solo': 1 });
    const restore = prepareBankRender(g, 'seq');
    expect(log).toEqual(['synthPan.connect']);
    expect(r.laneMixer.setSolo).toHaveBeenLastCalledWith('seq', true);
    expect(r.arrangement.seq).toMatchObject({ steps: [0, 1], enabled: false });
    expect(r.arrangement.setDrumChain).not.toHaveBeenCalled();
    restore();
    expect(log).toEqual(['synthPan.connect', 'synthPan.disconnect']);
    expect(r.arrangement.seq).toMatchObject({ steps: [0, 1], enabled: true });
  });

  // REQ-play-in-the-tail-ends-the-render: a replaced chain restarts at slot 0,
  // whatever bar the new run starts on.
  it('restored into a run that has just started, puts the lanes on its bar', () => {
    const { r, rig: g } = rig({});
    prepareBankRender(g, 'seq')();
    expect(r.arrangement.seekTo).not.toHaveBeenCalled(); // stopped: the next start seeks
    const restore = prepareBankRender(g, 'seq');
    r.clock.playing = true;
    r.clock.step = 48;
    restore();
    expect(r.arrangement.seekTo).toHaveBeenCalledWith(48);
    expect(r.arrangement.seekTo.mock.invocationCallOrder[0])
      .toBeGreaterThan(r.arrangement.setSeqChain.mock.invocationCallOrder.at(-1)!);
  });

  it('touches no solo when nothing else is soloed', () => {
    const { r, rig: g } = rig({});
    prepareBankRender(g, 'drum');
    expect(r.laneMixer.setSolo).not.toHaveBeenCalled();
    expect(r.laneMixer.setMute).not.toHaveBeenCalled();
  });
});
