/**
 * Import a workspace (workspace.md): read the file, show what it holds beside what
 * this browser holds, and replace one with the other once the player says so. Every
 * door leads here (REQ-every-file-door-takes-a-workspace), and nothing is written
 * before the button (REQ-an-import-replaces-after-a-review).
 */
import { Modal } from './modal';
import { createButton } from './button';
import { optionRow } from './chooser';
import { alertDialog } from './dialog';
import { SegmentedGroup } from './segmented-group';
import { createStatusLine } from './status-line';
import { exportWorkspace, EXPORTING } from './workspace-export';
import { Presets } from '../../state/preset';
import { loadSongValidator } from '../../state/song';
import { countWork, openWorkspace, WorkspaceError, type WorkspaceFile } from '../../state/workspace';
import { replaceWorkspace, workspaceHere, type WorkspaceHere } from '../../state/workspace-store';
import { plural } from '../../utils/format';
import { ZipError } from '../../utils/zip';
import { buildFailureReportFor, thrownMessage } from '../failure-report';
import { storageFailureReason } from '../storage-failure';
import switchStyles from '../styles/switch.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/workspace-import.module.css';

export type WorkspaceOpenResult =
  /** Not a workspace: some other zip, or no zip. Nothing was shown. */
  | { kind: 'other' }
  /** The review, or the reason it could not open, was shown and is closed. */
  | { kind: 'workspace' };

export async function openWorkspaceFile(
  file: File,
  reload: () => void = () => location.reload(),
): Promise<WorkspaceOpenResult> {
  let ws: WorkspaceFile | null;
  let here: WorkspaceHere;
  try {
    const { validateSongFile } = await loadSongValidator();
    ws = await openWorkspace(file, validateSongFile);
    if (!ws) return { kind: 'other' };
    await Presets.ready().catch(() => {}); // only for the counts of own sounds
    here = await workspaceHere();
  } catch (e) {
    if (e instanceof ZipError) return { kind: 'other' };
    const title = 'Workspace not imported';
    await alertDialog({
      title,
      message: `${thrownMessage(e)}\n\nNothing in this browser was changed.`,
      copyable: buildFailureReportFor(title, thrownMessage(e), file.name),
      copyLabel: 'Copy error',
    });
    return { kind: 'workspace' };
  }
  await review(ws, here, reload);
  return { kind: 'workspace' };
}

const para = (className: string, text: string): HTMLParagraphElement => {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
};

function savedLine(ws: WorkspaceFile): string {
  const when = ws.savedAt
    ? ` on ${ws.savedAt.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}`
    : '';
  return `Exported${when}${ws.appVersion ? ` by VAST ${ws.appVersion}` : ''}.`;
}

function comparison(ws: WorkspaceFile, here: WorkspaceHere): HTMLTableElement {
  const theirs = countWork(ws.store);
  const table = document.createElement('table');
  table.className = styles.table!;
  table.dataset.testid = 'workspace-import-table';
  const cell = (tag: 'th' | 'td', text: string, scope?: string): HTMLElement => {
    const c = document.createElement(tag);
    c.textContent = text;
    if (scope) c.setAttribute('scope', scope);
    return c;
  };
  const head = table.createTHead().insertRow();
  head.append(cell('td', ''), cell('th', 'In this file', 'col'), cell('th', 'In this browser', 'col'));
  const body = table.createTBody();
  for (const [label, a, b] of [
    ['Songs', theirs.songs, here.songs],
    ['Your own sounds', theirs.sounds, here.sounds],
    ['Drum kits', theirs.kits, here.kits],
    ['Playlists', theirs.playlists, here.playlists],
    ['Samples', ws.samples, here.samples],
  ] as const) {
    body.insertRow().append(cell('th', label, 'row'), cell('td', String(a)), cell('td', String(b)));
  }
  return table;
}

