import type { PatternStore } from '../state/patterns';
import type { Arrangement } from '../audio/transport/arrangement';
import type { Clock } from '../audio/transport/clock';
import type { TransportLoop } from '../audio/transport/transport-loop';
import type { StepRouter } from '../audio/transport/clock';
import type { Performance } from '../audio/transport/performance';
import type { StepSequencer } from '../audio/transport/sequencer';
import type { DrumMachine } from '../audio/transport/drum-machine';
import type { SamplerMachine } from '../audio/transport/sampler-machine';
import type { MotionMachine } from '../audio/transport/motion-machine';
import type { RecorderController } from '../audio/recorder/recorder-controller';
import type { BankRenderController } from '../audio/recorder/bank-render';
import type { ClipPreview } from '../audio/recorder/clip-preview';
import type { SyncController } from '../audio/transport/sync/sync-controller';
import type { WifiLink } from '../audio/transport/sync/wifi-sync';
import type { Compressor } from '../audio/effects/compressor';
import type { Limiter } from '../audio/effects/limiter';
import type { IosAudioDiagnostics } from '../audio/ios-audio-session';
import type { MediaSessionDiagnostics } from '../audio/media-session';
import type { WatchdogDiagnostics } from '../audio/background-watchdog';
import type { AudioRecoveryState } from '../audio/engine';

/**
 * The UI's narrow view of the `Engine` (ADR-009). UI panels/components depend on
 * this interface instead of the concrete `Engine`, so Engine's internals
 * (voices, LFO, Polyphony, LaneMixer, the bus nodes, subscribeParams) stay
 * invisible to the UI. The UI owns this contract; `Engine` satisfies it
 * **structurally** (no `implements`, so `src/audio` never imports `src/ui`) —
 * the check fires where `main.ts` passes the real `Engine` to `mountApp` /
 * `installShortcuts`.
 *
 * Scalar params still flow UI→audio through `ParamBus` (architecture REQ-ui-and-audio-never-call-each-other); this
 * facade is only for the non-param interactions: transport, pattern grids, the
 * recorder, GR meters, and sample decode/preview.
 */
export interface StudioApi {
  /** Step grids (4 seq + 4 drum + 4 sampler + 4 motion banks) and sample-name metadata. */
  readonly patterns: PatternStore;
  /** Song arrangement: the chain lanes (seq / drum / sampler / motion). */
  readonly arrangement: Arrangement;
  /** Look-ahead transport clock (toggle / playing / onTick / onStart / onStop). */
  readonly clock: Clock;
  /** The Song transport's loop: Loop on/off, the range, a pending pick
   *  (transport-loop.md). The wrap's guard lives where the jump happens, in the
   *  engine's loop driver — the UI only checks `canSeek()` to stay honest. */
  readonly loop: TransportLoop;
  /** Live DJ/performance FX (fill, stutter, drop, tape stop). */
  readonly perf: Performance;
  /** Step sequencer (onNote / onStep). */
  readonly seq: StepSequencer;
  /** Drum machine (triggerTrack / onStep). */
  readonly drums: DrumMachine;
  /** One-shot sampler (setBuffer / buffers / triggerSlot / onStep). */
  readonly sampler: SamplerMachine;
  /** Motion sequencer — XY param automation (onStep for the playhead). */
  readonly motion: MotionMachine;
  /** Audio capture — the export pass and the manual take's phase machine
   *  (exportSong / startManual… / saveTake / phase / onPhase). */
  readonly recorder: RecorderController;
  /** Resample the seq edit bank into a bar-exact buffer (render / onState). */
  readonly bankRender: BankRenderController;
  /** The sample editor's audition player, with the slot's edges (play / stop / playing). */
  readonly clipPreview: ClipPreview;
  /** MIDI clock sync master/slave (mode / setMode / status / onStatus). */
  readonly sync: SyncController;
  /** WebRTC WiFi sync transport — drives the pair modal (webrtc-sync.md). */
  readonly rtcSync: WifiLink;
  /** Pre-master analyser tap for the scope (mono down-mix). */
  readonly analyser: AnalyserNode;
  /** Per-channel pre-master analyser taps for the scope's stereo view. */
  readonly analyserL: AnalyserNode;
  readonly analyserR: AnalyserNode;
  /** AudioContext — for sample decode, mic capture, and preview playback. */
  readonly ctx: AudioContext;
  /** Drum-bus compressor; UI reads its gain reduction via `onGr`. */
  readonly drumComp: Compressor;
  /** Master-bus compressor; UI reads its gain reduction via `onGr`. */
  readonly masterComp: Compressor;
  /** Master limiter, the last stage (master-limiter.md); UI reads its gain reduction via `onGr`. */
  readonly masterLimit: Limiter;

