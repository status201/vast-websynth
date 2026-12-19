// The header is screwed to the faceplate like the synth panels, and still sticks
// (specs/features/responsive-header.md REQ-the-header-is-screwed-at-its-top-corners).
import { describe, it, expect } from 'vitest';
import { cssText } from '../theme-css';

const css = cssText('src/ui/styles/header.module.css');

/** The declarations of every innermost `.header { … }` block, in file order. */
const headerBlocks = (text: string): string[] =>
  [...text.matchAll(/(?:^|[}{;])\s*\.header\s*\{([^{}]*)\}/g)].map((m) => m[1]!);

/** The text inside one `@container viewport (max-width: Npx) { … }` block. */
function containerBlock(px: number): string {
  const start = css.indexOf(`@container viewport (max-width: ${px}px)`);
  expect(start, `${px}px block`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error(`unclosed ${px}px block`);
}

describe('the header is screwed at its top corners', () => {
  it('lays the two top screws over the plain panel face', () => {
    const base = headerBlocks(css)[0]!;
    // The face stays the last layer, untinted (ui-themes.md REQ-pastel-tints-each-panel).
    expect(base).toMatch(/background:\s*var\(--screw-tl\),\s*var\(--screw-tr\),\s*var\(--panel\);/);
  });

  it('still sticks to the top of the viewport', () => {
    const base = headerBlocks(css)[0]!;
    expect(base).toMatch(/position:\s*sticky;/);
    expect(base).toMatch(/top:\s*0;/);
  });

  it('takes the screws out from 992px down, where the padding drops to 10px', () => {
    const narrow = headerBlocks(containerBlock(992)).join('\n');
    expect(narrow).toMatch(/padding:\s*8px 10px;/);
    expect(narrow).toMatch(/background:\s*var\(--panel\);/);
  });

  it('uses the panels\' own screws, so the header needs no screw of its own', () => {
    const panel = cssText('src/ui/styles/panel.module.css');
    expect(panel).toMatch(/--screw-tl:\s*url\(/);
    expect(panel).toMatch(/--screw-tr:\s*url\(/);
    expect(css).not.toMatch(/--screw-[\w-]+\s*:/);
  });
});
