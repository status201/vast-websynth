import { midiProgramTarget } from '../state/midi-program';
import { loadSurface } from './components/lazy-load-toast';
import type { MidiPrograms, MidiProgramsDeps } from './midi-programs';

/**
 * What is at boot of the MIDI programs (midi-program-change.md
 * REQ-programs-cost-nothing-until-a-keyboard-is-there): the setting's reader and
 * this. Off returns at once; anything else loads the rest once.
 */
export interface MidiProgramDoor {
  /** A program change arrived, 0..127. */
  pick(program: number): void;
  /** The picker for the Sync section; null when it would not load. */
  controls(): Promise<HTMLElement | null>;
}

export function createMidiProgramDoor(deps: MidiProgramsDeps): MidiProgramDoor {
  let programs: MidiPrograms | null = null;
  let loading = false;
  let newest = 0;
  const load = (): Promise<MidiPrograms> =>
    import('./midi-programs').then((m) => (programs ??= m.createMidiPrograms(deps)));

  const pick = (program: number): void => {
    if (midiProgramTarget() === 'off') return;
    if (programs) { programs.pick(program); return; }
    newest = program;
    if (loading) return; // a burst loads once, and the newest wins
    loading = true;
    void loadSurface('MIDI programs', load, () => pick(newest)).then((p) => {
      loading = false;
      p?.pick(newest);
    });
  };

  return {
    pick,
    // Nobody asked for this one, so a failure is quiet; the next input tries again.
    controls: () => load().then((p) => p.el, () => null),
  };
}
