// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fakeBuffer, harness, pick, settle } from './sampler-panel-harness';

/**
 * The sampler panel's two asynchronous slot writes, against the real panel.
 *  - sampler.md REQ-slots-are-filled-by-load-or-record (v13): the last file PICKED wins, not the
 *    last decode to finish.
 *  - time-stretch.md REQ-the-quick-fit-is-reversible (v3): the FIT toast's Undo reverts only the
 *    fit it offers, never a clip loaded since.
 */

describe('sampler panel slot writes', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { document.body.innerHTML = ''; });

  it('refuses an oversized file without reading it (untrusted-input.md REQ-a-file-is-sized-before-it-is-read, regression)', async () => {
    const h = harness();
    const input = document.querySelector<HTMLInputElement>('[data-testid="sampler-file-0"]')!;
    const file = new File([new Uint8Array(8)], 'huge.wav', { type: 'audio/wav' });
    Object.defineProperty(file, 'size', { value: 2 * 1024 * 1024 * 1024 });
    const read = vi.spyOn(file, 'arrayBuffer');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(h.decodes).toHaveLength(0);
    expect(document.body.textContent).toContain('"huge.wav" is larger than');
  });

  it('the last file picked wins, whichever decode finishes last (REQ-slots-are-filled-by-load-or-record, regression)', async () => {
    const h = harness();
    const first = fakeBuffer(1);
    const second = fakeBuffer(2);
    pick(0, 'slow.wav');
    pick(0, 'fast.wav');
    await settle(); // both reads done; both decodes pending
    h.decodes[1]!(second); // the later pick decodes first…
    await settle();
    h.decodes[0]!(first);  // …and the earlier one lands after it
    await settle();
    // The bug: the earlier pick's late decode overwrote the one chosen after it.
    expect(h.buffers[0]).toBe(second);
    expect(h.patterns.sampleNames[0]).toBe('fast.wav');
  });

  // Regression #260: the plan was worked out only when the slot itself changed.
  it('FIT says what it would do at the tempo and meter of now (REQ-the-slot-fit-button-is-a-quick-fit)', () => {
    const h = harness();
    let sixteenth = 0.125; // 120 BPM
    let barTicks = 16;
    h.engine.clock.sixteenthDuration = () => sixteenth;
    Object.defineProperty(h.engine, 'barTicks', { get: () => barTicks });
    h.buffers[0] = fakeBuffer(2);
    h.patterns.setSampleName(0, 'loop.wav');
    const fit = document.querySelector<HTMLButtonElement>('[data-testid="sampler-fit-0"]')!;
    expect(fit.title).toContain('Fit to 1 bar — 1.00x');
    sixteenth = 0.25;
    h.bus.set('transport.bpm', 60);
    expect(fit.title).toContain('Fit to ½ bar');
    sixteenth = 0.125;
    h.bus.set('transport.bpm', 120);
    barTicks = 8;
    h.bus.set('transport.beats', 2);
    expect(fit.title).toContain('Fit to 2 bars');
  });

  it('FIT\'s Undo does not overwrite a clip loaded since (REQ-the-quick-fit-is-reversible, regression)', async () => {
    const h = harness();
    const original = fakeBuffer(1.9); // near a bar at 120 BPM, so FIT has a target
    h.engine.sampler.setBuffer(0, original);
    h.patterns.setSampleName(0, 'loop.wav');
    document.querySelector<HTMLButtonElement>('[data-testid="sampler-fit-0"]')!.click();
    await vi.waitFor(() => expect(h.buffers[0]).not.toBe(original), { timeout: 10_000 }); // the stretch is real DSP
    const fitted = h.buffers[0];

    // A new file lands in the slot while the fit's toast is still up.
    const newer = fakeBuffer(0.5);
    pick(0, 'newer.wav');
    await settle();
    h.decodes[0]!(newer);
    await settle();
    expect(h.buffers[0]).toBe(newer);

    // The bug: Undo put the pre-fit clip back, under the new file's name.
    document.querySelector<HTMLButtonElement>('[data-testid="fit-toast"] [data-testid="toast-action"]')!.click();
    expect(h.buffers[0]).toBe(newer);
    expect(fitted).not.toBe(newer);
  });

  it('FIT\'s Undo still restores the pre-fit clip when nothing replaced it', async () => {
    const h = harness();
    const original = fakeBuffer(1.9);
    h.engine.sampler.setBuffer(0, original);
    h.patterns.setSampleName(0, 'loop.wav'); // a loaded slot has a name, which is what shows FIT
    document.querySelector<HTMLButtonElement>('[data-testid="sampler-fit-0"]')!.click();
    await vi.waitFor(() => expect(h.buffers[0]).not.toBe(original), { timeout: 10_000 }); // the stretch is real DSP
    document.querySelector<HTMLButtonElement>('[data-testid="fit-toast"] [data-testid="toast-action"]')!.click();
    expect(h.buffers[0]).toBe(original);
  });
});

