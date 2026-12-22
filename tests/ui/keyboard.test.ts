import { describe, it, expect, vi, afterEach } from 'vitest';
import { Keyboard } from '../../src/ui/components/keyboard';
import { readKeyState } from '../../src/ui/key-roles';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { SCALE_LABELS, CHORD_LABELS, EXTRA_LABELS } from '../../src/utils/music';
import { MIDI_NOTE_SOURCE } from '../../src/state/midi-channel';
import { PEER_NOTE_SOURCE } from '../../src/state/note-source';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function mount(): { bus: ParamBus; kb: Keyboard; keyEl: (note: number) => HTMLElement } {
  const bus = new ParamBus();
  registerDefaults(bus);
  const kb = new Keyboard({ bus, startOctave: 3, octaves: 3 });
  return {
    bus,
    kb,
    keyEl: (note) => kb.el.querySelector(`[data-note="${note}"]`) as HTMLElement,
  };
}

/**
 * input-control.md REQ-midi-and-peer-notes-light-their-keys (regression #237): a MIDI
 * keyboard sounded notes but never lit the on-screen keys, because only the computer
 * keyboard reached `highlight`. MIDI and peer notes are now read off the funnel.
 */
describe('Keyboard.showNotesFrom', () => {
  const lit = (el: HTMLElement): boolean => el.classList.contains('active');

  it('lights a MIDI note while it sounds', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi', 'peer']);
    bus.noteOn(60, 0.8, 'midi');
    expect(lit(keyEl(60))).toBe(true);
    bus.noteOff(60, 'midi');
    expect(lit(keyEl(60))).toBe(false);
  });

  it('lights a note a sync master forwards', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi', 'peer']);
    bus.noteOn(62, 0.8, 'peer');
    expect(lit(keyEl(62))).toBe(true);
    bus.noteOff(62, 'peer');
    expect(lit(keyEl(62))).toBe(false);
  });

  it('leaves no key lit after a retrigger and its single note-off (the pedal case)', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi']);
    bus.noteOn(60, 0.8, 'midi');
    bus.noteOn(60, 0.8, 'midi'); // struck again under the pedal: no new hold
    bus.noteOff(60, 'midi');     // pedal-up ends it once
    expect(lit(keyEl(60))).toBe(false);
  });

  // note-latch.md REQ-a-latched-key-stays-lit
  it.each(['keys', 'pointer:1', 'midi'])('keeps a latched %s key lit until its note is let go', (source) => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi', 'peer']);
    kb.showLatchedNotes(['midi']);
    // What the source does to its own light: MIDI's follows the funnel.
    const own = (on: boolean): void => { if (source !== 'midi') kb.highlight(60, on); };
    const press = (): void => { own(true); bus.noteOn(60, 0.8, source); };
    const lift = (): void => { own(false); bus.noteOff(60, source); };
    bus.setLatch(true);
    press(); lift();
    expect(lit(keyEl(60))).toBe(true);
    press(); lift(); // struck again: still one light to put out
    bus.setLatch(false);
    expect(lit(keyEl(60))).toBe(false);
    press(); lift();
    expect(lit(keyEl(60))).toBe(false);
  });

  it('is told of latched notes where MIDI and peer notes are', () => {
    const shell = readFileSync(resolve(__dirname, '../../src/ui/shell/bottom.ts'), 'utf8');
    expect(shell).toContain('keyboard.showLatchedNotes([MIDI_NOTE_SOURCE])');
  });

  it('ignores a note-off for a note it never lit', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi']);
    kb.highlight(60, true); // a computer key holds C4
    bus.noteOff(60, 'midi');
    expect(lit(keyEl(60))).toBe(true);
  });

  it('does not light the sources that light their own keys', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi', 'peer']);
    for (const source of ['pointer:1', 'keys', 'default']) bus.noteOn(60, 0.8, source);
    expect(lit(keyEl(60))).toBe(false);
  });

  it('keeps a key held by MIDI and a computer key lit until both let go', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi']);
    bus.noteOn(60, 0.8, 'midi');
    kb.highlight(60, true);
    bus.noteOff(60, 'midi');
    expect(lit(keyEl(60))).toBe(true);
    kb.highlight(60, false);
    expect(lit(keyEl(60))).toBe(false);
  });

  it('clears the key it lit after an OCT change', () => {
    const { bus, kb, keyEl } = mount();
    kb.showNotesFrom(['midi']);
    bus.noteOn(60, 0.8, 'midi');
    bus.set('keyboard.transpose', -1);
    bus.noteOff(60, 'midi');
    expect(kb.el.querySelectorAll('.active')).toHaveLength(0);
    expect(lit(keyEl(60))).toBe(false);
  });

  it('stops lighting once unsubscribed', () => {
    const { bus, kb, keyEl } = mount();
    const off = kb.showNotesFrom(['midi']);
    off();
    bus.noteOn(60, 0.8, 'midi');
    expect(lit(keyEl(60))).toBe(false);
  });

  // The bug was a missing wire, not a wrong method, and no test mounts the whole
  // bottom shell — so pin the one line, and the names it reads, at the source.
  it('is wired in the bottom shell for the sources midi.ts and the sync controller use', () => {
    expect(MIDI_NOTE_SOURCE).toBe('midi');
    expect(PEER_NOTE_SOURCE).toBe('peer');
    const shell = readFileSync(resolve(process.cwd(), 'src/ui/shell/bottom.ts'), 'utf8');
    expect(shell).toContain('keyboard.showNotesFrom([MIDI_NOTE_SOURCE, PEER_NOTE_SOURCE])');
    const midi = readFileSync(resolve(process.cwd(), 'src/audio/midi.ts'), 'utf8');
    expect(midi).toContain('bus.noteOn(d1, d2 / 127, MIDI_NOTE_SOURCE)');
  });
});

