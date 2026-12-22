// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModMatrix } from '../../src/audio/mod-matrix';
import { MOD_SRC, MOD_DST, MOD_ROWS, blockedDests, isPerVoiceSource } from '../../src/state/mod-routing';
import { makeMockAudioContext, makeParam } from './mock-audio-context';

/**
 * specs/features/mod-matrix.md — the routing engine.
 *
 * The matrix is deliberately a *graph* concern (ADR-017), so these assert wiring and
 * gain, not sample values: what a route sounds like is Web Audio's own summation, and
 * whether it is musical is a listening job.
 */

/** A voice stub carrying only what `voiceTargets` / `voiceSource` reach for. */
function makeVoice() {
  const node = () => ({ connect: vi.fn((t: unknown) => t), disconnect: vi.fn() });
  const osc1 = { detuneParam: makeParam(0) };
  const osc2 = { detuneParam: makeParam(0) };
  const sub = { detuneParam: makeParam(0) };
  // The sync pair's two junctions (oscillator-sync.md REQ-every-pitch-source-reaches-the-pair).
  const pitchMod = makeParam(0);
  const syncTarget = makeParam(12);
  // The FM index junction (cross-modulation.md REQ-fm-is-a-modulation-destination).
  const fmTarget = makeParam(0);
  const morphs = [makeParam(0), makeParam(0)];
  const pressure = node();
  return {
    filter: {
      cutoffNote: makeParam(90), resonance: makeParam(0),
      shape: makeParam(0), drive: makeParam(1),
    },
    osc1, osc2, sub, pitchMod, syncTarget, fmTarget, morphTarget: (osc: 0 | 1) => morphs[osc]!,
    pitchTargets: () => [osc1.detuneParam, osc2.detuneParam, sub.detuneParam, pitchMod],
    tremolo: { gain: makeParam(1) },
    filEnv: { out: node() },
    ampEnv: { out: node() },
    velocitySource: node(),
    keySource: node(),
    pressureSource: vi.fn(() => pressure),
  };
}

/** Whether any gain the matrix built is wired into `target`. */
function wiredInto(ctx: ReturnType<typeof makeMockAudioContext>, target: unknown): boolean {
  return ctx.createGain.mock.results.some((r) =>
    (r.value.connect as ReturnType<typeof vi.fn>).mock.calls.some((c) => c[0] === target));
}

function build(voiceCount = 2) {
  const ctx = makeMockAudioContext();
  const src = () => ({ connect: vi.fn((t: unknown) => t), disconnect: vi.fn() });
  const macros: Record<string, ReturnType<typeof src>> = { 'macro.a': src(), 'macro.b': src() };
  const sources = {
    lfo1: src(), lfo2: src(), modWheel: src(), random: src(),
    macro: vi.fn((id: string) => macros[id]!), macros,
  };
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const m = new ModMatrix(ctx as any, sources as any);
  const pan = makeParam(0);
  m.setPanTarget(pan as any);
  const voices = Array.from({ length: voiceCount }, makeVoice);
  for (const v of voices) m.connectVoice(v as any);
  return { m, ctx, sources, voices, pan };
}

/** Route a row and run out the re-patch mute timer. */
function route(m: ModMatrix, row: number, src: number, dst: number, amt: number): void {
  m.setSource(row, src);
  m.setDest(row, dst);
  m.setAmount(row, amt);
  vi.advanceTimersByTime(100);
}

