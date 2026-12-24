import type { ParamBus } from '../../state/params';
import type { PresetSession } from '../../state/preset-session';
import { Presets } from '../../state/preset';
import {
  buildBankFile, buildPresetFile, bankFilename, presetFilename, parsePresetPayload, type PresetParse,
} from '../../state/preset-file';
import { chooserNote, chooserRow, chooserRows, optionRow } from './chooser';
import { openLibraryManager, saveNamed, type LibraryParse } from './library-manager';
import { SegmentedGroup } from './segmented-group';
import { plural } from '../../utils/format';
import { downloadJson } from '../../utils/download';
import { encodePresetLink, buildPresetShareUrl } from '../../state/preset-link';
import { showShareWindow } from './share-door';

/**
 * The preset manager — `specs/features/presets.md` REQ-one-door-for-saving/REQ-preset-import-is-a-two-step-wizard. One door for
 * everything you can do with a sound, rather than four sibling buttons in an
 * already-crowded header (ADR-014 law 1). The import wizard, the problem strip and the
 * delete step are the shared `library-manager.ts`.
 */
export interface PresetManagerOptions {
  bus: ParamBus;
  session: PresetSession;
  /** Refresh the header dropdown after the stored set changes. */
  onPresetsChanged: () => void;
  /** Open the AI Prompt's sound window (ai-prompt.md REQ-one-window-serves-songs-and-sounds). */
  openAiPrompt: () => void;
  /**
   * Open straight on the import review step with an already-parsed payload —
   * what the paste door hands over (paste-import.md REQ-paste-confirm-routes-by-kind). A failed parse
   * lands on the home step showing its reason, exactly like a bad file.
   */
  initialImport?: PresetParse;
  /**
   * Called once the review step's confirm has stored everything it meant to —
   * a preset link clears its hash here (preset-share-link.md
   * REQ-a-preset-link-clears-when-imported). Not called on cancel or a refusal.
   */
  onImported?: () => void;
  /**
   * A one-sound link: the confirm also loads the sound, and reads "Import and
   * load" (preset-share-link.md REQ-a-one-sound-link-imports-and-loads). Ignored
   * for more than one incoming preset.
   */
  loadSingle?: boolean;
  /** Load a stored preset by name, as a Preset dropdown pick does. Needed by `loadSingle`. */
  loadPreset?: (name: string) => void;
}

type BankScope = 'modified' | 'all';

const toLibrary = (p: PresetParse): LibraryParse =>
  (p.ok ? { ok: true, entries: p.presets, ...(p.warnings ? { warnings: p.warnings } : {}) } : p);

