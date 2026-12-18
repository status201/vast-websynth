// Which MIDI channel plays the synth (midi-input.md REQ-the-midi-input-channel-is-selectable).
//
// Device-scoped, like the sync mode: it describes the rig this browser is
// plugged into, not the song, so it is a remembered setting rather than a bus
// param that presets and songs would carry. A leaf module, so `midi.ts` (audio)
// and the Sync section (UI) both reach it without reaching each other.
import { readPref, writePref } from './prefs';

/** The note source every MIDI note-on and note-off carries (input-control.md
 *  REQ-all-input-goes-through-the-bus). Here rather than in `midi.ts` so the
 *  keyboard can light MIDI notes without importing audio code
 *  (input-control.md REQ-midi-and-peer-notes-light-their-keys). */
export const MIDI_NOTE_SOURCE = 'midi';

/** MIDI channel 10 (1-based) — the General MIDI drum channel; it plays the sampler. */
export const DRUM_CHANNEL = 10;

/** `0` = omni (every channel but 10), else a 1-based channel other than 10. */
export type MidiInputChannel = number;

const KEY = 'websynth.midi.channel';
let current: MidiInputChannel | null = null;

/** A stored value is untrusted (tampered storage): anything but a valid channel is omni. */
function valid(n: number): MidiInputChannel {
  return Number.isInteger(n) && n >= 1 && n <= 16 && n !== DRUM_CHANNEL ? n : 0;
}

export function midiInputChannel(): MidiInputChannel {
  if (current === null) {
    let stored = 0;
    stored = Number(readPref(KEY) ?? 0);
    current = valid(stored);
  }
  return current;
}

export function setMidiInputChannel(ch: MidiInputChannel): void {
  current = valid(ch);
  writePref(KEY, String(current)); // blocked storage: session-only
}

/** Test seam: forget the cached value so the next read goes back to storage. */
export function resetMidiInputChannelForTests(): void {
  current = null;
}
