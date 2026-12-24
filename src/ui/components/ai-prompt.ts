// The AI Prompt window's opener, and the Song panel's button over it. The window
// hands the user a copyable prompt that exactly describes the song (or sound, or
// drum-kit) format and takes the AI's reply back (ai-prompt.md). The prompt text lives in the
// pure state/authoring-guide.ts (shared with the MCP server) and the modal body in
// ai-prompt-modal.ts; both load with the first click (runtime-performance.md
// REQ-boot-cost-matches-the-request). This module keeps only the open/close lifecycle.
import type { ParamBus } from '../../state/params';
import type { UiBridge } from '../ui-bridge';
import type { PasteImportOptions } from './paste-import';
import { createButton } from './button';
import { loadSurface } from './lazy-load-toast';
import songStyles from '../styles/song-panel.module.css';
import { UI_ICONS } from './ui-icons';
import { isTopModal, pushModal, removeModal } from '../modal-stack';

/** Which window: what it asks the AI for, and the word its labels use for it. */
export type AiPromptKind = 'song' | 'sound' | 'kit';

/**
 * The routes the embedded paste step hands its payload to — the Song panel
 * passes the same object it gives its own Paste button, so both doors behave
 * identically (paste-import.md REQ-one-paste-fragment-two-placements).
 */
export type AiPromptRoutes = Pick<PasteImportOptions, 'onSong' | 'onPresets' | 'onKits'>;

/**
 * The routes for a window opened outside the Song panel. Looked up on the bridge when
 * used: the panels assign them after the openers are made.
 */
export const aiPromptRoutes = (bridge: UiBridge): AiPromptRoutes => ({
  onSong: (bytes, name) => bridge.importSongBytes(bytes, name),
  onPresets: (parse) => bridge.openPresetImport(parse),
  onKits: (parse) => bridge.openKitImport(parse),
});

/** The Song panel's ✨ AI Prompt button. */
export function createAiPromptButton(bus: ParamBus, routes: AiPromptRoutes): HTMLButtonElement {
  return createButton({
    label: 'AI Prompt',
    iconBefore: UI_ICONS.sparkle,
    className: songStyles.demo,
    onClick: createAiPromptOpener('song', bus, routes),
  });
}

/**
 * One AI Prompt window and the function that opens it. Create it once per place
 * that offers it: the window is built on the first open and then kept, so a typed
 * brief survives closing it (REQ-one-window-serves-songs-and-sounds).
 */
export function createAiPromptOpener(kind: AiPromptKind, bus: ParamBus, routes: AiPromptRoutes): () => void {
  let backdrop: HTMLElement | null = null;
  let closeTimer: number | undefined;

  // On the modal stack while open, so the global shortcuts and the file drop
  // stand down behind it, and a dialog raised from inside it (the paste route's
  // confirm) owns Escape instead of this closing underneath it.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && backdrop && isTopModal(backdrop)) {
      // Beat the global Escape→panic handler in shortcuts.ts.
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };

  function close(): void {
    if (!backdrop) return;
    removeModal(backdrop);
    window.removeEventListener('keydown', onKey, true);
    backdrop.classList.add('hidden');
    const el = backdrop;
    closeTimer = window.setTimeout(() => el.remove(), 200);
  }

  async function open(): Promise<void> {
    window.clearTimeout(closeTimer);
    const m = await loadSurface('the AI prompt', () => import('./ai-prompt-modal'), () => void open());
    if (!m) return;
    backdrop ??= m.buildModal(bus, close, routes, kind);
    document.body.appendChild(backdrop);
    // Force reflow so the opacity transition runs from the .hidden state.
    void backdrop.offsetWidth;
    backdrop.classList.remove('hidden');
    removeModal(backdrop); // a second open while open must not stack it twice
    pushModal(backdrop);
    window.addEventListener('keydown', onKey, true);
  }

  return () => void open();
}
