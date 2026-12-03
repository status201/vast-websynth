import { describe, it, expect } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { FILTER_CATEGORIES, FILTER_FACES } from '../../src/ui/filter-model-faces';
import { OSC_WAVE_FAMILIES } from '../../src/ui/osc-wave-families';
import { CHORUS_MODES } from '../../src/state/chorus';
import { DRUM_KITS } from '../../src/audio/drums/drum-kits';
import { EQ_PRESETS } from '../../src/state/eq-presets';

/**
 * control-labels.md REQ-a-label-describes-never-brands: no name the panels show
 * is a maker's or a product's. The list below is the guard's own (it ships
 * nothing); extend it when a new family of hardware comes up.
 */

/** Makers and products, case-folded. A label matches one it equals or holds as a whole word. */
const BRANDS = [
  // makers
  'moog', 'oberheim', 'korg', 'roland', 'yamaha', 'sequential', 'arp instruments', 'buchla', 'ems',
  'sherman', 'elektron', 'akai', 'emu', 'e-mu', 'fender', 'hammond', 'leslie', 'wurlitzer', 'boss',
  'electro-harmonix', 'ehx', 'eventide', 'lexicon', 'urei', 'universal audio', 'ssl', 'neve', 'api',
  'teletronix', 'fairchild', 'binson', 'echoplex', 'maestro', 'mxr', 'ibanez', 'dunlop', 'vox ac30',
  // products and model numbers
  'minimoog', 'sem', 'ob-x', 'ob-xa', 'ms-20', 'ms20', 'mono/poly', 'polysix', 'juno', 'jupiter',
  'sh-101', 'tb-303', '303', 'tr-808', '808', 'tr-909', '909', 'tr-606', '606', 'prophet', 'dx7',
  'cs-80', 'odyssey', 'filterbank', 'space echo', 're-201', 'memory man', 'big muff', 'tube screamer',
  // not 'b3': the scale extra "blue b3" is a flat third, not an organ
  'rat', 'small stone', 'electric mistress', 'la-2a', '1176', 'solina', 'mellotron', 'linndrum',
  'mpc', 'sp-1200',
];

/** Labels that predate the rule (REQ-known-exceptions-are-listed). Renaming one removes it here. */
const EXCEPTIONS = ['space echo', '808', '909'];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const brandIn = (label: string): string | undefined => {
  const l = label.toLowerCase().trim();
  return BRANDS.find((b) => l === b || new RegExp(`(^|[^a-z0-9])${escape(b)}([^a-z0-9]|$)`).test(l));
};

/** Every label in the tables the guard reads (control-labels.md "Technical design"), with its source. */
function allLabels(): { label: string; from: string }[] {
  const bus = new ParamBus();
  registerDefaults(bus);
  const out: { label: string; from: string }[] = [];
  for (const id of bus.ids()) {
    for (const l of bus.def(id)?.labels ?? []) out.push({ label: String(l), from: id });
  }
  for (const c of FILTER_CATEGORIES) out.push({ label: c.name, from: 'FILTER_CATEGORIES' });
  for (const faces of Object.values(FILTER_FACES)) {
    for (const f of Object.values(faces)) if (f?.label) out.push({ label: f.label, from: 'FILTER_FACES' });
  }
  for (const f of OSC_WAVE_FAMILIES) out.push({ label: f.name, from: 'OSC_WAVE_FAMILIES' });
  for (const m of CHORUS_MODES) out.push({ label: m.label, from: 'CHORUS_MODES' });
  for (const k of Object.keys(DRUM_KITS)) out.push({ label: k, from: 'DRUM_KITS' });
  for (const k of Object.keys(EQ_PRESETS)) out.push({ label: k, from: 'EQ_PRESETS' });
  return out;
}

describe('control labels (control-labels.md)', () => {
  it('name no brand or product, apart from the listed exceptions', () => {
    const offenders = allLabels()
      .filter(({ label }) => !EXCEPTIONS.includes(label.toLowerCase().trim()))
      .map(({ label, from }) => ({ label, from, brand: brandIn(label) }))
      .filter((o) => o.brand);
    expect(offenders).toEqual([]);
  });

  it('would catch a brand, whole-word and case-folded', () => {
    expect(brandIn('SHERMAN')).toBe('sherman');
    expect(brandIn('ms-20')).toBe('ms-20');
    expect(brandIn('Oberheim SEM')).toBe('oberheim');
    expect(brandIn('semitone')).toBeUndefined();
    expect(brandIn('GROWL')).toBeUndefined();
  });

  it('allows exactly the listed exceptions, each still in use (REQ-known-exceptions-are-listed)', () => {
    const labels = allLabels().map(({ label }) => label.toLowerCase().trim());
    for (const e of EXCEPTIONS) {
      expect(labels, `${e} is no longer a label: drop it from EXCEPTIONS and the spec`).toContain(e);
      expect(brandIn(e), `${e} is not a brand: it needs no exception`).toBeDefined();
    }
  });
});
