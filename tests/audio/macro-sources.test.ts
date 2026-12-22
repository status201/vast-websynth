import { describe, it, expect } from 'vitest';
import { MacroSources } from '../../src/audio/macro-sources';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { makeMockAudioContext } from './mock-audio-context';

/** mod-matrix.md REQ-a-macro-is-a-value-with-no-target — the macros as signals. */
function build() {
  const ctx = makeMockAudioContext();
  const bus = new ParamBus();
  registerDefaults(bus);
  const macros = new MacroSources(ctx as unknown as AudioContext, bus);
  return { ctx, bus, macros };
}

describe('MacroSources', () => {
  it('an unrouted macro builds nothing, however much it moves', () => {
    const { ctx, bus } = build();
    bus.set('macro.a', 0.7);
    expect(ctx.createConstantSource).not.toHaveBeenCalled();
  });

  it('starts where the macro already is, then follows it on a ramp', () => {
    const { ctx, bus, macros } = build();
    bus.set('macro.a', 0.7);
    macros.node('macro.a');
    const src = ctx.createConstantSource.mock.results[0]!.value;
    expect(src.offset.value).toBe(0.7);
    expect(src.start).toHaveBeenCalledTimes(1);
    bus.hold('pad', 'macro.a', 0.2); // a sweep reaches the graph like an edit does
    expect(src.offset.setTargetAtTime.mock.calls.at(-1)![0]).toBe(0.2);
    bus.letGo('pad', 'macro.a');
    expect(src.offset.setTargetAtTime.mock.calls.at(-1)![0]).toBe(0.7);
  });

  it('two routes on one macro share its node; the other macro has its own', () => {
    const { ctx, macros } = build();
    expect(macros.node('macro.a')).toBe(macros.node('macro.a'));
    expect(macros.node('macro.b')).not.toBe(macros.node('macro.a'));
    expect(ctx.createConstantSource).toHaveBeenCalledTimes(2);
  });
});
