import { describe, it, expect, vi, afterEach } from 'vitest';
import { StepSettingsEditor, stepTitle, samplerCellLabel, samplerStepTitle } from '../../src/ui/components/step-settings';
import {
  TRIGGER_CELL_DEFAULTS, SAMPLER_STEP_DEFAULTS, makeSeqTrack,
  type SeqStep, type SamplerStep, type StepSettings,
} from '../../src/state/patterns';
import { bendDirection } from '../../src/ui/components/step-button';

/**
 * The shared per-step edit row. Covers the drag-listener lifecycle
 * (runtime-performance.md REQ-global-listeners-live-only-for-a-gesture) — three of these are mounted at once (seq /
 * drum / sampler), each with three sliders, so a constructor-scoped `window`
 * pointermove handler here runs nine times on every mouse move anywhere on the
 * page (the exact trap Knob documents).
 */

const isPointer = (t: unknown): boolean =>
  t === 'pointermove' || t === 'pointerup' || t === 'pointercancel';

/** An editor over one mutable step, plus the patches it wrote. */
function build() {
  const step: StepSettings = { ...TRIGGER_CELL_DEFAULTS };
  const patches: Array<Partial<StepSettings>> = [];
  const editor = new StepSettingsEditor({
    testidPrefix: 'drum',
    get: () => step,
    set: (p) => { patches.push(p); Object.assign(step, p); },
  });
  document.body.appendChild(editor.el);
  return { editor, step, patches };
}

const trackOf = (editor: StepSettingsEditor, testid: string): HTMLElement =>
  editor.el.querySelector<HTMLElement>(`[data-testid="${testid}"] div:nth-child(2)`)!;

// jsdom lays nothing out, so every getBoundingClientRect is 0×0 — stub the one
// the slider measures at pointerdown so the drag maths has a real box.
function stubBox(el: HTMLElement, left = 0, width = 100): void {
  el.getBoundingClientRect = () =>
    ({ left, width, right: left + width, top: 0, bottom: 10, height: 10, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('StepSettingsEditor slider drag lifecycle', () => {
  it('adds no window pointer listeners on construction (REQ-gate-releases-or-cuts)', () => {
    const add = vi.spyOn(window, 'addEventListener');
    build();
    expect(add.mock.calls.filter(([t]) => isPointer(t)).length).toBe(0);
  });

  it('attaches on pointerdown and removes every one on pointerup', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { editor } = build();
    const track = trackOf(editor, 'drum-vel');
    stubBox(track);

    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 50, bubbles: true }));
    const added = add.mock.calls.filter(([t]) => isPointer(t)).length;
    expect(added).toBeGreaterThan(0);

    window.dispatchEvent(new MouseEvent('pointerup'));
    expect(remove.mock.calls.filter(([t]) => isPointer(t)).length).toBe(added);
  });

  it('a cancelled stroke releases the listeners too (edge)', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { editor } = build();
    const track = trackOf(editor, 'drum-gate');
    stubBox(track);

    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 10, bubbles: true }));
    window.dispatchEvent(new MouseEvent('pointercancel'));
    expect(remove.mock.calls.filter(([t]) => isPointer(t)).length)
      .toBe(add.mock.calls.filter(([t]) => isPointer(t)).length);
  });

  it('moves after the stroke ends write nothing', () => {
    const { editor, patches } = build();
    const track = trackOf(editor, 'drum-vel');
    stubBox(track);

    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 25, bubbles: true }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 75 }));
    const during = patches.length;
    expect(during).toBeGreaterThan(1); // the press itself plus the move

    window.dispatchEvent(new MouseEvent('pointerup'));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10 }));
    expect(patches.length).toBe(during);
  });

  it('drags map the pointer across the track box and clamp at the ends', () => {
    const { editor, step } = build();
    const track = trackOf(editor, 'drum-vel');
    stubBox(track, 20, 200); // 20..220

    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 120, bubbles: true }));
    expect(step.velocity).toBeCloseTo(0.5, 5);

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 9999 }));
    expect(step.velocity).toBe(1);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: -9999 }));
    expect(step.velocity).toBe(0);
    window.dispatchEvent(new MouseEvent('pointerup'));
  });

  it('paints the fill with a transform, never a width (REQ-gate-releases-or-cuts / layout)', () => {
    const { editor, step } = build();
    step.velocity = 0.25;
    editor.refresh();
    const fill = editor.el
      .querySelector<HTMLElement>('[data-testid="drum-vel"] div:nth-child(2)')!
      .firstElementChild as HTMLElement;
    expect(fill.style.transform).toBe('scaleX(0.25)');
    expect(fill.style.width).toBe('');
  });
});

