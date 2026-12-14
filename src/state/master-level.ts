/**
 * The master volume law — see `specs/features/midi-input.md`.
 *
 * Pure, and in `state/` because **both layers read it**: the Engine sets the
 * master gain from it, and the `master.volume` knob formats its readout from it
 * (midi-input.md REQ-the-volume-knob-reads-the-gain-it-applies). One function,
 * so the number on the knob and the level you hear cannot disagree — the role
 * `state/eq.ts` plays for the EQ's filters and its drawn curve.
 */

/**
 * The master gain for a volume and an expression (midi-input.md REQ-cc11-is-expression):
 * both on the squared law the volume knob has always used, multiplied — so CC7
 * sets the level and CC11 rides inside it. Expression defaults to 1, which makes
 * this exactly `volume²`, the pre-v18 value.
 */
export function masterLevel(volume: number, expression: number): number {
  return volume * volume * expression * expression;
}

/**
 * The fixed output calibration (output-loudness.md
 * REQ-the-output-is-trimmed-for-streaming-loudness, ADR-034): +9 dB, which puts the
 * median demo at -16.5 LUFS, the streaming target. It sits before the limiter,
 * so on its defaults the limiter catches what the trim carries past 0 dBFS.
 */
export const OUTPUT_TRIM_DB = 9;
const OUTPUT_TRIM = 10 ** (OUTPUT_TRIM_DB / 20);

/**
 * The gain the master stage applies: the knob's law with the calibration on top.
 * Every fade and retarget of the master reads this. The VOL readout keeps reading
 * {@link masterLevel}: 0 dB at full means "the calibrated level".
 */
export function masterGain(volume: number, expression: number): number {
  return masterLevel(volume, expression) * OUTPUT_TRIM;
}

/** Where {@link outputOffsetDb} bottoms out, so VOL 0 stays a finite number. */
export const OUTPUT_OFFSET_FLOOR_DB = -100;

/**
 * The master stage's gain in dB: what the meters add to the mix they tap, so
 * their dB read the output, where the speakers and the export clip
 * (vu-meter.md REQ-the-meter-reads-the-output, ADR-038).
 */
export function outputOffsetDb(volume: number, expression: number): number {
  const g = masterGain(volume, expression);
  return g > 0 ? Math.max(OUTPUT_OFFSET_FLOOR_DB, 20 * Math.log10(g)) : OUTPUT_OFFSET_FLOOR_DB;
}