/** The last gain value the matrix ramped a chain to, via setTargetAtTime. */
function lastRamp(param: { setTargetAtTime: ReturnType<typeof vi.fn> }): number | undefined {
  const calls = param.setTargetAtTime.mock.calls;
  return calls.length ? (calls[calls.length - 1]![0] as number) : undefined;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('pressure (REQ-pressure-is-a-per-voice-source)', () => {
  it('asks each voice for its source only once a route reads it', () => {
    const { m, voices } = build();
    route(m, 0, MOD_SRC.velocity, MOD_DST.cutoff, 1);
    for (const v of voices) expect(v.pressureSource).not.toHaveBeenCalled();
    route(m, 0, MOD_SRC.pressure, MOD_DST.cutoff, 1);
    for (const v of voices) expect(v.pressureSource().connect).toHaveBeenCalledTimes(1);
    expect(m.usesSource(MOD_SRC.pressure)).toBe(true);
  });
});

describe('ModMatrix defaults (REQ-routes-are-inert-by-default)', () => {
  it('wires nothing at all while every row is off', () => {
    const { sources, voices } = build();
    // Not one connection: the no-op default has to be a true no-op, or every
    // preset that predates the matrix would change.
    expect(sources.lfo1.connect).not.toHaveBeenCalled();
    expect(voices[0]!.filEnv.out.connect).not.toHaveBeenCalled();
  });

  it('exposes exactly six free rows, LFO 1/2 being rows 0-1 (REQ-eight-rows-two-grandfathered)', () => {
    expect(MOD_ROWS).toBe(6);
  });
});

describe('ModMatrix routing (REQ-one-gain-per-route-rewired-while-silent)', () => {
  it('connects a global source to every voice of a per-voice destination', () => {
    const { m, sources, voices } = build();
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 1);
    // One gain per voice, so all 8 voices sweep — the fan-out idiom the LFO uses.
    expect(sources.lfo1.connect).toHaveBeenCalledTimes(voices.length);
  });

  it('drives all three oscillators from one pitch route', () => {
    const { m, ctx, voices } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.pitch, 1);
    const v = voices[0]!;
    // "pitch" means the voice's pitch, not one oscillator's — and it reaches the
    // sync pair's junction too (oscillator-sync.md REQ-every-pitch-source-reaches-the-pair).
    for (const t of [v.osc1.detuneParam, v.osc2.detuneParam, v.sub.detuneParam, v.pitchMod]) {
      expect(wiredInto(ctx, t)).toBe(true);
    }
  });

  it('routes a per-voice source into the sync junction at 48 st full scale (oscillator-sync.md REQ-sync-is-a-modulation-destination)', () => {
    const { m, ctx, voices } = build(2);
    route(m, 0, MOD_SRC.filEnv, MOD_DST.sync, 0.5);
    for (const v of voices) {
      expect(wiredInto(ctx, v.syncTarget)).toBe(true);
      expect(v.filEnv.out.connect).toHaveBeenCalled();
    }
    const routeGains = ctx.createGain.mock.results.map((r) => r.value)
      .filter((g) => (g.connect as ReturnType<typeof vi.fn>).mock.calls.some((c) => c[0] === voices[0]!.syncTarget));
    expect(lastRamp(routeGains[0]!.gain)).toBe(24);
  });

  it('routes an envelope into the morph of its own voice (custom-waves.md REQ-morph-is-a-modulation-destination)', () => {
    const { m, ctx, voices } = build(2);
    route(m, 0, MOD_SRC.filEnv, MOD_DST.morph1, 0.5);
    for (const v of voices) {
      expect(wiredInto(ctx, v.morphTarget(0))).toBe(true);
      expect(wiredInto(ctx, v.morphTarget(1))).toBe(false);
    }
  });

  it('routes a per-voice source into the FM junction at index 8 full scale (cross-modulation.md REQ-fm-is-a-modulation-destination)', () => {
    const { m, ctx, voices } = build(2);
    expect(m.usesDest(MOD_DST.fm)).toBe(false);
    route(m, 0, MOD_SRC.filEnv, MOD_DST.fm, 0.5);
    for (const v of voices) expect(wiredInto(ctx, v.fmTarget)).toBe(true);
    const routeGains = ctx.createGain.mock.results.map((r) => r.value)
      .filter((g) => (g.connect as ReturnType<typeof vi.fn>).mock.calls.some((c) => c[0] === voices[0]!.fmTarget));
    expect(lastRamp(routeGains[0]!.gain)).toBe(4);
    // A live row on fm is what the Engine's in-use predicate reads.
    expect(m.usesDest(MOD_DST.fm)).toBe(true);
    m.setSource(0, MOD_SRC.off);
    expect(m.usesDest(MOD_DST.fm)).toBe(false);
  });

  it('reaches resonance — an a-rate param nothing could address before (REQ-resonance-becomes-reachable)', () => {
    const { m, voices } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.resonance, 1);
    expect(voices[0]!.filter.resonance).toBeTruthy();
  });

  it('scales depth into the destination own unit (REQ-depth-is-in-the-destinations-unit)', () => {
    const { m, ctx } = build(1);
    const gains = ctx.createGain.mock.results.map((r) => r.value);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 0.5);
    // 0.5 x 48 semitones. ADR-005: cutoff modulators emit semitones, never Hz.
    const ramped = gains.map((g) => lastRamp(g.gain)).filter((v) => v === 24);
    expect(ramped.length).toBeGreaterThan(0);
  });

  it('is bipolar, so a negative amount inverts the route (REQ-route-depth-is-bipolar)', () => {
    const { m, ctx } = build(1);
    const gains = ctx.createGain.mock.results.map((r) => r.value);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, -0.5);
    expect(gains.map((g) => lastRamp(g.gain))).toContain(-24);
  });

  it('mutes before it rewires, and only rewires after the ramp (REQ-one-gain-per-route-rewired-while-silent)', () => {
    const { m, sources } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 1);
    sources.lfo2.connect.mockClear();

    m.setSource(0, MOD_SRC.lfo2);
    // Nothing is touched yet — the gain is still ramping down.
    expect(sources.lfo2.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(sources.lfo2.connect).toHaveBeenCalled();
  });

  it('settles on the last of two changes inside the mute window (REQ-one-gain-per-route-rewired-while-silent, edge)', () => {
    const { m, sources } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 1);
    sources.lfo2.connect.mockClear();
    sources.random.connect.mockClear();

    m.setSource(0, MOD_SRC.lfo2);
    vi.advanceTimersByTime(10);       // still inside the ramp
    m.setSource(0, MOD_SRC.random);
    vi.advanceTimersByTime(100);

    // The superseded change must not have wired itself in as well.
    expect(sources.lfo2.connect).not.toHaveBeenCalled();
    expect(sources.random.connect).toHaveBeenCalled();
  });

  // v6 regression: a song load writes source, dest and amount back to back, and
  // the amount ramped the still-old wiring straight back up inside the mute window.
  it('a depth written mid-re-patch waits for the rewire (REQ-one-gain-per-route-rewired-while-silent, regression)', () => {
    const { m, ctx } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 0.5);
    const gains = ctx.createGain.mock.results.map((r) => r.value);

    m.setSource(0, MOD_SRC.lfo2);
    m.setAmount(0, 0.8);
    expect(gains.every((g) => (lastRamp(g.gain) ?? 0) === 0)).toBe(true); // still silent

    vi.advanceTimersByTime(100); // the rewire
    expect(gains.some((g) => (lastRamp(g.gain) ?? 0) > 0)).toBe(true); // up, at the new depth
  });

  it('takes a route down again when its source returns to off', () => {
    const { m, ctx } = build(1);
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 1);
    const gains = ctx.createGain.mock.results.map((r) => r.value);
    route(m, 0, MOD_SRC.off, MOD_DST.cutoff, 1);
    expect(gains.every((g) => (lastRamp(g.gain) ?? 0) === 0)).toBe(true);
  });
});

