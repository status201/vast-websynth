import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { bindMachineParams, type MachineParamTargets } from '../../src/audio/engine-params';
import { levelGain } from '../../src/state/channel-strip';

/**
 * Channel strips (channel-strip.md): LEVEL at the head of each lane's chain,
 * MASTER after it. No unit test builds a whole `Engine` (the mock context has no
 * analysers), so the splices are pinned as source rules, like
 * engine-master-limit.test.ts; the param routing is driven for real through
 * `bindMachineParams` with stubbed machines.
 */
const engine = readFileSync(fileURLToPath(new URL('../../src/audio/engine.ts', import.meta.url)), 'utf8');

describe('each lane ends on its MASTER fader (REQ-a-lane-has-a-level-and-a-master)', () => {
  it('the faders sit after the render taps and feed preMaster', () => {
    expect(engine).toContain('this.synthPan.connect(this.synthFader).connect(this.preMaster)');
    expect(engine).toContain('this.drumOut.connect(this.drumFader).connect(this.preMaster)');
    expect(engine).toContain('this.samplerFx.wire(this.samplerBus, this.samplerFader)');
    expect(engine).toContain('this.samplerFader.connect(this.preMaster)');
  });

  it('nothing reaches preMaster around a fader (REQ-a-render-taps-before-the-master)', () => {
    expect(engine).not.toMatch(/this\.synthPan\.connect\(this\.preMaster\)/);
    expect(engine).not.toMatch(/this\.drumOut\.connect\(this\.preMaster\)/);
    expect(engine).not.toMatch(/this\.samplerFx\.wire\(this\.samplerBus, this\.preMaster\)/);
  });

  it('the lane mixer drives the faders, never the buses', () => {
    expect(engine).toContain('new LaneMixer(this.ctx, this.seq, this.drumFader, this.samplerFader,');
  });
});

/** An object whose every method is a vi.fn, created on first use. */
function stub(): Record<string, ReturnType<typeof vi.fn>> {
  return new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (t, k: string) => (t[k] ??= vi.fn()),
  });
}

function bind() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const setLaneLevel = vi.fn();
  const setSynthFader = vi.fn();
  const laneMixer = stub();
  const targets = {
    arp: stub(), seq: stub(), drums: stub(), sampler: stub(), motion: stub(),
    laneMixer, polyphony: stub(),
    setArpEnabled: vi.fn(), onSeqPan: vi.fn(),
    setLaneLevel, setSynthFader,
  } as unknown as MachineParamTargets;
  bindMachineParams(bus, targets);
  return { bus, setLaneLevel, setSynthFader, laneMixer };
}

describe('the strip params reach their gains', () => {
  it('LEVEL drives the head of each chain, the synth\'s in dB', () => {
    const { bus, setLaneLevel } = bind();
    bus.set('mixer.level', -6);
    bus.set('drum.level', 0.5);
    bus.set('sampler.level', 0.5);
    expect(setLaneLevel).toHaveBeenCalledWith('synth', levelGain(-6));
    expect(levelGain(-6)).toBeCloseTo(0.5012, 4);
    expect(setLaneLevel).toHaveBeenLastCalledWith('sampler', 0.5);
    expect(setLaneLevel).toHaveBeenCalledWith('drum', 0.5);
  });

  it('a MASTER move touches only its fader (REQ-a-master-move-changes-no-effect)', () => {
    const { bus, setLaneLevel, setSynthFader, laneMixer } = bind();
    setLaneLevel.mockClear();
    bus.set('seq.master', 0.4);
    bus.set('drum.master', 0.3);
    bus.set('sampler.master', 0.2);
    expect(setSynthFader).toHaveBeenLastCalledWith(0.4);
    expect(laneMixer['setDrumVol']).toHaveBeenLastCalledWith(0.3);
    expect(laneMixer['setSamplerVol']).toHaveBeenLastCalledWith(0.2);
    expect(setLaneLevel).not.toHaveBeenCalled();
  });

  it('a fresh session keeps the old lane gains (REQ-a-fresh-session-sounds-as-before)', () => {
    const { setLaneLevel, setSynthFader, laneMixer } = bind();
    expect(setLaneLevel).toHaveBeenCalledWith('synth', 1);
    expect(setLaneLevel).toHaveBeenCalledWith('drum', 0.85);
    expect(setLaneLevel).toHaveBeenCalledWith('sampler', 0.85);
    expect(setSynthFader).toHaveBeenLastCalledWith(1);
    expect(laneMixer['setDrumVol']).toHaveBeenLastCalledWith(1);
    expect(laneMixer['setSamplerVol']).toHaveBeenLastCalledWith(1);
  });
});
