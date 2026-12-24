// Drag a file onto the window to import it (paste-import.md REQ-a-dropped-file-takes-the-paste-routes).
//
// The drop is one more door onto the routes the Paste button and the file input
// already use — songs through `SongPanel.importBytes`, project and workspace zips
// through `SongPanel.importFile`, presets, banks and drum kits through their
// manager's review step — so a dropped file can
// never be read differently from the same file chosen with Import.
import type { PresetParse } from '../state/preset-validate';
import type { KitsParse } from '../state/drum-kit-file';
import type { ParamBus } from '../state/params';
import { fileKindOf, oversizedFileMessage, type FileKind } from '../state/import-cap';
import { anyModalOpen } from './modal-stack';
import { showToast } from './components/toast';
import { loadSurface } from './components/lazy-load-toast';
import styles from './styles/file-drop.module.css';

export interface DropRoutes {
  onSong: (bytes: Uint8Array, name: string) => Promise<boolean>;
  /** A zip, unread: a project or a workspace (workspace.md REQ-every-file-door-takes-a-workspace); sizes it itself. */
  onZip: (file: File) => Promise<boolean>;
  onPresets: (parse: PresetParse) => void;
  onKits: (parse: KitsParse) => void;
  /** A Standard MIDI File → the MIDI import review (midi-import.md REQ-a-midi-file-opens-the-review); sizes it itself. */
  onMidi?: (file: File) => Promise<boolean>;
  bus?: ParamBus;
}

const toast = (message: string): void => { showToast({ message, testId: 'file-drop-toast' }); };

/**
 * Import one dropped file. Bounded before it is read (untrusted-input.md
 * REQ-a-file-is-sized-before-it-is-read): a JSON file over the song cap is refused
 * from its size alone, and a zip goes on unread to the door that sizes it.
 */
export async function importDroppedFile(file: File, routes: DropRoutes): Promise<void> {
  const kind = fileKindOf(file);
  if (kind === 'midi') {
    if (routes.onMidi) await routes.onMidi(file);
    else toast(`"${file.name}" is a MIDI file: open it with the Song tab's Import.`);
    return;
  }
  if (kind === 'audio') {
    // sampler-slot-drop.md REQ-the-window-drop-points-at-the-slots: name the door that takes it.
    toast('To use a sound, drop it on a sampler slot, or load it from the Sampler tab.');
    return;
  }
  if (kind === 'other') {
    toast(`"${file.name}" is not a song, project, workspace, preset, drum-kit or MIDI file.`);
    return;
  }
  if (kind === 'zip') {
    await routes.onZip(file);
    return;
  }
  const oversized = oversizedFileMessage(file);
  if (oversized) {
    toast(oversized);
    return;
  }
  // The classifier and the preset reader are a lazy chunk, fetched by the drop
  // (paste-import.md REQ-the-drop-reader-loads-on-drop).
  const reader = await loadSurface(
    'the file import', () => import('./file-drop-reader'), () => void importDroppedFile(file, routes));
  if (reader) await reader.routeDroppedText(await file.text(), file.name, routes);
}

const hasFiles = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes('Files');

/**
 * Events a drop target took (sampler-slot-drop.md). A target runs before the
 * window as the event bubbles, so the window reads this instead of being stopped:
 * it still counts drag depth and still resets its overlay on the drop.
 */
const claimed = new WeakSet<Event>();

export interface FileDropTargetOptions {
  /** The one kind of file this target takes. */
  kind: FileKind;
  /** Put on the element while a file it will take is over it. */
  activeClass: string;
  /** The first dropped file, once it is known to be `kind`. */
  onFile: (file: File) => void;
}

/**
 * Whether a drag may carry `kind`. Mid-drag a browser exposes the item's MIME
 * type but not its name, so an empty type is a "maybe" — the drop decides by
 * name (sampler-slot-drop.md REQ-a-row-lights-for-a-sound-it-will-take).
 */
function mayCarry(e: DragEvent, kind: FileKind): boolean {
  const item = [...(e.dataTransfer?.items ?? [])].find((i) => i.kind === 'file');
  if (!item) return true; // a browser that hides the items: the drop decides
  return item.type === '' || fileKindOf({ name: '', type: item.type }) === kind;
}

