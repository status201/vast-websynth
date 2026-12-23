import type { Engine } from './engine';
import type { ParamBus } from '../state/params';
import { MidiSyncTransport } from './transport/sync/midi-sync-transport';
import { SustainPedal } from './sustain-pedal';
import { KeyPressure } from './key-pressure';
import { SAMPLER_SLOT_COUNT } from '../state/patterns';
import { DRUM_CHANNEL, MIDI_NOTE_SOURCE, midiInputChannel } from '../state/midi-channel';

// Every MIDI note-on and note-off is one source, MIDI_NOTE_SOURCE (voicing.md
// REQ-a-note-sounds-while-any-source-holds-it): a retriggered note-on adds no hold,
// so its single note-off — or the pedal's — still ends it.

/** The note that plays sampler slot 1 on channel 10 — C1, where GM kicks and pad banks start. */
const PAD_BASE_NOTE = 36;

/**
 * What each input port is holding, so its notes are released however they end
 * (midi-input.md REQ-a-midi-note-is-released-by-whatever-ended-it): by a note-off on a channel the filter
 * has since dropped, or by the port going away. Keys are `channel * 128 + note`.
 */
interface PortHolds {
  sounding: Map<string, Set<number>>;
  /** Who holds the sustain pedal down — only their pedal-up lifts it, and only
   *  their departure does. */
  pedal: Holder | null;
  /** Who moved the pitch bend off centre — their bend messages pass the filter
   *  until it is back, and their departure re-centres it. */
  bend: Holder | null;
}

/** A (port, channel) pair: the source a held control state belongs to. */
interface Holder { port: string; channel: number }

/** Everything the handler works with and remembers between messages. */
interface MidiInState {
  engine: Engine;
  bus: ParamBus;
  sync: MidiSyncTransport;
  pedal: SustainPedal;
  holds: PortHolds;
  pressure: KeyPressure;
  /** The last CC1, which shares `master.modWheel` with pressure (REQ-aftertouch-joins-the-mod-wheel). */
  wheel: number;
  /** Whether pressure is what `master.modWheel` last followed, so a pressure route
   *  can take the push off it once and then leave the wheel alone. */
  pushing: boolean;
  /** A program change, 0..127 (midi-program-change.md). What it picks is the UI's. */
  onProgram: (program: number) => void;
}

const holdKey = (channel: number, note: number): number => channel * 128 + note;
const channelOf = (key: number): number => Math.floor(key / 128);
const isHolder = (h: Holder | null, port: string, channel: number): boolean =>
  h !== null && h.port === port && h.channel === channel;

/**
 * Request Web MIDI and wire it up. Resolves the `MIDIAccess` on success (and
 * `null` when unavailable or denied) so `boot/start-gate.ts` can expose live port counts
 * to the Debug panel — the audio layer must never import UI, and this module
 * stays the sole owner of the handle. `onProgram` is a callback for the same reason.
 */
export async function initMIDI(
  engine: Engine, bus: ParamBus, onProgram: (program: number) => void = () => {},
): Promise<MIDIAccess | null> {
  const nav = navigator as unknown as {
    requestMIDIAccess?: (options?: { sysex?: boolean }) => Promise<MIDIAccess>;
  };
  if (!nav.requestMIDIAccess) {
    console.info('[MIDI] Web MIDI not available in this browser.');
    return null;
  }
  try {
    // Explicit non-sysex request; the browser may still show a permission
    // prompt (Chrome ≥124 gates all MIDI access) — denial lands in the catch.
    const access = await nav.requestMIDIAccess({ sysex: false });
    // This module is the sole owner of the MIDIAccess handler properties
    // (onmidimessage/onstatechange are single-assignment); the sync transport
    // is *fed* from here rather than wiring its own handlers.
    const sync = new MidiSyncTransport(access);
    engine.sync.addTransport('midi', sync);
    const m: MidiInState = {
      engine, bus, sync,
      pedal: new SustainPedal(),
      holds: { sounding: new Map(), pedal: null, bend: null },
      pressure: new KeyPressure(),
      wheel: 0,
      pushing: false,
      onProgram,
    };
    const wire = (input: MIDIInput) => {
      input.onmidimessage = (ev: MIDIMessageEvent) => handleMessage(ev, input.id, m);
    };
    access.inputs.forEach(wire);
    access.onstatechange = () => {
      releaseVanishedPorts(access, m);
      access.inputs.forEach(wire);
      sync.refreshPorts();
    };
    return access;
  } catch (err) {
    console.warn('[MIDI] requestMIDIAccess failed:', err);
    return null;
  }
}

