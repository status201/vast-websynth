import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installShortcuts } from '../../src/ui/shortcuts';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { UiBridge } from '../../src/ui/ui-bridge';
import { writeLayoutPref, resetDetectionForTests } from '../../src/state/keyboard-layout';
import { installLocalStorageMock } from '../storage-mock';
import type { StudioApi } from '../../src/ui/studio-api';
import { Modal } from '../../src/ui/components/modal';

function setup(seekOpts: { refuse?: boolean } = {}) {
  const bus = new ParamBus();
  registerDefaults(bus);
  const bridge = new UiBridge();
  vi.spyOn(bridge, 'pressKey');
  // Only the note/transport path is exercised here; engine is a cast stub.
  // Every install adds a window-level handler that never detaches, so the seek
  // members must be present on ALL of them — a Home press reaches every stub,
  // and a missing `seekTo` would throw inside a leaked listener.
  const clock = { playing: false, step: 0, cue: 0, pause: vi.fn() };
  const seekTo = vi.fn((step: number) => {
    if (seekOpts.refuse) return false;
    clock.step = clock.cue = step;
    return true;
  });
  const engine = {
    panic: vi.fn(),
    perf: { setFill: vi.fn() },
    clock,
    // 4/4 — what `registerDefaults` resolves the meter params to, so every
    // assertion here still describes a 16-tick bar (meter.md REQ-bar-ticks-is-the-arrangement-bar-line).
    barTicks: 16,
    seekTo,
    canSeek: () => !seekOpts.refuse,
    loop: { toggle: vi.fn() },
  } as unknown as StudioApi;
  installShortcuts(engine, bus, bridge);
  return { bus, bridge, clock, seekTo, engine };
}

function keydown(target: EventTarget, key: string, code?: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
}

function modKeydown(target: EventTarget, key: string, init: KeyboardEventInit = {}): boolean {
  // Returns false when preventDefault was called (per dispatchEvent contract).
  return target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

describe('installShortcuts editable-field guard', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does not play a note when typing in a textarea', () => {
    const { bridge } = setup();
    const ta = document.createElement('textarea');
    document.body.appendChild(ta);
    keydown(ta, 'z');
    expect(bridge.pressKey).not.toHaveBeenCalled();
  });

  it('still plays a note when the key is pressed outside an editable field', () => {
    const { bridge } = setup();
    keydown(document.body, 'z');
    expect(bridge.pressKey).toHaveBeenCalledTimes(1);
  });

  // input-control.md REQ-shortcuts-are-suppressed-in-a-field (v20, regression): the field gates presses,
  // not releases — the keyup used to return early there and the note hung.
  it('releases a note held into a field, and a p typed there resets no bend', () => {
    window.dispatchEvent(new Event('blur')); // earlier installs' leaked listeners: start unlatched
    const { bus } = setup();
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => { notes.push([on, note]); });
    keydown(document.body, 'z');
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'z', bubbles: true }));
    expect(notes).toEqual([[true, 60], [false, 60]]);

    bus.set('master.pitchBend', 0.5); // a MIDI wheel, held
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'p', code: 'KeyP', bubbles: true }));
    expect(bus.get('master.pitchBend')).toBe(0.5);
  });
});

