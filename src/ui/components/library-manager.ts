import { Modal } from './modal';
import { alertStorageFailure } from '../storage-failure';
import { createButton } from './button';
import { confirmDialog, promptName, type ConfirmOptions } from './dialog';
import { showToast } from './toast';
import type { Snapshot } from '../../state/preset';
import { planImport, type ImportPlan, type ImportPolicy } from '../../state/import-plan';
import { oversizedFileMessage } from '../../state/import-cap';
import { buildFailureReport, isCapped } from '../failure-report';
import { chooserNote, optionRow } from './chooser';
import { copyText, flashCopied } from '../clipboard';
import { SegmentedGroup } from './segmented-group';
import { plural } from '../../utils/format';
import switchStyles from '../styles/switch.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/library-manager.module.css';

/**
 * The manager behind a library of named things: the player's sounds
 * (`preset-manager-modal.ts`, presets.md) and drum kits (`kit-manager-modal.ts`,
 * drum-kits.md). A caller brings its home rows, its store and its parser; the steps
 * they share are here:
 *
 * - **import**, a two-step wizard (presets.md REQ-preset-import-is-a-two-step-wizard):
 *   choosing a file never writes anything, it moves to a review list with a
 *   per-import conflict policy and a confirm button that states the exact count. The
 *   decisions are the pure `planImport`; this file only renders them;
 * - the **problem strip** (REQ-the-preset-wizard-reports-every-problem);
 * - **delete**, one row per entry, each asked about first.
 */

/** A file read, collapsed to one shape for the review. */
export type LibraryParse =
  | { ok: true; entries: Record<string, Snapshot>; warnings?: string[] }
  | { ok: false; errors: string[] };

/** What removing one entry says and does. */
export interface RemovePlan {
  /** The row's button, its tooltip, and the toast afterwards. */
  label: string;
  title: string;
  done: string;
  confirm: ConfirmOptions;
}

export interface LibraryManagerOptions {
  title: string;
  /** Namespaces every testid: `<prefix>-manager`, `<prefix>-import-review`, … */
  prefix: 'preset' | 'kit';
  /** One entry, in the messages. */
  noun: string;
  /** The home step's rows and options, above the file input and Close. */
  home: readonly HTMLElement[];
  /** Repaint what the caller's home rows show; the stored set may have changed. */
  renderHome(): void;
  store: {
    list(): string[];
    /** Without the names that cannot be read. */
    entries(names: readonly string[]): Record<string, Snapshot>;
    save(name: string, snap: Snapshot): unknown;
    remove(name: string): void;
  };
  parse(text: string): LibraryParse;
  /** The stored set changed: an import, or a delete. */
  onChanged(): void;
  remove: {
    names(): string[];
    /** The step's sentence, with something to list or with nothing. */
    intro(any: boolean): string;
    plan(name: string): RemovePlan;
    /** After one was removed, before the lists repaint. */
    onRemoved(name: string): void;
  };
  /** Where an imported entry is picked, for the toast. */
  pickHint: string;
  /** Every write of an import landed. */
  onImported?(): void;
  /**
   * The stored name this import also loads, or null. With one, the confirm reads
   * "Import and load" (preset-share-link.md REQ-a-one-sound-link-imports-and-loads).
   */
  loadTarget?(plan: ImportPlan): string | null;
  load?(name: string): void;
}

export interface LibraryManager {
  readonly modal: Modal;
  /** Open the file picker; what it picks goes to the review, or the problem strip. */
  chooseFile(): void;
  /** Review an already-read payload; a refused one shows its reasons on the home step. */
  review(parse: LibraryParse, source: string): void;
  showRemove(): void;
  renderHome(): void;
}

const capital = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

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

/**
 * Ask for a name and store the thing under it. Resolves to the name it got, or null
 * when the player backed out or the browser refused the write, which is reported
 * (storage-failures.md REQ-a-failed-save-says-so): nothing changes then, and no
 * "Saved" toast claims otherwise.
 */
export async function saveNamed(opts: {
  prefix: LibraryManagerOptions['prefix'];
  noun: string;
  suggested: string;
  /** May this name be written? Asks when it would replace something. */
  mayWrite?(name: string): Promise<boolean>;
  /** Returns the name it was stored under. */
  write(name: string): string;
}): Promise<string | null> {
  const { prefix, noun } = opts;
  const name = await promptName({
    title: `Save ${noun}`,
    message: `${capital(noun)} name:`,
    defaultValue: opts.suggested,
    confirmLabel: 'Save',
  });
  if (!name || (opts.mayWrite && !await opts.mayWrite(name))) return null;
  let stored: string;
  try {
    stored = opts.write(name);
  } catch (e) {
    await alertStorageFailure({ title: `${capital(noun)} not saved`, message: `"${name}" could not be saved`, error: e });
    return null;
  }
  showToast({ message: `Saved ${noun} "${stored}"`, testId: `${prefix}-toast` });
  return stored;
}

