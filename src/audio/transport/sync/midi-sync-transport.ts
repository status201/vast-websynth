import type { SyncMessage, SyncTransport } from './sync-types';
import { ListenerSet } from '../../../utils/listeners';

/**
 * Web MIDI implementation of `SyncTransport` — a dumb byte↔message mapper.
 * All timing math lives in the transport-agnostic sync core; this class only
 * turns `SyncMessage`s into MIDI bytes and back.
 *
 * Ownership: `midi.ts` is the sole owner of the shared `MIDIAccess`
 * (`onmidimessage`/`onstatechange` are single-assignment properties — a second
 * owner would silently clobber it). It *feeds* this transport: real-time bytes
 * via `handleRealtimeByte`, Song Position (0xF2) via `handleSongPosition`, port
 * changes via `refreshPorts`.
 *
 * Sending broadcasts to **every** output (no port picker in v1); `atMs` is a
 * performance.now()-domain timestamp — `MIDIOutput.send` schedules future
 * timestamps with hardware timing, and a past/omitted one sends immediately.
 * `tempo` has **no MIDI byte** (MIDI carries tempo implicitly in pulse spacing),
 * so it is dropped on the wire — the WebRTC transport carries it (webrtc-sync.md).
 */

const MSG_FOR: Record<number, SyncMessage> = {
  0xf8: { type: 'pulse' },
  0xfa: { type: 'start' },
  0xfb: { type: 'continue' },
  0xfc: { type: 'stop' },
};

export class MidiSyncTransport implements SyncTransport {
  private readonly messageListeners = new ListenerSet<[msg: SyncMessage, receivedAtMs: number]>();
  private readonly portListeners = new ListenerSet();

  constructor(private readonly access: MIDIAccess) {}

  send(msg: SyncMessage, atMs?: number): void {
    const data = encode(msg);
    if (!data) return; // 'tempo' / 'meter' have no MIDI representation
    // A note is played now, not on the clock's schedule (sync-note-forwarding.md).
    if (msg.type === 'note') atMs = undefined;
    this.access.outputs.forEach((out) => {
      try {
        out.send(data, atMs);
      } catch {
        /* a port can disconnect between statechange events — non-fatal */
      }
    });
  }

  /** Best-effort cancel of queued future-timestamped sends (midi-clock-sync
   *  REQ-master-flush-is-best-effort): without it, a stale idle/run pulse tail can trail an immediate
   *  0xFA/0xFC on the wire. `MIDIOutput.clear()` may be unimplemented
   *  (Chromium) or the port gone — both non-fatal. */
  flush(): void {
    this.access.outputs.forEach((out) => {
      try {
        // Not yet in TS's DOM lib (nor implemented everywhere) — hence the cast.
        (out as MIDIOutput & { clear?: () => void }).clear?.();
      } catch {
        /* clear() unsupported / port disconnected — best-effort only */
      }
    });
  }

  onMessage(cb: (msg: SyncMessage, receivedAtMs: number) => void): () => void {
    return this.messageListeners.add(cb);
  }

  /** Fed by midi.ts with any status byte >= 0xF8. Unknown ones (clock tick
   *  request 0xF9, active sensing 0xFE, reset 0xFF) are ignored. */
  handleRealtimeByte(byte: number, timeStampMs: number): void {
    const msg = MSG_FOR[byte];
    if (!msg) return;
    this.emit(msg, timeStampMs);
  }

  /** Fed by midi.ts for a 0xF2 Song Position Pointer (System Common). `beat` is
   *  the reassembled 14-bit MIDI beat (one beat = 6 clocks = one 16th). */
  handleSongPosition(beat: number, timeStampMs: number): void {
    this.emit({ type: 'songposition', beat: beat & 0x3fff }, timeStampMs);
  }

  /** Fed by midi.ts on `statechange` — port counts feed the status line. */
  refreshPorts(): void {
    this.portListeners.emit();
  }

  ports(): { ins: number; outs: number } {
    return { ins: this.access.inputs.size, outs: this.access.outputs.size };
  }

  onPortsChange(cb: () => void): () => void {
    return this.portListeners.add(cb);
  }

  private emit(msg: SyncMessage, at: number): void {
    this.messageListeners.emit(msg, at);
  }
}

/** Map a message to its MIDI byte(s), or `null` when it has no MIDI form. */
function encode(msg: SyncMessage): number[] | null {
  switch (msg.type) {
    case 'tempo': return null;
    case 'meter': return null;  // no MIDI real-time message carries a meter
    case 'songposition': return [0xf2, msg.beat & 0x7f, (msg.beat >> 7) & 0x7f];
    case 'pulse': return [0xf8];
    case 'start': return [0xfa];
    case 'continue': return [0xfb];
    case 'stop': return [0xfc];
    // Channel 1 (sync-note-forwarding.md REQ-midi-carries-notes-on-channel-one). A note-on of
    // velocity 0 IS a note-off in MIDI, so the softest note-on is 1.
    case 'note': return msg.on
      ? [0x90, msg.note & 0x7f, Math.max(1, Math.min(127, Math.round(msg.velocity * 127)))]
      : [0x80, msg.note & 0x7f, 0];
  }
}
