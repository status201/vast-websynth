// The About card's **Workspace** section (specs/features/workspace.md): everything in
// this browser to a file, and back. It sits between Play offline and Restore to
// Factory Settings (factory-reset.md "Layer touchpoints" owns the card's order).
//
// It reports in its own status line, not in a toast: a toast sits below a modal's
// backdrop.
import { Modal } from './modal';
import { createButton } from './button';
import { createProgressBar } from './progress-bar';
import { createStatusLine } from './status-line';
import { exportWorkspace, EXPORTING } from './workspace-export';
import { openWorkspaceFile } from './workspace-import-modal';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/about-section.module.css';

const PITCH = 'Every song, sound, drum kit, sample, playlist and setting in this browser, in one file.';

export function buildWorkspaceSection(): HTMLElement {
  const root = document.createElement('div');
  root.className = styles.root!;
  root.dataset.testid = 'workspace';

  const status = createStatusLine('workspace-status');

  const bar = createProgressBar({ testId: 'workspace-progress', label: 'Workspace export' });
  bar.el.hidden = true;

  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.zip';
  file.hidden = true;
  file.dataset.testid = 'workspace-file';

  const busy = (on: boolean): void => {
    exportBtn.disabled = on;
    importBtn.disabled = on;
  };

  const exportBtn = createButton({
    label: 'Export workspace',
    className: switchStyles.root!,
    testId: 'workspace-export',
    onClick: async () => {
      busy(true);
      status.say(EXPORTING);
      bar.set(0);
      bar.el.hidden = false;
      const res = await exportWorkspace((ratio) => bar.set(ratio));
      bar.el.hidden = true;
      status.say(res.message, res.ok ? 'ok' : 'bad');
      busy(false);
    },
  });

  const importBtn = createButton({
    label: 'Import workspace…',
    className: switchStyles.root!,
    testId: 'workspace-import',
    onClick: () => file.click(),
  });

  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = ''; // so the same file can be chosen again
    if (!chosen) return;
    busy(true);
    status.say('Reading the file…');
    const res = await openWorkspaceFile(chosen);
    status.say(PITCH);
    if (res.kind === 'other') {
      status.say(`"${chosen.name}" is not a workspace. Songs and projects open with Import in the Song tab.`, 'bad');
    }
    busy(false);
  });

  const row = document.createElement('div');
  row.className = `${styles.row!} ${Modal.closeBtnClass}`;
  row.append(exportBtn, importBtn);
  root.append(row, status.el, bar.el, file);
  status.say(PITCH);
  return root;
}
