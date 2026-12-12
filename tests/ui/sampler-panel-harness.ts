// The real sampler panel over a stub engine, shared by the panel's tests
// (sampler.md, sampler-slot-drop.md). Not a test file: no `describe` here.
import { vi } from 'vitest';
import { buildSamplerPanel } from '../../src/ui/panels/sampler-panel';
import { PatternStore } from '../../src/state/patterns';
import { PatternUndo } from '../../src/state/pattern-undo';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { UiBridge } from '../../src/ui/ui-bridge';
import type { StudioApi } from '../../src/ui/studio-api';

/** A mono AudioBuffer stand-in with real samples, so FIT has something to stretch. */
export function fakeBuffer(seconds: number, sampleRate = 48000): AudioBuffer {
  const length = Math.round(seconds * sampleRate);
  const data = new Float32Array(length).map((_, i) => Math.sin(i / 20) * 0.5);
  return {
    length, sampleRate, duration: length / sampleRate, numberOfChannels: 1,
    getChannelData: () => data,
  } as unknown as AudioBuffer;
}

export function harness() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  const buffers: (AudioBuffer | null)[] = Array(8).fill(null);
  const bufferListeners = new Set<(s: number) => void>();
  const noop = () => () => {};
  const lane = () => ({ enabled: false, steps: [0], transpose: [0] });
  // decodeAudioData resolves when the TEST says so, in any order.
  const decodes: Array<(b: AudioBuffer) => void> = [];
  const engine = {
    patterns,
    barTicks: 16,
    clock: { bpm: 120, playing: false, step: 0, cue: 0, sixteenthDuration: () => 0.125, onTick: noop, onStart: noop, onStop: noop, onSeek: noop },
    // The playhead ruler's slice — read at build, never exercised here.
    sync: { onStatus: noop },
    recorder: { onPhase: noop },
    bankRender: { onState: noop },
    canSeek: () => true,
    seekTo: () => true,
    arrangement: {
      seqPlayBank: 0, drumPlayBank: 0, samplerPlayBank: 0, motionPlayBank: 0,
      seqResting: false, drumResting: false, samplerResting: false, motionResting: false,
      onChange: noop,
      songBars: () => 1,
      loopTicks: () => 0,
      seq: lane(), drum: lane(), sampler: lane(), motion: lane(),
      seqChainPos: 0, drumChainPos: 0, samplerChainPos: 0, motionChainPos: 0,
    },
    sampler: {
      buffers,
      setBuffer: (slot: number, b: AudioBuffer | null) => { buffers[slot] = b; bufferListeners.forEach((l) => l(slot)); },
      onBufferChange: (l: (s: number) => void) => { bufferListeners.add(l); return () => bufferListeners.delete(l); },
      triggerSlot: vi.fn(),
      onStep: noop,
      lane: { cells: 16, rate: 2 },
    },
    drums: { onStep: noop },
    seq: { onStep: noop },
    motion: { onStep: noop },
    ctx: {
      sampleRate: 48000,
      decodeAudioData: () => new Promise<AudioBuffer>((res) => { decodes.push(res); }),
      createBuffer: (ch: number, length: number, sampleRate: number) => {
        const chans = Array.from({ length: ch }, () => new Float32Array(length));
        return {
          length, sampleRate, duration: length / sampleRate, numberOfChannels: ch,
          getChannelData: (i: number) => chans[i]!,
          copyToChannel: (src: Float32Array, i: number) => chans[i]!.set(src),
        } as unknown as AudioBuffer;
      },
    },
  } as unknown as StudioApi;
  const panel = buildSamplerPanel(bus, engine, new PatternUndo(patterns), new UiBridge());
  document.body.appendChild(panel.el);
  return { engine, buffers, decodes, patterns, panel, bus };
}

/** Choose a file on slot `slot`'s hidden input and fire its change. */
export function pick(slot: number, name: string): void {
  const input = document.querySelector<HTMLInputElement>(`[data-testid="sampler-file-${slot}"]`)!;
  const file = new File([new Uint8Array(8)], name);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

export const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