/** sampler.md REQ-a-filled-slot-offers-del-not-load: Del ejects a slot's file, never its steps. */
describe('sampler panel Del', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { document.body.innerHTML = ''; });

  const btn = (id: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
  const shown = (id: string): boolean => btn(id).style.display !== 'none';
  const undoDel = (): void => btn('sampler-del-toast').querySelector<HTMLButtonElement>('[data-testid="toast-action"]')!.click();

  it('offers Load on an empty slot and Del on a filled one', () => {
    const h = harness();
    expect(shown('sampler-load-0')).toBe(true);
    expect(shown('sampler-del-0')).toBe(false);
    h.engine.sampler.setBuffer(0, fakeBuffer(0.5));
    h.patterns.setSampleName(0, 'kick.wav');
    expect(shown('sampler-load-0')).toBe(false);
    expect(shown('sampler-del-0')).toBe(true);
  });

  it('ejects name and buffer, keeps the steps, and Undo brings the same file back', () => {
    const h = harness();
    const buf = fakeBuffer(0.5);
    h.engine.sampler.setBuffer(0, buf);
    h.patterns.setSampleName(0, 'kick.wav');
    h.patterns.setSamplerCell(0, 4, { on: true });

    btn('sampler-del-0').click();
    expect(h.buffers[0]).toBeNull();
    expect(h.patterns.sampleNames[0]).toBeNull();
    expect(h.patterns.sampler[0]![4]!.on).toBe(true);
    expect(shown('sampler-load-0')).toBe(true);
    expect(shown('sampler-del-0')).toBe(false);

    undoDel();
    expect(h.buffers[0]).toBe(buf);
    expect(h.patterns.sampleNames[0]).toBe('kick.wav');
    expect(shown('sampler-del-0')).toBe(true);
  });

  it('removes a song\'s missing file (regression: only Clear ▾, which also wiped the steps, could)', () => {
    const h = harness();
    h.patterns.setSampleName(0, 'kick.wav'); // a song import: a name, no audio
    expect(btn('sampler-name-0').classList.contains('needs-reload')).toBe(true);
    expect(shown('sampler-del-0')).toBe(true);
    btn('sampler-del-0').click();
    expect(h.patterns.sampleNames[0]).toBeNull();
    expect(btn('sampler-name-0').classList.contains('needs-reload')).toBe(false);
    expect(shown('sampler-load-0')).toBe(true);
  });

  it('Undo leaves a file loaded since alone', async () => {
    const h = harness();
    h.engine.sampler.setBuffer(0, fakeBuffer(0.5));
    h.patterns.setSampleName(0, 'kick.wav');
    btn('sampler-del-0').click();
    const newer = fakeBuffer(1);
    pick(0, 'snare.wav');
    await settle();
    h.decodes[0]!(newer);
    await settle();
    undoDel();
    expect(h.buffers[0]).toBe(newer);
    expect(h.patterns.sampleNames[0]).toBe('snare.wav');
  });

  it('discards a decode still in flight (edge)', async () => {
    const h = harness();
    h.patterns.setSampleName(0, 'kick.wav');
    pick(0, 'snare.wav');
    await settle(); // the decode is pending
    btn('sampler-del-0').click();
    h.decodes[0]!(fakeBuffer(1));
    await settle();
    expect(h.buffers[0]).toBeNull();
    expect(h.patterns.sampleNames[0]).toBeNull();
  });

  it('a name without audio opens the picker; a loaded one auditions', () => {
    const h = harness();
    const input = btn('sampler-file-0') as unknown as HTMLInputElement;
    const open = vi.spyOn(input, 'click').mockImplementation(() => {});
    h.patterns.setSampleName(0, 'kick.wav');
    btn('sampler-name-0').click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(h.engine.sampler.triggerSlot).not.toHaveBeenCalled();

    h.engine.sampler.setBuffer(0, fakeBuffer(0.5));
    btn('sampler-name-0').click();
    expect(h.engine.sampler.triggerSlot).toHaveBeenCalledWith(0, 0.9);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

// sampler-step-locks.md REQ-a-locked-cell-says-what-it-plays / REQ-the-wheel-steps-a-cells-pitch /
// REQ-slices-sit-on-the-slot-strip.
describe('sampler panel step locks', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { document.body.innerHTML = ''; });

  const cell = (slot: number, step: number) =>
    document.querySelector<HTMLElement>(`[data-testid="sampler-step-${slot}-${step}"]`)!;
  const label = (slot: number, step: number) => cell(slot, step).textContent;

  it('labels a locked cell with what it plays, and follows SLICES', () => {
    const h = harness();
    h.patterns.setSamplerCell(0, 2, { on: true, pitch: 5, slice: 11 });
    expect(label(0, 2)).toBe('+5'); // SLICES off: the slice is not heard
    expect(label(0, 3)).toBe('');
  });

  it('repaints a slot row when its SLICES changes', () => {
    const { patterns, bus } = harness();
    patterns.setSamplerCell(1, 4, { on: true, slice: 11 });
    expect(label(1, 4)).toBe('');
    bus.set('sampler.t1.slices', 5); // 8 parts
    expect(label(1, 4)).toBe('3');
    bus.set('sampler.t1.slices', 0);
    expect(label(1, 4)).toBe('');
  });

  it('the wheel on an aimed cell steps its pitch and selects it', () => {
    const { patterns } = harness();
    const el = cell(1, 4);
    el.dispatchEvent(new MouseEvent('pointermove', { clientX: 311, clientY: 97, bubbles: true }));
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(patterns.sampler[1]![4]!.pitch).toBe(1);
    expect(document.body.textContent).toContain('S2 · step 5');
    expect(label(1, 4)).toBe('+1');
  });

  it('a wheel that was never aimed leaves the pitch alone', () => {
    const { patterns } = harness();
    cell(2, 0).dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(patterns.sampler[2]![0]!.pitch).toBe(0);
  });

  it('puts SLICES on the slot strip, and Reset returns it to off', () => {
    const { bus } = harness();
    expect(document.querySelector('[data-testid="sampler-slices"]')).not.toBeNull();
    bus.set('sampler.t0.slices', 3);
    document.querySelector<HTMLElement>('[data-testid="sampler-slot-reset"]')!.click();
    expect(bus.get('sampler.t0.slices')).toBe(0);
  });
});