describe('installShortcuts Ctrl/Cmd+Z routing (pattern-undo.md REQ-ctrl-z-undoes-the-active-machine)', () => {
  // ONE install for the whole describe: every setup() adds a window-level
  // handler that never detaches, and a leaked bridge returning true would
  // preventDefault in later tests. The per-test mock is reassigned instead.
  const { bridge } = setup();

  afterEach(() => {
    document.body.innerHTML = '';
    bridge.undoActiveMachine = () => false;
    bridge.redoActiveMachine = () => false;
  });

  it('routes Ctrl+Z to the bridge and prevents default when an undo ran', () => {
    const undo = vi.fn(() => true);
    bridge.undoActiveMachine = undo;
    const unprevented = modKeydown(document.body, 'z', { ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(unprevented).toBe(false);
  });

  it('leaves the default alone when no undo ran (bridge returns false)', () => {
    const undo = vi.fn(() => false);
    bridge.undoActiveMachine = undo;
    const unprevented = modKeydown(document.body, 'z', { metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(unprevented).toBe(true);
  });

  it('keeps native undo inside editable fields', () => {
    const undo = vi.fn(() => true);
    bridge.undoActiveMachine = undo;
    const input = document.createElement('input');
    document.body.appendChild(input);
    modKeydown(input, 'z', { ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
  });

  it('ignores the Shift (redo) and Alt variants', () => {
    const undo = vi.fn(() => true);
    bridge.undoActiveMachine = undo;
    modKeydown(document.body, 'Z', { ctrlKey: true, shiftKey: true });
    modKeydown(document.body, 'z', { ctrlKey: true, altKey: true });
    expect(undo).not.toHaveBeenCalled();
  });

  // pattern-undo.md REQ-ctrl-shift-z-redoes-the-active-machine
  it('routes Ctrl/Cmd+Shift+Z and Ctrl+Y to redo, preventing default only when one ran', () => {
    const redo = vi.fn(() => true);
    const undo = vi.fn(() => true);
    bridge.redoActiveMachine = redo;
    bridge.undoActiveMachine = undo;
    // A browser reports the shifted letter upper-case.
    expect(modKeydown(document.body, 'Z', { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(modKeydown(document.body, 'Z', { metaKey: true, shiftKey: true })).toBe(false);
    expect(modKeydown(document.body, 'y', { ctrlKey: true })).toBe(false);
    expect(redo).toHaveBeenCalledTimes(3);
    expect(undo).not.toHaveBeenCalled();

    bridge.redoActiveMachine = vi.fn(() => false);
    expect(modKeydown(document.body, 'Z', { ctrlKey: true, shiftKey: true })).toBe(true);
  });

  it('leaves Cmd+Y, Alt variants and text fields alone for redo', () => {
    const redo = vi.fn(() => true);
    bridge.redoActiveMachine = redo;
    // Cmd+Y is History in macOS browsers.
    expect(modKeydown(document.body, 'y', { metaKey: true })).toBe(true);
    modKeydown(document.body, 'Z', { ctrlKey: true, shiftKey: true, altKey: true });
    modKeydown(document.body, 'y', { ctrlKey: true, altKey: true });
    const input = document.createElement('input');
    document.body.appendChild(input);
    modKeydown(input, 'Z', { ctrlKey: true, shiftKey: true });
    modKeydown(input, 'y', { ctrlKey: true });
    expect(redo).not.toHaveBeenCalled();
  });
});

// input-control.md REQ-question-mark-toggles-the-badges / info-badges.md REQ-the-info-button-gesture-inventory. One install for the describe,
// like the others above: every setup() leaks a window handler.
describe('installShortcuts ? toggles the info badges (input-control.md REQ-question-mark-toggles-the-badges)', () => {
  const { bus, bridge } = setup();

  afterEach(() => {
    document.body.innerHTML = '';
    bus.set('master.pitchBend', 0);
  });

  it('routes ? to the bridge', () => {
    const toggle = vi.fn();
    bridge.toggleInfoBadges = toggle;
    const unprevented = modKeydown(document.body, '?', { shiftKey: true, code: 'Slash' });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(unprevented).toBe(false);
  });

  it('leaves ? alone inside an editable field', () => {
    const toggle = vi.fn();
    bridge.toggleInfoBadges = toggle;
    const input = document.createElement('input');
    document.body.appendChild(input);
    modKeydown(input, '?', { shiftKey: true });
    expect(toggle).not.toHaveBeenCalled();
  });

  it('does not shift the octave on QWERTZ, where ? is Shift on the Minus key', () => {
    window.dispatchEvent(new Event('blur')); // unlatch a 'z' an earlier describe left held
    const toggle = vi.fn();
    bridge.toggleInfoBadges = toggle;
    const notes: number[] = [];
    bus.onNote((on, note) => { if (on) notes.push(note); });
    modKeydown(document.body, '?', { shiftKey: true, code: 'Minus' });
    keydown(document.body, 'z');
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(notes).toEqual([60]);
  });
});

// input-control.md REQ-note-keys-follow-the-layout / keyboard-layout.md. The note maps are composed from
// the piano shape (code -> semitone) and the active layout (code -> character),
// so a switch moves which characters reach the instrument.
describe('installShortcuts keyboard layout (input-control.md REQ-note-keys-follow-the-layout)', () => {
  const { bus, bridge, engine: engineStub } = setup();
  const notes: Array<[boolean, number]> = [];
  bus.onNote((on, note) => { notes.push([on, note]); });

  const keyup = (key: string) => {
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  };

  beforeEach(() => {
    installLocalStorageMock();
    resetDetectionForTests();
    // Every setup() in this file leaks a window listener, so a keydown in an
    // earlier describe latched `held` in *this* install too — and a latched key
    // makes the next press a no-op. `blur` is the module's own bulk release.
    window.dispatchEvent(new Event('blur'));
    notes.length = 0;
    vi.mocked(bridge.pressKey).mockClear();
  });

  afterEach(() => {
    writeLayoutPref('qwerty'); // leave the module-level maps as the next suite expects
    document.body.innerHTML = '';
  });

  it('plays the bottom C from the key each layout prints there', () => {
    // QWERTY: that key prints "z".
    keydown(document.body, 'z');
    keyup('z');
    expect(notes).toEqual([[true, 60], [false, 60]]);

    // AZERTY prints "w" on the same physical key — and "z" moves to the upper
    // octave's D, so the old binding must no longer sound the bottom C.
    notes.length = 0;
    writeLayoutPref('azerty');
    keydown(document.body, 'w');
    keyup('w');
    expect(notes).toEqual([[true, 60], [false, 60]]);

    notes.length = 0;
    keydown(document.body, 'z');
    keyup('z');
    expect(notes).toEqual([[true, 74], [false, 74]]); // upper octave D, not C
  });

  it('QWERTZ swaps only Y and Z', () => {
    writeLayoutPref('qwertz');
    keydown(document.body, 'y');
    keyup('y');
    expect(notes).toEqual([[true, 60], [false, 60]]); // the bottom-left key
  });

  // input-control.md REQ-a-note-off-names-the-pressed-note (v21, regression): ',' and 'q' are both C5, and
  // the first key up used to end the note while the other was still held.
  it('two keys on one note release it with the last key', () => {
    keydown(document.body, ',');
    keydown(document.body, 'q');
    expect(notes).toEqual([[true, 72]]); // one noteOn — the second key does not retrigger
    keyup(',');
    expect(notes).toEqual([[true, 72]]); // still held by 'q'
    keyup('q');
    expect(notes).toEqual([[true, 72], [false, 72]]);
  });

  // input-control.md REQ-a-note-off-names-the-pressed-note (regression): the held map was keyed by the
  // character, and Shift turns the digit-row note keys into symbols — '2' went
  // down, '@' came up, and C#5 rang until the window lost focus.
  it('releases a digit-row note when Shift is pressed mid-hold', () => {
    keydown(document.body, '2', 'Digit2');
    expect(notes).toEqual([[true, 73]]);
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: '@', code: 'Digit2', shiftKey: true, bubbles: true }));
    expect(notes).toEqual([[true, 73], [false, 73]]);
  });

  it('releases a held note before remapping, so it cannot hang (edge)', () => {
    keydown(document.body, 'z'); // held down on QWERTY
    expect(notes).toEqual([[true, 60]]);

    writeLayoutPref('azerty'); // "z" no longer names that note
    expect(notes).toEqual([[true, 60], [false, 60]]);

    // The stale keyup must not double-release or resurrect anything.
    notes.length = 0;
    keyup('z');
    expect(notes).toEqual([]);
  });

  it('leaves the non-note letters alone (keyboard-layout.md REQ-layout-scope-is-note-keys-only)', () => {
    writeLayoutPref('azerty');
    // F is still F: drum fill is a command, not part of the instrument.
    keydown(document.body, 'f');
    expect(engineStub.perf.setFill).toHaveBeenCalledWith(true);
    keyup('f');
  });

  // keyboard-layout.md REQ-layout-scope-is-note-keys-only (v2, regression): Dvorak prints "f" on KeyY, an
  // upper-row note — and the fill check ran before the note lookup, so it held a fill instead.
  it('on Dvorak the key printing f plays its note; the fill moves to the KeyF position', () => {
    const fill = vi.mocked(engineStub.perf.setFill);
    fill.mockClear();
    writeLayoutPref('dvorak');
    const key = (type: string, k: string, code: string) =>
      document.body.dispatchEvent(new KeyboardEvent(type, { key: k, code, bubbles: true }));

    key('keydown', 'f', 'KeyY');
    key('keyup', 'f', 'KeyY');
    expect(notes).toEqual([[true, 81], [false, 81]]); // the upper row's A
    expect(fill).not.toHaveBeenCalled();

    key('keydown', 'u', 'KeyF'); // Dvorak prints "u" there
    expect(fill).toHaveBeenCalledWith(true);
    key('keyup', 'u', 'KeyF');
    expect(fill).toHaveBeenLastCalledWith(false);
  });
});

// input-control.md REQ-pitch-bend-is-p-and-l. `P` sits on the row above `L`, so the
// physical arrangement states which way is up. Both are matched on e.code,
// because position is the whole premise.
describe('installShortcuts pitch bend keys (input-control.md REQ-pitch-bend-is-p-and-l)', () => {
  const { bus, engine } = setup();
  const bend = () => bus.get('master.pitchBend');

  const keyup = (key: string, code?: string) => {
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }));
  };

  afterEach(() => {
    document.body.innerHTML = '';
    window.dispatchEvent(new Event('blur')); // releases any bend a test left held
  });

  it.each([['p', 'KeyP', 1], ['l', 'KeyL', -1]] as const)(
    '%s bends, cancels the key press and springs back on release', (key, code, value) => {
      const unprevented = modKeydown(document.body, key, { code });
      expect(bend()).toBe(value);
      expect(unprevented).toBe(false); // Firefox can be set to search on any letter
      keyup(key, code);
      expect(bend()).toBe(0);
    });

  // #142: Firefox opens its page search on ' and /, so neither may be a shortcut.
  it.each([["'", 'Quote'], ['/', 'Slash'], ['.', 'Period']])(
    '%s is unbound and left to the browser (regression)', (key, code) => {
      const unprevented = modKeydown(document.body, key, { code });
      expect(bend()).toBe(0);
      expect(unprevented).toBe(true);
    });

  it('follows the key position, so Dvorak bends on the same two keys', () => {
    keydown(document.body, 'l', 'KeyP');
    expect(bend()).toBe(1);
    keyup('l', 'KeyP');
    keydown(document.body, 'n', 'KeyL');
    expect(bend()).toBe(-1);
  });

  // Hold a bend key, Alt-Tab, and the keyup never arrives — the synth stayed sharp.
  it.each([['p', 'KeyP'], ['l', 'KeyL']])('%s springs back when the window loses focus mid-hold', (key, code) => {
    keydown(document.body, key, code);
    expect(bend()).not.toBe(0);
    window.dispatchEvent(new Event('blur'));
    expect(bend()).toBe(0);
  });

  it('is suppressed inside an editable field like every other key (REQ-shortcuts-are-suppressed-in-a-field)', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    keydown(input, 'p', 'KeyP');
    expect(bend()).toBe(0);
  });

  it('releases even when Shift is pressed mid-hold (regression)', () => {
    keydown(document.body, 'l', 'KeyL');
    expect(bend()).toBe(-1);
    keyup('L', 'KeyL');
    expect(bend()).toBe(0);
  });

  it('rolling from P to L bends down until L is released (regression)', () => {
    keydown(document.body, 'p', 'KeyP');
    keydown(document.body, 'l', 'KeyL');
    keyup('p', 'KeyP');
    expect(bend()).toBe(-1);
    keyup('l', 'KeyL');
    expect(bend()).toBe(0);
  });

  it('tapping L under a held P dips and comes back up (regression)', () => {
    keydown(document.body, 'p', 'KeyP');
    keydown(document.body, 'l', 'KeyL');
    keyup('l', 'KeyL');
    expect(bend()).toBe(1);
    keyup('p', 'KeyP');
    expect(bend()).toBe(0);
  });

  // voicing.md REQ-notes-let-go-together-fall-back-once
  it('a blur lets go of the held notes as one batch', () => {
    const seen: string[] = [];
    const unsubs = [
      bus.onNote((on, note) => { if (!on) seen.push(String(note)); }),
      bus.onNoteBatch((open) => { seen.push(open ? 'open' : 'close'); }),
    ];
    for (const [k, c] of [['z', 'KeyZ'], ['c', 'KeyC'], ['b', 'KeyB']] as const) keydown(document.body, k, c);
    window.dispatchEvent(new Event('blur'));
    expect(seen).toEqual(['open', '60', '64', '67', 'close']);
    for (const u of unsubs) u();
  });

  it('a blur leaves a bend the keyboard does not hold (regression)', () => {
    bus.set('master.pitchBend', 0.5); // a MIDI wheel, held
    window.dispatchEvent(new Event('blur'));
    expect(bend()).toBe(0.5);
    bus.set('master.pitchBend', 0);
  });

  // Firefox's search-as-you-type opens on any letter it receives, repeats included.
  it.each([['p', 'KeyP'], ['z', 'KeyZ'], ['f', 'KeyF']])('cancels the auto-repeats of a held %s', (key, code) => {
    keydown(document.body, key, code);
    expect(modKeydown(document.body, key, { code, repeat: true })).toBe(false);
    keyup(key, code);
    expect(modKeydown(document.body, key, { code, repeat: true })).toBe(true); // not held: not ours
  });

  it('Shift+L loops and leaves a bend held on P alone', () => {
    vi.mocked(engine.loop.toggle).mockClear();
    keydown(document.body, 'p', 'KeyP');
    modKeydown(document.body, 'L', { code: 'KeyL', shiftKey: true });
    keyup('L', 'KeyL');
    expect(engine.loop.toggle).toHaveBeenCalledTimes(1);
    expect(bend()).toBe(1);
  });
});

// transport-position.md REQ-home-and-shift-arrows-seek. One install for the whole describe (see the
// note above): every setup() leaks a window handler, so a second one would
// double-count the seeks asserted here.
describe('installShortcuts transport position (transport-position.md REQ-home-and-shift-arrows-seek)', () => {
  const { bridge, clock, seekTo } = setup();

  afterEach(() => {
    document.body.innerHTML = '';
    seekTo.mockClear();
    clock.playing = false;
    clock.step = 0;
    clock.cue = 0;
  });

  it('Home returns to the top and prevents default', () => {
    clock.step = 200;
    const unprevented = modKeydown(document.body, 'Home');
    expect(seekTo).toHaveBeenCalledWith(0);
    expect(unprevented).toBe(false);
  });

  it('Shift+Arrow moves one bar without shifting the keyboard octave', () => {
    clock.playing = true;
    clock.step = 16 * 3 + 5; // bar 3, mid-bar
    modKeydown(document.body, 'ArrowRight', { shiftKey: true });
    expect(seekTo).toHaveBeenLastCalledWith(16 * 4);

    // The octave shift shares these keys, so prove Shift+Arrow did not move it:
    // 'z' must still sound C4. Clear the held-key latch first — this install is
    // created at collection time, so it saw the 'z' presses of earlier describes
    // (which never sent a matching keyup) and would swallow a repeat.
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'z', bubbles: true }));
    bridge.pressKey = vi.fn();
    keydown(document.body, 'z');
    expect(bridge.pressKey).toHaveBeenCalledWith(60); // still C4, the default
  });

  it('Shift+ArrowLeft goes back a bar and never below bar 1', () => {
    clock.playing = true;
    clock.step = 16 * 2;
    modKeydown(document.body, 'ArrowLeft', { shiftKey: true });
    expect(seekTo).toHaveBeenLastCalledWith(16);

    clock.playing = true;
    clock.step = 3; // bar 0
    modKeydown(document.body, 'ArrowLeft', { shiftKey: true });
    expect(seekTo).toHaveBeenLastCalledWith(0);
  });

  it('moves relative to the CUE while stopped, matching what the ruler shows', () => {
    clock.playing = false;
    clock.step = 999; // where playback happened to halt — not what Play will use
    clock.cue = 16 * 5;
    modKeydown(document.body, 'ArrowRight', { shiftKey: true });
    expect(seekTo).toHaveBeenLastCalledWith(16 * 6);
  });

  it('leaves the key alone when the seek is refused', () => {
    const refused = setup({ refuse: true });
    // Both installs see the press; the refusing one must not preventDefault.
    const unprevented = modKeydown(document.body, 'Home');
    expect(refused.seekTo).toHaveReturnedWith(false);
    expect(unprevented).toBe(false); // the permissive install still prevented
  });
});