/** What the file holds that will not come across whole, or ''. */
function fileWarning(ws: WorkspaceFile): string {
  const out: string[] = [];
  if (ws.unreadableSongs > 0) {
    out.push(`${plural(ws.unreadableSongs, 'song')} in this file cannot be opened by this version of VAST. `
      + 'They are kept, in case a newer version can.');
  }
  if (ws.openSongUnreadable) out.push('The song that was open cannot be read and is left out.');
  return out.join(' ');
}

/** The dialog. Resolves when it closes without importing; after an import the page reloads. */
function review(ws: WorkspaceFile, here: WorkspaceHere, reload: () => void): Promise<void> {
  return new Promise((resolve) => {
    const atRisk = here.songs + here.sounds + here.kits + here.playlists > 0 || here.unsaved;
    let settings = true;
    let busy = false;

    const modal = new Modal({
      title: 'Import workspace',
      onClose: resolve,
      // A decision about everything here: no stray click settles it, and nothing
      // closes it while the stores are being replaced.
      dismissOnBackdrop: false,
      beforeClose: () => !busy,
    });
    modal.body.dataset.testid = 'workspace-import-modal';

    modal.body.append(para(dialogStyles.message!, savedLine(ws)), comparison(ws, here));

    const choice = new SegmentedGroup<boolean>({
      options: [
        { value: true, label: 'From the file', testId: 'workspace-settings-file' },
        { value: false, label: 'Keep mine', testId: 'workspace-settings-mine', title: 'Theme, size, performance mode, keyboard, MIDI and layout stay as they are here' },
      ],
      value: settings,
      onSelect: (v) => { settings = v; },
    });
    modal.body.append(optionRow('Settings:', choice.el));

    const fromFile = fileWarning(ws);
    if (fromFile) modal.body.append(para(styles.warning!, fromFile));
    if (atRisk) {
      modal.body.append(para(styles.warning!,
        `This replaces every song, sound, drum kit, sample and playlist in this browser${here.unsaved ? ', and the open song with its unsaved changes' : ''}. It cannot be undone.`));
    }

    const status = createStatusLine('workspace-import-status');
    status.el.classList.add(styles.status!);

    const buttons: HTMLButtonElement[] = [];
    const setBusy = (on: boolean): void => {
      busy = on;
      for (const b of [...buttons, ...choice.buttons]) b.disabled = on;
    };

    const cancel = createButton({
      label: 'Cancel',
      className: switchStyles.root!,
      testId: 'workspace-cancel',
      onClick: () => modal.close(),
    });
    buttons.push(cancel);

    if (atRisk) {
      buttons.push(createButton({
        label: 'Export this one first',
        className: switchStyles.root!,
        testId: 'workspace-export-first',
        onClick: async () => {
          setBusy(true);
          status.say(EXPORTING);
          const res = await exportWorkspace();
          status.say(res.message, res.ok ? 'ok' : 'bad');
          setBusy(false);
        },
      }));
    }

    const confirm = createButton({
      label: atRisk ? 'Replace' : 'Open workspace',
      className: atRisk ? `${switchStyles.root!} ${dialogStyles.danger!}` : switchStyles.root!,
      testId: 'workspace-replace',
      onClick: async () => {
        setBusy(true);
        status.say(ws.samples > 0 ? `Checking and storing ${plural(ws.samples, 'sample')}…` : 'Storing…');
        try {
          await replaceWorkspace(ws, { settings });
        } catch (e) {
          const why = e instanceof WorkspaceError ? e.message : `It could not be stored: ${storageFailureReason(e)}.`;
          status.say(`${why} Nothing in this browser was changed.`, 'bad');
          setBusy(false);
          return;
        }
        // Still busy: the next thing on screen is the imported workspace.
        status.say('Reloading…');
        reload();
      },
    });
    buttons.push(confirm);

    const row = document.createElement('div');
    row.className = `${dialogStyles.actions!} ${styles.actions!}`;
    row.append(...buttons);
    modal.body.append(status.el, row);

    modal.open();
    // Enter must not replace a player's work by reflex.
    (atRisk ? cancel : confirm).focus();
  });
}
