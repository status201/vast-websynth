import type { SyncMode } from '../../../state/sync-mode';

export type { SyncMode };

/** A transport wire identity — the controller keys its transports by this so
 *  MIDI and WiFi coexist (a same-id add replaces). See midi-clock-sync v2. */
export type TransportId = 'midi' | 'wifi';

/**
 * The transport-sync wire vocabulary — semantic MIDI System messages,
 * deliberately *not* raw bytes: all timing math (pulse generation, tempo
 * estimation, phase correction) lives in the transport-agnostic core, and a
 * transport is a dumb message↔wire mapper. The WebRTC DataChannel transport
 * (webrtc-sync.md) sends the same variants as JSON; the MIDI transport maps
 * each to a byte where one exists (`tempo` has none — MIDI carries tempo
 * implicitly in pulse spacing — so `MidiSyncTransport.send` drops it).
 */
/**
 * How far before the first pulse at a new position a master schedules the
 * `start` / `continue` that announces it (midi-clock-sync.md
 * REQ-a-join-is-timed-by-its-first-pulse): late enough to follow every pre-jump
 * pulse on a Web MIDI wire, early enough to precede the first post-jump one. A
 * slave given the message's time adds it back to find the first step.
 */
export const JOIN_LEAD_MS = 1;

/**
 * `at` on `start` / `continue` (webrtc-sync.md REQ-a-join-carries-its-time): the
 * time the sender scheduled it for, already in the RECEIVER's performance.now()
 * domain. Only a transport that carries a schedule sets it (WiFi); MIDI
 * delivers the message at its scheduled time instead, and leaves it absent.
 */
export type SyncMessage =
  | { type: 'start'; at?: number }       // 0xFA — (re)start from step 0
  | { type: 'continue'; at?: number }    // 0xFB — resume from the last song position
  | { type: 'stop' }                     // 0xFC
  | { type: 'pulse' }                    // 0xF8, 24 PPQN
  | { type: 'tempo'; bpm: number }       // v2: explicit tempo (no MIDI byte)
  // v5: the time signature (meter.md REQ-meter-travels-on-the-wifi-wire). Like `tempo` it has no MIDI byte —
  // the real-time message set carries no meter at all — so `MidiSyncTransport`
  // drops it and only the WiFi wire delivers it. Song Position stays correct
  // either way: it counts 16ths, which is meter-neutral; what diverges without
  // this is which BAR two peers think a given 16th falls in.
  | { type: 'meter'; beats: number; unit: number }
  | { type: 'songposition'; beat: number } // 0xF2 — MIDI beat = 6 clocks = one 16th
  // A master's live key (sync-note-forwarding.md REQ-a-master-can-send-its-notes): the raw key,
  // before the scale. `velocity` is 0..1; a note-off carries 0.
  | { type: 'note'; on: boolean; note: number; velocity: number };

/** The bus note source a peer's notes play under (sync-note-forwarding.md
 *  REQ-a-slave-voices-a-peers-notes) — and the one source a master never sends back. */
export const PEER_NOTE_SOURCE = 'peer';

/**
 * A wire for sync messages. Timestamps on both sides are in the
 * `performance.now()` domain — exactly what `MIDIOutput.send(data, timestamp)`
 * takes and what `MIDIMessageEvent.timeStamp` delivers. A WebRTC transport
 * converts the sender's `performance.now()` into the receiver's domain (via a
 * clock-offset estimator) before invoking `onMessage`, so the sync core's math
 * is identical whichever transport delivers.
 */
export interface SyncTransport {
  /** Send a message, optionally scheduled at `atMs` (performance.now() domain). */
  send(msg: SyncMessage, atMs?: number): void;
  /**
   * Best-effort cancel of scheduled-but-unsent messages (midi-clock-sync
   * REQ-master-flush-is-best-effort). A transport that queues future-timestamped sends (Web MIDI)
   * implements it so the master can drop a stale pulse tail before a
   * start/stop; a transport that sends immediately (WebRTC) omits it.
   */
  flush?(): void;
  /** Subscribe to incoming messages. Returns an unsubscribe function. */
  onMessage(cb: (msg: SyncMessage, receivedAtMs: number) => void): () => void;
  ports(): { ins: number; outs: number };
  onPortsChange(cb: () => void): () => void;
}

/** Per-transport link summary for the status line. */
export interface SyncLink {
  id: TransportId;
  ins: number;
  outs: number;
}

export interface SyncStatus {
  /** The user's persisted selection — what the Sync section paints as active. */
  mode: SyncMode;
  /**
   * v4: the role **actually running** (midi-clock-sync REQ-selected-mode-versus-active-role). `'off'` while
   * the selection is *armed* but nothing is connected, so every "are we
   * slaved?" consumer reads this instead of `mode` and a pulled cable hands
   * the tempo back.
   */
  activeMode: SyncMode;
  /**
   * One entry per added transport (v2: replaces the single `ports`). Empty when
   * no transport is added yet (no Web MIDI / permission denied and no WiFi).
   */
  links: SyncLink[];
  playing: boolean;
  /** The tempo the slave is following; null unless slaved and locked. */
  followedBpm: number | null;
  /** Slave only: playing but no pulse for over a second (free-running). */
  stalled: boolean;
}
