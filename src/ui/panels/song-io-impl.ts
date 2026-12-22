/**
 * The Song panel's way in and way out for song files (song-mode.md,
 * project-export.md, pwa-install.md REQ-one-import-parse-path):
 *
 * - **import** — one surface for both formats: sniff the bytes, parse as a
 *   project zip or plain JSON, apply, persist only if the user would not lose a
 *   different saved song by it;
 * - **the project-bundle apply** — shared with the zip demos;
 * - **export** — Song (.json) or Project (.zip with the loaded clips), and the
 *   share link; a whole workspace, either way, is `workspace-*.ts`'s;
 * - **the failure dialogs** both directions use.
 *
 * State lives in the SongSession (song-session.ts); this module holds none.
 *
 * The body of the facade in `song-io.ts`: a lazy chunk, loaded by the first file
 * operation (project-export.md REQ-file-io-loads-on-first-use).
 */
import type { StudioApi } from '../studio-api';
import type { UiBridge } from '../ui-bridge';
import { confirmDialog, alertDialog } from '../components/dialog';
import { alertStorageFailure } from '../storage-failure';
import { failureAlert, thrownAlert } from './song-io-alerts';
import { buildFailureReport } from '../failure-report';
import { describePresetPayload } from '../../state/preset-file';
import { fileKindOf, oversizedFileMessage } from '../../state/import-cap';
import { loadSurface } from '../components/lazy-load-toast';
import { showToast } from '../components/toast';
import type { ExportKind } from '../components/export-song-modal';
import { Song, type SongFile } from '../../state/song';
import {
  buildProjectZip, encodeClip, projectFilename, parseSongOrProject, sniffImportKind,
  type ProjectClipOut, type ProjectClipIn,
} from '../../state/project';
import { encodeSongPayload, buildShareUrl } from '../../state/song-link';
import { triggerDownload } from '../../utils/download';
import { audioBufferView } from '../../audio/recorder/audio-buffer';
import { SAMPLER_SLOT_COUNT } from '../../state/patterns';
import { MAX_WORKSPACE_BYTES } from '../../state/limits';
import type { SlotPicker, SongSession } from './song-session';
import type { SongClips } from './song-clips';
import { decodeClipsInOrder } from './clip-decode';

const showImportErrors = (errors: string[], file?: string): Promise<void> =>
  failureAlert('Import failed', 'Could not import song', errors, file);

/**
 * Persist an imported song to its slot — but never *silently* over a
 * **different** existing one (session-autosave.md
 * REQ-the-undo-net-covers-the-session/REQ-an-identical-slot-is-not-a-conflict,
 * untrusted-input.md REQ-an-import-may-not-destroy-saved-work).
 *
 * The name comes from the file, so with a share link it is attacker-chosen: a
 * song called "My Song" would otherwise destroy the user's slot of that name at
 * boot, and the load-undo toast cannot bring it back — it restores the in-memory
 * session, not localStorage. Declining still leaves the song applied; only the
 * persistence is skipped. Re-importing a song the slot already holds asks
 * nothing (`planImportSave` compares contents). Returns whether the slot was written.
 */
async function saveImportedSlot(file: SongFile): Promise<boolean> {
  const plan = Song.planImportSave(file);
  if (plan.conflict) {
    const ok = await confirmDialog({
      title: 'Replace your saved song?',
      message: `You already have a saved song called "${plan.name}". Saving this import would replace it.`,
      detail: 'The imported song is loaded either way — declining just keeps your saved copy.',
      confirmLabel: 'Replace it',
      cancelLabel: 'Keep mine',
      danger: true,
    });
    if (!ok) return false;
  }
  try {
    Song.saveSlot(file.name, file);
  } catch (e) {
    // The song is applied already; only the slot is missing
    // (storage-failures.md REQ-a-failed-save-says-so) — never "failed to apply".
    await alertStorageFailure({
      title: 'Song not saved in this browser',
      message: `"${file.name}" is loaded, but could not be kept with your saved songs`,
      error: e,
    });
    return false;
  }
  return true;
}

