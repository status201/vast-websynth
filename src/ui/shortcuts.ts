import type { StudioApi } from './studio-api';
import type { ParamBus } from '../state/params';
import type { UiBridge } from './ui-bridge';
import { LAYOUTS, resolveLayout, onLayoutChange } from '../state/keyboard-layout';
// The stack alone, not Modal: the shortcut layer stays free of every component
// and its stylesheet, so it can be installed before any UI exists.
import { anyModalOpen, isEditableTarget } from './modal-stack';

/**
 * The piano shape: which **physical** key is which semitone, two rows of C..C.
 * Layout-independent by construction — this describes the instrument, not the
 * keyboard, so it is also what the About modal's diagram is drawn from
 * (input-control.md REQ-two-key-rows-an-octave-apart, onboarding.md REQ-keys-are-drawn-as-keys). A picture of the keyboard
 * that disagrees with the keyboard is worse than no picture, so both the
 * bindings below and that diagram come from here.
 */
export const NOTE_ROWS: { lower: Record<string, number>; upper: Record<string, number> } = {
  lower: {
    KeyZ: 0,  KeyS: 1,  KeyX: 2,  KeyD: 3,  KeyC: 4,  KeyV: 5,
    KeyG: 6,  KeyB: 7,  KeyH: 8,  KeyN: 9,  KeyJ: 10, KeyM: 11,
    Comma: 12,
  },
  upper: {
    KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17,
    Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23,
    KeyI: 24,
  },
};

/**
 * `character -> semitone`, composed from `NOTE_ROWS` and the active layout
 * (keyboard-layout.md REQ-layout-is-a-code-to-character-table). Matching stays on `e.key`, so these are rebuilt
 * **in place** on a layout change — `installShortcuts` closes over them.
 */
const LOWER: Record<string, number> = {};
const UPPER: Record<string, number> = {};

function rebuildNoteMaps(): void {
  const chars = LAYOUTS[resolveLayout()].keys;
  for (const [row, target] of [[NOTE_ROWS.lower, LOWER], [NOTE_ROWS.upper, UPPER]] as const) {
    for (const k of Object.keys(target)) delete target[k];
    for (const [code, semitone] of Object.entries(row)) {
      const ch = chars[code];
      if (ch) target[ch] = semitone;
    }
  }
}
rebuildNoteMaps();


/** The computer keyboard's note source — one holder, however many keys share a
 *  note, since `keysOn` already counts those (voicing.md REQ-a-note-sounds-while-any-source-holds-it). */
const KEYS_SOURCE = 'keys';