  /** iOS audio-session diagnostics (inert off iOS); read by the Debug panel. */
  readonly iosAudio: IosAudioDiagnostics;

  /** Android Media Session keep-alive diagnostics (inert off Android). */
  readonly mediaSession: MediaSessionDiagnostics;

  /** Background-audio watchdog readings — underruns while hidden, and any suspends. */
  readonly backgroundAudio: WatchdogDiagnostics;

  /**
   * Whether a resume failed and the app is waiting for a real user gesture
   * (audio-lifecycle.md REQ-a-resume-that-does-not-take-is-retried/REQ-a-stuck-context-is-visible). Read by the Debug panel's context row.
   */
  readonly audioRecovery: AudioRecoveryState;

  /**
   * Whether the browser let the AudioContext start without a user gesture
   * (audio-lifecycle.md REQ-the-gesture-is-required-only-when-required). Decides whether the "Tap to start" modal is
   * shown at all; read by the Debug panel's context row.
   */
  readonly autoplayAllowed: boolean;

  /**
   * Run `fn` once on the next real user gesture anywhere; returns a disarm
   * (audio-lifecycle.md REQ-post-gesture-work-is-deferred). The auto-start path uses it for the work that
   * wants a gesture but is not about the AudioContext — Web MIDI's permission
   * prompt and the Android keep-alive retry.
   */
  onFirstGesture(fn: () => void): () => void;

  /**
   * Bar length in 16th ticks, as `transport.beats` + `transport.beatUnit`
   * currently resolve it (meter.md REQ-bar-ticks-is-the-arrangement-bar-line). Read by the ruler, the `bar.step`
   * readout and the export estimate, so every surface measures a bar exactly
   * the way the transport does — deriving it twice is how they drift.
   */
  readonly barTicks: number;
  /** One beat in 16th ticks (`transport.beatUnit`) — the metronome's beat
   *  (metronome.md REQ-beats-follow-the-transport-while-playing). */
  readonly beatTicks: number;

  /** Stop the transport and silence every voice (Panic / Esc). */
  panic(): void;
  /**
   * Move the playhead to an absolute 16th; `false` when refused (slaved, or a
   * capture is in flight — transport-position.md REQ-seeking-is-refused-in-three-states/REQ-one-seek-entry-point). UI surfaces call
   * this, never `clock.seek`, so the guard lives in exactly one place (the
   * sync-master announce follows from `clock.onSeek`).
   */
  seekTo(step: number): boolean;
  /** Whether `seekTo` would be accepted — for disabling controls up front. */
  canSeek(): boolean;
  /** A slot in the clock's router chain, after the loop's — the playlist's handover
   *  takes one (playlist-playback.md REQ-the-handover-costs-nothing-unless-armed). */
  stepRouterSlot(): (router: StepRouter | null) => void;
  /**
   * Fade every sampler one-shot still sounding out over one bar of the current
   * tempo and meter — the song hand-over, asked before a new song is applied
   * (sampler.md REQ-a-song-change-fades-outgoing-one-shots).
   */
  fadeOutOneShots(): void;
  /** Resume the AudioContext from within a user gesture. */
  resume(): Promise<void>;
  /**
   * Suspend the context *deliberately* (the Debug panel's Suspend). Distinct
   * from `ctx.suspend()`: this is what tells the automatic re-arm to leave it
   * alone (audio-lifecycle.md REQ-an-unasked-suspension-is-recovered).
   */
  suspendForDebug(): Promise<void>;
  /**
   * Subscribe to "audio is stuck and needs a tap" (audio-lifecycle.md REQ-a-stuck-context-is-visible).
   * Returns an unsubscribe. The Engine never touches the DOM — this is the
   * seam the toast hangs off (ADR-001).
   */
  onAudioBlocked(fn: (blocked: boolean) => void): () => void;
}
