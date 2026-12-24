import type { PresetParse } from '../state/preset-file';
import type { KitsParse } from '../state/drum-kit-file';
import type { SongFile } from '../state/song';
import type { SongRef } from '../state/playlists';

/**
 * A song read, validated and with its clips decoded, but not yet applied
 * (playlist-playback.md REQ-the-next-song-is-prepared-ahead). `land()` applies it
 * in one synchronous call — the one apply funnel, its clips with it — so it can
 * run inside the clock's router (ADR-037).
 */
export interface PreparedSong {
  ref: SongRef;
  file: SongFile;
  /** The song's own tempo, for a Sweep (REQ-three-transitions). */
  bpm: number;
  land(): void;
}

/** Why a song would not prepare, in words for the skip toast (REQ-playback-steps-over-what-will-not-load). */
export interface PrepareFailure { failed: string }

/** What a `#preset=` link adds to an import (preset-share-link.md). */
export interface PresetLinkImport {
  /** Clear the link's hash once the import is confirmed (REQ-a-preset-link-clears-when-imported). */
  onImported: () => void;
}

export class UiBridge {
  pressKey = (_note: number): void => {};
  releaseKey = (_note: number): void => {};
  toggleTransport = (): void => {};
  /** Import raw song/project bytes (rewired to `SongPanel.importBytes`) —
   * drives share links into the one import path (OS file launches arrive as an
   * unread `File` and take `importSongFile` instead)
   * (pwa-install.md REQ-one-import-parse-path, song-share-link.md REQ-boot-consumes-a-present-hash). Resolves to whether the
   * song applied, so a share link only consumes its hash on success. */
  importSongBytes = async (_bytes: Uint8Array, _name: string): Promise<boolean> => false;
  /** Import a song/project `File` (rewired to `SongPanel.importFile`) — the OS
   * file-launch door. Unlike `importSongBytes` it is handed the file unread, so
   * it can be sized before a byte is buffered (untrusted-input.md
   * REQ-a-file-is-sized-before-it-is-read). */
  importSongFile = async (_file: File): Promise<boolean> => false;
  /** Open the preset import wizard on its review step with an already-parsed
   * payload (paste-import.md REQ-paste-confirm-routes-by-kind). The preset manager is owned by the header
   * (where the dropdown that must refresh lives) while the paste door is in the
   * Song panel, so the two meet here rather than importing each other. */
  openPresetImport = (_parse: PresetParse, _link?: PresetLinkImport): void => {};
  /** Open the drum-kit manager on the review of a kit file dropped or pasted
   * (drum-kits.md REQ-every-door-knows-a-kit-file). Assigned by the Drums tab's kit
   * picker, whose list must refresh. */
  openKitImport = (_parse: KitsParse): void => {};
  /** Undo the active machine tab's last grid edit (Ctrl/Cmd+Z routing —
   * pattern-undo.md REQ-ctrl-z-undoes-the-active-machine). Returns whether an undo actually ran, so the
   * shortcut only preventDefaults when it did. Assigned in buildPatternRow;
   * the default no-op leaves the key to the browser. */
  undoActiveMachine = (): boolean => false;
  /** Redo on the active machine tab (Ctrl/Cmd+Shift+Z, Ctrl+Y — pattern-undo.md
   * REQ-ctrl-shift-z-redoes-the-active-machine). Same contract as undoActiveMachine. */
  redoActiveMachine = (): boolean => false;
  /** Clear the selected step on the active machine tab (Delete/Backspace —
   * step-grid-editing.md REQ-delete-clears-the-selected-step). Same late-bound seam as undoActiveMachine:
   * returns whether it acted, so the key falls through on the Arp/Song/Motion
   * tabs (Motion has no selection cursor — step-grid-editing.md REQ-motion-keeps-its-own-gesture). */
  clearSelectedStep = (): boolean => false;
  /** Toggle the ⓘ info badges — the `?` key's route (input-control.md REQ-question-mark-toggles-the-badges,
   * info-badges.md REQ-the-info-button-gesture-inventory). Lives here rather than in `shortcuts.ts` so the
   * shortcut layer never imports the onboarding layer, exactly like
   * `toggleTransport`. Assigned in buildHeader, where onboarding exists. */
  toggleInfoBadges = (): void => {};
  /** Reveal a pattern-row tab by id, expanding the row if it is collapsed
   * (machine-status.md REQ-lane-titles-navigate/REQ-reveal-beats-activate) — drives the Song panel's lane titles.
   * Assigned in buildPatternRow, which is where `tabs` first exists: the Song
   * panel is built one line earlier (its el IS a tab's content), so it can
   * never hold a TabContainer reference directly. */
  showTab = (_id: string): void => {};
  /** Something just happened that stays silent until the transport runs —
   * a demo/song load, an import, a machine or chain enable — so the header
   * fast-blinks the Play LED green while stopped (play-button-blink.md
   * REQ-silent-actions-arm-a-green-cue). Assigned in buildHeader; the default is a safe no-op. */
  cuePlay = (): void => {};
  /** Open/close the RECORD floating window (Shift+R — record-window.md REQ-shift-r-toggles-the-record-window).
   * Same late-bound seam as `toggleInfoBadges`, so `shortcuts.ts` never reaches
   * into a panel: the Song panel assigns it when it builds the launcher. */
  toggleRecordWindow = (): void => {};
  /** Load a song by name — a stored slot or a demo — through the Song panel's one
   *  load path, which asks about unsaved work first (shortcut-dock.md REQ-the-catalogue,
   *  unsaved-changes.md). Assigned by the Song panel; the default loads nothing. */
  loadSong = async (_name: string): Promise<void> => {};
  /** Pick a sound by name through the header's picker, so the selector shows it
   *  (shortcut-dock.md REQ-the-catalogue). Assigned in buildHeader. */
  pickPreset = (_name: string): void => {};
  /** A MIDI program change, 0..127 (midi-program-change.md): the audio layer's
   *  callback ends here. Assigned by the Song panel. */
  midiProgram = (_program: number): void => {};
  /** Read a song and decode its clips without applying it (playlist-playback.md
   *  REQ-the-next-song-is-prepared-ahead). Assigned by the Song panel. */
  prepareSong = async (_ref: SongRef): Promise<PreparedSong | PrepareFailure> => ({ failed: 'the Song panel is not ready' });
  /** May a load of `name` replace the session? Asks over unsaved work
   *  (unsaved-changes.md REQ-a-load-over-unsaved-work-asks-first). Assigned by the Song panel. */
  mayReplaceSong = async (_name: string): Promise<boolean> => true;
  /** Told after every song apply (playlist-playback.md REQ-a-load-from-elsewhere-disengages).
   *  Returns an unsubscribe. Assigned by the Song panel. */
  onSongApplied = (_cb: () => void): (() => void) => () => {};
}
