import { describe, it, expect, vi } from 'vitest';
import { buildImportRow } from '../../src/ui/components/import-into-sampler';
import type { StudioApi } from '../../src/ui/studio-api';
import type { ParamBus } from '../../src/state/params';
import type { BankSource } from '../../src/audio/recorder/bank-render';

/** A render controller whose state the test sets by hand. */
function fakeApi() {
  let source: BankSource | null = null;
  const stateFns: (() => void)[] = [];
  const bankRender = {
    isRendering: () => source !== null,
    renderingSource: () => source,
    onState: (fn: () => void) => { stateFns.push(fn); return () => {}; },
    render: vi.fn(),
  };
  const api = {
    patterns: {
      sampleNames: Array.from({ length: 8 }, () => ''),
      seqEditBank: 0,
      drumEditBank: 1,
      onSampleMetaChange: () => () => {},
      setSampleName: vi.fn(),
    },
    bankRender,
    sync: { activeMode: 'off', onStatus: () => () => {} },
    sampler: { setBuffer: vi.fn() },
  };
  const setRendering = (s: BankSource | null): void => {
    source = s;
    for (const fn of stateFns) fn();
  };
  return { api: api as unknown as StudioApi, setRendering, bankRender };
}

const bus = { get: () => 120 } as unknown as ParamBus;
const button = (row: HTMLElement, source: string): HTMLButtonElement =>
  row.querySelector(`[data-testid="${source}-import-render"]`)!;

describe('buildImportRow', () => {
  it('names its controls by source', () => {
    const { api } = fakeApi();
    const row = buildImportRow(api, bus, { source: 'drum', isEmpty: () => false, onContentChange: () => {} });
    expect(row.querySelector('[data-testid="drum-import-slot"]')).not.toBeNull();
    expect(button(row, 'drum').disabled).toBe(false);
  });

  // render-to-sampler REQ-the-drums-tab-hosts-import: one render at a time, and
  // only the rendering source's button says so.
  it('disables both rows while either renders, and only the source reads Rendering…', () => {
    const { api, setRendering } = fakeApi();
    const seq = buildImportRow(api, bus, { source: 'seq', isEmpty: () => false, onContentChange: () => {} });
    const drum = buildImportRow(api, bus, { source: 'drum', isEmpty: () => false, onContentChange: () => {} });
    setRendering('seq');
    expect(button(seq, 'seq').disabled).toBe(true);
    expect(button(seq, 'seq').textContent).toBe('Rendering…');
    expect(button(drum, 'drum').disabled).toBe(true);
    expect(button(drum, 'drum').textContent).toBe('Render');
    setRendering(null);
    expect(button(drum, 'drum').disabled).toBe(false);
    expect(button(seq, 'seq').textContent).toBe('Render');
  });

  it('is disabled for an empty bank and follows content changes', () => {
    const { api } = fakeApi();
    let empty = true;
    let changed: () => void = () => {};
    const row = buildImportRow(api, bus, {
      source: 'drum',
      isEmpty: () => empty,
      onContentChange: (fn) => { changed = fn; },
    });
    expect(button(row, 'drum').disabled).toBe(true);
    empty = false;
    changed();
    expect(button(row, 'drum').disabled).toBe(false);
  });

  // REQ-the-slot-load-contract: drum-<bank>-<bpm>bpm, from the drum edit bank.
  it('renders the drum source and names the slot after it', async () => {
    const { api, bankRender } = fakeApi();
    const captured = { left: new Float32Array(4), right: new Float32Array(4), sampleRate: 8000 };
    bankRender.render.mockResolvedValue(captured);
    const ctx = {
      createBuffer: (_c: number, n: number, sr: number) => {
        const ch = [new Float32Array(n), new Float32Array(n)];
        return { length: n, sampleRate: sr, getChannelData: (i: number) => ch[i]! };
      },
    };
    (api as unknown as { ctx: unknown }).ctx = ctx;
    const row = buildImportRow(api, bus, { source: 'drum', isEmpty: () => false, onContentChange: () => {} });
    button(row, 'drum').click();
    await vi.waitFor(() => expect(api.patterns.setSampleName).toHaveBeenCalled());
    expect(bankRender.render).toHaveBeenCalledWith('drum');
    expect(api.patterns.setSampleName).toHaveBeenCalledWith(0, 'drum-B-120bpm');
  });
});
