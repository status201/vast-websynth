import { midiProgramTarget, setMidiProgramTarget, type MidiProgramTarget } from '../state/midi-program';
import { readMidiSounds, writeMidiSounds } from '../state/midi-sounds';
import { entryKey } from '../state/playlists';
import { Presets } from '../state/preset';
import type { PresetSession } from '../state/preset-session';
import { createButton } from './components/button';
import { Dropdown } from './components/dropdown';
import { openMidiSoundsDialog, type SoundTeacher } from './components/midi-sounds-dialog';
import { showToast } from './components/toast';
import { playlistRuntime, type PlaylistRuntime, type PlaylistRuntimeDeps } from './playlist/playlist-runtime';
import switchStyles from './styles/switch.module.css';
import songStyles from './styles/song-panel.module.css';
import styles from './styles/midi-programs.module.css';

/**
 * What a MIDI program change picks, and the picker that says so
 * (midi-program-change.md). One per app, loaded by the door
 * (midi-program-door.ts) when a MIDI input is first seen.
 */
export interface MidiProgramsDeps extends PlaylistRuntimeDeps {
  session: PresetSession;
}

export interface MidiPrograms {
  /** The Programs picker and its Assign… button, for the Sync section. */
  el: HTMLElement;
  pick(program: number): void;
}

const OFF = 'Off';
const SOUNDS = 'Sounds';

export function createMidiPrograms(
  deps: MidiProgramsDeps,
  { store, player }: Pick<PlaylistRuntime, 'store' | 'player'> = playlistRuntime(deps),
): MidiPrograms {
  const { engine, bridge, session } = deps;
  const sounds = readMidiSounds();
  let teacher: SoundTeacher | null = null;

  const listOf = (target: MidiProgramTarget) =>
    (target.startsWith('list:') ? store.get(target.slice(5)) : undefined);

  // ---- the picker (REQ-programs-pick-one-kind-of-thing) ----
  const el = document.createElement('span');
  el.className = styles.controls!;
  const label = document.createElement('span');
  label.className = songStyles.ioLabel!;
  label.textContent = 'Programs:';
  const picker = new Dropdown([OFF, SOUNDS], OFF);
  picker.el.dataset.testid = 'sync-programs';
  picker.el.title = 'What a MIDI program change picks: a sound you assigned, or a song in a playlist';
  const assign = createButton({
    label: 'Assign…',
    className: switchStyles.root!,
    testId: 'sync-programs-assign',
    title: 'Choose which sound each program change brings up',
    onClick: () => {
      teacher ??= openMidiSoundsDialog({
        session,
        sounds,
        save: () => writeMidiSounds(sounds),
        pickPreset: (name) => bridge.pickPreset(name),
        onClose: () => { teacher = null; },
      });
    },
  });
  el.append(label, picker.el, assign);

  /** What each option sets. The prefix keeps a playlist called "Off" from being Off. */
  let targets = new Map<string, MidiProgramTarget>();
  const paint = (): void => {
    targets = new Map([[OFF, 'off'], [SOUNDS, 'sounds']]);
    for (const p of store.all()) {
      const option = `Playlist: ${p.name}`;
      if (!targets.has(option)) targets.set(option, `list:${p.id}`);
    }
    const target = midiProgramTarget();
    const list = listOf(target);
    picker.setOptions([...targets.keys()]);
    // A deleted playlist reads as Off; the stored target stays, for Delete's Undo.
    picker.setValue(target === 'sounds' ? SOUNDS : list ? `Playlist: ${list.name}` : OFF);
    assign.hidden = target !== 'sounds';
  };
  picker.onChange((option) => {
    setMidiProgramTarget(targets.get(option) ?? 'off');
    paint();
  });
  store.onChange(paint);
  paint();

  // ---- the pick ----
  const pickSound = (program: number): void => {
    const name = sounds.get(program);
    if (name === undefined) return;
    // Already chosen, edited or not: a DAW repeats its program on every start.
    if (session.label === name && session.songSound?.name !== name) return;
    if (!Presets.list().includes(name)) {
      showToast({ message: `Program ${program + 1}: the sound “${name}” is no longer there`, testId: 'midi-program-toast' });
      return;
    }
    bridge.pickPreset(name);
  };

  return {
    el,
    pick(program) {
      if (teacher) { teacher.teach(program); return; }
      // REQ-a-program-never-spoils-a-render
      if (engine.recorder.isExporting() || engine.bankRender.isRendering()) return;
      const target = midiProgramTarget();
      if (target === 'sounds') { pickSound(program); return; }
      const list = listOf(target);
      const entry = list?.entries[program];
      if (list && entry) void player.select(list.id, entryKey(entry.ref));
    },
  };
}