export interface SongIoDeps {
  engine: StudioApi;
  bridge: UiBridge;
  song: SongSession;
  picker: SlotPicker;
  /** A persisted import's sampler audio (sample-persistence.md REQ-a-song-save-stores-its-clips). */
  clips: Pick<SongClips, 'store' | 'storeBytes' | 'restore'>;
  /** The sound a MIDI import keeps (midi-import.md REQ-the-draft-keeps-the-current-sound). */
  currentPatch?: () => Record<string, number>;
}

export interface SongIo {
  /**
   * Decode a parsed project bundle's clips, then apply it with them (import + zip
   * demos) and persist it if it is the user's. `stale` drops a load something
   * newer has replaced while the clips decoded. Resolves to whether it applied.
   */
  applyProjectBundle(
    bundle: { file: SongFile; clips: ProjectClipIn[] },
    opts: { persist: boolean; name?: string; stale?: () => boolean },
  ): Promise<boolean>;
  /** Sniff → parse → apply raw song/project bytes. Resolves to whether it applied. */
  importBytes(bytes: Uint8Array, name: string): Promise<boolean>;
  /** A song, project or workspace `File`, sized before it is read. Resolves to whether a song applied. */
  importFile(file: File): Promise<boolean>;
  /**
   * A Standard MIDI File: sized, read, then the review dialog (midi-import.md
   * REQ-a-midi-file-opens-the-review). Resolves once the dialog closes, to whether it imported.
   */
  importMidi(file: File): Promise<boolean>;
  /** Export the current song as JSON or a project zip, or everything as a workspace; a failure says so. */
  runExport(kind: ExportKind, fmt: 'wav' | 'mp3'): Promise<void>;
  /** The current song as a `#song=` share URL (song-share-link.md REQ-export-modal-copies-a-link). */
  makeShareUrl(): Promise<string>;
}

