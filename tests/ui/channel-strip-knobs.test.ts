import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSynthPanels } from '../../src/ui/panels/synth-panels';
import { ParamBus, registerDefaults } from '../../src/state/params';

/**
 * The strip's knobs are on the lane surfaces (channel-strip.md
 * REQ-the-strip-is-on-the-lane-surfaces). The synth panels are built for real; the
 * drum and sampler headers need a whole engine harness to build, so their two knobs
 * are pinned as a source rule, the way the engine's splices are.
 */
// The repo root, not import.meta.url: under jsdom that is not a file: URL.
const src = (p: string) => readFileSync(join(process.cwd(), 'src', 'ui', 'panels', p), 'utf8');

describe('the synth LEVEL leads MIX / FEEL', () => {
  it('is the panel\'s first knob, bound to mixer.level', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const el = buildSynthPanels(bus);
    const level = el.querySelector<HTMLElement>('[data-testid="knob-mixer.level"]');
    expect(level).not.toBeNull();
    const row = level!.parentElement!;
    const ids = [...row.querySelectorAll<HTMLElement>('[data-testid^="knob-"]')].map((k) => k.dataset['testid']);
    expect(ids).toEqual(['knob-mixer.level', 'knob-mixer.noise', 'knob-mixer.glide', 'knob-analog.drift']);
    expect(level!.textContent).toContain('LEVEL');
  });
});

describe('the drum and sampler headers show LEVEL beside MASTER', () => {
  for (const [file, lane] of [['drum-panel.ts', 'drum'], ['sampler-header.ts', 'sampler']] as const) {
    it(`${lane}: LEVEL, then MASTER`, () => {
      const text = src(file);
      const level = text.indexOf(`paramId: '${lane}.level', label: 'LEVEL'`);
      const master = text.indexOf(`paramId: '${lane}.master', label: 'MASTER'`);
      expect(level).toBeGreaterThan(-1);
      expect(master).toBeGreaterThan(level);
    });
  }
});
