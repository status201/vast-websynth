import { describe, it, expect } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import {
  SCALE_PARAMS, USER_SCALE_IDS, USER_SCALE_MASK_MAX, isEmptyUserScale, isUserScaleId, maskOfSteps, onParams,
  readScale, scaleIsOn, scaleLabel, scaleRef, stepsOfMask, userBankOf,
} from '../../src/state/user-scale';
import {
  EXTRA_LABELS, FIRST_USER_SCALE, NOTE_LABELS, SCALE_LABELS, buildQuantizeTable, extraTone, scaleTones,
} from '../../src/utils/music';

/** user-scales.md — a mask, what it means, and the one answer to "which scale is on". */

const MAJOR = SCALE_LABELS.indexOf('major');
const UA = SCALE_LABELS.indexOf('UA');
const UB = SCALE_LABELS.indexOf('UB');

function newBus(): ParamBus {
  const bus = new ParamBus();
  registerDefaults(bus);
  return bus;
}

describe('a mask and its steps (REQ-a-user-scale-is-a-mask)', () => {
  it('round-trips every mask: the notes survive and the root is present', () => {
    const wrong: number[] = [];
    for (let m = 0; m <= USER_SCALE_MASK_MAX; m++) {
      const steps = stepsOfMask(m);
      const want = (m | 1) === 1 ? 0 : m | 1;
      if (maskOfSteps(steps) !== want || (steps.length > 0 && steps[0] !== 0)) wrong.push(m);
    }
    expect(wrong).toEqual([]);
  });

  it('numbers a scale as the published catalogues do: major is 2741', () => {
    expect(stepsOfMask(2741)).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(maskOfSteps(scaleTones(0, MAJOR))).toBe(2741);
  });

  it('is empty without a note besides the root', () => {
    expect(stepsOfMask(0)).toEqual([]);
    expect(stepsOfMask(1)).toEqual([]);
    expect(maskOfSteps([])).toBe(0);
    expect(maskOfSteps([0])).toBe(0);
  });

  it('quantizes idempotently and in range for every possible user scale (stability)', () => {
    const wrong: string[] = [];
    for (let m = 3; m <= USER_SCALE_MASK_MAX; m += 2) {
      const root = m % 12;
      const table = buildQuantizeTable(root, stepsOfMask(m))!;
      const tones = new Set(scaleTones(root, stepsOfMask(m)));
      for (let n = 0; n < 128; n++) {
        const q = table[n]!;
        if (q < 0 || q > 127 || table[q] !== q || !tones.has(q % 12)) { wrong.push(`${m}:${n}`); break; }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('knows its own params, and their defaults are the no-op (ADR-006)', () => {
    const bus = newBus();
    expect(USER_SCALE_IDS.map((id) => bus.get(id))).toEqual([0, 0, 0, 0]);
    expect(USER_SCALE_IDS.every(isUserScaleId)).toBe(true);
    expect(isUserScaleId('scale.type')).toBe(false);
  });
});

describe('readScale (REQ-an-empty-user-scale-is-chromatic)', () => {
  it('reads an empty bank as chromatic, and a filled one as its steps', () => {
    const bus = newBus();
    bus.set('scale.type', UB);
    expect(readScale(bus).scale).toBe(0);
    expect(scaleIsOn(bus)).toBe(false);
    expect(isEmptyUserScale(readScale(bus))).toBe(true);
    expect(buildQuantizeTable(0, readScale(bus).scale)).toBeNull();
    bus.set('scale.user.b', maskOfSteps([0, 3, 7]));
    expect(readScale(bus).scale).toEqual([0, 3, 7]);
    expect(scaleIsOn(bus)).toBe(true);
    expect(isEmptyUserScale(readScale(bus))).toBe(false);
    // Another bank's notes are not this one's.
    bus.set('scale.type', UA);
    expect(scaleIsOn(bus)).toBe(false);
  });

  it('passes a built-in scale through as its index, and chromatic is not an empty user scale', () => {
    const bus = newBus();
    expect(isEmptyUserScale(readScale(bus))).toBe(false);
    bus.set('scale.type', MAJOR);
    expect(readScale(bus).scale).toBe(MAJOR);
    expect(userBankOf(MAJOR)).toBe(-1);
    expect(scaleRef(FIRST_USER_SCALE + 4, () => 5)).toBe(FIRST_USER_SCALE + 4); // past the last bank
  });

  it('SCALE_PARAMS names everything it reads', () => {
    const bus = newBus();
    let calls = 0;
    const off = onParams(bus, SCALE_PARAMS, () => { calls++; });
    expect(calls).toBe(1); // once as it wires up, not once per param
    bus.set('scale.user.d', 5);
    expect(calls).toBe(2);
    off();
    bus.set('scale.user.d', 7);
    expect(calls).toBe(2);
  });
});

describe('the extra note on a user scale (REQ-bebop-needs-a-built-in-scale)', () => {
  const steps = stepsOfMask(2741);
  it('bebop adds nothing, and the others work as on any scale', () => {
    const bebop = EXTRA_LABELS.indexOf('bebop');
    expect(extraTone(0, steps, bebop)).toBeNull();
    expect([...buildQuantizeTable(0, steps, bebop)!]).toEqual([...buildQuantizeTable(0, steps)!]);
    const blue = EXTRA_LABELS.indexOf('blue b5');
    expect(extraTone(0, steps, blue)).toBe(NOTE_LABELS.indexOf('F#'));
  });
});

describe('scaleLabel (REQ-a-user-scale-can-be-named)', () => {
  it('puts the prefix before a name, and leaves everything else as it is', () => {
    const names = ['Hirajoshi', null, 'major', ''];
    expect(scaleLabel(UA, names)).toBe('UA Hirajoshi');
    expect(scaleLabel(UB, names)).toBe('UB');
    expect(scaleLabel(FIRST_USER_SCALE + 2, names)).toBe('UC major');
    expect(scaleLabel(FIRST_USER_SCALE + 3, names)).toBe('UD');
    expect(scaleLabel(MAJOR, names)).toBe('major');
  });
});
