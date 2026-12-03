import type { ParamFamily } from './components/family-picker';

/**
 * The oscillator waves as the player sees them (custom-waves.md
 * REQ-the-osc-title-is-the-family-dropdown). UI-only, like `FILTER_CATEGORIES`: the
 * stored wave alone decides the sound. Indices are `OSC_WAVE_LABELS`'.
 */
export const OSC_WAVE_FAMILIES: readonly ParamFamily[] = [
  { name: 'BASIC', members: [0, 1, 2, 3] },
  { name: 'NATURAL', members: [5, 6, 7, 8] },
  { name: 'DIGITAL', members: [9, 10, 11, 12] },
  { name: 'DRAW', members: [4] },
];
