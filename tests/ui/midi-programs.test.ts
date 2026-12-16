// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMidiPrograms, type MidiProgramsDeps } from '../../src/ui/midi-programs';
import { createPlaylistStore, newPlaylist } from '../../src/state/playlists';
import { midiProgramTarget, resetMidiProgramTargetForTests, setMidiProgramTarget } from '../../src/state/midi-program';
import { readMidiSounds, writeMidiSounds } from '../../src/state/midi-sounds';
import { PresetSession } from '../../src/state/preset-session';
import type { PlaylistPlayer } from '../../src/ui/playlist/playlist-player';
import { installLocalStorageMock } from '../storage-mock';

/** midi-program-change.md — what a program change picks, and teaching it. */

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const demo = (name: string) => ({ ref: { kind: 'demo' as const, name }, passes: 1 });

function mount() {
  const store = createPlaylistStore();
  const list = { ...newPlaylist('Gig', []), entries: [demo('A'), demo('B'), demo('C')] };
  store.add(list);
  const select = vi.fn(async () => {});
  const session = new PresetSession();
  session.setActive('basic');
  const pickPreset = vi.fn((name: string) => session.setActive(name));
  const render = { exporting: false, bank: false };
  const programs = createMidiPrograms({
    engine: {
      recorder: { isExporting: () => render.exporting },
      bankRender: { isRendering: () => render.bank },
    },
    bridge: { pickPreset },
    session,
  } as unknown as MidiProgramsDeps, { store, player: { select } as unknown as PlaylistPlayer });
  document.body.append(programs.el);
  const shown = (): string => q('sync-programs')!.querySelector('button')!.textContent!;
  const choose = (option: string): void => {
    q('sync-programs')!.querySelector('button')!.click();
    [...q('sync-programs')!.querySelectorAll<HTMLElement>('.dropdown-option')]
      .find((o) => o.textContent === option)!.click();
  };
  return { store, list, select, session, pickPreset, render, programs, shown, choose };
}

beforeEach(() => {
  document.body.innerHTML = '';
  installLocalStorageMock();
  resetMidiProgramTargetForTests();
});

describe('MIDI programs', () => {
  // REQ-programs-pick-one-kind-of-thing
  it('offers Off, Sounds and the playlists, and stores the choice', () => {
    const r = mount();
    expect(r.shown()).toContain('Off');
    expect(q('sync-programs-assign')!.hidden).toBe(true);
    r.choose('Playlist: Gig');
    expect(midiProgramTarget()).toBe(`list:${r.list.id}`);
    r.choose('Sounds');
    expect(midiProgramTarget()).toBe('sounds');
    expect(q('sync-programs-assign')!.hidden).toBe(false);
  });

  // REQ-a-program-picks-a-playlist-row
  it('selects the row its number names, and nothing past the last', () => {
    const r = mount();
    r.choose('Playlist: Gig');
    r.programs.pick(1);
    expect(r.select).toHaveBeenCalledWith(r.list.id, 'demo:B');
    r.programs.pick(9);
    expect(r.select).toHaveBeenCalledTimes(1);
  });

  it('reads Off while its playlist is deleted, and names it again after Undo', () => {
    const r = mount();
    r.choose('Playlist: Gig');
    r.store.remove(r.list.id);
    expect(r.shown()).toContain('Off');
    r.programs.pick(0);
    expect(r.select).not.toHaveBeenCalled();
    r.store.restore(r.list, 0);
    expect(r.shown()).toContain('Gig');
    r.programs.pick(0);
    expect(r.select).toHaveBeenCalledWith(r.list.id, 'demo:A');
  });

  // REQ-a-program-picks-a-learned-sound
  it('picks a taught sound once, and leaves it alone when the program repeats', () => {
    writeMidiSounds(new Map([[4, 'acid']]));
    setMidiProgramTarget('sounds');
    const r = mount();
    r.programs.pick(3);
    expect(r.pickPreset).not.toHaveBeenCalled();
    r.programs.pick(4);
    expect(r.pickPreset).toHaveBeenCalledWith('acid');
    r.session.markDirty();
    r.programs.pick(4);
    expect(r.pickPreset).toHaveBeenCalledTimes(1);
  });

  it('names a taught sound that is gone, and picks nothing', () => {
    writeMidiSounds(new Map([[4, 'Long Lost']]));
    setMidiProgramTarget('sounds');
    const r = mount();
    r.programs.pick(4);
    expect(r.pickPreset).not.toHaveBeenCalled();
    expect(q('midi-program-toast')!.textContent).toContain('Program 5');
    expect(q('midi-program-toast')!.textContent).toContain('Long Lost');
  });

  // REQ-a-sound-is-taught-by-sending-its-program
  it('teaches the chosen sound while Assign… is open, and forgets it on its ✕', () => {
    setMidiProgramTarget('sounds');
    const r = mount();
    r.session.setActive('acid');
    q('sync-programs-assign')!.click();
    r.programs.pick(4);
    expect(r.pickPreset).not.toHaveBeenCalled();
    expect(readMidiSounds()).toEqual(new Map([[4, 'acid']]));
    expect(q('midi-sounds-row-5')!.textContent).toBe('5acid');
    expect(q('midi-sounds-status')!.textContent).toContain('Program 5 now brings up “acid”');
    q('midi-sounds-forget-5')!.click();
    expect(q('midi-sounds-row-5')).toBeNull();
    expect(readMidiSounds().size).toBe(0);
    // Closed, a program switches sounds again.
    r.programs.pick(4);
    q('midi-sounds-close')!.click();
    r.session.setActive('basic');
    r.programs.pick(4);
    expect(r.pickPreset).toHaveBeenCalledWith('acid');
  });

  it('teaches neither an edited sound nor a song’s own, and says why', () => {
    setMidiProgramTarget('sounds');
    const r = mount();
    r.session.setActive('acid');
    r.session.markDirty();
    q('sync-programs-assign')!.click();
    r.programs.pick(4);
    expect(q('midi-sounds-status')!.textContent).toContain('not saved');
    r.session.setActiveSong('My Song', {});
    r.programs.pick(4);
    expect(q('midi-sounds-status')!.textContent).toContain('not a saved sound');
    expect(readMidiSounds().size).toBe(0);
  });

  // REQ-a-program-never-spoils-a-render
  it('does nothing while an export or a bank render runs', () => {
    const r = mount();
    r.choose('Playlist: Gig');
    r.render.exporting = true;
    r.programs.pick(1);
    r.render.exporting = false;
    r.render.bank = true;
    r.programs.pick(1);
    expect(r.select).not.toHaveBeenCalled();
  });
});
