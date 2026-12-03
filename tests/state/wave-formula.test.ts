import { describe, it, expect } from 'vitest';
import { parseFormula, FORMULA_FUNCTIONS, FORMULA_PRESETS } from '../../src/state/wave-formula';
import { MAX_FORMULA_CHARS } from '../../src/state/limits';
import { barsOf, formulaPoints } from '../../src/state/wave-edit';

/** specs/features/wave-editor.md REQ-a-formula-fills-the-points. */

const at = (text: string, x: number): number => {
  const f = parseFormula(text);
  expect(f.error, text).toBeUndefined();
  return f.fn!(x);
};

describe('parseFormula', () => {
  it.each([
    ['sin(x) + sin(3x)/3', Math.sin(0.7) + Math.sin(2.1) / 3],
    ['1 + 2*3 - 4/2', 5],
    ['2^3^2', 512],
    ['2^-x', 2 ** -0.7],
    ['-x^2', -(0.7 ** 2)],
    ['(x+1)(x-1)', 1.7 * -0.3],
    ['2x^2', 2 * 0.7 ** 2],
    ['2 pi x', 2 * Math.PI * 0.7],
    ['max(0, sin(x))', Math.sin(0.7)],
    ['7 % 4', 3],
    ['.5 * COS( X )', 0.5 * Math.cos(0.7)],
    ['8 - 2 - 1', 5],
    ['8 / 2 / 2', 2],
  ])('%s', (text, want) => {
    expect(at(text, 0.7)).toBeCloseTo(want, 12);
  });

  it('has waves with the period and phase of sin', () => {
    expect(at('saw(x)', Math.PI / 2)).toBeCloseTo(-0.5);
    expect(at('square(x)', 4)).toBe(-1);
    expect(at('tri(x)', Math.PI / 2)).toBeCloseTo(1);
    expect(at('tri(x)', 0)).toBeCloseTo(0);
  });

  it.each([
    ['sin(x', 'missing'],
    ['sin x', '"("'],
    ['1 +', 'too early'],
    ['x)', '")"'],
    ['foo(x)', '"foo" is not known'],
    ['constructor', 'not known'],
    ['x; alert(1)', '";"'],
    ['max(x)', '","'],
    ['x'.repeat(MAX_FORMULA_CHARS + 1), 'Too long'],
    ['', 'too early'],
  ])('refuses %j and says why', (text, why) => {
    const f = parseFormula(text);
    expect(f.fn).toBeUndefined();
    expect(f.error).toContain(why);
  });

  it('survives the deepest nesting the cap allows', () => {
    expect(at('('.repeat(99) + 'x' + ')'.repeat(99), 2)).toBe(2);
    expect(at('-'.repeat(198) + 'x', 2)).toBe(2);
  });

  it.each(FORMULA_PRESETS)('$name gives a wave (REQ-ready-made-functions)', ({ formula }) => {
    const points = formulaPoints(parseFormula(formula).fn!)!;
    expect(Math.max(...points)).toBeGreaterThan(0.5);
    expect(Math.min(...points)).toBeLessThan(-0.5);
    // The tip's promise: the last + turned into a - keeps every harmonic's level.
    const flipped = formula.replace(/\+(?=[^+]*$)/, '-');
    expect(flipped).not.toBe(formula);
    const other = barsOf(formulaPoints(parseFormula(flipped).fn!)!).amps;
    barsOf(points).amps.forEach((a, i) => expect(other[i]).toBeCloseTo(a, 2));
  });

  it('names its functions', () => {
    expect(FORMULA_FUNCTIONS).toContain('sin');
  });
});
