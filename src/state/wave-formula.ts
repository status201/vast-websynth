import { MAX_FORMULA_CHARS } from './limits';

/**
 * The wave editor's formula field (wave-editor.md REQ-a-formula-fills-the-points): a
 * recursive-descent parser over ordinary notation. Our own because the CSP allows no
 * `eval`. Its input cap bounds the recursion too.
 */
export type Formula = { fn: (x: number) => number; error?: undefined } | { fn?: undefined; error: string };
type Node = (x: number) => number;

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

/** Name → arity and implementation. `saw`, `square` and `tri` are 2π-periodic, like `sin`. */
const cycle = (x: number): number => x / (2 * Math.PI) - Math.floor(x / (2 * Math.PI));
const FUNCTIONS = new Map<string, [number, (a: number, b: number) => number]>([
  ['sin', [1, Math.sin]], ['cos', [1, Math.cos]], ['tan', [1, Math.tan]],
  ['abs', [1, Math.abs]], ['sqrt', [1, Math.sqrt]], ['exp', [1, Math.exp]], ['log', [1, Math.log]],
  ['sign', [1, Math.sign]], ['floor', [1, Math.floor]], ['round', [1, Math.round]], ['tanh', [1, Math.tanh]],
  ['saw', [1, (x) => 2 * cycle(x) - 1]],
  ['square', [1, (x) => (cycle(x) < 0.5 ? 1 : -1)]],
  ['tri', [1, (x) => 1 - 4 * Math.abs(cycle(x + Math.PI / 2) - 0.5)]],
  ['min', [2, Math.min]], ['max', [2, Math.max]], ['pow', [2, Math.pow]],
]);

export const FORMULA_FUNCTIONS: readonly string[] = [...FUNCTIONS.keys()];

/** Ready-made functions (wave-editor.md REQ-ready-made-functions). */
export const FORMULA_PRESETS: ReadonlyArray<{ name: string; formula: string; why: string }> = [
  {
    name: 'Organic Swell',
    formula: 'sin(x + 1.4*sin(x))',
    why: 'Uses phase modulation to lift the 2nd harmonic above the fundamental, with a smooth roll-off up to the 5th. '
      + 'Ideal for warm brass, lush pads, and vocal-like filter sweeps.',
  },
  {
    name: 'Fibonacci Ripple',
    formula: 'sin(x) + sin(2x)/2 + sin(3x)/3 + sin(5x)/5 + sin(8x)/8',
    why: 'Highlights only Fibonacci harmonics (1, 2, 3, 5, and 8), giving you a bright, woody, chime-like spectrum '
      + 'with wide open gaps that sound glassy under resonance.',
  },
  {
    name: 'Scalloped Choir',
    formula: 'sin(x) + 0.6*sin(3x) + 0.4*sin(5x) + 0.3*sin(7x) + 0.2*sin(9x)',
    why: 'Packs strong odd harmonics up to the 9th, giving you a hollow, clarinet-or-choir texture with plenty of '
      + 'upper buzz for aggressive filter carving.',
  },
  {
    name: 'Sculpted Pulse',
    formula: 'sin(x + 0.9*sin(2x)) + 0.3*sin(2x)',
    why: 'Blends equal 2nd and 3rd harmonics under a strong fundamental, with a touch of the 5th, giving you weight '
      + 'with a little bite.',
  },
];

class Refused extends Error {}

export function parseFormula(text: string): Formula {
  if (text.length > MAX_FORMULA_CHARS) return { error: `Too long: ${MAX_FORMULA_CHARS} characters at most` };
  const tokens = text.toLowerCase().match(/\d+\.?\d*|\.\d+|[a-z]+|\S/g) ?? [];
  let at = 0;

  const peek = (): string | undefined => tokens[at];
  const take = (t: string): boolean => {
    if (tokens[at] !== t) return false;
    at++;
    return true;
  };
  const expect = (t: string): void => {
    if (!take(t)) throw new Refused(peek() === undefined ? `A "${t}" is missing` : `Expected "${t}" before "${peek()}"`);
  };

  const sum = (): Node => {
    let a = product();
    for (;;) {
      const l = a;
      if (take('+')) { const r = product(); a = (x) => l(x) + r(x); }
      else if (take('-')) { const r = product(); a = (x) => l(x) - r(x); }
      else return a;
    }
  };
  const product = (): Node => {
    let a = unary();
    for (;;) {
      const l = a;
      if (take('*')) { const r = unary(); a = (x) => l(x) * r(x); }
      else if (take('/')) { const r = unary(); a = (x) => l(x) / r(x); }
      else if (take('%')) { const r = unary(); a = (x) => l(x) % r(x); }
      // `3x`, `2sin(x)`, `(x+1)(x-1)`.
      else if (/^[\w.(]/.test(peek() ?? '')) { const r = power(); a = (x) => l(x) * r(x); }
      else return a;
    }
  };
  const unary = (): Node => {
    if (take('-')) { const a = unary(); return (x) => -a(x); }
    if (take('+')) return unary();
    return power();
  };
  const power = (): Node => {
    const a = atom();
    if (!take('^')) return a;
    const b = unary();
    return (x) => a(x) ** b(x);
  };
  const atom = (): Node => {
    const t = tokens[at++];
    if (t === undefined) throw new Refused('The formula stops too early');
    if (t === '(') { const a = sum(); expect(')'); return a; }
    if (/^[\d.]/.test(t)) {
      const n = Number(t);
      if (!Number.isFinite(n)) throw new Refused(`"${t}" is not a number`);
      return () => n;
    }
    if (t === 'x') return (x) => x;
    if (Object.hasOwn(CONSTANTS, t)) { const n = CONSTANTS[t]!; return () => n; }
    const f = FUNCTIONS.get(t);
    if (!f) throw new Refused(/^[a-z]/.test(t) ? `"${t}" is not known` : `"${t}" does not belong here`);
    const [arity, call] = f;
    expect('(');
    const a = sum();
    let b: Node = () => 0;
    if (arity === 2) { expect(','); b = sum(); }
    expect(')');
    return (x) => call(a(x), b(x));
  };

  try {
    const fn = sum();
    if (at < tokens.length) throw new Refused(`"${peek()}" does not belong here`);
    return { fn };
  } catch (e) {
    if (e instanceof Refused) return { error: e.message };
    throw e;
  }
}
