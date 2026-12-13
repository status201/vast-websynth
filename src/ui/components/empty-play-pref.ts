/**
 * The empty-play hint's opt-out, read by every Play press (empty-play-hint.md
 * REQ-the-hint-loads-on-the-press): apart from the modal, so a press that plays
 * never fetches the modal's chunk.
 */
import { readPref } from '../../state/prefs';

/** localStorage flag: '1' = the user opted out of the hint. Device-scoped
 * (like websynth.perf) — never part of songs/presets (REQ-hint-opt-out-is-device-scoped). */
export const EMPTY_PLAY_HINT_KEY = 'websynth.hint.emptyplay';

export function emptyPlayHintDismissed(): boolean {
  return readPref(EMPTY_PLAY_HINT_KEY) === '1';
}