export function openPresetManagerModal(opts: PresetManagerOptions): void {
  const rows = chooserRows();

  const saveRow = chooserRow(
    'Save current sound',
    'Store the patch you are hearing under a name, in this browser.',
    'preset-mgr-save',
  );
  const exportPresetRow = chooserRow(
    'Export preset (.preset.websynth.json)',
    'One file holding the sound you are hearing right now.',
    'preset-mgr-export-preset',
  );
  const shareRow = chooserRow(
    'Share link…',
    'A link that opens the sound you are hearing — copy it, or scan it as a QR code.',
    'preset-mgr-share',
  );
  const exportBankRow = chooserRow(
    'Export bank (.bank.websynth.json)',
    'One file holding many presets — for backup or sharing a whole set.',
    'preset-mgr-export-bank',
  );
  const importRow = chooserRow(
    'Import…',
    'Read a preset or bank file. You review what lands before anything is written.',
    'preset-mgr-import',
  );
  const aiRow = chooserRow(
    'AI Prompt…',
    'Describe a sound and let any AI make it. You review it before anything is written.',
    'preset-mgr-ai',
  );
  const deleteRow = chooserRow(
    'Delete or revert…',
    'Remove a sound you saved, or put an edited factory preset back. What you hear is not touched.',
    'preset-mgr-delete',
  );
  rows.append(saveRow, exportPresetRow, shareRow, exportBankRow, importRow, aiRow, deleteRow);

  // Bank scope — which presets the bank export includes (REQ-modified-is-computed-not-tracked).
  let scope: BankScope = 'modified';
  // 'All' is what can actually be read: without the factory bank (it failed to
  // load) its unstored sounds are missing, and the note says so rather than
  // listing names the file will not hold (presets.md REQ-the-factory-bank-loads-after-boot).
  const readable = (n: string): boolean => Presets.load(n) !== null;
  const bankNames = (s: BankScope): string[] =>
    (s === 'all' ? Presets.list().filter(readable) : Presets.modified());
  const scopeSel = new SegmentedGroup<BankScope>({
    options: ([['modified', 'Mine'], ['all', 'All']] as [BankScope, string][]).map(([value, label]) => ({
      value, label, testId: `preset-mgr-bank-scope-${value}`,
    })),
    value: scope,
    onSelect: (value) => {
      scope = value;
      renderHome();
    },
  });
  const scopeNote = chooserNote();

  function renderHome(): void {
    const names = bankNames(scope);
    const missing = scope === 'all' ? Presets.list().length - names.length : 0;
    exportBankRow.disabled = names.length === 0;
    scopeNote.textContent = (names.length === 0
      ? 'Nothing to export yet — save a sound, or switch to All for the factory set.'
      : `${plural(names.length, 'preset')}: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}`)
      + (missing > 0 ? ` (${plural(missing, 'preset')} could not be loaded and ${missing === 1 ? 'is' : 'are'} left out.)` : '');
  }

  const manager = openLibraryManager({
    title: 'Presets',
    prefix: 'preset',
    noun: 'preset',
    home: [rows, optionRow('Bank:', scopeSel.el), scopeNote],
    renderHome,
    store: Presets,
    // With the bus the registry checks run too — as warnings, so a preset from
    // a newer build still imports (preset-authoring.md REQ-semantic-severity-is-the-callers-choice).
    parse: (text) => toLibrary(parsePresetPayload(text, opts.bus)),
    onChanged: opts.onPresetsChanged,
    // Delete a user preset, revert an edited factory one (REQ-a-stored-preset-can-be-deleted).
    remove: {
      names: () => Presets.modified(),
      intro: (any) => (any
        ? 'Delete a preset you saved, or revert a factory preset you changed.'
        : 'Nothing to delete — you have not saved or edited any presets.'),
      plan: (name) => (Presets.isFactory(name)
        ? {
          label: 'Revert',
          title: `Put the factory "${name}" back`,
          done: `Reverted "${name}"`,
          confirm: {
            title: `Revert "${name}"?`,
            message: `Your edits to the factory preset "${name}" are removed and its factory sound comes back.`,
            confirmLabel: 'Revert',
            danger: true,
          },
        }
        : {
          label: 'Delete',
          title: `Delete "${name}"`,
          done: `Deleted "${name}"`,
          confirm: {
            title: `Delete "${name}"?`,
            message: `The preset "${name}" is removed from this browser.`,
            detail: 'That cannot be undone — export it first if you may want it back.',
            confirmLabel: 'Delete',
            danger: true,
          },
        }),
      // What you hear is no longer what that entry holds — say so with the `*`.
      onRemoved: (name) => { if (opts.session.label === name) opts.session.markDirty(); },
    },
    pickHint: 'pick one from the Preset menu',
    ...(opts.onImported ? { onImported: opts.onImported } : {}),
    // The stored name a one-sound link loads once confirmed: the row's target, or its
    // own name when that is already stored identically. A conflict skipped by the
    // policy loads nothing (preset-share-link.md REQ-a-one-sound-link-imports-and-loads).
    loadTarget: (plan) => {
      if (!opts.loadSingle || !opts.loadPreset || plan.rows.length !== 1) return null;
      const row = plan.rows[0]!;
      if (row.status === 'identical') return row.source;
      return plan.writes.some((w) => w.source === row.source) ? row.target : null;
    },
    load: (name) => opts.loadPreset?.(name),
  });

  // ---- actions ----
  saveRow.addEventListener('click', () => {
    void (async () => {
      let snap = Presets.capture(opts.bus);
      const name = await saveNamed({
        prefix: 'preset',
        noun: 'preset',
        suggested: opts.session.label,
        write: (n) => {
          snap = Presets.capture(opts.bus);
          Presets.save(n, snap);
          return n;
        },
      });
      if (name === null) return;
      // The saved patch becomes the new double-tap reset target — the pre-v4
      // behaviour, kept here so Save has exactly one implementation.
      opts.bus.setBaselines(snap);
      opts.session.setActive(name);
      opts.onPresetsChanged();
      renderHome();
    })();
  });

  exportPresetRow.addEventListener('click', () => {
    // The LIVE sound, not a stored slot: Export and Save must never disagree
    // about what "this preset" means (REQ-one-door-for-saving).
    const name = opts.session.label;
    downloadJson(presetFilename(name), buildPresetFile(name, Presets.capture(opts.bus)));
  });

  exportBankRow.addEventListener('click', () => {
    const names = bankNames(scope);
    if (names.length === 0) return;
    const name = scope === 'all' ? 'websynth-all' : 'websynth-bank';
    downloadJson(bankFilename(name), buildBankFile(name, Presets.entries(names)));
  });

  // The live sound as a link, named like Export preset names it
  // (preset-share-link.md REQ-the-preset-manager-shares-a-link).
  shareRow.addEventListener('click', () => {
    const name = opts.session.label || 'sound';
    void encodePresetLink(opts.bus, name, Presets.capture(opts.bus)).then((payload) =>
      showShareWindow(`Share "${name}"`, buildPresetShareUrl(window.location.origin, payload)));
  });

  importRow.addEventListener('click', () => manager.chooseFile());
  // The reply comes back through `initialImport`, in a fresh manager.
  aiRow.addEventListener('click', () => {
    manager.modal.close();
    opts.openAiPrompt();
  });
  deleteRow.addEventListener('click', () => manager.showRemove());

  // A pasted payload skips step 1 entirely: the user already chose what to
  // import, so landing on the file-picker home would be a step backwards. The paste
  // door shows no errors of its own (paste-import.md REQ-paste-confirm-routes-by-kind),
  // so a refused one is explained here.
  if (opts.initialImport) manager.review(toLibrary(opts.initialImport), 'pasted text');
}