describe('StepSettingsEditor controls', () => {
  it('ratchet buttons and tie write through and reflect the step', () => {
    const { editor, step, patches } = build();
    editor.el.querySelector<HTMLButtonElement>('[data-testid="drum-ratchet-3"]')!.click();
    expect(patches.at(-1)).toEqual({ ratchet: 3 });

    editor.el.querySelector<HTMLButtonElement>('[data-testid="drum-tie"]')!.click();
    expect(step.tie).toBe(true);
    editor.refresh();
    expect(editor.el.querySelector('[data-testid="drum-tie"]')!.classList.contains('on')).toBe(true);
    expect(editor.el.querySelector('[data-testid="drum-ratchet-3"]')!.classList.contains('on')).toBe(true);
  });
});

// step-settings.md REQ-a-step-carries-a-micro-offset + its gesture inventory. Micro is the one bipolar,
// stepped control in the row, and the one that takes keys.
describe('the Micro slider (v3)', () => {
  const microTrack = (editor: StepSettingsEditor): HTMLElement => {
    const t = editor.el.querySelector<HTMLElement>('[data-testid="drum-micro-track"]')!;
    stubBox(t, 0, 240); // 240px over the 25-notch range
    return t;
  };
  const readout = (editor: StepSettingsEditor): string =>
    editor.el.querySelector('[data-testid="drum-micro-value"]')!.textContent!;
  const stepper = (editor: StepSettingsEditor, dir: 'dec' | 'inc'): HTMLButtonElement =>
    editor.el.querySelector<HTMLButtonElement>(`[data-testid="drum-micro-${dir}"]`)!;

  it('starts centred at 0 and reads as 0, not a percentage', () => {
    const { editor } = build();
    expect(readout(editor)).toBe('0');
  });

  it('snaps a drag to whole notches and reads them as a fraction of a step', () => {
    const { editor, step } = build();
    const track = microTrack(editor);
    // The far right of the track is +MICRO_MAX.
    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 240, bubbles: true }));
    expect(step.micro).toBe(12);
    expect(readout(editor)).toBe('+12/24');
    window.dispatchEvent(new MouseEvent('pointerup'));

    // The far left is -MICRO_MAX.
    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, bubbles: true }));
    expect(step.micro).toBe(-12);
    expect(readout(editor)).toBe('-12/24');
    window.dispatchEvent(new MouseEvent('pointerup'));

    // Anywhere between lands on an integer, never a fraction.
    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 137, bubbles: true }));
    expect(Number.isInteger(step.micro)).toBe(true);
    window.dispatchEvent(new MouseEvent('pointerup'));
  });

  it('writes nothing when a drag stays inside one notch (no undo spam)', () => {
    const { editor, patches } = build();
    const track = microTrack(editor);
    track.dispatchEvent(new MouseEvent('pointerdown', { clientX: 240, bubbles: true }));
    const after = patches.length;
    // Several moves that all resolve to the same notch.
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 239 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 238 }));
    window.dispatchEvent(new MouseEvent('pointerup'));
    expect(patches.length).toBe(after);
  });

  it('moves one notch per arrow key and clamps at the ends', () => {
    const { editor, step } = build();
    const track = microTrack(editor);
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(step.micro).toBe(1);
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(step.micro).toBe(-1);
    for (let i = 0; i < 40; i++) {
      track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    }
    expect(step.micro).toBe(-12);
  });

  it('stops the arrow key reaching the global shortcut handler (ADR-014 law 2)', () => {
    const { editor } = build();
    const track = microTrack(editor);
    // shortcuts.ts binds keydown on `window` in the BUBBLE phase; an unstopped
    // bare arrow would also shift the playable keyboard's octave.
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onWindow).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindow);
  });

  it('lets an unclaimed key through untouched', () => {
    const { editor } = build();
    const track = microTrack(editor);
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    // 'z' is a playable note key — the slider must not swallow it.
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    expect(onWindow).toHaveBeenCalled();
    window.removeEventListener('keydown', onWindow);
  });

  it('returns to 0 on a double-click', () => {
    const { editor, step } = build();
    const track = microTrack(editor);
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(step.micro).toBe(1);
    track.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(step.micro).toBe(0);
    expect(readout(editor)).toBe('0');
  });

  it('is focusable, so the arrow keys have somewhere to land', () => {
    const { editor } = build();
    expect(microTrack(editor).tabIndex).toBe(0);
    // The continuous sliders are not — they have no key gesture.
    expect(trackOf(editor, 'drum-vel').tabIndex).toBe(-1);
  });

  it('moves one notch per −/+ press and clamps at the ends', () => {
    const { editor, step } = build();
    stepper(editor, 'inc').click();
    expect(step.micro).toBe(1);
    stepper(editor, 'inc').click();
    expect(step.micro).toBe(2);
    stepper(editor, 'dec').click();
    expect(step.micro).toBe(1);
    for (let i = 0; i < 40; i++) stepper(editor, 'dec').click();
    expect(step.micro).toBe(-12);
    for (let i = 0; i < 40; i++) stepper(editor, 'inc').click();
    expect(step.micro).toBe(12);
  });

  it('brackets the track with the steppers, readout last', () => {
    const { editor } = build();
    const kids = [...editor.el.querySelector('[data-testid="drum-micro"]')!.children];
    const ids = kids.map((k) => (k as HTMLElement).dataset.testid ?? 'label');
    expect(ids).toEqual(['label', 'drum-micro-dec', 'drum-micro-track',
      'drum-micro-inc', 'drum-micro-value']);
  });

  it('keeps the buttons in step with the readout', () => {
    const { editor } = build();
    stepper(editor, 'dec').click();
    expect(readout(editor)).toBe('-1/24');
    stepper(editor, 'inc').click();
    expect(readout(editor)).toBe('0');
  });
});