/** The body behind `createSongIo`'s facade (song-io.ts), loaded on the first file operation. */
export function buildSongIo(deps: SongIoDeps): SongIo {
  const { engine, bridge, song, picker } = deps;
  const exportName = (): string => picker.value || 'My Song';

  /**
   * Decode the clips — sequentially (8 × multi-MB WAVs, project-export.md
   * REQ-clip-codec-is-memory-aware) — and only then apply the song with them, so
   * a song loaded mid-play has its audio for bar 1 (REQ-a-load-lands-with-its-clips).
   * Then persist it if it is the user's. A failed clip never aborts: the slot
   * just keeps the .needs-reload hint; failures collect into ONE alert.
   *
   * `persist` is what separates the two callers (session-autosave.md
   * REQ-a-demo-click-never-writes-a-slot): an import is the user's work arriving
   * and earns a slot; a demo is read-only content and must not write one.
   */
  const applyProjectBundle: SongIo['applyProjectBundle'] = async (
    { file, clips }, { persist, name = file.name, stale },
  ) => {
    // Any newer apply (or a newer demo click, `stale`) while the clips decode
    // wins: this load then applies nothing at all
    // (session-autosave.md REQ-superseded-async-work-must-not-leak).
    const before = song.applyToken;
    const live = (): boolean => before === song.applyToken && !stale?.();
    const decoded = await decodeClipsInOrder(engine.ctx, clips.map((clip) => ({
      slot: clip.slot,
      data: clip.data,
      label: clip.entryName,
      fallbackName: clip.entryName.replace(/^.*\//, '').replace(/^\d+-/, ''),
    })), live);
    if (!decoded) return false;
    song.applyWithUndo(file, persist ? 'Imported' : 'Loaded', decoded.clips);
    if (!persist) song.setLoadedDemo(name);
    const token = song.applyToken;
    // A song file with no clips that matches its stored slot byte for byte (the
    // JSON every Save downloads) IS that saved song: it brings the song's audio
    // back rather than storing over it (sample-persistence.md REQ-a-song-save-stores-its-clips).
    // Asked before the save, which would make every file match.
    const ownSong = persist && clips.length === 0 && Song.hasSlot(file.name) && !Song.slotDiffers(file);
    const saved = persist && await saveImportedSlot(file);
    if (saved) {
      // The zip's own bytes need no session; the other two read the session, so
      // only while it is still this import's.
      if (clips.length > 0) void deps.clips.storeBytes(file.name, clips);
      else if (token === song.applyToken) void (ownSong ? deps.clips.restore(file.name) : deps.clips.store(file.name));
    }
    // A demo syncs the picker the way applyDemo always has; an import only
    // once its slot exists (a declined overwrite leaves the old selection).
    if (saved || !persist) picker.refresh();
    // The question may have waited while another song was loaded: that one keeps its
    // own name and slot (session-autosave.md REQ-superseded-async-work-must-not-leak).
    if (token === song.applyToken) {
      if (saved || !persist) picker.select(name);
      song.slot = saved ? file.name : null;
      bridge.cuePlay(); // imports + zip demos are silent until Play (play-button-blink.md REQ-silent-actions-arm-a-green-cue)
    }
    const failures = decoded.failed;
    if (failures.length > 0) {
      await alertDialog({
        title: 'Some clips failed',
        message: `The song ${persist ? 'was imported' : 'loaded'}, but these clips `
          + 'could not be decoded:\n• ' + failures.join('\n• '),
        copyable: buildFailureReport({ title: 'Some clips failed', errors: failures }),
        copyLabel: failures.length === 1 ? 'Copy error' : 'Copy errors',
      });
    }
    return true;
  };

  const importBytes: SongIo['importBytes'] = async (bytes, name) => {
    const res = await parseSongOrProject(bytes, name);
    if (!res.ok) {
      // Preset and bank files share the `.websynth.json` tail with songs, so
      // users land here by mistake. Point at the right door instead of reporting
      // a schema failure they can do nothing with (presets.md REQ-a-malformed-preset-is-refused-with-a-reason).
      const wrongDoor = describePresetPayload(new TextDecoder().decode(bytes));
      if (wrongDoor) {
        await alertDialog({
          title: `That is a ${wrongDoor} file`,
          message: `"${name}" holds sounds, not a song.\n\nOpen it from the header's Preset button → Import.`,
        });
        return false;
      }
      // Only a link hands over a workspace's bytes; every file door has routed it by now.
      if (sniffImportKind(bytes.subarray(0, 4), name) === 'zip' && await holdsWorkspace(bytes)) {
        await alertDialog({
          title: 'That is a workspace file',
          message: `"${name}" holds everything from someone's browser, not one song, and a link may not replace yours.\n\nTo use it, download the file and open it with Import.`,
        });
        return false;
      }
      await showImportErrors(res.errors, name);
      return false;
    }
    // After the parse, so a file that would be refused anyway asks nothing
    // (unsaved-changes.md REQ-a-load-over-unsaved-work-asks-first).
    if (!await song.mayReplace(res.file.name)) return false;
    try {
      // The user's work — it earns a slot. False when a newer load won during the decodes.
      return await applyProjectBundle(res, { persist: true });
    } catch (e) {
      await thrownAlert('Import failed', 'Song imported but failed to apply: ', e, name);
      return false;
    }
  };

  const loadWorkspaceImport = (retry: () => void): Promise<typeof import('../components/workspace-import-modal') | null> =>
    loadSurface('the workspace import', () => import('../components/workspace-import-modal'), retry);

  /** For a refusal's wording alone, so a reader that will not load is just "no". */
  const holdsWorkspace = (bytes: Uint8Array): Promise<boolean> =>
    import('../../state/workspace').then((m) => m.isWorkspace(new Blob([bytes as BlobPart])), () => false);

  // Sized before it is read (untrusted-input.md REQ-a-file-is-sized-before-it-is-read):
  // `File.size` is free, and a cap applied after `arrayBuffer()` has already
  // spent the memory.
  const importFile: SongIo['importFile'] = async (file) => {
    const kind = fileKindOf(file);
    if (kind === 'midi') return importMidi(file);
    // A zip is a project or a workspace, and only its directory says which: that is
    // read first, by itself. The project cap below holds for everything else.
    if (kind !== 'json' && file.size <= MAX_WORKSPACE_BYTES) {
      const m = await loadWorkspaceImport(() => void importFile(file));
      if (!m) return false;
      if ((await m.openWorkspaceFile(file)).kind === 'workspace') return false;
    }
    const oversized = oversizedFileMessage(file);
    if (oversized) {
      await showImportErrors([oversized], file.name);
      return false;
    }
    return importBytes(new Uint8Array(await file.arrayBuffer()), file.name);
  };

  // The MIDI door (midi-import.md): parser, drafter and dialog are one lazy chunk
  // (REQ-the-importer-loads-on-demand); the draft lands through the same apply as
  // a file import (REQ-an-import-lands-like-any-import).
  const importMidi: SongIo['importMidi'] = async (file) => {
    const oversized = oversizedFileMessage(file);
    if (oversized) {
      await showImportErrors([oversized], file.name);
      return false;
    }
    // Before the review, so it is never filled in for nothing
    // (unsaved-changes.md REQ-a-load-over-unsaved-work-asks-first).
    if (!await song.mayReplace(file.name)) return false;
    const m = await loadSurface('the MIDI import', () => import('../components/midi-import-modal'), () => void importMidi(file));
    if (!m) return false;
    return m.openMidiImport({
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileName: file.name,
      patch: deps.currentPatch ?? (() => ({})),
      onErrors: (errors) => showImportErrors(errors, file.name),
      onImport: async (draft) => {
        const res = await Song.parse(JSON.stringify(draft));
        if (!res.ok) {
          await showImportErrors(res.errors, file.name);
          return false;
        }
        try {
          return await applyProjectBundle({ file: res.file, clips: [] }, { persist: true });
        } catch (e) {
          await thrownAlert('Import failed', 'Song imported but failed to apply: ', e, file.name);
          return false;
        }
      },
    });
  };

  // Export: Song (.json, the unchanged path) or Project (.zip with the loaded
  // sampler clips) — chosen in a modal (project-export.md REQ-export-modal-offers-song-or-project).
  const doExport = async (kind: Exclude<ExportKind, 'workspace'>, fmt: 'wav' | 'mp3'): Promise<void> => {
    const name = exportName();
    const file = song.capture(name);
    if (kind === 'json') {
      Song.download(file);
      song.markSaved(file); // the file holds the work (unsaved-changes.md REQ-the-baseline-moves-on-load-save-and-export)
      return;
    }
    const clips: ProjectClipOut[] = [];
    for (let slot = 0; slot < SAMPLER_SLOT_COUNT; slot++) {
      const buf = engine.sampler.buffers[slot];
      if (!buf) continue;
      // Encode + materialize one clip at a time (8 × multi-MB WAVs — REQ-clip-codec-is-memory-aware).
      // Uncopied: encoding only reads, and a slot's buffer is replaced, never
      // written in place (sampler.md REQ-set-buffer-is-the-one-door).
      const { blob, ext } = await encodeClip(audioBufferView(buf), fmt);
      clips.push({ slot, data: new Uint8Array(await blob.arrayBuffer()), ext });
    }
    const bytes = await buildProjectZip(file, clips);
    triggerDownload(new Blob([bytes as BlobPart], { type: 'application/zip' }), projectFilename(name));
    // Against the song the zip holds, not the session now: an edit made while the
    // clips encoded is not in the file, so it still reads unsaved.
    song.markSaved(file);
  };

  // Everything in this browser (workspace.md). The session is not marked saved: the
  // only way back to it is replacing everything (REQ-the-open-song-is-exported-as-it-is-now).
  const exportWorkspace = async (): Promise<void> => {
    const m = await loadSurface('the workspace export', () => import('../components/workspace-export'), () => void exportWorkspace());
    if (!m) return;
    showToast({ message: m.EXPORTING, durationMs: 0, testId: 'workspace-toast' });
    const { message } = await m.exportWorkspace();
    showToast({ message, testId: 'workspace-toast' });
  };

  return {
    applyProjectBundle,
    importBytes,
    importFile,
    importMidi,
    // An export that fails says so — the zip codec is a lazy chunk, and a
    // rejection here used to vanish into `void` (project-export.md REQ-the-zip-codec-loads-with-the-first-zip).
    async runExport(kind, fmt) {
      if (kind === 'workspace') return exportWorkspace();
      try {
        await doExport(kind, fmt);
      } catch (e) {
        await thrownAlert('Export failed', 'The song could not be exported: ', e, exportName());
      }
    },
    async makeShareUrl() {
      return buildShareUrl(window.location.origin, await encodeSongPayload(Song.toJSON(song.capture(exportName()))));
    },
  };
}
