import type { ShellDeps } from './deps';
import type { Scope } from '../components/scope';
import type { ResizeHandle } from '../components/resize-handle';
import { buildWheels } from './wheels';
import { Keyboard } from '../components/keyboard';
import { keyboardRange, whiteKeyPx } from '../keyboard-range';
import { onKeyChange, readKeyState } from '../key-roles';
import { buildEqPanel } from '../panels/eq-panel';
import { isPhone, pageScrollbarWidth } from '../viewport';
import { buildScopePanel } from './scope-panel';
import type { AppWindows } from './windows';
import { storedDockCount } from '../../state/dock-boot';
import { loadSurface } from '../components/lazy-load-toast';
import { whenIdle } from '../../utils/idle';
import { Song, isDemoName } from '../../state/song';
import { Presets } from '../../state/preset';
import bottomStyles from '../styles/bottom.module.css';
import { audibleTimeline } from '../audible';
import { MIDI_NOTE_SOURCE } from '../../state/midi-channel';
import { PEER_NOTE_SOURCE } from '../../audio/transport/sync/sync-types';

/**
 * The bottom column: the wheels box (PITCH/OCT/MOD and note priority) beside the scope, the EQUALIZER
 * section, and the keyboard. Binds the bridge's `pressKey` / `releaseKey`, and
 * lights the keys for the key in play and for sequencer notes as they sound.
 * Returns the scope, whose fps and analyser size the header's performance
 * setting changes live.
 */