describe('stepTitle', () => {
  it('lists the percentages, and only mentions ratchet/tie/micro when set', () => {
    expect(stepTitle({ velocity: 0.8, gate: 0.5, prob: 1, ratchet: 1, tie: false, micro: 0 }))
      .toBe('vel 80% · gate 50% · prob 100%');
    expect(stepTitle({ velocity: 1, gate: 1, prob: 0.5, ratchet: 3, tie: true, micro: 0 }))
      .toBe('vel 100% · gate 100% · prob 50% · ×3 · tie');
    expect(stepTitle({ velocity: 1, gate: 1, prob: 1, ratchet: 1, tie: false, micro: -4 }))
      .toBe('vel 100% · gate 100% · prob 100% · micro -4/24');
  });
});

// step-settings.md v5 — the Bend gesture inventory (seq only).
describe('the Bend controls', () => {
  function buildSeq() {
    const step: SeqStep = { ...makeSeqTrack()[0]!, on: true };
    const editor = new StepSettingsEditor({
      testidPrefix: 'seq',
      get: () => step,
      set: (p) => Object.assign(step, p),
      bend: { get: () => step, set: (p) => Object.assign(step, p) },
    });
    document.body.appendChild(editor.el);
    const q = (id: string) => editor.el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    return { editor, step, q };
  }

  it('+ twice and Fall set bend 2, shape fall', () => {
    const { step, q } = buildSeq();
    q('seq-bend-inc').click();
    q('seq-bend-inc').click();
    q('seq-bend-fall').click();
    expect(step.bend).toBe(2);
    expect(step.bendShape).toBe('fall');
  });

  it('arrow keys step by a semitone without reaching window; double-click resets', () => {
    const { step, editor, q } = buildSeq();
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    q('seq-bend-track').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(step.bend).toBe(-1);
    expect(onWindow).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindow);
    q('seq-bend-track').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(step.bend).toBe(0);
    editor.refresh();
    expect(q('seq-bend-value').textContent).toBe('0');
  });

  it('dims the shape pair while the bend is 0, and lights the active shape', () => {
    const { step, editor, q } = buildSeq();
    editor.refresh();
    const shape = q('seq-bend-shape');
    const dimmedAtZero = shape.className;
    step.bend = 3;
    editor.refresh();
    expect(shape.className).not.toBe(dimmedAtZero);
    expect(q('seq-bend-scoop').classList.contains('on')).toBe(true);
    expect(q('seq-bend-fall').classList.contains('on')).toBe(false);
  });

  it('the drum row has no Bend controls', () => {
    const { editor } = build();
    expect(editor.el.querySelector('[data-testid="drum-bend"]')).toBeNull();
  });

  it('the cell stroke follows the way the pitch moves', () => {
    expect(bendDirection({ bend: 0, bendShape: 'fall' })).toBe(0);
    expect(bendDirection({})).toBe(0);
    expect(bendDirection({ bend: -2, bendShape: 'scoop' })).toBe(1);  // rises onto the note
    expect(bendDirection({ bend: 2, bendShape: 'scoop' })).toBe(-1);  // comes down onto it
    expect(bendDirection({ bend: -12, bendShape: 'fall' })).toBe(-1); // a dive
    expect(bendDirection({ bend: 12, bendShape: 'fall' })).toBe(1);
  });
});

