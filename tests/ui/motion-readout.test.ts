import { describe, it, expect } from 'vitest';
import { createMotionReadouts } from '../../src/ui/panels/motion-readout';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';

/** What a motion lane says a value is, for the one param whose value has a name the song
 *  chose (user-scales.md REQ-a-user-scale-can-be-named). */

function build() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const patterns = new PatternStore();
  return { patterns, readouts: createMotionReadouts(bus, patterns) };
}

describe('motion readout on scale.type', () => {
  it('names a user scale, follows a rename, and reads a built-in one as before', () => {
    const { patterns, readouts } = build();
    patterns.setScaleName(0, 'Hirajoshi');
    expect(readouts.paramText('scale.type', 11 / 14)).toBe('UA Hirajoshi');
    patterns.setScaleName(0, 'Other');
    expect(readouts.paramText('scale.type', 11 / 14)).toBe('UA Other');
    expect(readouts.paramText('scale.type', 1 / 14)).toBe('major');
    expect(readouts.paramText('scale.type', 12 / 14)).toBe('UB');
  });
});
