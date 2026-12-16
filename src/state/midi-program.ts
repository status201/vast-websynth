// What a MIDI program change picks (midi-program-change.md
// REQ-programs-pick-one-kind-of-thing). Device-scoped like the MIDI in channel: it
// describes the rig, not the song. A leaf module, read at boot by the door, so it
// knows nothing of the playlists: whether `list:<id>` still exists is asked where
// the store is.
import { readPref, writePref } from './prefs';

/** Nothing, the taught sounds, or one playlist's rows. */
export type MidiProgramTarget = 'off' | 'sounds' | `list:${string}`;

const KEY = 'websynth.midi.program';
const LIST_RE = /^list:[a-z0-9]{1,16}$/;
let current: MidiProgramTarget | null = null;

/** A stored value is untrusted: anything that names no target is Off. */
function valid(v: string | null): MidiProgramTarget {
  return v === 'sounds' || (v !== null && LIST_RE.test(v)) ? (v as MidiProgramTarget) : 'off';
}

export function midiProgramTarget(): MidiProgramTarget {
  current ??= valid(readPref(KEY));
  return current;
}

export function setMidiProgramTarget(target: MidiProgramTarget): void {
  current = valid(target);
  writePref(KEY, current); // blocked storage: session-only
}

/** Test seam: forget the cached value so the next read goes back to storage. */
export function resetMidiProgramTargetForTests(): void {
  current = null;
}