// Regression guard for input-control.md REQ-a-key-emits-exactly-one-note-on: the on-screen keyboard's
// `highlight` is the UiBridge target for computer-keyboard input, so it
// must repaint the key WITHOUT firing the note funnel. The note-on itself is the
// input source's job (installShortcuts) — if highlight also called the bus, a
// single computer key would double-fire (two voices / two Step-Input steps).
describe('Keyboard.highlight is visual-only', () => {
  it('toggles the key visual but never touches bus.noteOn/noteOff', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const onNote = vi.fn();
    bus.onNote(onNote);

    const kb = new Keyboard({ bus, startOctave: 3, octaves: 3 });
    const key = kb.el.querySelector('[data-note="60"]') as HTMLElement; // C4

    kb.highlight(60, true);
    expect(key.classList.contains('active')).toBe(true);

    kb.highlight(60, false);
    expect(key.classList.contains('active')).toBe(false);

    expect(onNote).not.toHaveBeenCalled();
  });
});

/**
 * input-control.md REQ-a-lit-key-is-remembered-as-an-element. The OCT strip (`keyboard.transpose`) moves the
 * note→element mapping: an element sounds `note + transpose * 12`. Lit state used
 * to be keyed by note and re-resolved at light-off, so any OCT change between the
 * sequencer's two deferred timers — including a demo load, which restores the
 * song's own transpose — sent the off to a different element (or to none, since
 * `keys.get` misses silently) and stranded the lit key until the next Stop.
 */
describe('Keyboard lit state survives an OCT change', () => {
  it('clears the key it actually lit, not the one the new transpose names', () => {
    const { bus, kb, keyEl } = mount();

    kb.seqHighlight(60, true);
    expect(keyEl(60).classList.contains('seq')).toBe(true);

    bus.set('keyboard.transpose', -1); // the OCT strip, mid-playback
    kb.seqHighlight(60, false);

    expect(keyEl(60).classList.contains('seq')).toBe(false);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
  });

  it('clears a key lit for a note the new transpose puts off the board', () => {
    const { bus, kb, keyEl } = mount();

    kb.seqHighlight(48, true); // bottom C3 — the lowest drawn key
    expect(keyEl(48).classList.contains('seq')).toBe(true);

    // +2 octaves would resolve note 48 to element 24, which is not drawn at all.
    bus.set('keyboard.transpose', 2);
    kb.seqHighlight(48, false);

    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
  });

  // REQ-a-sequenced-light-follows-its-note: a legato-tied run reports one start, so
  // no later step re-lights the right key.
  it('moves a sequenced light to the key that sounds the note now', () => {
    const { bus, kb, keyEl } = mount();
    kb.seqHighlight(60, true);
    kb.seqHighlight(72, true);                       // moves onto 60's old key
    kb.highlight(64, true);                          // a finger's light stays put

    bus.set('keyboard.transpose', 1);
    const lit = [...kb.el.querySelectorAll<HTMLElement>('.seq')].map((el) => el.dataset.note);
    expect(lit.sort()).toEqual(['48', '60']);
    expect(keyEl(64).classList.contains('active')).toBe(true);

    kb.seqHighlight(60, false);
    kb.seqHighlight(72, false);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
  });

  it('lights a held note once OCT brings its key onto the board (edge)', () => {
    const { bus, kb, keyEl } = mount();
    kb.seqHighlight(36, true);                       // C2 — off the C3–B5 board
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
    bus.set('keyboard.transpose', -1);
    expect(keyEl(48).classList.contains('seq')).toBe(true);
    bus.set('keyboard.transpose', 0);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
    kb.seqHighlight(36, false);
    bus.set('keyboard.transpose', -1);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
  });

  it('keeps a key lit while a second track still holds the same note', () => {
    const { kb, keyEl } = mount();

    kb.seqHighlight(60, true); // track 1
    kb.seqHighlight(60, true); // track 2, same note, longer gate

    kb.seqHighlight(60, false);
    expect(keyEl(60).classList.contains('seq')).toBe(true);

    kb.seqHighlight(60, false);
    expect(keyEl(60).classList.contains('seq')).toBe(false);
  });

  it('clearSeqHighlights leaves nothing lit', () => {
    const { kb } = mount();
    kb.seqHighlight(60, true);
    kb.seqHighlight(64, true);

    kb.clearSeqHighlights();
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);

    // The bookkeeping is cleared too, so a late off-timer is a no-op rather than
    // decrementing a stale count.
    kb.seqHighlight(60, false);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);
  });

  it('lights the key that sounds the note, so highlight and seqHighlight agree', () => {
    const { bus, kb, keyEl } = mount();
    bus.set('keyboard.transpose', -1);

    kb.highlight(60, true);
    kb.seqHighlight(60, true);

    // At OCT -1 the element that sounds 60 is 72 — both APIs resolve it the same.
    expect(keyEl(72).classList.contains('active')).toBe(true);
    expect(keyEl(72).classList.contains('seq')).toBe(true);
    expect(keyEl(60).classList.contains('active')).toBe(false);
  });
});

