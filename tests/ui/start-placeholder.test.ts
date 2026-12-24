// What index.html shows while the start is still working (start-placeholder.md).
// Whether it is on screen in time is e2e/shipped.build.ts's; this pins the page's source.
import { describe, it, expect } from 'vitest';
import { createBrand } from '../../src/ui/components/brand';
import { cssDecl, readSource } from '../css-source';

const page = new DOMParser().parseFromString(readSource('index.html'), 'text/html');
const css = readSource('src/styles/layout.css').replace(/\r\n/g, '\n');

describe('the start placeholder', () => {
  it('names the product as the brand block does, inside #app (REQ-the-page-says-it-is-loading)', () => {
    const [name, model] = createBrand().querySelectorAll('span');
    expect(page.querySelector('#app .boot-placeholder .boot-name')?.textContent)
      .toBe(`${name!.textContent} ${model!.textContent}`);
    expect(page.querySelector('#app .boot-placeholder .boot-status')?.textContent).toBe('Loading…');
  });

  it('is held back by a delayed animation of opacity alone (REQ-a-fast-start-shows-no-placeholder)', () => {
    expect(cssDecl(css, '.boot-placeholder', 'animation')).toBe('boot-placeholder 200ms 400ms backwards');
    expect(css).toMatch(/@keyframes boot-placeholder \{\s*from \{ opacity: 0; \}\s*\}/);
  });

  it('is not shown where scripting is off (REQ-no-script-no-placeholder)', () => {
    expect(css).toMatch(/@media \(scripting: none\) \{\s*\.boot-placeholder \{ display: none; \}\s*\}/);
  });
});
