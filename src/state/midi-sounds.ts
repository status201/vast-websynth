// The sounds taught to MIDI programs (midi-program-change.md
// REQ-taught-sounds-are-stored-by-name): program, as the wire counts it (0..127),
// to a preset's name.
import { cleanName } from './names';
import { readPref, writePref } from './prefs';

const KEY = 'websynth.midi.sounds';
/** 0..127 as JSON writes it, so "04" and "4" are never two keys for one program. */
const PROGRAM_RE = /^(0|[1-9]\d{0,2})$/;

/** The validator: a stored value is untrusted. Anything unreadable is no assignments. */
export function parseMidiSounds(raw: string | null): Map<number, string> {
  const out = new Map<number, string>();
  if (raw === null) return out;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return out; }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return out;
  for (const [key, value] of Object.entries(data)) {
    if (!PROGRAM_RE.test(key) || Number(key) > 127 || typeof value !== 'string') continue;
    const name = cleanName(value);
    if (name) out.set(Number(key), name);
  }
  return out;
}

export const readMidiSounds = (): Map<number, string> => parseMidiSounds(readPref(KEY));

export function writeMidiSounds(sounds: ReadonlyMap<number, string>): void {
  writePref(KEY, JSON.stringify(Object.fromEntries(sounds)));
}