describe('ModMatrix source liveness (REQ-an-unselected-source-costs-nothing)', () => {
  it('reports no source in use while every row is off', () => {
    const { m } = build();
    expect(m.usesSource(MOD_SRC.random)).toBe(false);
    expect(m.usesSource(MOD_SRC.lfo1)).toBe(false);
  });

  it('reports random in use once a row routes it somewhere', () => {
    const { m } = build();
    route(m, 2, MOD_SRC.random, MOD_DST.cutoff, 0.5);
    expect(m.usesSource(MOD_SRC.random)).toBe(true);
    // and does not confuse it with a source no row names
    expect(m.usesSource(MOD_SRC.modWheel)).toBe(false);
  });

  it('stops reporting it when the row is routed away again', () => {
    const { m } = build();
    route(m, 2, MOD_SRC.random, MOD_DST.cutoff, 0.5);
    route(m, 2, MOD_SRC.off, MOD_DST.cutoff, 0.5);
    expect(m.usesSource(MOD_SRC.random)).toBe(false);
  });

  it('ignores a row pointed at no destination — it carries nothing', () => {
    const { m } = build();
    route(m, 2, MOD_SRC.random, MOD_DST.none, 0.8);
    expect(m.usesSource(MOD_SRC.random)).toBe(false);
  });

  it('ignores a route REQ-per-voice-sources-cannot-drive-bus-destinations forbids, since it is held at zero gain anyway', () => {
    const { m } = build();
    // velocity is per-voice, pan is bus-wide: refused, so nothing reads velocity.
    route(m, 3, MOD_SRC.velocity, MOD_DST.pan, 1);
    expect(m.usesSource(MOD_SRC.velocity)).toBe(false);
  });

  it('still reports it when only one of several rows uses it', () => {
    const { m } = build();
    route(m, 0, MOD_SRC.lfo1, MOD_DST.cutoff, 0.4);
    route(m, 4, MOD_SRC.random, MOD_DST.pitch, 0.2);
    expect(m.usesSource(MOD_SRC.random)).toBe(true);
  });
});

