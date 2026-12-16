// midi-program-change.md REQ-programs-pick-one-kind-of-thing — a remembered,
// device-scoped setting whose stored value is untrusted.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  midiProgramTarget, setMidiProgramTarget, resetMidiProgramTargetForTests,
} from '../../src/state/midi-program';
import { installLocalStorageMock } from '../storage-mock';

beforeEach(() => {
  installLocalStorageMock();
  resetMidiProgramTargetForTests();
});

describe('what a program change picks', () => {
  it('is nothing by default', () => {
    expect(midiProgramTarget()).toBe('off');
  });

  it('is remembered across a reload', () => {
    for (const target of ['sounds', 'list:abc1', 'off'] as const) {
      setMidiProgramTarget(target);
      resetMidiProgramTargetForTests();
      expect(midiProgramTarget()).toBe(target);
    }
  });

  it('reads a junk value as off', () => {
    for (const junk of ['list:', 'list:../x', `list:${'a'.repeat(17)}`, 'songs', '']) {
      localStorage.setItem('websynth.midi.program', junk);
      resetMidiProgramTargetForTests();
      expect(midiProgramTarget()).toBe('off');
    }
  });
});
