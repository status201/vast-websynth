/**
 * Export everything in this browser (workspace.md): the one operation behind the
 * Help & About button, the Export dialog's Workspace row and the import review's
 * "Export this one first". It reports in words and never throws, so each of them only
 * has to say where the sentence goes.
 */
import { Presets } from '../../state/preset';
import { buildWorkspace, countWork, workspaceFilename } from '../../state/workspace';
import { workspaceSource } from '../../state/workspace-store';
import { triggerDownload } from '../../utils/download';
import { formatBytes, plural } from '../../utils/format';
import { thrownMessage } from '../failure-report';

/** What a caller shows while it runs. */
export const EXPORTING = 'Packing your songs and samples…';

export interface WorkspaceExportResult {
  ok: boolean;
  message: string;
}

export async function exportWorkspace(
  onProgress: (ratio: number) => void = () => {},
): Promise<WorkspaceExportResult> {
  try {
    // Only for the count: without the bank an edited factory sound is not recognised.
    await Presets.ready().catch(() => {});
    const src = workspaceSource();
    const at = new Date();
    const { blob, samples, complete } = await buildWorkspace(
      src, (done, total) => onProgress(total > 0 ? done / total : 1), at);
    triggerDownload(blob, workspaceFilename(at));
    const { songs, sounds, kits } = countWork(src.store);
    // Kits are named only when there are any: most players have none.
    const saved = `Exported ${plural(songs, 'song')}, ${plural(sounds, 'sound')}${kits > 0 ? `, ${plural(kits, 'drum kit')}` : ''} and ${plural(samples, 'sample')} (${formatBytes(blob.size)}).`;
    return complete
      ? { ok: true, message: saved }
      : { ok: false, message: `${saved} Some samples of your saved songs could not be read and are not in the file.` };
  } catch (e) {
    return { ok: false, message: `The workspace could not be exported: ${thrownMessage(e)}` };
  }
}
