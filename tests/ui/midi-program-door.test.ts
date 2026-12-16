// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMidiProgramDoor } from '../../src/ui/midi-program-door';
import { resetMidiProgramTargetForTests, setMidiProgramTarget } from '../../src/state/midi-program';
import type { MidiProgramsDeps } from '../../src/ui/midi-programs';
import { installLocalStorageMock } from '../storage-mock';

/** midi-program-change.md REQ-programs-cost-nothing-until-a-keyboard-is-there. */
const made = vi.hoisted(() => ({ count: 0, picked: [] as number[] }));
vi.mock('../../src/ui/midi-programs', () => ({
  createMidiPrograms: () => {
    made.count++;
    return { el: document.createElement('span'), pick: (n: number) => made.picked.push(n) };
  },
}));

beforeEach(() => {
  installLocalStorageMock();
  resetMidiProgramTargetForTests();
  made.count = 0;
  made.picked = [];
});

const settle = async (): Promise<void> => { await new Promise((r) => setTimeout(r, 30)); };

describe('the MIDI program door', () => {
  it('loads nothing while programs are off', async () => {
    createMidiProgramDoor({} as MidiProgramsDeps).pick(3);
    await settle();
    expect(made).toEqual({ count: 0, picked: [] });
  });

  it('loads once for a burst, and picks only the newest', async () => {
    setMidiProgramTarget('sounds');
    const door = createMidiProgramDoor({} as MidiProgramsDeps);
    door.pick(1);
    door.pick(2);
    door.pick(3);
    await vi.waitFor(() => expect(made.picked).toEqual([3]), { timeout: 5000 });
    expect(made.count).toBe(1);
    door.pick(4);
    expect(made.picked).toEqual([3, 4]);
  });

  it('shares the picker with the pick', async () => {
    const door = createMidiProgramDoor({} as MidiProgramsDeps);
    expect(await door.controls()).toBe(await door.controls());
    expect(made.count).toBe(1);
  });
});
