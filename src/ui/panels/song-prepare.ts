/**
 * A song made ready to land: read, validated and its clips decoded, but not
 * applied (playlist-playback.md REQ-the-next-song-is-prepared-ahead). `land()`
 * then does the synchronous rest — the apply funnel with its clips, and the
 * tails every load ends on (the picker, the session's slot, the loaded demo) —
 * so it can run inside the clock's router (ADR-037).
 *
 * The three demo sources and a stored slot, as the Song panel's loaders read
 * them (song-mode.md REQ-drop-in-demos-are-fetched-on-click). A reference names
 * its source, so no shadow question is asked (REQ-one-name-two-songs-ask).
 * Loaded with the playlist, never at boot.
 */
import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import type { PreparedSong, PrepareFailure } from '../ui-bridge';
import type { SongRef } from '../../state/playlists';
import { Song, DEMO_SONGS, JSON_DEMOS, ZIP_DEMOS, loadSongValidator, type SongFile } from '../../state/song';
import { decodeClipsInOrder, type DecodedClip } from './clip-decode';
import { loadSurface } from '../components/lazy-load-toast';
import type { SlotPicker, SongSession } from './song-session';
import type { SongClips } from './song-clips';

export interface SongPrepareDeps {
  bus: ParamBus;
  engine: Pick<StudioApi, 'ctx'>;
  song: SongSession;
  picker: SlotPicker;
  clips: Pick<SongClips, 'decode'>;
}

const failed = (why: string): PrepareFailure => ({ failed: why });

export async function prepareSong(deps: SongPrepareDeps, ref: SongRef): Promise<PreparedSong | PrepareFailure> {
  const { song, picker } = deps;
  const ready = (file: SongFile, clips: readonly DecodedClip[], tails: () => void): PreparedSong => ({
    ref,
    file,
    bpm: file.params['transport.bpm'] ?? deps.bus.def('transport.bpm')?.default ?? 120,
    land() {
      song.applyWithUndo(file, 'Playing', clips);
      tails();
      picker.refresh();
      picker.select(ref.name);
    },
  });

  try {
    if (ref.kind === 'slot') {
      if (!Song.hasSlot(ref.name)) return failed('it is no longer saved');
      // lazy-load-failure.md REQ-every-lazy-trigger-reports: Retry fetches the reader again,
      // and the playlist's next try at this entry then finds it.
      if (!await loadSurface('the song reader', loadSongValidator, () => void loadSongValidator().catch(() => {}))) {
        return failed('the song reader would not load');
      }
      const file = await Song.loadSlot(ref.name);
      if (!file) return failed('it would not read');
      const clips = await deps.clips.decode(ref.name, file);
      // The session now IS this slot — Save writes it back (session-autosave.md REQ-every-slot-write-is-guarded).
      return ready(file, clips, () => { song.slot = ref.name; });
    }

    // A demo is content, never the user's slot (REQ-a-demo-click-never-writes-a-slot).
    const demoTails = (): void => {
      song.setLoadedDemo(ref.name);
      song.slot = null;
    };
    const bundled = DEMO_SONGS[ref.name];
    if (bundled) return ready(bundled, [], demoTails);

    const json = JSON_DEMOS.find((d) => d.name === ref.name);
    if (json) {
      const resp = await fetch(json.url);
      if (!resp.ok) return failed(`it did not download (${resp.status})`);
      const res = await Song.parse(await resp.text());
      if (!res.ok) return failed('it is not a valid song');
      return ready(res.file, [], demoTails);
    }

    const zip = ZIP_DEMOS.find((d) => d.name === ref.name);
    if (zip) {
      const [resp, { parseProjectZip }] = await Promise.all([fetch(zip.url), import('../../state/project')]);
      if (!resp.ok) return failed(`it did not download (${resp.status})`);
      const res = await parseProjectZip(new Uint8Array(await resp.arrayBuffer()));
      if (!res.ok) return failed('it is not a valid project');
      // A clip that will not decode keeps its slot's hint, as a load's does
      // (project-export.md REQ-a-load-lands-with-its-clips).
      const decoded = await decodeClipsInOrder(deps.engine.ctx, res.clips.map((clip) => ({
        slot: clip.slot,
        data: clip.data,
        label: clip.entryName,
        fallbackName: clip.entryName.replace(/^.*\//, '').replace(/^\d+-/, ''),
      })), () => true);
      return ready(res.file, decoded?.clips ?? [], demoTails);
    }
    return failed('no demo has that name any more');
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
}
