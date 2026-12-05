import { Modal } from './modal';
import { alertStorageFailure } from '../storage-failure';
import { createButton } from './button';
import { confirmDialog, promptName } from './dialog';
import { showToast } from './toast';
import type { ParamBus } from '../../state/params';
import type { PresetSession } from '../../state/preset-session';
import { Presets, type Snapshot } from '../../state/preset';
import {
  buildBankFile, buildPresetFile, bankFilename, presetFilename, parsePresetPayload,
  planImport, type ImportPlan, type ImportPolicy, type PresetParse,
} from '../../state/preset-file';
import { buildFailureReport, isCapped } from '../failure-report';
import { oversizedFileMessage } from '../../state/import-cap';
import { chooserNote, chooserRow, chooserRows, optionRow } from './chooser';
import { copyText, flashCopied } from '../clipboard';
import switchStyles from '../styles/switch.module.css';
import segmentedStyles from '../styles/segmented.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/preset-manager.module.css';
import { plural } from '../../utils/format';
import { triggerDownload } from '../../utils/download';
import { encodePresetLink, buildPresetShareUrl } from '../../state/preset-link';
import { showShareWindow } from './share-door';

/**
 * The preset manager — `specs/features/presets.md` REQ-one-door-for-saving/REQ-preset-import-is-a-two-step-wizard. One door for
 * everything you can do with a sound, rather than four sibling buttons in an
 * already-crowded header (ADR-014 law 1).
 *
 * Import is a **two-step wizard**: choosing a file never writes anything, it
 * moves the modal to a review list with a per-import conflict policy and a
 * confirm button that states the exact count. All of the decision-making is the
 * pure `planImport`; this file only renders it.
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

/**
 * Replace a scroll box's contents with one row per message. `textContent`, never
 * `innerHTML`: every string here is quoted out of a file the user was handed.
 */
function fillRows(box: HTMLElement, cls: string, messages: string[]): void {
  box.innerHTML = '';
  for (const msg of messages) {
    const row = document.createElement('div');
    row.className = cls;
    row.textContent = msg;
    box.appendChild(row);
  }
}

function download(filename: string, payload: unknown): void {
  triggerDownload(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }), filename);
}

