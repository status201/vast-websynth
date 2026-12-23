// What `AudioWorkletGlobalScope` gives `public/worklets/*.js`: TypeScript's own libs
// leave it out. Read by `tsconfig.worklets.json` only, and kept outside `src/` so
// the app's code cannot reach for a global that exists on the audio thread alone.

declare const sampleRate: number;
declare const currentFrame: number;
declare const currentTime: number;
/** Absent where the render quantum cannot be changed; always 128 there. */
declare const renderQuantumSize: number | undefined;

declare abstract class AudioWorkletProcessor {
  constructor(options?: AudioWorkletNodeOptions);
  readonly port: MessagePort;
}

declare function registerProcessor(
  name: string,
  processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void;