/**
 * Make one element a drop target for one kind of file
 * (sampler-slot-drop.md REQ-a-slot-row-takes-a-dropped-sound). A file of any other kind is left
 * unclaimed, so the window drop routes it as from anywhere else
 * (REQ-a-non-sound-falls-through-to-the-window); while a dialog is open nothing is claimed.
 * Returns an uninstaller.
 */
export function attachFileDropTarget(el: HTMLElement, opts: FileDropTargetOptions): () => void {
  // dragenter/dragleave fire for every child crossed — count, as the window does.
  let depth = 0;
  const light = (on: boolean): void => { el.classList.toggle(opts.activeClass, on); };
  const takes = (e: DragEvent): boolean => hasFiles(e) && !anyModalOpen() && mayCarry(e, opts.kind);

  const onEnter = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    depth++;
    if (!takes(e)) return;
    claimed.add(e);
    light(true);
  };
  const onOver = (e: DragEvent): void => {
    if (!takes(e)) return;
    e.preventDefault();
    claimed.add(e);
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const onLeave = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) light(false);
  };
  const onDrop = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    depth = 0;
    light(false);
    if (anyModalOpen()) return;
    const file = e.dataTransfer?.files[0];
    if (!file || fileKindOf(file) !== opts.kind) return; // the window's to route
    e.preventDefault();
    claimed.add(e);
    opts.onFile(file);
  };

  el.addEventListener('dragenter', onEnter);
  el.addEventListener('dragover', onOver);
  el.addEventListener('dragleave', onLeave);
  el.addEventListener('drop', onDrop);
  return () => {
    el.removeEventListener('dragenter', onEnter);
    el.removeEventListener('dragover', onOver);
    el.removeEventListener('dragleave', onLeave);
    el.removeEventListener('drop', onDrop);
    light(false);
  };
}

/**
 * Listen for files dragged over the window. Every file drop is claimed —
 * `preventDefault` — even one that is refused: left to the browser, a dropped
 * file *navigates the tab to it*, which throws away the session. While a dialog
 * is open the drop is claimed and ignored (the dialog owns the screen,
 * input-control.md REQ-shortcuts-yield-to-an-open-modal). Returns an uninstaller.
 */
export function installFileDrop(routes: DropRoutes, target: Window = window): () => void {
  const overlay = document.createElement('div');
  overlay.className = styles.overlay!;
  overlay.dataset.testid = 'file-drop-overlay';
  overlay.textContent = 'Drop a song, project, workspace, preset, drum-kit or MIDI file to import it, or a sound on a sampler slot';
  overlay.hidden = true;
  document.body.appendChild(overlay);

  // dragenter/dragleave fire for every child crossed, so count depth rather
  // than trusting a single leave.
  let depth = 0;
  const show = (on: boolean): void => { overlay.hidden = !on; };

  const onEnter = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    // Over a target that takes the file, the target is what is on screen
    // (sampler-slot-drop.md REQ-a-row-lights-for-a-sound-it-will-take).
    show(!anyModalOpen() && !claimed.has(e));
  };
  const onOver = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (claimed.has(e)) { show(false); return; } // the target set its own dropEffect
    if (!anyModalOpen()) show(true);
    if (e.dataTransfer) e.dataTransfer.dropEffect = anyModalOpen() ? 'none' : 'copy';
  };
  const onLeave = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) show(false);
  };
  const onDrop = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    show(false);
    if (anyModalOpen() || claimed.has(e)) return;
    const file = e.dataTransfer?.files[0];
    if (file) void importDroppedFile(file, routes);
  };

  target.addEventListener('dragenter', onEnter);
  target.addEventListener('dragover', onOver);
  target.addEventListener('dragleave', onLeave);
  target.addEventListener('drop', onDrop);
  return () => {
    target.removeEventListener('dragenter', onEnter);
    target.removeEventListener('dragover', onOver);
    target.removeEventListener('dragleave', onLeave);
    target.removeEventListener('drop', onDrop);
    overlay.remove();
  };
}
