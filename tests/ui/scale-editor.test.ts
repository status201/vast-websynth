import { describe, it, expect, beforeEach } from 'vitest';
import { buildScaleEditor } from '../../src/ui/components/scale-editor';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, emptyPatternSnapshot } from '../../src/state/patterns';
import { SCALE_LABELS } from '../../src/utils/music';
import { maskOfSteps } from '../../src/state/user-scale';
import { openDd } from './open-dropdown';

/** The KEY tab's user scale editor (user-scales.md). */

const UA = SCALE_LABELS.indexOf('UA');
const UB = SCALE_LABELS.indexOf('UB');
const MINOR = SCALE_LABELS.indexOf('minor');
const ELEVEN = maskOfSteps([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

function build(type = UA) {
  const bus = new ParamBus();
  registerDefaults(bus);
  bus.set('scale.type', type);
  const patterns = new PatternStore();
  const el = buildScaleEditor(bus, patterns);
  document.body.appendChild(el);
  const step = (n: number) => el.querySelector<HTMLButtonElement>(`[data-testid="scale-editor-${n}"]`)!;
  const name = el.querySelector<HTMLInputElement>('[data-testid="scale-editor-name"]')!;
  const clear = el.querySelector<HTMLButtonElement>('[data-testid="scale-editor-clear"]')!;
  const key = (k: string) => name.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const startFrom = (label: string) => {
    const dd = openDd(el.querySelector<HTMLElement>('[data-testid="scale-editor-from"]')!);
    [...dd.querySelectorAll<HTMLButtonElement>('.dropdown-option')].find((o) => o.textContent === label)!.click();
  };
  const undo = () => document.querySelector<HTMLButtonElement>('[data-testid="scale-editor-toast"] button')!.click();
  return { bus, patterns, el, step, name, clear, key, startFrom, undo };
}

beforeEach(() => { document.body.replaceChildren(); });

describe('the toggles (REQ-the-scale-editor-edits-the-chosen-bank)', () => {
  it('shows only while a user scale is chosen', () => {
    const { bus, el } = build(MINOR);
    expect(el.classList.contains('hidden')).toBe(true);
    bus.set('scale.type', UA);
    expect(el.classList.contains('hidden')).toBe(false);
  });

  it('switches a note on and off, and paints it', () => {
    const { bus, step } = build();
    step(3).click();
    step(7).click();
    expect(bus.get('scale.user.a')).toBe(maskOfSteps([0, 3, 7]));
    expect(step(3).getAttribute('aria-pressed')).toBe('true');
    step(3).click();
    expect(bus.get('scale.user.a')).toBe(maskOfSteps([0, 7]));
    expect(step(3).getAttribute('aria-pressed')).toBe('false');
    step(7).click(); // the root alone is an empty bank
    expect(bus.get('scale.user.a')).toBe(0);
  });

  it('stays on the chosen bank while a motion lane holds another', () => {
    const { bus, step, el } = build();
    bus.hold('motion', 'scale.type', UB);
    expect(bus.get('scale.type')).toBe(UB);
    step(3).click();
    expect(bus.get('scale.user.a')).toBe(maskOfSteps([0, 3]));
    expect(bus.get('scale.user.b')).toBe(0);
    expect(step(3).getAttribute('aria-pressed')).toBe('true');
    // …and a lane passing over a built-in scale does not take the editor away.
    bus.hold('motion', 'scale.type', MINOR);
    expect(el.classList.contains('hidden')).toBe(false);
  });

  it('repaints nothing for a lane stepping through scales', async () => {
    const { bus, el } = build();
    const seen = new MutationObserver(() => {});
    seen.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
    for (const type of [MINOR, UB, 1, UB]) bus.hold('motion', 'scale.type', type);
    expect(seen.takeRecords()).toHaveLength(0);
    seen.disconnect();
  });

  it('follows the player to another bank while a lane is holding the scale', () => {
    const { bus, el, step } = build();
    bus.hold('motion', 'scale.type', MINOR);
    bus.set('scale.type', UB);
    expect(el.classList.contains('hidden')).toBe(false);
    step(5).click();
    expect(bus.get('scale.user.b')).toBe(maskOfSteps([0, 5]));
    expect(bus.get('scale.user.a')).toBe(0);
  });

  it('stops at eleven notes and says why; the root is always on', () => {
    const { bus, step } = build();
    bus.set('scale.user.a', ELEVEN);
    expect(step(11).disabled).toBe(true);
    expect(step(11).title).toMatch(/twelve notes would be chromatic/);
    expect(step(10).disabled).toBe(false);
    step(10).click();
    expect(step(11).disabled).toBe(false);
    bus.set('scale.user.a', 0);
    expect(step(0).disabled).toBe(true);
    expect(step(0).classList.contains('on')).toBe(true);
  });

  it('names the note in the current key', () => {
    const { bus, step } = build();
    expect(step(3).title).toBe('D# — minor 3rd');
    bus.set('scale.root', 9);
    expect(step(3).title).toBe('C — minor 3rd');
  });
});

describe('the labels under the toggles (REQ-each-toggle-says-its-degree-and-note)', () => {
  const STEPS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const label = (el: HTMLElement, kind: 'degree' | 'note', n: number) =>
    el.querySelector<HTMLElement>(`[data-testid="scale-editor-${kind}-${n}"]`)!;
  const read = (el: HTMLElement, kind: 'degree' | 'note') =>
    STEPS.map((n) => label(el, kind, n).textContent).join(' ');
  const DEGREES = '1 b2 2 b3 3 4 b5 5 b6 6 b7 7';

  it('give the degree, and the note in the current key', () => {
    const { bus, el } = build();
    expect(read(el, 'degree')).toBe(DEGREES);
    expect(read(el, 'note')).toBe('C C# D D# E F F# G G# A A# B');
    bus.set('scale.root', 9);
    expect(read(el, 'degree')).toBe(DEGREES);
    expect(read(el, 'note')).toBe('A A# B C C# D D# E F F# G G#');
  });

  it('are lit exactly while their toggle is on', () => {
    const { el, step, startFrom, clear } = build();
    const lit = (kind: 'degree' | 'note') => STEPS.filter((n) => label(el, kind, n).closest('.on'));
    const check = (expected: number[]) => {
      expect(STEPS.filter((n) => step(n).classList.contains('on'))).toEqual(expected);
      expect(lit('degree')).toEqual(expected);
      expect(lit('note')).toEqual(expected);
    };
    check([0]);
    step(3).click();
    check([0, 3]);
    startFrom('minor');
    check([0, 2, 3, 5, 7, 8, 10]);
    clear.click();
    check([0]);
  });

  it('are not pressable', () => {
    const { bus, el } = build();
    label(el, 'degree', 3).click();
    label(el, 'note', 3).click();
    expect(bus.get('scale.user.a')).toBe(0);
  });

  it('say the flat where the sharp is not the right spelling', () => {
    const { bus, el } = build();
    expect(label(el, 'note', 3).title).toBe('Also written Eb: the b3 of C');
    expect(label(el, 'note', 4).hasAttribute('title')).toBe(false); // E, a white key
    bus.set('scale.root', 9);
    expect(label(el, 'note', 3).hasAttribute('title')).toBe(false); // C now
    expect(label(el, 'note', 4).textContent).toBe('C#');
    expect(label(el, 'note', 4).hasAttribute('title')).toBe(false); // the 3 of A is C#
    expect(label(el, 'note', 1).title).toBe('Also written Bb: the b2 of A');
  });
});

describe('Start from and Clear (REQ-a-user-scale-can-start-from-a-built-in)', () => {
  it('copies a scale and keeps the name; Clear takes both, and Undo returns both', () => {
    const { bus, patterns, startFrom, clear, undo } = build();
    patterns.setScaleName(0, 'Mine');
    bus.set('scale.user.a', maskOfSteps([0, 1]));
    startFrom('minor');
    const minor = maskOfSteps([0, 2, 3, 5, 7, 8, 10]);
    expect(bus.get('scale.user.a')).toBe(minor);
    expect(patterns.scaleNames[0]).toBe('Mine');
    clear.click();
    expect([bus.get('scale.user.a'), patterns.scaleNames[0]]).toEqual([0, null]);
    undo();
    expect([bus.get('scale.user.a'), patterns.scaleNames[0]]).toEqual([minor, 'Mine']);
  });

  it('can start from the same scale twice, and offers only built-in scales', () => {
    const { bus, el, startFrom } = build();
    startFrom('minor');
    bus.set('scale.user.a', 0);
    startFrom('minor');
    expect(bus.get('scale.user.a')).not.toBe(0);
    const options = [...openDd(el.querySelector<HTMLElement>('[data-testid="scale-editor-from"]')!)
      .querySelectorAll('.dropdown-option')].map((o) => o.textContent);
    expect(options).not.toContain('chromatic');
    expect(options).not.toContain('UA');
  });

  it('Undo returns the bank it cleared, though another is chosen by then', () => {
    const { bus, clear, undo } = build();
    bus.set('scale.user.a', 5);
    clear.click();
    bus.set('scale.type', UB);
    undo();
    expect([bus.get('scale.user.a'), bus.get('scale.user.b')]).toEqual([5, 0]);
  });
});

// Regression: both let the old song's scale reach the new song.
describe('a song loaded over the editor (REQ-a-load-ends-the-editors-pending-work)', () => {
  /** Song B, by the two writes `Song.apply` makes, in its order. */
  const loadB = ({ bus, patterns }: ReturnType<typeof build>): void => {
    bus.resetDefaults();
    bus.restore({ 'scale.type': UA, 'scale.user.a': 9 });
    patterns.restore({ ...emptyPatternSnapshot(), scaleNames: ['Iwato', null, null, null] });
  };

  it('replaces the focused name, typed or not, so leaving the field stores nothing', () => {
    for (const draft of ['Hirajoshi', 'Hirajoshi, half typed']) {
      const ed = build();
      ed.patterns.setScaleName(0, 'Hirajoshi');
      ed.name.focus();
      ed.name.value = draft;
      loadB(ed);
      expect(ed.name.value).toBe('Iwato');
      ed.name.blur();
      expect(ed.patterns.scaleNames[0]).toBe('Iwato');
      ed.el.remove();
    }
  });

  it('takes the Undo of the old song away, and a sound does not', () => {
    const toast = () => document.querySelector('[data-testid="scale-editor-toast"]');
    const ed = build();
    ed.bus.set('scale.user.a', 5);
    ed.clear.click();
    ed.bus.restore({ 'filter.cutoff': 60 });
    expect(toast()).not.toBeNull();
    loadB(ed);
    expect(toast()).toBeNull();
    expect(ed.bus.get('scale.user.a')).toBe(9);
  });
});

describe('the name field (REQ-the-name-field-commits-once)', () => {
  it('saves on Enter and on leaving, cleaned; a blank clears it', () => {
    const { patterns, name, key } = build();
    name.focus();
    name.value = '  Hirajoshi  ';
    key('Enter');
    expect(patterns.scaleNames[0]).toBe('Hirajoshi');
    expect(name.value).toBe('Hirajoshi');
    name.focus();
    name.value = '';
    name.blur();
    expect(patterns.scaleNames[0]).toBeNull();
  });

  it('Escape leaves the name as it was', () => {
    const { patterns, name, key } = build();
    patterns.setScaleName(0, 'Hirajoshi');
    name.focus();
    name.value = 'Something else';
    key('Escape');
    expect(patterns.scaleNames[0]).toBe('Hirajoshi');
    expect(name.value).toBe('Hirajoshi');
  });

  it('a name being typed goes to its own bank when another is chosen', () => {
    const { bus, patterns, name } = build();
    name.focus();
    name.value = 'First';
    bus.set('scale.type', UB);
    expect(name.value).toBe('');
    name.blur();
    expect([...patterns.scaleNames]).toEqual(['First', null, null, null]);
  });
});