/**
 * Release whatever a port that has gone away was holding. Browsers differ on
 * whether an unplugged input leaves `access.inputs` or stays in it as
 * `disconnected`, so both count — and the live list is consulted rather than the
 * event's `port`, which tells nothing about a second port that left alongside.
 */
function releaseVanishedPorts(access: MIDIAccess, m: MidiInState): void {
  const { holds } = m;
  for (const [portId, keys] of holds.sounding) {
    const port = access.inputs.get(portId);
    if (port && port.state !== 'disconnected') continue;
    holds.sounding.delete(portId);
    m.bus.noteBatch(() => {
      // If its pedal is the one down, lift it first, flushing what it deferred, so
      // the keys below are released once rather than deferred again. A pedal held
      // on a device still plugged in stays down, and goes on sustaining them.
      if (holds.pedal?.port === portId) liftPedal(m);
      for (const key of keys) keyUp(m, portId, key);
      m.bus.releaseLatched(MIDI_NOTE_SOURCE); // note-latch.md REQ-midi-can-end-its-latched-notes
    });
    if (holds.bend?.port === portId) centreBend(m);
    if (m.pressure.clearPort(portId)) sharePressure(m);
  }
}

function liftPedal(m: MidiInState): void {
  m.holds.pedal = null;
  setPedal(m, false);
}

function setPedal(m: MidiInState, down: boolean): void {
  const notes = m.pedal.setPedal(down);
  if (notes.length === 0) return;
  m.bus.noteBatch(() => { for (const note of notes) m.bus.noteOff(note, MIDI_NOTE_SOURCE); });
}

function centreBend(m: MidiInState): void {
  m.holds.bend = null;
  m.bus.set('master.pitchBend', 0);
}

/** A held key came up: released, or sustained by the pedal or by Latch and so no
 *  longer pressed (REQ-pressure-belongs-to-its-keys). */
function keyUp(m: MidiInState, portId: string, key: number): void {
  const note = key % 128;
  const pressed = m.pressure.releaseKey(portId, key);
  const sounds = !noteOff(note, m) || m.bus.isLatched(note, MIDI_NOTE_SOURCE);
  if (sounds && m.engine.pressureRouted) m.engine.setKeyPressure(note, 0);
  if (pressed) sharePressure(m);
}

/** Send this port's held keys on `channel` their pressure, while a route reads it. */
function pressKeys(m: MidiInState, portId: string, channel: number): void {
  if (!m.engine.pressureRouted) return;
  for (const key of m.holds.sounding.get(portId) ?? []) {
    if (channelOf(key) === channel) m.engine.setKeyPressure(key % 128, m.pressure.of(portId, key));
  }
}

/** The strongest pressure changed: it goes to the arp's voices while a route reads
 *  pressure, and otherwise to the wheel. */
function sharePressure(m: MidiInState): void {
  const routed = m.engine.pressureRouted;
  m.engine.setPoolPressure(routed ? m.pressure.strongest() : 0);
  if (!routed || m.pushing) writeWheel(m);
}

/** The larger of CC1 and the strongest unrouted pressure (REQ-aftertouch-joins-the-mod-wheel). */
function writeWheel(m: MidiInState): void {
  const push = m.engine.pressureRouted ? 0 : m.pressure.strongest();
  m.pushing = push > 0;
  m.bus.set('master.modWheel', Math.max(m.wheel, push));
}