/** Build the manager and open it on its home step. */
export function openLibraryManager(opts: LibraryManagerOptions): LibraryManager {
  const { prefix, noun, store } = opts;
  const id = (suffix: string): string => `${prefix}-${suffix}`;
  const toast = (message: string): void => { showToast({ message, testId: id('toast') }); };
  const button = (label: string, testId: string, onClick: () => void): HTMLButtonElement =>
    createButton({ label, className: switchStyles.root!, testId, onClick });
  const box = (className: string): HTMLDivElement => {
    const el = document.createElement('div');
    el.className = className;
    return el;
  };

  const modal = new Modal({ title: opts.title });
  modal.body.dataset.testid = id('manager');

  const home = document.createElement('div');
  const review = document.createElement('div');
  review.dataset.testid = id('import-review');
  // Step 3 (presets.md REQ-a-stored-preset-can-be-deleted).
  const manage = document.createElement('div');
  manage.dataset.testid = id('delete-step');
  const steps = [home, review, manage];
  modal.body.append(...steps);

  /** Show one step; whatever was refused before is no longer the news. */
  function show(step: HTMLElement, render: () => void): void {
    errorBlock.style.display = 'none';
    for (const s of steps) s.style.display = s === step ? '' : 'none';
    render();
  }

  // ================= step 1: home (chooser-rows.md) =================
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.style.display = 'none';
  fileInput.dataset.testid = id('mgr-file');
  fileInput.addEventListener('change', () => {
    void (async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      // Sized before it is read, like the drop that takes the same file
      // (untrusted-input.md REQ-a-file-is-sized-before-it-is-read).
      const oversized = oversizedFileMessage(f);
      showParse(oversized ? { ok: false, errors: [oversized] } : opts.parse(await f.text()), f.name);
    })();
  });

  // ---- the problem strip (REQ-the-preset-wizard-reports-every-problem) ----
  // A count line, every message in a scroll box built from the review list's
  // metrics, and a Copy control.
  const errorBlock = document.createElement('div');
  errorBlock.dataset.testid = id('import-errors');
  const errorHead = box(styles.errors!);
  const errorList = box(`${styles.reviewList!} ${styles.errorList!}`);
  const errorActions = box(styles.errorActions!);
  const COPY_LABEL = 'Copy errors';
  let errorReport = '';
  // Built from the message array, not read back off the rows.
  const copyErrors: HTMLButtonElement = button(COPY_LABEL, id('import-copy'),
    () => flashCopied(copyErrors, COPY_LABEL, copyText(errorReport)));
  errorActions.appendChild(copyErrors);
  errorBlock.append(errorHead, errorList, errorActions);

  const homeActions = box(dialogStyles.actions!);
  homeActions.appendChild(button('Close', id('mgr-close'), () => modal.close()));
  home.append(...opts.home, fileInput, errorBlock, homeActions);

  /**
   * Report a refused file — **every** message it produced. This strip is
   * the only place they are ever shown: the paste door raises no dialog of its
   * own, so its failures land here too.
   */
  function showErrors(messages: string[], file: string): void {
    const n = messages.length;
    errorHead.textContent = n === 0
      ? 'Could not read that file.'
      : `${plural(n, 'problem')} — nothing was imported`;
    fillRows(errorList, styles.errorRow!, messages);
    errorList.style.display = n === 0 ? 'none' : '';
    errorActions.style.display = n === 0 ? 'none' : '';
    errorReport = buildFailureReport({
      title: `${capital(noun)} import failed`, file, errors: messages, capped: isCapped(messages),
    });
    errorBlock.style.display = '';
  }

  // ================= step 2: import review =================
  let incoming: Record<string, Snapshot> = {};
  /** What the parse warned about — shown on the review step, never blocking. */
  let incomingWarnings: string[] = [];
  let policy: ImportPolicy = 'rename';
  let plan: ImportPlan = planImport({}, {}, policy);

  const reviewIntro = chooserNote();
  const list = box(styles.reviewList!);
  const policySel = new SegmentedGroup<ImportPolicy>({
    options: ([['rename', 'Keep both'], ['overwrite', 'Overwrite'], ['skip', 'Skip']] as [ImportPolicy, string][])
      .map(([value, label]) => ({ value, label, testId: id(`import-policy-${value}`) })),
    value: policy,
    onSelect: (value) => {
      policy = value;
      renderReview();
    },
  });
  const policyRow = optionRow('Name clash:', policySel.el);

  // On the review step, beside the rows the user is deciding about. A warning
  // says what will not survive the load, so it never blocks Import.
  const warnBlock = document.createElement('div');
  warnBlock.dataset.testid = id('import-warnings');
  const warnHead = box(styles.warnHead!);
  const warnList = box(`${styles.reviewList!} ${styles.warnList!}`);
  warnBlock.append(warnHead, warnList);

  const reviewActions = box(dialogStyles.actions!);
  const confirmBtn = button('Import', id('import-confirm'), () => applyImport());
  reviewActions.append(button('Back', id('import-back'), () => showHome()), confirmBtn);
  review.append(reviewIntro, list, policyRow, warnBlock, reviewActions);

  const CHIP: Record<string, string> = {
    new: styles.chipNew!,
    identical: styles.chipIdentical!,
    conflict: styles.chipConflict!,
  };

  function renderReview(): void {
    // A listed name whose entry cannot be read is still taken: a conflict, never
    // `new` (REQ-preset-import-is-a-two-step-wizard).
    const names = store.list();
    const existing = store.entries(names);
    plan = planImport(incoming, existing, policy, names.filter((n) => !Object.hasOwn(existing, n)));
    list.innerHTML = '';
    for (const row of plan.rows) {
      const el = box(styles.reviewRow!);
      el.dataset.testid = id(`import-row-${row.source}`);
      const cell = (cls: string, text: string): void => {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        el.appendChild(span);
      };
      cell(styles.reviewName!, row.source);
      // Only show a target when the policy actually moves it — otherwise the
      // arrow is noise on every single row.
      if (row.target !== row.source) cell(styles.reviewTarget!, `→ ${row.target}`);
      cell(`${styles.chip!} ${CHIP[row.status] ?? ''}`, row.status);
      list.appendChild(el);
    }

    const c = plan.counts;
    const parts = [`${c.new} new`];
    if (c.conflict) parts.push(`${c.conflict} clashing`);
    if (c.identical) parts.push(`${c.identical} already identical`);
    const load = opts.loadTarget?.(plan) ?? null;
    reviewIntro.textContent = `This file holds ${plural(plan.rows.length, noun)} — ${parts.join(', ')}. ` +
      (load ? 'It is loaded when you confirm.' : 'Your current sound is not touched.');
    policyRow.style.display = c.conflict ? '' : 'none';
    confirmBtn.disabled = c.writes === 0 && !load;
    confirmBtn.textContent = load
      ? (c.writes === 0 ? 'Load' : 'Import and load')
      : c.writes === 0
        ? 'Nothing to import'
        : `Import ${plural(c.writes, noun)}`;

    // What the file gets wrong but can still be loaded with. Rendered here, next to
    // the decision, and never touching confirmBtn.disabled.
    warnBlock.style.display = incomingWarnings.length === 0 ? 'none' : '';
    warnHead.textContent = `${plural(incomingWarnings.length, 'warning')} — it will import anyway`;
    fillRows(warnList, styles.warnRow!, incomingWarnings);
  }

  function applyImport(): void {
    const load = opts.loadTarget?.(plan) ?? null;
    // What fits is stored; what the browser refuses is counted and reported
    // (storage-failures.md REQ-a-failed-save-says-so).
    let refused: unknown = null;
    let stored = 0;
    for (const w of plan.writes) {
      const snap = incoming[w.source];
      if (!snap) continue;
      try {
        store.save(w.target, snap);
        stored++;
      } catch (e) {
        refused ??= e;
      }
    }
    opts.onChanged();
    modal.close();
    if (refused !== null) {
      const missed = plan.writes.length - stored;
      void alertStorageFailure({
        title: `Some ${noun}s not imported`,
        message: `${plural(stored, noun)} imported; ${plural(missed, noun)} could not be saved`,
        error: refused,
      });
      return;
    }
    opts.onImported?.();
    if (load) {
      opts.load?.(load);
      toast(stored > 0 ? `Imported and loaded "${load}"` : `Loaded "${load}"`);
      return;
    }
    toast(`Imported ${plural(stored, noun)} — ${opts.pickHint}`);
  }

  function showParse(parse: LibraryParse, source: string): void {
    if (!parse.ok) {
      showErrors(parse.errors, source);
      return;
    }
    incoming = parse.entries;
    incomingWarnings = parse.warnings ?? [];
    show(review, renderReview);
  }

  // ================= step 3: delete =================
  const manageIntro = chooserNote();
  const manageList = box(styles.reviewList!);
  const manageActions = box(dialogStyles.actions!);
  manageActions.appendChild(button('Back', id('delete-back'), () => showHome()));
  manage.append(manageIntro, manageList, manageActions);

  /** Remove one entry after a confirm; the live sound is never touched. */
  async function removeEntry(name: string, what: RemovePlan): Promise<void> {
    if (!await confirmDialog(what.confirm)) return;
    store.remove(name);
    opts.remove.onRemoved(name);
    opts.onChanged();
    renderManage();
    toast(what.done);
  }

  function renderManage(): void {
    const names = opts.remove.names();
    manageIntro.textContent = opts.remove.intro(names.length > 0);
    manageList.innerHTML = '';
    manageList.style.display = names.length === 0 ? 'none' : '';
    for (const name of names) {
      const what = opts.remove.plan(name);
      const row = box(styles.reviewRow!);
      row.dataset.testid = id('delete-row');
      row.dataset[prefix] = name;
      const label = document.createElement('span');
      label.className = styles.reviewName!;
      label.textContent = name;
      row.append(label, createButton({
        label: what.label,
        className: `${switchStyles.root!} ${dialogStyles.danger!}`,
        title: what.title,
        onClick: () => void removeEntry(name, what),
      }));
      manageList.appendChild(row);
    }
  }

  const showHome = (): void => show(home, opts.renderHome);
  showHome();
  modal.open();
  return {
    modal,
    chooseFile: () => fileInput.click(),
    review: showParse,
    showRemove: () => show(manage, renderManage),
    renderHome: opts.renderHome,
  };
}