describe('ModMatrix per-voice sources (REQ-per-voice-sources-cannot-drive-bus-destinations)', () => {
  it('takes a per-voice source from each voice, not from a shared node', () => {
    const { m, voices } = build(2);
    route(m, 0, MOD_SRC.filEnv, MOD_DST.cutoff, 1);
    // Each voice's own envelope drives its own filter — that is what makes the
    // sweep polyphonic rather than one envelope smeared across the pool.
    for (const v of voices) expect(v.filEnv.out.connect).toHaveBeenCalledTimes(1);
  });

  it('refuses a per-voice source into a bus-wide destination', () => {
    const { m, voices, sources } = build(2);
    route(m, 0, MOD_SRC.ampEnv, MOD_DST.pan, 1);
    // Eight envelopes into one panner is mush. The UI greys it; this is the audio
    // layer refusing even if it slips past.
    for (const v of voices) expect(v.ampEnv.out.connect).not.toHaveBeenCalled();
    expect(sources.lfo1.connect).not.toHaveBeenCalled();
  });

  it('holds that route at zero gain, so it cannot leak', () => {
    const { m, ctx } = build(1);
    route(m, 0, MOD_SRC.velocity, MOD_DST.pan, 1);
    const gains = ctx.createGain.mock.results.map((r) => r.value);
    expect(gains.every((g) => (lastRamp(g.gain) ?? 0) === 0)).toBe(true);
  });

  it('still allows a GLOBAL source into the bus-wide destination', () => {
    const { m, sources } = build(2);
    route(m, 0, MOD_SRC.macroB, MOD_DST.pan, 1); // global, so pan may have it
    expect(sources.macros['macro.b']!.connect).toHaveBeenCalled();
    route(m, 0, MOD_SRC.lfo1, MOD_DST.pan, 1);
    // One chain for the whole synth, not one per voice.
    expect(sources.lfo1.connect).toHaveBeenCalledTimes(1);
  });
});

describe('the routing rule is pure and shared (REQ-per-voice-sources-cannot-drive-bus-destinations)', () => {
  it('names exactly the per-voice sources', () => {
    for (const s of [MOD_SRC.filEnv, MOD_SRC.ampEnv, MOD_SRC.velocity, MOD_SRC.key, MOD_SRC.pressure]) {
      expect(isPerVoiceSource(s), String(s)).toBe(true);
    }
    for (const s of [MOD_SRC.off, MOD_SRC.lfo1, MOD_SRC.lfo2, MOD_SRC.modWheel, MOD_SRC.random, MOD_SRC.macroA, MOD_SRC.macroB]) {
      expect(isPerVoiceSource(s), String(s)).toBe(false);
    }
  });

  it('blocks pan for a per-voice source and nothing for a global one', () => {
    expect(blockedDests(MOD_SRC.filEnv)).toEqual([MOD_DST.pan]);
    expect(blockedDests(MOD_SRC.lfo1)).toEqual([]);
    expect(blockedDests(MOD_SRC.off)).toEqual([]);
  });
});