/**
 * input-control.md REQ-a-note-off-names-the-pressed-note: `onPointerUp` used to send `noteOff(tr(note))` with the
 * transpose in effect at *release* time, so moving OCT mid-hold released a
 * different MIDI number and hung the voice.
 */
describe('Keyboard pointer hold survives an OCT change', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint');
  });

  const pointer = (type: string): PointerEvent => {
    const e = new MouseEvent(type, { clientX: 1, clientY: 1, bubbles: true, button: 0 });
    Object.defineProperty(e, 'pointerId', { value: 7 });
    return e as PointerEvent;
  };

  it('releases the note that pointerdown played', () => {
    const { bus, kb, keyEl } = mount();
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => notes.push([on, note]));

    // jsdom has no layout, so noteAt's elementFromPoint needs standing in for.
    const target = keyEl(60);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });

    kb.el.dispatchEvent(pointer('pointerdown'));
    expect(notes).toEqual([[true, 60]]);
    expect(target.classList.contains('active')).toBe(true);

    bus.set('keyboard.transpose', -1); // OCT moves while the key is held
    kb.el.dispatchEvent(pointer('pointerup'));

    expect(notes).toEqual([[true, 60], [false, 60]]); // not 48 — no hung voice
    expect(target.classList.contains('active')).toBe(false);
  });

  // input-control.md REQ-all-input-goes-through-the-bus (regression): each finger is its
  // own note source, so the engine keeps the note while the other finger holds it
  // — matching the key, which stays lit (voicing.md REQ-a-note-sounds-while-any-source-holds-it).
  it('tags each finger as its own note source', () => {
    const { bus, kb, keyEl } = mount();
    const events: Array<[boolean, number, string]> = [];
    bus.onNote((on, note, _v, source) => events.push([on, note, source]));
    const target = keyEl(60);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    const finger = (type: string, id: number): PointerEvent => {
      const e = new MouseEvent(type, { clientX: 1, clientY: 1, bubbles: true, button: 0 });
      Object.defineProperty(e, 'pointerId', { value: id });
      return e as PointerEvent;
    };

    kb.el.dispatchEvent(finger('pointerdown', 1));
    kb.el.dispatchEvent(finger('pointerdown', 2));
    kb.el.dispatchEvent(finger('pointerup', 1));
    expect(target.classList.contains('active')).toBe(true);
    kb.el.dispatchEvent(finger('pointerup', 2));

    expect(events).toEqual([
      [true, 60, 'pointer:1'], [true, 60, 'pointer:2'], [false, 60, 'pointer:1'], [false, 60, 'pointer:2'],
    ]);
  });
});