export function installShortcuts(engine: StudioApi, bus: ParamBus, bridge: UiBridge): void {
  let baseOctave = 4; // bottom row starts at C4
  // physical key → the note it PRESSED, never the note the current baseOctave now
  // names (input-control.md REQ-a-note-off-names-the-pressed-note): an octave shift mid-hold used to make
  // keyup miss this map entirely, so the note was never released and its key
  // stayed lit until the window lost focus. Keyed by `e.code`, not the character:
  // Shift turns the digit-row note keys into symbols ('2' → '@'), and a keyup
  // reporting a key that was never pressed stranded the note the same way.
  const held = new Map<string, number>();
  /** The physical key, or the case-folded character where a browser reports no code. */
  const holdId = (e: KeyboardEvent): string => e.code || keyId(e.key);
  let fillHeld = false;
  /** The bend keys held, oldest first: the last one decides the bend. */
  const bendKeys = new Set<string>();
  const applyBend = (): void => {
    const last = [...bendKeys].pop();
    bus.set('master.pitchBend', last === undefined ? 0 : last === 'KeyP' ? 1 : -1);
  };

  /** The fill key: the key that prints F — unless the layout puts `f` on a note
   *  key (Dvorak), when the note wins and the fill takes the KeyF position, free
   *  in every layout (keyboard-layout REQ-layout-scope-is-note-keys-only). */
  const isFillKey = (e: KeyboardEvent): boolean => {
    const fIsNote = 'f' in LOWER || 'f' in UPPER;
    return fIsNote ? e.code === 'KeyF' : keyId(e.key) === 'f';
  };

  /** Case-folded key identity, for matching a key to its note: Shift flips `e.key`
   *  between 'z' and 'Z', and both are the same note. What is *held* is keyed by
   *  the physical key instead (`holdId`), since Shift turns '2' into '@'. */
  const keyId = (k: string): string => (k.length === 1 ? k.toLowerCase() : k);

  function keyToMidi(k: string): number | null {
    const lk = keyId(k);
    if (lk in LOWER) return (baseOctave + 1) * 12 + LOWER[lk]!;
    if (lk in UPPER) return (baseOctave + 1) * 12 + UPPER[lk]!;
    return null;
  }

  /** note → how many keys hold it. `,` and `Q` are both C5, and an octave shift
   *  can line up any two: the first key sounds the note, the last key up releases
   *  it (input-control.md REQ-a-note-off-names-the-pressed-note). */
  const keysOn = new Map<number, number>();

  function press(note: number) {
    const n = keysOn.get(note) ?? 0;
    keysOn.set(note, n + 1);
    if (n > 0) return; // already sounding — a retrigger would just restart it
    bridge.pressKey(note);
    bus.noteOn(note, undefined, KEYS_SOURCE);
  }
  function release(note: number) {
    const n = keysOn.get(note) ?? 0;
    if (n > 1) { keysOn.set(note, n - 1); return; } // another key still holds it
    keysOn.delete(note);
    bridge.releaseKey(note);
    bus.noteOff(note, KEYS_SOURCE);
  }
  /** Release every held key's note, once each and as one gesture
   *  (voicing.md REQ-notes-let-go-together-fall-back-once). */
  function releaseAll() {
    if (keysOn.size > 0) bus.noteBatch(() => {
      for (const note of keysOn.keys()) {
        bridge.releaseKey(note);
        bus.noteOff(note, KEYS_SOURCE);
      }
    });
    keysOn.clear();
    held.clear();
  }

  // Release everything before remapping, so no note outlives the mapping that
  // played it — the rule the `blur` handler follows (input-control.md REQ-note-keys-follow-the-layout).
  onLayoutChange(() => {
    releaseAll();
    rebuildNoteMaps();
  });

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (isEditableTarget(e)) return; // let text fields receive their keystrokes
    // A dialog owns the keyboard while it is up (input-control.md REQ-shortcuts-yield-to-an-open-modal):
    // Delete used to clear a step behind a confirm, and Space to toggle the
    // transport instead of pressing the focused button. keyup and blur stay
    // ungated, so a key held when the dialog opened is still released.
    if (anyModalOpen()) return;
    if (e.repeat) {
      // A held key's repeats are cancelled like its press, or Firefox's
      // search-as-you-type opens on them (input-control.md REQ-pitch-bend-is-p-and-l).
      if (bendKeys.has(e.code) || held.has(holdId(e)) || (fillHeld && isFillKey(e))) e.preventDefault();
      return;
    }

    // Ctrl/Cmd+Z — undo on the active machine tab (pattern-undo.md REQ-ctrl-z-undoes-the-active-machine);
    // with Shift, or Ctrl+Y, redo (REQ-ctrl-shift-z-redoes-the-active-machine). Must run
    // before the generic modifier bail-out; Alt variants fall through untouched.
    // Cmd+Y is left alone: macOS browsers open History on it.
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'z') {
        const ran = e.shiftKey ? bridge.redoActiveMachine() : bridge.undoActiveMachine();
        if (ran) e.preventDefault();
        return;
      }
      if (key === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (bridge.redoActiveMachine()) e.preventDefault();
        return;
      }
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;

    // --- Transport position (transport-position.md REQ-home-and-shift-arrows-seek) ---
    // Home = back to the top; Shift+arrows = ±1 bar. (The octave shift used to be
    // the bare arrows and had to come after this; it is `-` / `=` now, and a bare
    // arrow belongs to whatever control has focus.) A refused seek (slaved, or a
    // capture in flight) falls through without preventDefault, the same boolean
    // idiom Ctrl+Z and Delete use above.
    if (k === 'Home') {
      if (engine.seekTo(0)) e.preventDefault();
      return;
    }
    if (e.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      // Playing: relative to the live step. Stopped: relative to the cue — where
      // Play will begin — which is what the ruler shows, so the two agree.
      const from = engine.clock.playing ? engine.clock.step : engine.clock.cue;
      const ticks = engine.barTicks;
      const bar = Math.floor(from / ticks) + (k === 'ArrowRight' ? 1 : -1);
      if (engine.seekTo(Math.max(0, bar) * ticks)) e.preventDefault();
      return;
    }

    // Shift+R — the RECORD window, from any tab (record-window.md REQ-shift-r-toggles-the-record-window).
    // Above the note handling for the same reason the Shift+Arrow branch is:
    // `keyId` case-folds, so a bare `r` is a note key and Shift+R would
    // otherwise play it. Shift makes it un-typable by accident while playing.
    if (e.shiftKey && (k === 'R' || k === 'r')) {
      e.preventDefault();
      bridge.toggleRecordWindow();
      return;
    }

    // Shift+L — Loop on/off (transport-loop.md REQ-shift-l-toggles-the-loop). Shift
    // like Shift+R: a bare letter is for playing (L bends the pitch). Consumed even when
    // refused, exactly like the button going inert.
    if (e.shiftKey && (k === 'L' || k === 'l')) {
      e.preventDefault();
      if (engine.canSeek()) engine.loop.toggle();
      return;
    }

    // Shift+H — Latch on/off (note-latch.md REQ-shift-h-toggles-latch). H for hold;
    // Shift like the two above, since a bare `h` is a note key.
    if (e.shiftKey && (k === 'H' || k === 'h')) {
      e.preventDefault();
      bus.setLatch(!bus.latchOn);
      return;
    }

    // Delete/Backspace — clear the selected step on the active machine tab
    // (step-grid-editing.md REQ-delete-clears-the-selected-step). Scoped exactly like Ctrl+Z above, so it can
    // never reach a grid that is off screen.
    if (k === 'Delete' || k === 'Backspace') {
      if (bridge.clearSelectedStep()) e.preventDefault();
      return;
    }

    // `?` — show/hide the info badges (input-control.md REQ-question-mark-toggles-the-badges). Ordered ABOVE
    // the positional branches below: on QWERTZ `?` is Shift on the `Minus` key,
    // and a help request must not shift the octave.
    if (k === '?') {
      e.preventDefault();
      bridge.toggleInfoBadges();
      return;
    }

    // Pitch bend, springs back on release (input-control.md REQ-pitch-bend-is-p-and-l). `P` sits on
    // the row above `L`, so the keys state which way is up. Letters, because
    // Firefox opens its page search on `'` and `/`; cancelled, because it can be
    // set to search on any letter. Matched on `e.code`: the pair is chosen for
    // where the keys sit. Shift+L (loop) is handled above and returns.
    if (e.code === 'KeyP' || e.code === 'KeyL') {
      e.preventDefault();
      bendKeys.add(e.code);
      applyBend();
      return;
    }

    // Octave shift — `-` / `=` and the numpad pair, on `e.code` like the bend
    // (input-control.md REQ-octave-shift-is-minus-and-equal): chosen for where the keys sit, the two
    // right of `0`, which QWERTZ/AZERTY label differently. Not the bare arrows:
    // those are navigation, owned by whatever focused knob, slider or list has them.
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      baseOctave = Math.max(0, baseOctave - 1);
      return;
    }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault();
      baseOctave = Math.min(7, baseOctave + 1);
      return;
    }

    // Panic
    if (k === 'Escape') { engine.panic(); return; }

    // Transport: Space is Play/Stop, Shift+Space is Pause/continue — the two
    // verbs of transport-window.md REQ-pause-and-stop-are-separate-verbs, one key each
    // (REQ-shift-space-pauses). Not playing, both start from the cue, which after
    // a pause is the resume point.
    if (k === ' ' || k === 'Spacebar') {
      e.preventDefault();
      if (e.shiftKey && engine.clock.playing) engine.clock.pause();
      else bridge.toggleTransport();
      return;
    }

    // Hold for a drum fill
    if (isFillKey(e)) {
      e.preventDefault();
      if (!fillHeld) { fillHeld = true; engine.perf.setFill(true); }
      return;
    }

    const note = keyToMidi(k);
    if (note === null) return;
    const id = holdId(e);
    if (held.has(id)) return;
    held.set(id, note);
    press(note);
    e.preventDefault();
  });

  // Not gated on a focused field: a key pressed outside one must still be
  // released inside it, and a key typed in a field was never recorded as held,
  // so its keyup releases nothing (input-control REQ-shortcuts-are-suppressed-in-a-field).
  window.addEventListener('keyup', (e: KeyboardEvent) => {
    // Same `e.code` the press used, so a Shift pressed or released mid-hold
    // cannot strand the bend (REQ-pitch-bend-is-p-and-l; the note-key twin of this is REQ-a-note-off-names-the-pressed-note).
    if (bendKeys.delete(e.code)) { applyBend(); return; }
    if (isFillKey(e)) {
      if (fillHeld) { fillHeld = false; engine.perf.setFill(false); }
      return;
    }
    // Deliberately NOT keyToMidi(e.key) — baseOctave may have shifted since keydown.
    const id = holdId(e);
    const note = held.get(id);
    if (note === undefined) return;
    held.delete(id);
    release(note);
  });

  window.addEventListener('contextmenu', (e: MouseEvent) => {
    // Android/iOS long-press on a button (Stutter etc.) otherwise opens the
    // native menu, which steals focus and cancels the press-and-hold. Keep
    // the menu only inside editable fields so touch copy/paste still works.
    if (isEditableTarget(e)) return;
    e.preventDefault();
  });

  window.addEventListener('blur', () => {
    // Release everything when window loses focus
    if (fillHeld) { fillHeld = false; engine.perf.setFill(false); }
    releaseAll();
    // The bend is a held-key state too, so it strands the same way a note does:
    // no keyup arrives once focus is gone, and it springs back only on a key the
    // user is no longer pressing (REQ-pitch-bend-is-p-and-l). Matching
    // `e.code` closed every other way this pair could stick; blur was the last.
    // Only a bend these keys hold: a MIDI wheel or Tape Stop may own it instead.
    if (bendKeys.size > 0) { bendKeys.clear(); applyBend(); }
  });
}
