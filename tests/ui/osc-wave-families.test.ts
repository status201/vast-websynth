import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { OSC_WAVE_LABELS, DRAW_WAVE } from '../../src/state/osc-waves';
import { builtInShape, shapeIconPath } from '../../src/state/wave-shapes';
import { buildSynthPanels } from '../../src/ui/panels/synth-panels';
import { OSC_WAVE_FAMILIES } from '../../src/ui/osc-wave-families';
import { OSC_WAVE_ICONS } from '../../src/ui/components/wave-icons';
import ddStyles from '../../src/ui/styles/dropdown.module.css';
import { openDd } from './open-dropdown';

/** custom-waves.md REQ-the-osc-title-is-the-family-dropdown. */

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function mount() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const el = buildSynthPanels(bus);
  document.body.appendChild(el);
  const $ = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  return {
    bus,
    family: (osc: string) => $(`dropdown-${osc}.family`).querySelector(`.${ddStyles.label!}`)?.textContent,
    shown: (osc: string) => [...$(`seg-${osc}.wave`).querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.title || b.textContent),
    pick: (osc: string, name: string) => {
      const opts = [...openDd($(`dropdown-${osc}.family`)).querySelectorAll<HTMLButtonElement>(`.${ddStyles.option!}`)];
      opts.find((o) => o.textContent === name)!.click();
    },
  };
}

describe('the wave families', () => {
  it('put every wave in exactly one family', () => {
    const all = OSC_WAVE_FAMILIES.flatMap((f) => f.members).sort((a, b) => a - b);
    expect(all).toEqual(OSC_WAVE_LABELS.map((_, i) => i));
  });

  it('show as the panel title, with their shapes in the switch', () => {
    const { bus, family, shown, pick } = mount();
    expect(family('osc1')).toBe('BASIC');
    expect(shown('osc1')).toEqual(['sine', 'triangle', 'saw', 'square']);
    pick('osc1', 'NATURAL');
    expect(bus.get('osc1.wave')).toBe(5);
    expect(shown('osc1')).toEqual(['vowel', 'bell', 'half', 'hollow']);
    expect(family('osc2')).toBe('BASIC');
    pick('osc1', 'BASIC'); // back to the one last used
    expect(bus.get('osc1.wave')).toBe(2);
  });

  it('follow a preset load', () => {
    const { bus, family } = mount();
    bus.restore({ 'osc2.wave': 9 });
    expect(family('osc2')).toBe('DIGITAL');
  });

  it('have a glyph drawn from each recipe', () => {
    expect(OSC_WAVE_ICONS).toHaveLength(OSC_WAVE_LABELS.length);
    for (let w = DRAW_WAVE + 1; w < OSC_WAVE_LABELS.length; w++) {
      expect(OSC_WAVE_ICONS[w], OSC_WAVE_LABELS[w]).toContain(`d="${shapeIconPath(builtInShape(w)!)}"`);
    }
  });
});