/**
 * scale-quantization.md REQ-the-key-is-shown-where-you-play / input-control.md REQ-a-third-highlight-layer — the third highlight layer.
 *
 * Unlike `active` and `seq` this one is *static*: a standing property of a pitch class,
 * written as an attribute and rewritten wholesale, never routed through the refcounted
 * lit maps. The last two tests here are the ones that matter — they pin that the two
 * channels cannot interfere.
 */
describe('Keyboard.setKeyRoles', () => {
  const MAJOR = SCALE_LABELS.indexOf('major');
  const TRIAD = CHORD_LABELS.indexOf('triad');

  /** Every drawn key wearing `role`, as MIDI numbers. */
  const withRole = (kb: Keyboard, role: string) =>
    [...kb.el.querySelectorAll<HTMLElement>(`[data-role="${role}"]`)]
      .map((el) => Number(el.dataset.note))
      .sort((a, b) => a - b);

  const roled = (kb: Keyboard) => kb.el.querySelectorAll('[data-role]').length;

  it('marks every octave of a pitch class, and leaves out-of-scale keys bare', () => {
    const { bus, kb } = mount();
    bus.set('scale.type', MAJOR);
    kb.setKeyRoles(readKeyState(bus));

    // C3-B5 is drawn, so three C's and three D's.
    expect(withRole(kb, 'root')).toEqual([48, 60, 72]);
    expect(withRole(kb, 'scale')).toContain(50); // D3
    expect(withRole(kb, 'scale')).toContain(74); // D5
    // Out of scale carries no role at all: those keys still sound (quantized), so
    // dimming them would claim otherwise (REQ-a-lit-key-is-remembered-as-an-element).
    expect(withRole(kb, 'out')).toEqual([]);
    expect(kb.el.querySelector('[data-note="49"]')!.getAttribute('data-role')).toBeNull();
  });

  it('lets the root outrank its other roles', () => {
    const { bus, kb } = mount();
    bus.set('scale.type', MAJOR);
    bus.set('chord.voicing', TRIAD);
    kb.setKeyRoles(readKeyState(bus));

    expect(withRole(kb, 'root')).toEqual([48, 60, 72]);        // C, not a chord tone
    expect(withRole(kb, 'chord')).toEqual([52, 55, 64, 67, 76, 79]); // E and G
    expect(withRole(kb, 'scale')).toContain(50);               // D
  });

  it('tints the extra note, which is in play (scale-quantization.md REQ-the-extra-note-wears-its-own-role)', () => {
    const { bus, kb } = mount();
    bus.set('scale.root', 4);
    bus.set('scale.type', SCALE_LABELS.indexOf('dorian'));
    bus.set('scale.extra', EXTRA_LABELS.indexOf('blue b5'));
    kb.setKeyRoles(readKeyState(bus));

    expect(withRole(kb, 'extra')).toEqual([58, 70, 82]);  // every A#/Bb drawn
    expect(kb.el.querySelector('[data-note="48"]')!.getAttribute('data-role')).toBeNull(); // C stays bare
  });

  it('clears every role when handed null — what chromatic gets', () => {
    const { bus, kb } = mount();
    bus.set('scale.type', MAJOR);
    kb.setKeyRoles(readKeyState(bus));
    expect(roled(kb)).toBeGreaterThan(0);

    kb.setKeyRoles(null);
    expect(roled(kb)).toBe(0);
  });

  it('needs no repaint when OCT moves (REQ-a-lit-key-is-remembered-as-an-element, cost)', () => {
    // Roles are keyed by pitch class and `keyboard.transpose` moves in whole octaves,
    // so an element's own pitch class IS its sounding pitch class. Nothing to redo.
    const { bus, kb } = mount();
    bus.set('scale.type', MAJOR);
    kb.setKeyRoles(readKeyState(bus));
    const before = withRole(kb, 'root');

    bus.set('keyboard.transpose', 1);
    expect(withRole(kb, 'root')).toEqual(before);
  });

  it('does not disturb a lit key (input-control.md REQ-a-third-highlight-layer)', () => {
    const { bus, kb, keyEl } = mount();
    bus.set('scale.type', MAJOR);
    kb.setKeyRoles(readKeyState(bus));

    kb.seqHighlight(60, true);
    expect(keyEl(60).classList.contains('seq')).toBe(true);
    expect(keyEl(60).dataset.role).toBe('root');

    // Re-role the whole board mid-flight, the way a scale change would.
    bus.set('scale.root', 5);
    kb.setKeyRoles(readKeyState(bus));

    expect(keyEl(60).classList.contains('seq')).toBe(true);   // still lit
    expect(keyEl(60).dataset.role).toBe('scale');             // C is in F major

    kb.seqHighlight(60, false);
    expect(kb.el.querySelectorAll('.seq')).toHaveLength(0);   // the off still lands
    expect(keyEl(60).dataset.role).toBe('scale');             // and leaves the role
  });

  it('skips a write for a role already in place (runtime-performance.md REQ-dom-writes-are-guarded-on-what-is-rendered)', () => {
    const { bus, kb } = mount();
    const obs = new MutationObserver(() => {});
    obs.observe(kb.el, { attributes: true, subtree: true, attributeFilter: ['data-role'] });

    bus.set('scale.type', MAJOR);
    const state = readKeyState(bus);
    kb.setKeyRoles(state);
    expect(obs.takeRecords().length).toBeGreaterThan(0);      // the observer works

    kb.setKeyRoles(state);                                    // nothing has changed
    expect(obs.takeRecords()).toHaveLength(0);
    obs.disconnect();
  });
});