/**
 * input-control.md REQ-a-note-off-names-the-pressed-note. `keyup` used to recompute the note with `keyToMidi(k)`
 * against the CURRENT baseOctave, so an arrow-key octave shift mid-hold produced a
 * different note, missed the held-key latch and skipped `release()` entirely — the
 * voice hung and the on-screen key stayed lit until the window lost focus.
 */
describe('installShortcuts octave shift mid-hold (input-control.md REQ-a-note-off-names-the-pressed-note)', () => {
  const keyup = (key: string) =>
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));

  it('releases the note that was pressed, not the one the new octave names', () => {
    const { bus, bridge } = setup();
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => notes.push([on, note]));
    bridge.releaseKey = vi.fn();

    keydown(document.body, 'z');       // C4 = 60 at the default base octave
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '=', code: 'Equal', bubbles: true })); // octave up (v17: = not ArrowRight)
    keyup('z');                        // 'z' now names 72 — must not matter

    expect(notes).toEqual([[true, 60], [false, 60]]);
    expect(bridge.releaseKey).toHaveBeenCalledWith(60); // the key un-lights too
  });

  it('releases a note even if Shift flipped the key case mid-hold', () => {
    const { bus } = setup();
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => notes.push([on, note]));

    keydown(document.body, 'z');
    keyup('Z');   // Shift went down while the key was held

    expect(notes).toEqual([[true, 60], [false, 60]]);
  });

  it('still tracks the shifted octave for the next press', () => {
    const { bus } = setup();
    const notes: Array<[boolean, number]> = [];

    keydown(document.body, 'z');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '=', code: 'Equal', bubbles: true })); // octave up (v17: = not ArrowRight)
    keyup('z');

    bus.onNote((on, note) => notes.push([on, note]));
    keydown(document.body, 'z');
    keyup('z');
    expect(notes).toEqual([[true, 72], [false, 72]]);
  });
});