/** The channel mode messages a sender lets go with; CC124–127 imply All Notes Off. */
const ALL_SOUND_OFF = 120;
const RESET_CONTROLLERS = 121;
const ALL_NOTES_OFF = 123;

const isChannelMode = (cc: number): boolean =>
  cc === ALL_SOUND_OFF || cc === RESET_CONTROLLERS || cc >= ALL_NOTES_OFF;

/**
 * Let go of what one (port, channel) holds (midi-input.md
 * REQ-channel-mode-messages-release-and-reset). Never `engine.panic()`: that would
 * stop the transport and take the sequencer's notes along.
 */
function letGo(cc: number, portId: string, channel: number, m: MidiInState): void {
  const { holds } = m;
  // The pedal first, as for an unplugged port: the keys are then released, not deferred.
  if (cc < ALL_NOTES_OFF && isHolder(holds.pedal, portId, channel)) liftPedal(m);
  if (cc === RESET_CONTROLLERS) {
    if (isHolder(holds.bend, portId, channel)) centreBend(m);
    if (m.pressure.clearChannel(portId, channel)) {
      pressKeys(m, portId, channel);
      sharePressure(m);
    }
    return;
  }
  for (const key of holds.sounding.get(portId) ?? []) {
    if (channelOf(key) !== channel) continue;
    holds.sounding.get(portId)!.delete(key);
    keyUp(m, portId, key);
  }
  // A latched note has no holder left, so only the listened channel can end it
  // (note-latch.md REQ-midi-can-end-its-latched-notes).
  const wanted = midiInputChannel();
  if (cc === ALL_SOUND_OFF && (wanted === 0 || wanted === channel)) m.bus.releaseLatched(MIDI_NOTE_SOURCE);
}

