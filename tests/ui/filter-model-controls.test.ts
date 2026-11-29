import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ParamBus, registerDefaults, FILTER_MODEL_LABELS } from '../../src/state/params';
import { buildSynthPanels } from '../../src/ui/panels/synth-panels';
import {
  FILTER_CATEGORIES, FILTER_FACES, FILTER_KNOB_IDS, categoryOf, offeredCategories,
} from '../../src/ui/filter-model-faces';
import ddStyles from '../../src/ui/styles/dropdown.module.css';
import knobStyles from '../../src/ui/styles/knob.module.css';
import { openDd } from './open-dropdown';

/**
 * The FILTER panel's model controls — filter-models.md
 * REQ-categories-are-a-ui-table, REQ-the-filter-title-is-the-category-dropdown,
 * REQ-the-model-switch-shows-the-category, REQ-each-model-has-a-knob-face.
 *
 * Most cases run against a bus whose `filter.model` is widened to every reserved
 * index, so the category logic is pinned before the models behind it ship.
 */

const RESERVED = ['growl', 'scream', 'sem', 'ms-20', 'diode', 'formant', 'comb', 'sherman'];

function bus(widen = false): ParamBus {
  const b = new ParamBus();
  registerDefaults(b);
  if (widen) {
    const def = b.def('filter.model')!;
    b.register({ ...def, max: RESERVED.length - 1, labels: RESERVED });
  }
  return b;
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function mount(b: ParamBus) {
  const el = buildSynthPanels(b);
  document.body.appendChild(el);
  const $ = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const category = () => $('dropdown-filter.category')!.querySelector(`.${ddStyles.label!}`)?.textContent;
  const shownSegments = () =>
    [...$('seg-filter.model')!.querySelectorAll<HTMLButtonElement>('button')].filter((x) => !x.hidden).map((x) => x.dataset.testid);
  const pick = (name: string) => {
    const opts = [...openDd($('dropdown-filter.category')!).querySelectorAll<HTMLButtonElement>(`.${ddStyles.option!}`)];
    opts.find((o) => o.textContent === name)!.click();
  };
  return { el, $, category, shownSegments, pick };
}

describe('the category table (REQ-categories-are-a-ui-table)', () => {
  it('puts every reserved index in exactly one category', () => {
    const all = FILTER_CATEGORIES.flatMap((c) => c.models).sort((a, b) => a - b);
    expect(all).toEqual(RESERVED.map((_, i) => i));
  });

  it('offers only categories with a registered model, listing only those', () => {
    const offered = offeredCategories(FILTER_MODEL_LABELS.length);
    expect(offered.flatMap((c) => c.models).sort((a, b) => a - b)).toEqual(FILTER_MODEL_LABELS.map((_, i) => i));
    for (const c of offered) for (const m of c.models) expect(categoryOf(m)!.name).toBe(c.name);
    expect(offeredCategories(2)).toEqual([{ name: 'LADDER', models: [0, 1] }]);
  });

  it('has a face for every registered model, naming only FILTER knobs', () => {
    for (let m = 0; m < FILTER_MODEL_LABELS.length; m++) {
      expect(FILTER_FACES[m], `model ${m}`).toBeDefined();
      for (const id of Object.keys(FILTER_FACES[m]!)) expect(FILTER_KNOB_IDS).toContain(id);
    }
  });
});

describe('the FILTER title (REQ-the-filter-title-is-the-category-dropdown)', () => {
  it('shows the category of the current model, following preset loads', () => {
    const b = bus(true);
    const { category } = mount(b);
    expect(category()).toBe('LADDER');
    b.set('filter.model', 6);
    expect(category()).toBe('SPECIAL');
    b.set('filter.model', 2);
    expect(category()).toBe('2-POLE');
  });

  it('picking a category selects its first model, then the one last used there', () => {
    const b = bus(true);
    const { pick } = mount(b);
    pick('SPECIAL');
    expect(b.get('filter.model')).toBe(5);
    b.set('filter.model', 7);
    pick('LADDER');
    expect(b.get('filter.model')).toBe(0);
    b.set('filter.model', 4);
    pick('SPECIAL');
    expect(b.get('filter.model')).toBe(7);
    pick('LADDER');
    expect(b.get('filter.model')).toBe(4);
  });

  it('picking the current category changes nothing', () => {
    const b = bus(true);
    b.set('filter.model', 1);
    const { pick } = mount(b);
    pick('LADDER');
    expect(b.get('filter.model')).toBe(1);
  });

  it('lists only the categories the registry offers', () => {
    const { $ } = mount(bus());
    const opts = [...openDd($('dropdown-filter.category')!).querySelectorAll(`.${ddStyles.option!}`)].map((o) => o.textContent);
    expect(opts).toEqual(offeredCategories(FILTER_MODEL_LABELS.length).map((c) => c.name));
  });
});

describe('the model switch (REQ-the-model-switch-shows-the-category)', () => {
  it('shows the current category\'s models, by model-index testid, in category order', () => {
    const b = bus(true);
    const { shownSegments } = mount(b);
    expect(shownSegments()).toEqual(['seg-filter.model-0', 'seg-filter.model-1', 'seg-filter.model-4']);
    b.set('filter.model', 3);
    expect(shownSegments()).toEqual(['seg-filter.model-2', 'seg-filter.model-3']);
  });

  it('shows a one-model category as that model alone, without the switch\'s well', () => {
    // Today's registry with SEM appended: 2-POLE holds one registered model.
    const b = new ParamBus();
    registerDefaults(b);
    b.register({ ...b.def('filter.model')!, max: 2, labels: RESERVED.slice(0, 3) });
    const { $, shownSegments } = mount(b);
    const root = $('seg-filter.model')!;
    const wellless = root.className;
    b.set('filter.model', 2);
    expect(shownSegments()).toEqual(['seg-filter.model-2']);
    expect(root.className).not.toBe(wellless); // the `.single` look
    b.set('filter.model', 0);
    expect(root.className).toBe(wellless);
  });

  it('a click on a segment sets that model', () => {
    const b = bus(true);
    const { $ } = mount(b);
    $('seg-filter.model-4')!.click();
    expect(b.get('filter.model')).toBe(4);
  });
});

describe('knob faces (REQ-each-model-has-a-knob-face)', () => {
  it('dims SHAPE under GROWL and wakes it under SCREAM, never hiding it', () => {
    const b = bus();
    const { $ } = mount(b);
    const shape = $('knob-filter.shape')!;
    expect(shape.classList.contains(knobStyles.disabled!)).toBe(true);
    b.set('filter.model', 1);
    expect(shape.classList.contains(knobStyles.disabled!)).toBe(false);
    expect(shape.hidden).toBe(false);
  });

  // formant-filter.md REQ-formant-cutoff-shifts. Regression: the sign came from
  // the raw value, so 89.6 read '0 st' and 90.4 read '+0 st'.
  it("signs FORMANT's SHIFT after rounding", () => {
    const shift = FILTER_FACES[5]!['filter.cutoff']!.format!;
    for (const v of [89.5, 89.6, 89.99, 90, 90.01, 90.4]) expect(shift(v)).toBe('0 st');
    expect(shift(90.6)).toBe('+1 st');
    expect(shift(89.4)).toBe('-1 st');
    expect(shift(102)).toBe('+12 st');
    expect(shift(78)).toBe('-12 st');
  });

  it('relabels and reformats a knob per model, and restores it after', () => {
    // A face only this test defines: the mechanism, not a shipped model's face.
    const faces = FILTER_FACES as Record<number, Record<string, unknown>>;
    faces[5] = { 'filter.shape': { label: 'VOWEL', format: (v: number) => (v < 0.5 ? 'A' : 'U') } };
    try {
      const b = bus(true);
      const { $ } = mount(b);
      const shape = $('knob-filter.shape')!;
      b.set('filter.model', 5);
      b.set('filter.shape', 0.9);
      expect(shape.textContent).toContain('VOWEL');
      expect(shape.textContent).toContain('U');
      expect(shape.querySelector('[role="slider"]')!.getAttribute('aria-label')).toBe('VOWEL');
      b.set('filter.model', 1);
      expect(shape.textContent).toContain('SHAPE');
      expect(shape.textContent).toContain('HP24');
    } finally {
      delete faces[5];
    }
  });
});