// record-window.md REQ-shift-r-toggles-the-record-window. Same one-install-per-describe shape as above.
describe('installShortcuts Shift+R toggles the Record window', () => {
  const { bus, bridge } = setup();

  afterEach(() => {
    document.body.innerHTML = '';
    bus.set('master.pitchBend', 0);
  });

  it('routes Shift+R to the bridge and prevents default', () => {
    const toggle = vi.fn();
    bridge.toggleRecordWindow = toggle;
    const unprevented = modKeydown(document.body, 'R', { shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(unprevented).toBe(false);
  });

  // The branch has to sit ABOVE keyToMidi: `keyId` case-folds, so 'R' would
  // otherwise reach the note map as 'r' and play a note instead.
  it('does not play the r note', () => {
    bridge.toggleRecordWindow = vi.fn();
    const played: number[] = [];
    bus.onNote((on, note) => { if (on) played.push(note); });
    modKeydown(document.body, 'R', { shiftKey: true });
    expect(played).toEqual([]);
  });

  it('leaves a BARE r playing its note (regression)', () => {
    const toggle = vi.fn();
    bridge.toggleRecordWindow = toggle;
    const played: number[] = [];
    bus.onNote((on, note) => { if (on) played.push(note); });
    keydown(document.body, 'r');
    expect(toggle).not.toHaveBeenCalled();
    expect(played).toHaveLength(1);
  });

  it('leaves Shift+R alone inside an editable field', () => {
    const toggle = vi.fn();
    bridge.toggleRecordWindow = toggle;
    const input = document.createElement('input');
    document.body.appendChild(input);
    modKeydown(input, 'R', { shiftKey: true });
    expect(toggle).not.toHaveBeenCalled();
  });
});

// input-control.md REQ-shortcuts-yield-to-an-open-modal (v17) — behind an open confirm, Delete
// cleared the selected step, Space toggled the transport instead of pressing the
// focused button, and letters played notes.
describe('installShortcuts under an open modal (v17)', () => {
  const keyup = (key: string) =>
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  it('does nothing while a modal is open, and still releases a held note (regression)', () => {
    const { bridge, seekTo, bus } = setup();
    const clearSelectedStep = vi.spyOn(bridge, 'clearSelectedStep').mockReturnValue(true);
    const toggleTransport = vi.spyOn(bridge, 'toggleTransport').mockImplementation(() => {});
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => notes.push([on, note]));

    keydown(document.body, 'z'); // held before the dialog opens
    const modal = new Modal({ title: 'Delete this preset?' });
    modal.open();
    try {
      for (const key of ['Delete', ' ', 'Home', 'x']) modKeydown(document.body, key);
      expect(clearSelectedStep).not.toHaveBeenCalled();
      expect(toggleTransport).not.toHaveBeenCalled();
      expect(seekTo).not.toHaveBeenCalled();
      keyup('z'); // keyup is not gated: the held note must not hang
    } finally {
      modal.close();
    }
    expect(notes).toEqual([[true, 60], [false, 60]]);
  });
});

// input-control.md REQ-octave-shift-is-minus-and-equal (v17) — the bare arrows are navigation now.
describe('installShortcuts octave shift on - and = (v17)', () => {
  const keyup = (key: string) =>
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  const zAfter = (code: string, key: string): number => {
    const { bus } = setup();
    const notes: number[] = [];
    bus.onNote((on, note) => { if (on) notes.push(note); });
    keydown(document.body, key, code);
    keydown(document.body, 'z');
    keyup('z');
    return notes[0]!;
  };

  it('= and numpad + shift up, - and numpad - shift down', () => {
    expect(zAfter('Equal', '=')).toBe(72);
    expect(zAfter('NumpadAdd', '+')).toBe(72);
    expect(zAfter('Minus', '-')).toBe(48);
    expect(zAfter('NumpadSubtract', '-')).toBe(48);
  });

  it('matches on the key position, so a layout that types another character still shifts', () => {
    expect(zAfter('Equal', '´')).toBe(72); // QWERTZ: the key right of 0 is a dead acute
  });

  it('a bare arrow no longer moves the octave', () => {
    expect(zAfter('ArrowRight', 'ArrowRight')).toBe(60);
  });
});

// transport-loop.md REQ-shift-l-toggles-the-loop, transport-window.md REQ-shift-space-pauses.
describe('installShortcuts Shift+L loops and Shift+Space pauses', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('Shift+L toggles the loop and plays no note', () => {
    const { bus, engine } = setup();
    const played: number[] = [];
    bus.onNote((on, note) => { if (on) played.push(note); });
    const unprevented = modKeydown(document.body, 'L', { shiftKey: true });
    expect(engine.loop.toggle).toHaveBeenCalledTimes(1);
    expect(unprevented).toBe(false);
    expect(played).toEqual([]);
  });

  // note-latch.md REQ-shift-h-toggles-latch
  it('Shift+H toggles Latch and plays no note; a bare h plays one', () => {
    const { bus } = setup();
    const played: number[] = [];
    bus.onNote((on, note) => { if (on) played.push(note); });
    expect(modKeydown(document.body, 'H', { shiftKey: true, code: 'KeyH' })).toBe(false);
    expect(bus.latchOn).toBe(true);
    modKeydown(document.body, 'H', { shiftKey: true, code: 'KeyH' });
    expect(bus.latchOn).toBe(false);
    expect(played).toEqual([]);
    keydown(document.body, 'h', 'KeyH');
    expect(bus.latchOn).toBe(false);
    expect(played).toEqual([68]);
    window.dispatchEvent(new Event('blur'));
  });

  it('a bare l does not toggle the loop', () => {
    const { engine } = setup();
    keydown(document.body, 'l');
    expect(engine.loop.toggle).not.toHaveBeenCalled();
  });

  it('Shift+L does nothing while seeking is refused', () => {
    const { engine } = setup({ refuse: true });
    modKeydown(document.body, 'L', { shiftKey: true });
    expect(engine.loop.toggle).not.toHaveBeenCalled();
  });

  it('Shift+Space pauses a running transport; Space still stops it', () => {
    const { bridge, clock } = setup();
    const toggle = vi.fn();
    bridge.toggleTransport = toggle;
    clock.playing = true;
    modKeydown(document.body, ' ', { shiftKey: true });
    expect(clock.pause).toHaveBeenCalledTimes(1);
    expect(toggle).not.toHaveBeenCalled();
    modKeydown(document.body, ' ');
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('Shift+Space on a stopped transport continues from the cue', () => {
    const { bridge, clock } = setup();
    const toggle = vi.fn();
    bridge.toggleTransport = toggle;
    modKeydown(document.body, ' ', { shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(clock.pause).not.toHaveBeenCalled();
  });
});
