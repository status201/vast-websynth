/**
 * The filter models' level-calibration harness. Run: `npm run calibrate:filters`.
 *
 * Renders a band-limited 110 Hz saw at a 0.6 peak through every registered model
 * of the real worklet (under Node, so the numbers are deterministic) and prints,
 * per model, its RMS gap to GROWL at the calibration point — resonance 0, drive
 * 1.2, cutoff 80, SHAPE 0 — and at the side points, plus the factor its trim
 * constant needs to land on GROWL (filter-models.md REQ-new-models-match-growl).
 *
 * SCREAM is printed for the record and never retuned: it is matched on the
 * passband (REQ-scream-trim-matches-the-levels) and frozen
 * (REQ-the-first-two-models-are-frozen).
 *
 * A vitest entry (scripts/filter-calibrate.config.ts), not part of `npm test`.
 */
import { test } from 'vitest';
import { FILTER_MODEL_LABELS } from '../src/state/params';
import { CAL_POINT, CAL_SIDE_POINTS, calGapDb, calPointFor, gapToGrowlDb, loadFilter, modelRmsDb } from '../tests/audio/filter-level';

test('filter level calibration', async () => {
  await loadFilter();
  const sides = Object.entries(CAL_SIDE_POINTS);
  const head = ['model', 'cutoff', 'RMS dBFS', 'gap dB', ...sides.map(([n]) => `${n} gap`), 'trim x'];
  const rows = FILTER_MODEL_LABELS.map((label, m) => {
    const gap = calGapDb(m);
    const trim = m <= 1 ? '(frozen)' : (10 ** (-gap / 20)).toFixed(4);
    return [
      `${m} ${label}`,
      String(calPointFor(m).cutoffNote),
      modelRmsDb(m, calPointFor(m)).toFixed(2),
      (gap >= 0 ? '+' : '') + gap.toFixed(2),
      ...sides.map(([, p]) => { const g = gapToGrowlDb(m, p); return (g >= 0 ? '+' : '') + g.toFixed(2); }),
      trim,
    ];
  });
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i]!)).join('  ');
  const p = CAL_POINT;
  console.log(
    `\nFilter level calibration — 110 Hz saw, 0.6 peak; cutoff ${p.cutoffNote}, reso ${p.resonance}, drive ${p.drive}, shape ${p.shape}\n` +
    `"trim x" multiplies the model's current trim constant to land on GROWL (target: |gap| <= 1 dB).\n\n` +
    [line(head), ...rows.map(line)].join('\n') + '\n',
  );
}, 60000);
