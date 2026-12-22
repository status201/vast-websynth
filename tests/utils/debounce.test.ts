import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Debounce } from '../../src/utils/debounce';

/** shared-helpers.md REQ-a-stopped-debounce-owes-its-run. */
describe('Debounce', () => {
  const run = vi.fn();
  let d: Debounce;
  beforeEach(() => { vi.useFakeTimers(); run.mockClear(); d = new Debounce(run, 100); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs once, after the last arm', () => {
    d.arm();
    vi.advanceTimersByTime(99);
    d.arm();
    vi.advanceTimersByTime(99);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledOnce();
  });

  it('cancel says whether a run was pending', () => {
    expect(d.cancel()).toBe(false);
    d.arm();
    expect(d.cancel()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['pending when it stopped', () => { d.arm(); return d.suspend(); }],
    ['asked for while stopped', () => { const r = d.suspend(); d.arm(); return r; }],
  ])('owes a run %s', (_what, stop) => {
    const resume = stop();
    expect(d.suspended).toBe(true);
    expect(d.cancel()).toBe(false); // an early flush finds nothing to do
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
    resume();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledOnce();
  });

  it('resuming with nothing owed runs nothing', () => {
    d.suspend()();
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
