/**
 * The Song panel's file I/O — import, export, the share link and the project
 * bundle apply — as a **synchronous facade over a lazy body** (project-export.md
 * REQ-file-io-loads-on-first-use; runtime-performance.md
 * REQ-a-deferred-surface-keeps-its-edges). The panel builds it at boot, but every
 * operation is a click, a drop, a link or a launch, so the body (`song-io-impl.ts`,
 * with the project codec and the share-link encoder) loads on the first one.
 *
 * The import promise is memoized because resolving it builds the body; a failed
 * load is forgotten so the next operation retries. A failed load is reported
 * through `loadSurface`, whose Retry re-runs the whole operation
 * (lazy-load-failure.md REQ-retry-reruns-the-whole-gesture).
 */
import { loadSurface } from '../components/lazy-load-toast';
import type { SongIo, SongIoDeps } from './song-io-impl';

export type { SongIo, SongIoDeps } from './song-io-impl';
export { failureAlert, thrownAlert } from './song-io-alerts';

const SURFACE = 'song import and export';

export function createSongIo(deps: SongIoDeps): SongIo {
  let body: Promise<SongIo> | null = null;
  const load = (): Promise<SongIo> => (body ??= import('./song-io-impl')
    .then((m) => m.buildSongIo(deps))
    .catch((e: unknown) => {
      body = null;
      throw e;
    }));
  const io: SongIo = {
    async applyProjectBundle(bundle, opts) {
      // Thrown, not reported here: the zip demo that calls it already says
      // "Demo failed to load" for anything this throws.
      const b = await load();
      // Asked after the load, and by the body again once the clips have decoded
      // (session-autosave.md REQ-superseded-async-work-must-not-leak,
      // project-export.md REQ-a-load-lands-with-its-clips).
      if (opts.stale?.()) return false;
      return b.applyProjectBundle(bundle, opts);
    },
    async importBytes(bytes, name) {
      const b = await loadSurface(SURFACE, load, () => void io.importBytes(bytes, name));
      return b ? b.importBytes(bytes, name) : false;
    },
    async importFile(file) {
      const b = await loadSurface(SURFACE, load, () => void io.importFile(file));
      return b ? b.importFile(file) : false;
    },
    async importMidi(file) {
      const b = await loadSurface(SURFACE, load, () => void io.importMidi(file));
      return b ? b.importMidi(file) : false;
    },
    async runExport(kind, fmt) {
      const b = await loadSurface(SURFACE, load, () => void io.runExport(kind, fmt));
      if (b) await b.runExport(kind, fmt);
    },
    async makeShareUrl() {
      // The export dialog's Copy link reports a rejection itself.
      return (await load()).makeShareUrl();
    },
  };
  return io;
}
