/**
 * Our JSON files share the `.websynth.json` tail, so one is easily opened at another's
 * door. This names the right one (presets.md REQ-a-malformed-preset-is-refused-with-a-reason,
 * drum-kits.md REQ-every-door-knows-a-kit-file). A leaf: the formats' own modules
 * read it, so it spells their tags out.
 */
import { isObject } from './validate-utils';

export const KITS_FORMAT = 'websynth-drum-kits';

export interface OurFile {
  what: 'song' | 'preset' | 'bank' | 'drum-kit';
  /** Where it opens, after "from". */
  door: string;
}

const SONG_DOOR = 'the Song tab’s Import';
const PRESET_DOOR = 'the header’s Preset button → Import';

const FILES: ReadonlyMap<unknown, OurFile> = new Map<string, OurFile>([
  ['websynth-song', { what: 'song', door: SONG_DOOR }],
  ['websynth-song-author', { what: 'song', door: SONG_DOOR }],
  ['websynth-preset', { what: 'preset', door: PRESET_DOOR }],
  ['websynth-preset-bank', { what: 'bank', door: PRESET_DOOR }],
  [KITS_FORMAT, { what: 'drum-kit', door: 'the Drums tab’s Kits… button → Import' }],
]);

/** Which of our files a parsed payload says it is, or null. */
export const describeOurFile = (value: unknown): OurFile | null =>
  (isObject(value) && FILES.get(value['format'])) || null;

/** The same question of a file's text; null too when it is not JSON. */
export function describeFileText(text: string): OurFile | null {
  try {
    return describeOurFile(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The refusal for one of our files at the wrong door, or null when it is none of ours. */
export function wrongDoor(value: unknown): string | null {
  const file = describeOurFile(value);
  return file && `That is a ${file.what} file — load it from ${file.door} instead.`;
}