export function buildBottom(
  { engine, bus, bridge }: Pick<ShellDeps, 'engine' | 'bus' | 'bridge'>,
  windows: AppWindows,
): { el: HTMLElement; scope: Scope; scopeResize: ResizeHandle } {
  const bottom = document.createElement('div');
  bottom.className = bottomStyles.bottom!;

  const top = document.createElement('div');
  top.className = bottomStyles.bottomTop!;

  top.appendChild(buildWheels(bus));

  const scopePanel = buildScopePanel(engine, bottom, { row: top, bus, bridge });
  top.appendChild(scopePanel.el);

  // The shortcut dock, the row's third column (shortcut-dock.md
  // REQ-the-dock-sits-at-the-scope-rows-right-end). Its width comes out of the scope.
  // It loads after the first paint; meanwhile its column holds the stored layout's
  // width, so the scope does not shift when the tiles land.
  const dockHost = document.createElement('div');
  dockHost.className = bottomStyles.dock!;
  dockHost.style.setProperty('--dock-cols', String(Math.max(1, Math.ceil(storedDockCount() / 3))));
  top.appendChild(dockHost);
  let dockMounted = false;
  const mountDock = async (): Promise<void> => {
    const m = await loadSurface('the shortcuts', () => import('../components/dock'), () => void mountDock());
    if (!m || dockMounted) return;
    dockMounted = true;
    const dock = m.createDock({
      bus, engine, bridge, windows,
      songExists: (name) => Song.hasSlot(name) || isDemoName(name),
      soundExists: (name) => Presets.list().includes(name),
    });
    dockHost.appendChild(dock.el);
    dockHost.classList.add(bottomStyles.dockReady!);
  };
  whenIdle(() => void mountDock());
  // The EQ page's meter column is as wide as the dock (vu-meter.md
  // REQ-the-meter-sits-under-the-dock), and the EQ is not in this grid, so the
  // dock's width is handed down as --dock-w. Whole px, written only when it changes
  // (runtime-performance.md REQ-dom-writes-are-guarded-on-what-is-rendered).
  // What is observed is a zero-height sizer spanning the column, not the column:
  // the column's height follows the scope row, which the keyboard observer's
  // --kb-key-w write resizes, and two observed boxes at one depth resizing each
  // other's frame is the "ResizeObserver loop" error (keyboard-range.md
  // REQ-the-observer-watches-only-what-its-write-cannot-resize).
  if (typeof ResizeObserver !== 'undefined') {
    const sizer = document.createElement('div');
    sizer.className = bottomStyles.dockSizer!;
    sizer.setAttribute('aria-hidden', 'true');
    dockHost.appendChild(sizer);
    let dockW = '';
    new ResizeObserver(() => {
      const next = `${sizer.offsetWidth}px`;
      if (next !== dockW) bottom.style.setProperty('--dock-w', (dockW = next));
    }).observe(sizer);
  }

  bottom.appendChild(top);

  // The EQUALIZER section, between the scope and the keyboard (equalizer.md
  // REQ-the-eq-is-a-third-bottom-row). It is the content-sized middle item of the same column: `--scope-h`
  // still sizes the scope row alone, so the scope's resize handle is untouched, and an
  // expanded EQ is absorbed by the keyboard's floor — the behaviour
  // scope.md REQ-a-scope-resize-handle already describes for a grown scope, now with a second
  // grower under it. Folded by default, so the resting layout costs only the bar.
  const eq = buildEqPanel(bus, engine);
  bottom.appendChild(eq.el);

  const kbWrap = document.createElement('div');
  kbWrap.className = bottomStyles.keyboardWrap!;
  kbWrap.dataset.testid = 'keyboard';
  // The octave count follows the width the keys get (keyboard-range.md): the base
  // range until laid out — 2 octaves on a phone, 3 elsewhere — then the observer,
  // which fires after layout and before paint, grows it on a wide screen so no
  // white key outgrows MAX_WHITE_PX. setRange is a no-op unless the count changes.
  // The same observation hands CSS the white-key width, which bounds the key
  // height (keyboard-range.md REQ-key-height-follows-key-width). Whole px, and written
  // only when it changes (runtime-performance.md REQ-dom-writes-are-guarded-on-what-is-rendered).
  //
  // The height does reach back to the width, through the PAGE scrollbar: a page a
  // pixel too tall shows one, which narrows the keyboard, which shortens the keys,
  // which makes the page fit, which hides it — every frame. So both are derived
  // from the width the keyboard would have with no scrollbar, which showing one
  // cannot change (keyboard-range.md REQ-the-key-size-ignores-the-page-scrollbar).
  //
  // What is observed is a zero-height sizer, not the keyboard: writing --kb-key-w
  // resizes the keyboard's height, and a callback that resizes an element its
  // observer watches is reported as an uncaught "ResizeObserver loop" error
  // (keyboard-range.md REQ-the-observer-watches-only-what-its-write-cannot-resize).
  // The sizer spans the keyboard's border box; the keys get that minus its padding.
  const phone = isPhone();
  const keyboard = new Keyboard({ bus, ...keyboardRange(0, phone) });
  const sizer = document.createElement('div');
  sizer.className = bottomStyles.keyboardSizer!;
  sizer.setAttribute('aria-hidden', 'true');
  kbWrap.append(sizer, keyboard.el);
  if (typeof ResizeObserver !== 'undefined') {
    let keyW = '';
    new ResizeObserver((entries) => {
      const cs = getComputedStyle(keyboard.el);
      const chrome = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
        + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      const keysW = Math.max(0, entries[entries.length - 1]!.contentRect.width - (chrome || 0));
      const width = keysW + pageScrollbarWidth();
      const range = keyboardRange(width, isPhone());
      keyboard.setRange(range);
      const next = `${whiteKeyPx(width, range.octaves)}px`;
      if (next !== keyW) bottom.style.setProperty('--kb-key-w', (keyW = next));
    }).observe(sizer);
  }
  bottom.appendChild(kbWrap);

  // Visual-only: reflect computer-keyboard input on the on-screen keys. The note
  // itself is fired once by installShortcuts (bus.noteOn); highlighting here must
  // not also touch the bus or a single key double-fires. See input-control.md REQ-a-key-emits-exactly-one-note-on.
  bridge.pressKey = (n) => keyboard.highlight(n, true);
  bridge.releaseKey = (n) => keyboard.highlight(n, false);
  // MIDI and a sync master's forwarded notes have no bridge: the keyboard reads
  // them off the funnel (input-control.md REQ-midi-and-peer-notes-light-their-keys).
  keyboard.showNotesFrom([MIDI_NOTE_SOURCE, PEER_NOTE_SOURCE]);

  // Wear the current key, so which notes are in play is legible from where the fingers
  // already are rather than only on the KEY tab (scale-quantization.md REQ-the-key-is-shown-where-you-play). Wired
  // here, not inside Keyboard, so the component stays free of music theory. Chromatic
  // passes `null`: a restriction that restricts nothing is not worth drawing.
  onKeyChange(bus, () => {
    const state = readKeyState(bus);
    keyboard.setKeyRoles(state.active ? state : null);
  });

  // Light up the on-screen keys in time with the sequencer. The clock
  // schedules ~100 ms ahead, so each highlight waits for its audible moment —
  // the shared timeline every playhead display uses, which also drops whatever
  // is still pending on a stop (transport-position.md REQ-the-playhead-is-drawn-when-it-is-heard).
  const audible = audibleTimeline(engine);
  engine.seq.onNote((note, when, releaseAt) => {
    audible.at(when, () => keyboard.seqHighlight(note, true));
    audible.at(releaseAt, () => keyboard.seqHighlight(note, false));
  });
  engine.clock.onStop(() => keyboard.clearSeqHighlights());

  return { el: bottom, scope: scopePanel.scope, scopeResize: scopePanel.scopeResize };
}