/** A pointer event from one finger — jsdom has no PointerEvent constructor. */
function finger(type: string, pointerId: number, init: MouseEventInit): MouseEvent {
  const e = new MouseEvent(type, { bubbles: true, ...init });
  Object.defineProperty(e, 'pointerId', { value: pointerId });
  return e;
}

// runtime-performance REQ-a-drag-follows-only-its-own-pointer (regression).
describe('StepSettingsEditor slider vs a second finger', () => {
  it('follows only the finger that started the stroke', () => {
    const { editor, step } = build();
    const track = trackOf(editor, 'drum-vel');
    stubBox(track);

    track.dispatchEvent(finger('pointerdown', 1, { clientX: 50 }));
    const held = step.velocity;
    window.dispatchEvent(finger('pointermove', 2, { clientX: 0 }));
    expect(step.velocity).toBe(held);
    window.dispatchEvent(finger('pointerup', 2, {}));
    window.dispatchEvent(finger('pointermove', 1, { clientX: 100 }));
    expect(step.velocity).toBeGreaterThan(held); // the stroke is still finger 1's
    window.dispatchEvent(finger('pointerup', 1, {}));
  });
});

// sampler-step-locks.md REQ-the-edit-row-carries-pitch-and-slice / REQ-a-locked-cell-says-what-it-plays.
describe('the sampler lock controls', () => {
  function buildSampler(count = 8) {
    const step: SamplerStep = { ...SAMPLER_STEP_DEFAULTS, on: true };
    let slices = count;
    const editor = new StepSettingsEditor({
      testidPrefix: 'sampler',
      get: () => step,
      set: (p) => Object.assign(step, p),
      sampler: { get: () => step, set: (p) => Object.assign(step, p), sliceCount: () => slices },
    });
    document.body.appendChild(editor.el);
    const q = (id: string) => editor.el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    return { editor, step, q, setSlices: (n: number) => { slices = n; } };
  }

  it('+ twice on Pitch and three times on Slice set pitch 2, slice 3', () => {
    const { step, editor, q } = buildSampler(8);
    q('sampler-pitch-inc').click();
    q('sampler-pitch-inc').click();
    for (let i = 0; i < 3; i++) q('sampler-slice-inc').click();
    editor.refresh();
    expect(step.pitch).toBe(2);
    expect(step.slice).toBe(3);
    expect(q('sampler-pitch-value').textContent).toBe('+2 st');
    expect(q('sampler-slice-value').textContent).toBe('3/8');
  });

  it('reads the part that plays when the lock wraps, and off at 0', () => {
    const { step, editor, q } = buildSampler(4);
    step.slice = 6;
    editor.refresh();
    expect(q('sampler-slice-value').textContent).toBe('2/4');
    step.slice = 0;
    editor.refresh();
    expect(q('sampler-slice-value').textContent).toBe('off');
  });

  it('double-click returns Pitch to 0 and arrows stay inside the control', () => {
    const { step, q } = buildSampler();
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    q('sampler-pitch-track').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(step.pitch).toBe(-1);
    expect(onWindow).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindow);
    q('sampler-pitch-track').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(step.pitch).toBe(0);
  });

  it('dims an inert slice without hiding it', () => {
    const { step, editor, q, setSlices } = buildSampler(1);
    step.slice = 3;
    editor.refresh();
    const inert = q('sampler-slice').className;
    setSlices(8);
    editor.refresh();
    expect(q('sampler-slice').className).not.toBe(inert);
    expect(q('sampler-slice-value').textContent).toBe('3/8');
    setSlices(1);
    editor.refresh();
    expect(q('sampler-slice').className).toBe(inert);
    expect(q('sampler-slice-value').textContent).toBe('3'); // the lock is still shown
  });

  it('the drum and seq rows have no lock controls', () => {
    const { editor } = build();
    expect(editor.el.querySelector('[data-testid="drum-pitch"]')).toBeNull();
    expect(editor.el.querySelector('[data-testid="drum-slice"]')).toBeNull();
    const seq = new StepSettingsEditor({ testidPrefix: 'seq', get: () => undefined, set: () => {} });
    expect(seq.el.querySelector('[data-testid="seq-pitch"]')).toBeNull();
  });

  it('labels a cell with what it plays', () => {
    const cell = { pitch: 5, slice: 11 };
    expect(samplerCellLabel(cell, 8)).toBe('3 +5');
    expect(samplerCellLabel(cell, 1)).toBe('+5');     // SLICES off: the slice is not heard
    expect(samplerCellLabel({ pitch: -7, slice: 0 }, 8)).toBe('-7');
    expect(samplerCellLabel({ pitch: 0, slice: 2 }, 4)).toBe('2');
    expect(samplerCellLabel({ pitch: 0, slice: 0 }, 16)).toBe('');
  });

  it('names the locks in the tooltip as they are heard', () => {
    const cell: SamplerStep = { ...SAMPLER_STEP_DEFAULTS, pitch: 5, slice: 11 };
    expect(samplerStepTitle(cell, 8)).toMatch(/pitch \+5 st · slice 3\/8$/); // the part, like the label
    expect(samplerStepTitle(cell, 1)).toMatch(/pitch \+5 st$/);              // SLICES off: no slice
    expect(samplerStepTitle({ ...SAMPLER_STEP_DEFAULTS }, 8)).not.toMatch(/pitch|slice/);
  });

  it('never names a stray lock on a drum cell (edge)', () => {
    expect(stepTitle({ ...SAMPLER_STEP_DEFAULTS, pitch: 4, slice: 2 } as SamplerStep)).not.toMatch(/pitch|slice/);
  });
});