/**
 * keyboard-range.md — the width-driven range. A rebuild replaces every key element,
 * so what the lit maps and pointer holds remember must survive it
 * (REQ-a-rebuild-strands-nothing), and an unchanged range must not rebuild at all
 * (REQ-a-resize-rebuilds-only-on-a-change).
 */
describe('Keyboard.setRange', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint');
  });

  const keyCount = (kb: Keyboard) => kb.el.querySelectorAll('[data-note]').length;

  it('draws the new range', () => {
    const { kb, keyEl } = mount();
    expect(keyCount(kb)).toBe(36);

    kb.setRange({ startOctave: 1, octaves: 6 });
    expect(keyCount(kb)).toBe(72);
    expect(keyEl(24)).not.toBeNull();   // C1
    expect(keyEl(95)).not.toBeNull();   // B6
    expect(keyEl(96)).toBeNull();       // C7 is past the top
  });

  it('touches no key when the range is unchanged', () => {
    const { kb, keyEl } = mount();
    const before = keyEl(60);
    kb.setRange({ startOctave: 3, octaves: 3 });
    expect(keyEl(60)).toBe(before);
  });

  it('releases a pointer-held key exactly once before rebuilding', () => {
    const { bus, kb, keyEl } = mount();
    const notes: Array<[boolean, number]> = [];
    bus.onNote((on, note) => notes.push([on, note]));
    const target = keyEl(60);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    const down = new MouseEvent('pointerdown', { clientX: 1, clientY: 1, bubbles: true });
    Object.defineProperty(down, 'pointerId', { value: 3 });
    kb.el.dispatchEvent(down);

    kb.setRange({ startOctave: 2, octaves: 4 });
    const up = new MouseEvent('pointerup', { bubbles: true });
    Object.defineProperty(up, 'pointerId', { value: 3 });
    kb.el.dispatchEvent(up);                         // the finger lifts later

    expect(notes).toEqual([[true, 60], [false, 60]]);
    expect(kb.el.querySelectorAll('.active')).toHaveLength(0);
  });

  it('carries a lit key onto its new element, and the light-off still lands', () => {
    const { kb, keyEl } = mount();
    kb.highlight(64, true);
    kb.seqHighlight(67, true);
    kb.seqHighlight(67, true);                       // two tracks on one note

    kb.setRange({ startOctave: 2, octaves: 4 });
    expect(keyEl(64).classList.contains('active')).toBe(true);
    expect(keyEl(67).classList.contains('seq')).toBe(true);

    kb.highlight(64, false);
    kb.seqHighlight(67, false);
    expect(keyEl(67).classList.contains('seq')).toBe(true);   // refcount kept
    kb.seqHighlight(67, false);
    expect(kb.el.querySelectorAll('.active, .seq')).toHaveLength(0);
  });

  it('lights a note the old range did not draw once the new one does', () => {
    const { kb, keyEl } = mount();
    kb.seqHighlight(36, true);                       // C2 — off the C3–B5 board
    kb.setRange({ startOctave: 2, octaves: 4 });
    expect(keyEl(36).classList.contains('seq')).toBe(true);
    kb.seqHighlight(36, false);
    expect(keyEl(36).classList.contains('seq')).toBe(false);
  });

  it('re-applies the key roles and labels', () => {
    const { bus, kb, keyEl } = mount();
    bus.set('scale.type', SCALE_LABELS.indexOf('major'));
    kb.setKeyRoles(readKeyState(bus));
    bus.set('keyboard.transpose', 1);

    kb.setRange({ startOctave: 1, octaves: 6 });
    expect(keyEl(24).dataset.role).toBe('root');     // C1, new
    expect(keyEl(24).textContent).toBe('C2');        // labelled with what it sounds
  });
});
