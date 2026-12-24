/**
 * The drum-kit manager (drum-kits.md REQ-one-door-for-kits): save, export, import and
 * delete, behind the Drums tab's Kits… button. The import review and the delete step
 * are the preset manager's (`library-manager.ts`).
 */
import type { ParamBus } from '../../state/params';
import { captureKit, ownKitName } from '../../state/drum-kits';
import { DrumKits } from '../../state/drum-kit-store';
import { buildKitsFile, kitsFilename, parseKitsPayload, type KitsParse } from '../../state/drum-kit-file';
import type { Snapshot } from '../../state/preset';
import { downloadJson } from '../../utils/download';
import { plural } from '../../utils/format';
import { onPress } from '../press';
import { chooserRow, chooserRows } from './chooser';
import { confirmDialog } from './dialog';
import { openLibraryManager, saveNamed, type LibraryParse } from './library-manager';

export interface KitManagerOptions {
  bus: ParamBus;
  /** The saved kit the player started from; saving over it asks nothing. */
  started: string | null;
  /** The current sound was saved under this name. Told before `onKitsChanged`. */
  onSaved(name: string): void;
  onKitsChanged(): void;
  /** Open the AI Prompt's kit window (drum-kit-authoring.md REQ-the-kits-window-has-an-ai-prompt). */
  openAiPrompt(): void;
  /** A kit file already read: the manager opens on its review. */
  initialImport?: KitsParse;
}

const toLibrary = (p: KitsParse): LibraryParse =>
  (p.ok ? { ok: true, entries: p.kits, ...(p.warnings ? { warnings: p.warnings } : {}) } : p);

export function openKitManagerModal(opts: KitManagerOptions): void {
  let started = opts.started;
  const suggested = (): string => started ?? 'My kit';

  const rows = chooserRows();
  const saveRow = chooserRow(
    'Save current kit', 'Every drum’s sound, CHOKE, LEVEL and the drum FX. Not the patterns or mutes.', 'kit-mgr-save');
  const exportKitRow = chooserRow(
    'Export this kit', 'The drum sound that is set now, as a file to share.', 'kit-mgr-export-kit');
  const exportAllRow = chooserRow('Export my kits', '', 'kit-mgr-export-all');
  const importRow = chooserRow('Import…', 'Add kits from a file. You see what is in it first.', 'kit-mgr-import');
  const aiRow = chooserRow('AI Prompt…', 'Describe a kit and let any AI make it. You see it before it is added.', 'kit-mgr-ai');
  const deleteRow = chooserRow('Delete…', 'Remove kits you saved.', 'kit-mgr-delete');
  rows.append(saveRow, exportKitRow, exportAllRow, importRow, aiRow, deleteRow);

  function renderHome(): void {
    const n = DrumKits.list().length;
    exportAllRow.disabled = n === 0;
    deleteRow.disabled = n === 0;
    exportAllRow.lastElementChild!.textContent = n === 0 ? 'You have not saved any kits yet.' : `${plural(n, 'kit')} in one file.`;
  }

  const manager = openLibraryManager({
    title: 'Drum kits',
    prefix: 'kit',
    noun: 'kit',
    home: [rows],
    renderHome,
    store: DrumKits,
    parse: (text) => toLibrary(parseKitsPayload(text, opts.bus)),
    onChanged: opts.onKitsChanged,
    remove: {
      names: () => DrumKits.list(),
      intro: (any) => (any ? 'Delete a kit you saved.' : 'Nothing to delete — you have not saved any kits.'),
      plan: (name) => ({
        label: 'Delete',
        title: `Delete "${name}"`,
        done: `Deleted "${name}"`,
        confirm: {
          title: `Delete "${name}"?`,
          message: `The drum kit "${name}" is removed from this browser. What you hear stays as it is.`,
          detail: 'That cannot be undone — export it first if you may want it back.',
          confirmLabel: 'Delete',
          danger: true,
        },
      }),
      onRemoved: (name) => { if (started === name) started = null; },
    },
    pickHint: 'pick one from the KIT menu',
  });

  /** Storing over a kit other than the one started from asks (REQ-saving-over-another-kit-asks). */
  async function mayWrite(typed: string): Promise<boolean> {
    const name = ownKitName(typed);
    if (name === started || !DrumKits.list().includes(name)) return true;
    return confirmDialog({
      title: 'Replace your saved kit?',
      message: `You already have a drum kit called "${name}". Saving this one would replace it.`,
      confirmLabel: 'Replace it',
      cancelLabel: 'Keep mine',
      danger: true,
    });
  }

  onPress(saveRow, () => {
    void (async () => {
      const name = await saveNamed({
        prefix: 'kit',
        noun: 'kit',
        suggested: suggested(),
        mayWrite,
        write: (typed) => DrumKits.save(typed, captureKit(opts.bus)),
      });
      if (name === null) return;
      started = name;
      opts.onSaved(name);
      opts.onKitsChanged();
      renderHome();
    })();
  });

  const download = (name: string, kits: Record<string, Snapshot>): void =>
    downloadJson(kitsFilename(name), buildKitsFile(name, kits));
  // The live sound, not a slot: Export and Save never disagree about "this kit".
  onPress(exportKitRow, () => download(suggested(), { [suggested()]: captureKit(opts.bus) }));
  onPress(exportAllRow, () => download('My drum kits', DrumKits.entries(DrumKits.list())));
  onPress(importRow, () => manager.chooseFile());
  // The reply comes back through `initialImport`, in a fresh manager.
  onPress(aiRow, () => {
    manager.modal.close();
    opts.openAiPrompt();
  });
  onPress(deleteRow, () => manager.showRemove());

  if (opts.initialImport) manager.review(toLibrary(opts.initialImport), 'kit file');
}
