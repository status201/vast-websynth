import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferPanel } from '../../src/ui/panels/deferred-panel';
import { VisibilityGate, type GatedPanel } from '../../src/ui/panels/step-panel-scaffold';

// runtime-performance.md REQ-a-hidden-panel-is-built-after-boot.

function setup() {
  const built: GatedPanel[] = [];
  const loads: Array<{ resolve: () => void; reject: () => void }> = [];
  const load = vi.fn(() => new Promise<() => GatedPanel>((res, rej) => {
    loads.push({
      resolve: () => res(() => {
        const panel = { el: document.createElement('section'), gate: new VisibilityGate() };
        built.push(panel);
        return panel;
      }),
      reject: () => rej(new Error('chunk failed to load')),
    });
  }));
  const host = deferPanel('the Sampler', load);
  const tab = document.createElement('div');
  tab.appendChild(host.el);
  return { host, tab, load, loads, built };
}
const settle = () => new Promise((r) => { setTimeout(r); });
const toast = () => document.querySelector('[data-testid="lazy-load-failed-toast"]');

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('a panel built after boot', () => {
  it('is built by the idle warm while hidden, and starts hidden', async () => {
    const { host, tab, load, loads, built } = setup();
    host.gate.set(false);
    expect(load).not.toHaveBeenCalled();
    host.warm();
    loads[0]!.resolve();
    await settle();
    expect(built).toHaveLength(1);
    expect(host.panel).toBe(built[0]);
    expect([...tab.children]).toEqual([built[0]!.el]);
    expect(built[0]!.gate.shown).toBe(false);
    host.gate.set(true);
    expect(built[0]!.gate.shown).toBe(true);
    host.gate.set(false);
    expect(built[0]!.gate.shown).toBe(false);
  });

  it('is built by the first showing when that comes first, once', async () => {
    const { host, loads, built } = setup();
    host.gate.set(true);
    host.warm();
    for (const l of loads) l.resolve();
    await settle();
    expect(built).toHaveLength(1);
    expect(built[0]!.gate.shown).toBe(true);
  });

  it('is built for a gesture that needs it, still hidden; a failed load reports and Retry re-runs the gesture', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { host, load, loads, built } = setup();
    const retry = vi.fn();
    const failed = host.build(retry);
    loads[0]!.reject();
    expect(await failed).toBeNull();
    [...toast()!.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click();
    expect(retry).toHaveBeenCalledTimes(1);

    const panel = host.build(retry);
    loads[1]!.resolve();
    expect(await panel).toBe(built[0]);
    expect(built[0]!.gate.shown).toBe(false);
    expect(await host.build(retry)).toBe(built[0]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('knows its tab was left again while it was loading', async () => {
    const { host, loads, built } = setup();
    host.gate.set(true);
    host.gate.set(false);
    loads[0]!.resolve();
    await settle();
    expect(built[0]!.gate.shown).toBe(false);
  });

  it('a failed warm says nothing; a failed showing reports, and Retry builds it', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { host, loads, built } = setup();
    host.warm();
    loads[0]!.reject();
    await settle();
    expect(toast()).toBeNull();
    host.gate.set(true);
    loads[1]!.reject();
    await settle();
    expect(toast()?.textContent).toContain("Couldn't open the Sampler");
    [...toast()!.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click();
    loads[2]!.resolve();
    await settle();
    expect(built).toHaveLength(1);
    expect(built[0]!.gate.shown).toBe(true);
  });
});
