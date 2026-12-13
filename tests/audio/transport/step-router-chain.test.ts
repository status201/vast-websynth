import { describe, it, expect } from 'vitest';
import type { StepRouter } from '../../../src/audio/transport/clock';
import { StepRouterChain } from '../../../src/audio/transport/step-router-chain';

/** playlist-playback.md REQ-the-handover-costs-nothing-unless-armed */
describe('StepRouterChain', () => {
  const rig = () => {
    const clock = { router: null as StepRouter | null, setStepRouter(r: StepRouter | null) { this.router = r; } };
    const chain = new StepRouterChain(clock);
    return { clock, loop: chain.slot(), handover: chain.slot() };
  };

  it('installs nothing while no slot is engaged, and a lone router bare', () => {
    const { clock, loop, handover } = rig();
    expect(clock.router).toBeNull();
    const h: StepRouter = (n) => n;
    handover(h);
    expect(clock.router).toBe(h);
    handover(null);
    expect(clock.router).toBeNull();
    loop(h);
    expect(clock.router).toBe(h);
  });

  it('routes in slot order; a later slot runs only when every earlier one passed', () => {
    const { clock, loop, handover } = rig();
    const seen: number[] = [];
    loop((n) => (n === 32 ? 16 : n));
    handover((n) => { seen.push(n); return n === 48 ? 0 : n; });
    expect(clock.router!(32)).toBe(16);
    expect(seen).toEqual([]);
    expect(clock.router!(48)).toBe(0);
    expect(clock.router!(5)).toBe(5);
    expect(seen).toEqual([48, 5]);
  });
});
