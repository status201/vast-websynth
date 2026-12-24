import { Modal } from './modal';
import { createButton } from './button';
import { copyText, flashCopied } from '../clipboard';
import switchStyles from '../styles/switch.module.css';
import { SegmentedGroup } from './segmented-group';
import dialogStyles from '../styles/dialog.module.css';
import { chooserNote, chooserRow, chooserRows, optionRow } from './chooser';

/**
 * The Export chooser (project-export.md REQ-export-modal-offers-song-or-project): Song (.json) — the unchanged
 * default — or Project (.zip, song + sampler audio clips), or the whole Workspace
 * (.zip, everything in this browser; workspace.md). Built on the shared
 * {@link Modal}. The Project row is disabled with an explanation when no
 * sampler slot has audio loaded; picking Project reveals a local-state WAV/MP3
 * clip-format toggle (WAV default; MP3 shows a length caveat).
 */

export type ExportKind = 'json' | 'project' | 'workspace';
export type ClipFormat = 'wav' | 'mp3';

export interface ExportSongModalOptions {
  /** Whether any sampler slot has a decoded buffer (enables the Project row). */
  hasSamplerAudio: boolean;
  /** Called once on confirm, after the modal closes. Never called on cancel. */
  onExport: (kind: ExportKind, fmt: ClipFormat) => void;
  /**
   * When provided, renders a "Copy Link" action (testid `song-share-link`)
   * that copies a shareable URL for the current song (song-share-link.md
   * REQ-export-modal-copies-a-link). Independent of the export-kind rows; does not close the modal.
   */
  makeShareUrl?: () => Promise<string>;
}

export function openExportSongModal(opts: ExportSongModalOptions): void {
  let kind: ExportKind = 'json';
  let fmt: ClipFormat = 'wav';
  let confirmed = false;

  const modal = new Modal({
    title: 'Export',
    onClose: () => {
      if (confirmed) opts.onExport(kind, fmt);
    },
  });
  modal.body.dataset.testid = 'export-modal';

  // ---- kind rows (radio-style; chooser-rows.md) ----
  const rows = chooserRows();
  const jsonRow = chooserRow('Song (.json)', 'Patterns, params and arrangement — audio not included.', 'export-kind-json');
  const projectRow = chooserRow('Project (.zip)', 'The song plus every loaded sampler clip, importable in one step.', 'export-kind-project');
  rows.appendChild(jsonRow);
  const workspaceRow = chooserRow('Workspace (.zip)', 'Everything in this browser: all songs with their samples, sounds, drum kits, playlists and settings.', 'export-kind-workspace');
  rows.appendChild(projectRow);
  rows.appendChild(workspaceRow);
  modal.body.appendChild(rows);

  const projectNote = chooserNote('No sampler audio loaded — a project would contain only the song.');
  projectNote.dataset.testid = 'export-project-note';
  modal.body.appendChild(projectNote);

  // ---- clip format (Project only; local state, not a ParamBus param) ----
  const fmtSel = new SegmentedGroup<ClipFormat>({
    options: (['wav', 'mp3'] as ClipFormat[]).map((f) => ({
      value: f, label: f.toUpperCase(), testId: `export-fmt-${f}`,
    })),
    value: fmt,
    onSelect: (f) => { fmt = f; render(); },
  });
  const fmtRow = optionRow('Clips:', fmtSel.el);
  modal.body.appendChild(fmtRow);

  const mp3Note = chooserNote('MP3 encoder padding slightly alters clip length — bar-exact loops may drift; use WAV for those.');
  modal.body.appendChild(mp3Note);

  // ---- actions ----
  const actions = document.createElement('div');
  actions.className = dialogStyles.actions!;
  let shareBtn: HTMLButtonElement | null = null;
  if (opts.makeShareUrl) {
    const makeShareUrl = opts.makeShareUrl;
    const btn = createButton({
      label: 'Copy Link',
      className: switchStyles.root!,
      testId: 'song-share-link',
      onClick: () => flashCopied(
        btn,
        'Copy Link',
        makeShareUrl().then((url) => copyText(url)),
      ),
    });
    actions.appendChild(btn);
    shareBtn = btn;
  }
  actions.appendChild(createButton({
    label: 'Cancel',
    className: switchStyles.root!,
    testId: 'export-cancel',
    onClick: () => modal.close(),
  }));
  const confirmBtn = createButton({
    label: 'Export',
    className: switchStyles.root!,
    testId: 'export-confirm',
    onClick: () => { confirmed = true; modal.close(); },
  });
  actions.appendChild(confirmBtn);
  modal.body.appendChild(actions);

  const render = (): void => {
    jsonRow.classList.toggle('on', kind === 'json');
    projectRow.classList.toggle('on', kind === 'project');
    workspaceRow.classList.toggle('on', kind === 'workspace');
    projectRow.disabled = !opts.hasSamplerAudio;
    projectNote.style.display = opts.hasSamplerAudio ? 'none' : '';
    fmtRow.style.display = kind === 'project' ? '' : 'none';
    mp3Note.style.display = kind === 'project' && fmt === 'mp3' ? '' : 'none';
    if (shareBtn) {
      // A share URL embeds only the song JSON — it can never carry sampler audio
      // or a workspace (song-share-link.md REQ-export-modal-copies-a-link).
      shareBtn.disabled = kind !== 'json';
      shareBtn.title = {
        json: 'Copy a shareable URL that opens this song',
        project: "Share links can't include sampler audio — choose Song (.json) to copy a link.",
        workspace: 'A share link holds one song — choose Song (.json) to copy a link.',
      }[kind];
    }
  };

  jsonRow.addEventListener('click', () => { kind = 'json'; render(); });
  projectRow.addEventListener('click', () => {
    if (projectRow.disabled) return;
    kind = 'project';
    render();
  });

  workspaceRow.addEventListener('click', () => { kind = 'workspace'; render(); });

  render();
  modal.open();
  confirmBtn.focus();
}
