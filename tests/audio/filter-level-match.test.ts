import { describe, it, expect, beforeAll } from 'vitest';
import { FILTER_MODEL_LABELS } from '../../src/state/params';
import { calGapDb, gapToGrowlDb, loadFilter } from './filter-level';

/**
 * Every model after SCREAM sits within 1 dB of GROWL at the calibration point
 * (filter-models.md REQ-new-models-match-growl). The numbers and the trim factor
 * that would fix a miss come from `npm run calibrate:filters`; this pins them.
 */
beforeAll(loadFilter);

describe('filter models match GROWL at the calibration point (filter-models.md REQ-new-models-match-growl)', () => {
  it('measures GROWL against itself as 0 dB (the harness is sane)', () => {
    expect(gapToGrowlDb(0)).toBe(0);
  });

  it('leaves SCREAM where its own passband match puts it (frozen, not retuned)', () => {
    // SCREAM_TRIM matches the passband at resonance 0.5 (REQ-scream-trim-matches-the-levels),
    // so at resonance 0 the trim alone shows: about 1.4 dB under GROWL. Pinned, so the
    // record in the spec cannot drift from what the harness measures.
    expect(gapToGrowlDb(1)).toBeCloseTo(-1.41, 1);
  });

  const later = FILTER_MODEL_LABELS.map((label, m) => ({ label, m })).filter(({ m }) => m >= 2);
  it.each(later.length ? later : [{ label: '(none yet)', m: -1 }])('$label is within 1 dB of GROWL', ({ m }) => {
    if (m < 0) return; // stage 0: no model after SCREAM is registered yet
    expect(Math.abs(calGapDb(m))).toBeLessThanOrEqual(1);
  });
});
