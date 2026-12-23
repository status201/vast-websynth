import { APP_TOPICS } from './help/app';
import { EFFECT_TOPICS } from './help/effects';
import { MACHINE_TOPICS } from './help/machines';
import { SAMPLER_TOPICS } from './help/sampler';
import { SONG_TOPICS } from './help/song';
import type { HelpTopic } from './help/topic';
import { VOICE_TOPICS } from './help/voice';

export type { HelpContext, HelpTopic } from './help/topic';

/**
 * The contextual help behind the ⓘ info badges, one file per part of the instrument
 * in `help/`. A topic exists once it is in one of those files; its badge needs a row in
 * `info-badges.ts` too.
 */
const TOPICS = {
  ...APP_TOPICS,
  ...VOICE_TOPICS,
  ...EFFECT_TOPICS,
  ...MACHINE_TOPICS,
  ...SAMPLER_TOPICS,
  ...SONG_TOPICS,
};

export type TopicId = keyof typeof TOPICS;

export const HELP_TOPICS: Record<TopicId, HelpTopic> = TOPICS;
