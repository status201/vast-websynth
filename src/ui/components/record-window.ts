import type { StudioApi } from '../studio-api';
import type { ExportFormat } from '../../audio/recorder/recorder-controller';
import switchStyles from '../styles/switch.module.css';
import songStyles from '../styles/song-panel.module.css';
import { UI_ICONS } from './ui-icons';
import { loadSurface } from './lazy-load-toast';
import { onPress } from '../press';

/**
 * The Record window's launcher (record-window.md): the Song panel's button, the
 * light on it, and the door to the window. The window is `record-window-body.ts`,
 * loaded on its first open, so the boot pays for the button only
 * (runtime-performance.md; the window does nothing before it is open).
 */

export interface RecordWindowLauncher {
  /** The Song-panel button (also the info-badge anchor, testid `song-record`). */
  el: HTMLButtonElement;
  /** Open/close from anywhere — what `UiBridge.toggleRecordWindow` binds to.
   *  Settles once the window has answered (the first call loads it). */
  toggle(): Promise<void>;
}

export function createRecordWindowLauncher(
  engine: StudioApi,
  defaultFormat: () => ExportFormat,
): RecordWindowLauncher {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${switchStyles.root!} ${songStyles.djBtn!}`;
  b.textContent = 'Record…';
  b.dataset.testid = 'song-record';
  b.title = 'Open the Record window (Shift+R)';
  const glyph = document.createElement('span');
  glyph.className = songStyles.winGlyph!;
  glyph.innerHTML = UI_ICONS.popOut;
  glyph.setAttribute('aria-hidden', 'true');
  b.appendChild(glyph);
  b.setAttribute('aria-label', 'Open Record window');

  // Lit while the window is open, as every window door is, and while a take is
  // captured — so a take behind a closed window still shows
  // (REQ-the-launcher-shows-capture-state). An export is not a take, so it lights
  // nothing (REQ-an-export-is-named-as-an-export).
  let open = false;
  const light = (): void => {
    b.classList.toggle('on', open || (engine.recorder.isCapturing() && !engine.recorder.isExporting()));
  };
  engine.recorder.onPhase(light);
  light();

  // One load, and every toggle queued behind it in order: two quick presses
  // before the window has arrived still open and then close it. A failed
  // download is reported with a Retry that re-runs the press, and is not kept,
  // so that press imports again (lazy-load-failure.md REQ-every-lazy-trigger-reports).
  // A window that throws while mounting is not kept either: the error surfaces,
  // and the next press tries again. Only the load that failed is forgotten, never
  // one a Retry has started since.
  let win: Promise<{ toggle(): void } | null> | null = null;
  const toggle = (): Promise<void> => {
    const load = (win ??= loadSurface('the Record window', () => import('./record-window-body'), () => void toggle())
      .then((m) => (m ? m.mountRecordWindow(engine, defaultFormat, (o) => { open = o; light(); }) : null)));
    const forget = (): void => { if (win === load) win = null; };
    return load.then(
      (w) => { if (w) w.toggle(); else forget(); },
      (e: unknown) => { forget(); throw e; },
    );
  };
  // onPress, not click: a tap made while the other hand holds a chord still
  // opens it (touch-press.md REQ-a-tap-lands-while-other-fingers-hold).
  onPress(b, () => { void toggle(); });
  return { el: b, toggle };
}