export function openPresetManagerModal(opts: PresetManagerOptions): void {
  const modal = new Modal({ title: 'Presets' });
  modal.body.dataset.testid = 'preset-manager';

  // ---- shared chrome ----
  const home = document.createElement('div');
  const review = document.createElement('div');
  review.dataset.testid = 'preset-import-review';
  review.style.display = 'none';
  // Step 3 (REQ-a-stored-preset-can-be-deleted): delete a user preset, revert an edited factory one.
  const manage = document.createElement('div');
  manage.dataset.testid = 'preset-delete-step';
  manage.style.display = 'none';
  modal.body.appendChild(home);
  modal.body.appendChild(review);
  modal.body.appendChild(manage);

  // ================= step 1: home (chooser-rows.md) =================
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
  home.appendChild(rows);

  // Bank scope — which presets the bank export includes (REQ-modified-is-computed-not-tracked).
  let scope: BankScope = 'modified';
  const scopeSel = document.createElement('div');
  scopeSel.className = segmentedStyles.root!;
  const scopeBtns: HTMLButtonElement[] = [];
  // 'All' is what can actually be read: without the factory bank (it failed to
  // load) its unstored sounds are missing, and the note says so rather than
  // listing names the file will not hold (presets.md REQ-the-factory-bank-loads-after-boot).
  const readable = (n: string): boolean => Presets.load(n) !== null;
  const bankNames = (s: BankScope): string[] =>
    (s === 'all' ? Presets.list().filter(readable) : Presets.modified());
  ([['modified', 'Mine'], ['all', 'All']] as [BankScope, string][]).forEach(([value, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.testid = `preset-mgr-bank-scope-${value}`;
    if (value === scope) b.classList.add('active');
    b.addEventListener('click', () => {
      scope = value;
      for (const c of scopeBtns) c.classList.toggle('active', c === b);
      renderHome();
    });
    b.textContent = label;
    scopeBtns.push(b);
    scopeSel.appendChild(b);
  });
  home.appendChild(optionRow('Bank:', scopeSel));

  const scopeNote = chooserNote();
  home.appendChild(scopeNote);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.style.display = 'none';
  fileInput.dataset.testid = 'preset-mgr-file';
  home.appendChild(fileInput);

  const homeActions = document.createElement('div');
  homeActions.className = dialogStyles.actions!;
  homeActions.appendChild(createButton({
    label: 'Close',
    className: switchStyles.root!,
    testId: 'preset-mgr-close',
    onClick: () => modal.close(),
  }));
  home.appendChild(homeActions);

  function renderHome(): void {
    const names = bankNames(scope);
    const missing = scope === 'all' ? Presets.list().length - names.length : 0;
    exportBankRow.disabled = names.length === 0;
    scopeNote.textContent = (names.length === 0
      ? 'Nothing to export yet — save a sound, or switch to All for the factory set.'
      : `${plural(names.length, 'preset')}: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}`)
      + (missing > 0 ? ` (${plural(missing, 'preset')} could not be loaded and ${missing === 1 ? 'is' : 'are'} left out.)` : '');
  }

  // ---- actions ----
  saveRow.addEventListener('click', () => {
    void (async () => {
      const name = await promptName({
        title: 'Save preset',
        message: 'Preset name:',
        defaultValue: opts.session.label,
        confirmLabel: 'Save',
      });
      if (!name) return;
      const snap = Presets.capture(opts.bus);
      try {
        Presets.save(name, snap);
      } catch (e) {
        // Refused by the browser (storage-failures.md REQ-a-failed-save-says-so):
        // nothing changes, and no "Saved" toast claims otherwise.
        await alertStorageFailure({ title: 'Preset not saved', message: `"${name}" could not be saved`, error: e });
        return;
      }
      // The saved patch becomes the new double-tap reset target — the pre-v4
      // behaviour, kept here so Save has exactly one implementation.
      opts.bus.setBaselines(snap);
      opts.session.setActive(name);
      opts.onPresetsChanged();
      renderHome();
      showToast({ message: `Saved preset "${name}"`, testId: 'preset-toast' });
    })();
  });

  exportPresetRow.addEventListener('click', () => {
    // The LIVE sound, not a stored slot: Export and Save must never disagree
    // about what "this preset" means (REQ-one-door-for-saving).
    const name = opts.session.label;
    download(presetFilename(name), buildPresetFile(name, Presets.capture(opts.bus)));
  });

  exportBankRow.addEventListener('click', () => {
    const names = bankNames(scope);
    if (names.length === 0) return;
    const name = scope === 'all' ? 'websynth-all' : 'websynth-bank';
    download(bankFilename(name), buildBankFile(name, Presets.entries(names)));
  });

  // The live sound as a link, named like Export preset names it
  // (preset-share-link.md REQ-the-preset-manager-shares-a-link).
  shareRow.addEventListener('click', () => {
    const name = opts.session.label || 'sound';
    void encodePresetLink(opts.bus, name, Presets.capture(opts.bus)).then((payload) =>
      showShareWindow(`Share "${name}"`, buildPresetShareUrl(window.location.origin, payload)));
  });

  importRow.addEventListener('click', () => fileInput.click());
  // The reply comes back through `initialImport`, in a fresh manager.
  aiRow.addEventListener('click', () => {
    modal.close();
    opts.openAiPrompt();
  });
  deleteRow.addEventListener('click', () => showManage());

  // ================= step 3: delete / revert =================
  const manageIntro = chooserNote();
  manage.appendChild(manageIntro);
  const manageList = document.createElement('div');
  manageList.className = styles.reviewList!;
  manage.appendChild(manageList);
  const manageActions = document.createElement('div');
  manageActions.className = dialogStyles.actions!;
  manageActions.appendChild(createButton({
    label: 'Back',
    className: switchStyles.root!,
    testId: 'preset-delete-back',
    onClick: () => showHome(),
  }));
  manage.appendChild(manageActions);

  /** Remove one preset after a confirm; the live sound is never touched. */
  async function removePreset(name: string): Promise<void> {
    const factory = Presets.isFactory(name);
    const ok = await confirmDialog(factory
      ? {
        title: `Revert "${name}"?`,
        message: `Your edits to the factory preset "${name}" are removed and its factory sound comes back.`,
        confirmLabel: 'Revert',
        danger: true,
      }
      : {
        title: `Delete "${name}"?`,
        message: `The preset "${name}" is removed from this browser.`,
        detail: 'That cannot be undone — export it first if you may want it back.',
        confirmLabel: 'Delete',
        danger: true,
      });
    if (!ok) return;
    Presets.remove(name);
    // What you hear is no longer what that entry holds — say so with the `*`.
    if (opts.session.label === name) opts.session.markDirty();
    opts.onPresetsChanged();
    renderManage();
    showToast({ message: factory ? `Reverted "${name}"` : `Deleted "${name}"`, testId: 'preset-toast' });
  }

  function renderManage(): void {
    const names = Presets.modified();
    manageIntro.textContent = names.length === 0
      ? 'Nothing to delete — you have not saved or edited any presets.'
      : 'Delete a preset you saved, or revert a factory preset you changed.';
    manageList.innerHTML = '';
    manageList.style.display = names.length === 0 ? 'none' : '';
    for (const name of names) {
      const row = document.createElement('div');
      row.className = styles.reviewRow!;
      row.dataset.testid = 'preset-delete-row';
      row.dataset.preset = name;
      const label = document.createElement('span');
      label.className = styles.reviewName!;
      label.textContent = name;
      row.appendChild(label);
      const factory = Presets.isFactory(name);
      row.appendChild(createButton({
        label: factory ? 'Revert' : 'Delete',
        className: `${switchStyles.root!} ${dialogStyles.danger!}`,
        title: factory ? `Put the factory "${name}" back` : `Delete "${name}"`,
        onClick: () => void removePreset(name),
      }));
      manageList.appendChild(row);
    }
  }
  fileInput.addEventListener('change', () => {
    void (async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      // Sized before it is read, like the drop that takes the same file
      // (untrusted-input.md REQ-a-file-is-sized-before-it-is-read).
      const oversized = oversizedFileMessage(f);
      if (oversized) {
        showErrors([oversized], f.name);
        return;
      }
      // With the bus the registry checks run too — as warnings, so a preset from
      // a newer build still imports (preset-authoring.md REQ-semantic-severity-is-the-callers-choice).
      const parsed = parsePresetPayload(await f.text(), opts.bus);
      if (!parsed.ok) {
        showErrors(parsed.errors, f.name);
        return;
      }
      incoming = parsed.presets;
      incomingWarnings = parsed.warnings ?? [];
      showReview();
    })();
  });

  // ================= step 2: import review =================
  let incoming: Record<string, Snapshot> = {};
  /** What the parse warned about — shown on the review step, never blocking. */
  let incomingWarnings: string[] = [];
  let policy: ImportPolicy = 'rename';

  const reviewIntro = chooserNote();
  review.appendChild(reviewIntro);

  const list = document.createElement('div');
  list.className = styles.reviewList!;
  review.appendChild(list);

  const policySel = document.createElement('div');
  policySel.className = segmentedStyles.root!;
  const policyBtns: HTMLButtonElement[] = [];
  ([['rename', 'Keep both'], ['overwrite', 'Overwrite'], ['skip', 'Skip']] as [ImportPolicy, string][])
    .forEach(([value, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.testid = `preset-import-policy-${value}`;
      if (value === policy) b.classList.add('active');
      b.addEventListener('click', () => {
        policy = value;
        for (const c of policyBtns) c.classList.toggle('active', c === b);
        renderReview();
      });
      policyBtns.push(b);
      policySel.appendChild(b);
    });
  const policyRow = optionRow('Name clash:', policySel);
  review.appendChild(policyRow);

  // ---- the problem strip (REQ-the-preset-wizard-reports-every-problem) ----
  // A count line, every message in a scroll box built from the review list's
  // metrics, and a Copy control. It used to be one <div> holding errors[0].
  const errorBlock = document.createElement('div');
  errorBlock.dataset.testid = 'preset-import-errors';
  errorBlock.style.display = 'none';

  const errors = document.createElement('div');
  errors.className = styles.errors!;
  errorBlock.appendChild(errors);

  const errorList = document.createElement('div');
  errorList.className = `${styles.reviewList!} ${styles.errorList!}`;
  errorBlock.appendChild(errorList);

  const errorActions = document.createElement('div');
  errorActions.className = styles.errorActions!;
  const COPY_LABEL = 'Copy errors';
  let errorReport = '';
  const copyErrors: HTMLButtonElement = createButton({
    label: COPY_LABEL,
    className: switchStyles.root!,
    testId: 'preset-import-copy',
    // Built from the message array, not read back off the rows (REQ-the-preset-wizard-reports-every-problem).
    onClick: () => flashCopied(copyErrors, COPY_LABEL, copyText(errorReport)),
  });
  errorActions.appendChild(copyErrors);
  errorBlock.appendChild(errorActions);
  home.insertBefore(errorBlock, homeActions);

  // ---- the warning block (REQ-the-preset-wizard-reports-every-problem) ----
  // On the review step, beside the rows the user is deciding about. A warning
  // says what will not survive the load, so it never blocks Import.
  const warnBlock = document.createElement('div');
  warnBlock.dataset.testid = 'preset-import-warnings';
  warnBlock.style.display = 'none';
  const warnHead = document.createElement('div');
  warnHead.className = styles.warnHead!;
  warnBlock.appendChild(warnHead);
  const warnList = document.createElement('div');
  warnList.className = `${styles.reviewList!} ${styles.warnList!}`;
  warnBlock.appendChild(warnList);
  review.appendChild(warnBlock);

  const reviewActions = document.createElement('div');
  reviewActions.className = dialogStyles.actions!;
  reviewActions.appendChild(createButton({
    label: 'Back',
    className: switchStyles.root!,
    testId: 'preset-import-back',
    onClick: () => showHome(),
  }));
  const confirmBtn = createButton({
    label: 'Import',
    className: switchStyles.root!,
    testId: 'preset-import-confirm',
    onClick: () => applyImport(),
  });
  reviewActions.appendChild(confirmBtn);
  review.appendChild(reviewActions);

  const CHIP: Record<string, string> = {
    new: styles.chipNew!,
    identical: styles.chipIdentical!,
    conflict: styles.chipConflict!,
  };

  let plan: ImportPlan = { rows: [], writes: [], counts: { new: 0, identical: 0, conflict: 0, writes: 0 } };

  function renderReview(): void {
    // A listed name whose sound cannot be read is still taken: a conflict, never
    // `new` (REQ-preset-import-is-a-two-step-wizard).
    const names = Presets.list();
    const existing = Presets.entries(names);
    plan = planImport(incoming, existing, policy, names.filter((n) => !Object.hasOwn(existing, n)));
    list.innerHTML = '';
    for (const row of plan.rows) {
      const el = document.createElement('div');
      el.className = styles.reviewRow!;
      el.dataset.testid = `preset-import-row-${row.source}`;

      const name = document.createElement('span');
      name.className = styles.reviewName!;
      name.textContent = row.source;
      el.appendChild(name);

      // Only show a target when the policy actually moves it — otherwise the
      // arrow is noise on every single row.
      if (row.target !== row.source) {
        const target = document.createElement('span');
        target.className = styles.reviewTarget!;
        target.textContent = `→ ${row.target}`;
        el.appendChild(target);
      }

      const chip = document.createElement('span');
      chip.className = `${styles.chip!} ${CHIP[row.status] ?? ''}`;
      chip.textContent = row.status;
      el.appendChild(chip);
      list.appendChild(el);
    }

    const c = plan.counts;
    const parts = [`${c.new} new`];
    if (c.conflict) parts.push(`${c.conflict} clashing`);
    if (c.identical) parts.push(`${c.identical} already identical`);
    const load = loadTarget();
    reviewIntro.textContent = `This file holds ${plural(plan.rows.length, 'preset')} — ${parts.join(', ')}. ` +
      (load ? 'It is loaded when you confirm.' : 'Your current sound is not touched.');
    policyRow.style.display = c.conflict ? '' : 'none';
    confirmBtn.disabled = c.writes === 0 && !load;
    confirmBtn.textContent = load
      ? (c.writes === 0 ? 'Load' : 'Import and load')
      : c.writes === 0
        ? 'Nothing to import'
        : `Import ${plural(c.writes, 'preset')}`;

    // What the file gets wrong but can still be loaded with (REQ-the-preset-wizard-reports-every-problem). Rendered
    // here, next to the decision, and never touching confirmBtn.disabled.
    const w = incomingWarnings;
    warnBlock.style.display = w.length === 0 ? 'none' : '';
    warnHead.textContent = `${w.length} ${w.length === 1 ? 'warning' : 'warnings'} — it will import anyway`;
    fillRows(warnList, styles.warnRow!, w);
  }

  /**
   * The stored name a one-sound link loads once confirmed, or null: it is the
   * row's target, or its own name when that is already stored identically. A
   * conflict skipped by the policy loads nothing
   * (preset-share-link.md REQ-a-one-sound-link-imports-and-loads).
   */
  function loadTarget(): string | null {
    if (!opts.loadSingle || !opts.loadPreset || plan.rows.length !== 1) return null;
    const row = plan.rows[0]!;
    if (row.status === 'identical') return row.source;
    return plan.writes.some((w) => w.source === row.source) ? row.target : null;
  }

  function applyImport(): void {
    const load = loadTarget();
    // What fits is stored; what the browser refuses is counted and reported
    // (storage-failures.md REQ-a-failed-save-says-so).
    let refused: unknown = null;
    let stored = 0;
    for (const w of plan.writes) {
      const snap = incoming[w.source];
      if (!snap) continue;
      try {
        Presets.save(w.target, snap);
        stored++;
      } catch (e) {
        refused ??= e;
      }
    }
    opts.onPresetsChanged();
    modal.close();
    if (refused !== null) {
      const missed = plan.writes.length - stored;
      void alertStorageFailure({
        title: 'Some presets not imported',
        message: `${plural(stored, 'preset')} imported; ${plural(missed, 'preset')} could not be saved`,
        error: refused,
      });
      return;
    }
    opts.onImported?.();
    if (load) {
      opts.loadPreset!(load);
      showToast({ message: stored > 0 ? `Imported and loaded "${load}"` : `Loaded "${load}"`, testId: 'preset-toast' });
      return;
    }
    const n = stored;
    showToast({
      message: `Imported ${plural(n, 'preset')} — pick one from the Preset menu`,
      testId: 'preset-toast',
    });
  }

  /**
   * Report a refused file — **every** message it produced (REQ-the-preset-wizard-reports-every-problem). This strip is
   * the only place they are ever shown: the paste door raises no dialog of its
   * own, so its failures land here too.
   */
  function showErrors(list_: string[], file?: string): void {
    const n = list_.length;
    errors.textContent = n === 0
      ? 'Could not read that file.'
      : `${n} ${n === 1 ? 'problem' : 'problems'} — nothing was imported`;

    fillRows(errorList, styles.errorRow!, list_);
    errorList.style.display = n === 0 ? 'none' : '';
    errorActions.style.display = n === 0 ? 'none' : '';
    errorReport = buildFailureReport({
      title: 'Preset import failed', file, errors: list_, capped: isCapped(list_),
    });
    errorBlock.style.display = '';
  }

  function showHome(): void {
    errorBlock.style.display = 'none';
    review.style.display = 'none';
    manage.style.display = 'none';
    home.style.display = '';
    renderHome();
  }

  function showReview(): void {
    errorBlock.style.display = 'none';
    home.style.display = 'none';
    manage.style.display = 'none';
    review.style.display = '';
    renderReview();
  }

  function showManage(): void {
    errorBlock.style.display = 'none';
    home.style.display = 'none';
    review.style.display = 'none';
    manage.style.display = '';
    renderManage();
  }

  renderHome();
  // A pasted payload skips step 1 entirely: the user already chose what to
  // import, so landing on the file-picker home would be a step backwards.
  if (opts.initialImport) {
    if (opts.initialImport.ok) {
      incoming = opts.initialImport.presets;
      incomingWarnings = opts.initialImport.warnings ?? [];
      showReview();
    } else {
      // The paste door shows no errors of its own (paste-import.md REQ-paste-confirm-routes-by-kind), so
      // this strip is the only place a bad pasted payload is ever explained.
      showErrors(opts.initialImport.errors, 'pasted text');
    }
  }
  modal.open();
}