function handleMessage(ev: MIDIMessageEvent, portId: string, m: MidiInState): void {
  const { engine, bus, sync, holds } = m;
  const data = ev.data;
  if (!data || data.length < 1) return;
  // System Real-Time (0xF8..0xFF) first: single-byte messages that must never
  // reach the channel-voice mask below (0xF8 & 0xF0 = 0xF0 would mis-dispatch).
  if (data[0]! >= 0xf8) {
    sync.handleRealtimeByte(data[0]!, ev.timeStamp);
    return;
  }
  // Song Position Pointer (0xF2, System Common, 3 bytes): a slave joining
  // mid-song seeks to this beat. Routed before the & 0xf0 mask (midi-clock-sync
  // REQ-song-position-pointer-jumps-the-slave); 14-bit beat = (msb << 7) | lsb, one beat = 6 clocks = one 16th.
  if (data[0] === 0xf2) {
    sync.handleSongPosition(((data[2] ?? 0) << 7) | (data[1] ?? 0), ev.timeStamp);
    return;
  }
  const status = data[0]! & 0xf0;
  const channel = (data[0]! & 0x0f) + 1; // 1-based, as players name channels
  const d1 = data[1] ?? 0;
  const d2 = data[2] ?? 0;

  // Channel 10 is the sampler's pads and nothing else (midi-input.md
  // REQ-channel-ten-plays-the-sampler): C1 upward are slots 1..8, velocity-sensitive.
  if (channel === DRUM_CHANNEL) {
    if (status === 0x90 && d2 > 0) {
      const slot = d1 - PAD_BASE_NOTE;
      if (slot >= 0 && slot < SAMPLER_SLOT_COUNT) engine.sampler.triggerSlot(slot, d2 / 127);
    }
    return;
  }
  // Every port that sends channel messages is remembered, notes or not, so one
  // that only bent the pitch still re-centres it when it goes.
  let held = holds.sounding.get(portId);
  if (!held) holds.sounding.set(portId, (held = new Set()));
  const isOff = status === 0x80 || (status === 0x90 && d2 === 0);
  // A note-off for a note this port sounded is honoured whatever the filter now
  // says — the channel may have changed since its note-on
  // (REQ-a-midi-note-is-released-by-whatever-ended-it).
  const key = holdKey(channel, d1);
  if (isOff && held.delete(key)) {
    keyUp(m, portId, key);
    return;
  }
  // So is a "let go" from a pair that holds something, before the filter for the same reason.
  if (status === 0xb0 && isChannelMode(d1)) bus.noteBatch(() => letGo(d1, portId, channel, m));
  // Likewise the pedal's, the bend's and a press's holder, until they let go: a
  // pedal-up, a bend back to centre or a pressure back to 0 from a channel the
  // filter has since dropped.
  const lettingGo = (status === 0xb0 && d1 === 64 && isHolder(holds.pedal, portId, channel))
    || (status === 0xe0 && isHolder(holds.bend, portId, channel))
    || (status === 0xd0 && m.pressure.channelPressed(portId, channel))
    || (status === 0xa0 && held.has(key));
  // The synth's channel (REQ-the-midi-input-channel-is-selectable): 0 is omni.
  const wanted = midiInputChannel();
  if (!lettingGo && wanted !== 0 && channel !== wanted) return;

  switch (status) {
    case 0x90: // Note on (vel 0 = note off, so it obeys the pedal too)
      if (d2 === 0) noteOff(d1, m);
      else {
        held.add(key);
        m.pedal.noteOn(d1);
        bus.noteOn(d1, d2 / 127, MIDI_NOTE_SOURCE);
        // Struck on a channel already pressed: it starts at that pressure.
        if (m.pressure.of(portId, key) > 0) pressKeys(m, portId, channel);
      }
      break;
    case 0x80: // Note off
      noteOff(d1, m);
      break;
    case 0xa0: // Polyphonic aftertouch: one key's pressure (REQ-pressure-belongs-to-its-keys)
      if (!held.has(key)) break;
      m.pressure.setKey(portId, key, d2 / 127);
      pressKeys(m, portId, channel);
      sharePressure(m);
      break;
    case 0xb0: // CC
      if (d1 === 64) holds.pedal = d2 >= 64 ? { port: portId, channel } : null;
      handleCC(d1, d2, m);
      break;
    case 0xc0: // Program change (REQ-a-program-follows-the-midi-in-channel)
      m.onProgram(d1);
      break;
    case 0xd0: // Channel aftertouch: every key this channel holds
      m.pressure.setChannel(portId, channel, d1 / 127);
      pressKeys(m, portId, channel);
      sharePressure(m);
      break;
    case 0xe0: // Pitch bend
      {
        const raw = (d2 << 7) | d1; // 0..16383, 8192 = center
        bus.set('master.pitchBend', (raw - 8192) / 8192);
        holds.bend = raw === 8192 ? null : { port: portId, channel };
      }
      break;
  }
}

/** A note-off routed through the sustain pedal (midi-input.md REQ-the-sustain-pedal-is-midi-layer):
 *  deferred while the pedal is down (false), delivered otherwise (true). */
function noteOff(note: number, m: MidiInState): boolean {
  if (!m.pedal.noteOff(note)) return false;
  m.bus.noteOff(note, MIDI_NOTE_SOURCE);
  return true;
}

function handleCC(cc: number, value: number, m: MidiInState): void {
  const { bus } = m;
  const n = value / 127;
  switch (cc) {
    case 1:
      m.wheel = n;
      writeWheel(m);
      break;
    case 7: bus.set('master.volume', n); break;
    case 11: bus.set('master.expression', n); break; // REQ-cc11-is-expression
    case 64: // Sustain pedal: >= 64 down; release flushes deferred note-offs
      setPedal(m, value >= 64);
      break;
    case 71: bus.set('filter.resonance', n * 4.2); break;
    case 74: bus.set('filter.cutoff', 30 + n * 100); break;
    case RESET_CONTROLLERS: // the gestures without a holder; `letGo` did the rest
      m.wheel = 0;
      writeWheel(m);
      bus.set('master.expression', 1);
      break;
  }
}
