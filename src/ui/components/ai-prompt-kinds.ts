// What differs between the AI Prompt windows (ai-prompt.md
// REQ-one-window-serves-songs-and-sounds). `buildModal` renders either from this
// table and never asks which one it is. Only the lazy modal body imports this.
import type { ParamBus } from '../../state/params';
import { buildKitPrompt, buildPresetPrompt, buildSongPrompt } from '../../state/authoring-guide';
import { Song, DEMO_SONGS } from '../../state/song';
import { copyText, flashCopied } from '../clipboard';
import type { AiPromptKind } from './ai-prompt';
import { createButton } from './button';

export interface AiPromptContent {
  /** What the window calls the thing it asks for. */
  noun: string;
  /** Greyed example in the "Describe your …" field (placeholder only). */
  briefPlaceholder: string;
  buildPrompt: (bus: ParamBus, brief: string) => string;
  /** The pitch beside the hosted MCP endpoint; omitted, the aside is not shown. */
  connectorText?: string;
  /** Extra buttons after Copy Prompt. */
  exampleActions?: () => HTMLButtonElement[];
}

const EXAMPLE_NAME = 'Mordor';

function songExampleActions(): HTMLButtonElement[] {
  const example = Song.toJSON(DEMO_SONGS[EXAMPLE_NAME]!);
  const copyExample = createButton({
    label: 'Copy Example JSON',
    onClick: () => flashCopied(copyExample, 'Copy Example JSON', copyText(example)),
  });
  const downloadExample = createButton({
    label: 'Download Example',
    onClick: () => Song.download(DEMO_SONGS[EXAMPLE_NAME]!),
  });
  return [copyExample, downloadExample];
}

export const AI_PROMPTS: Readonly<Record<AiPromptKind, AiPromptContent>> = {
  song: {
    noun: 'song',
    briefPlaceholder:
      "e.g. a song in the style of Herbie Hancock's breakdance hit Rockit — an " +
      'intro, the robot riff building up, a scratch breakdown and a big return, ' +
      'with some crazy breaks along the way. Take advantage of the fact that ' +
      "you're a robot yourself and you'd be dancing to it too.",
    buildPrompt: buildSongPrompt,
    connectorText:
      'Using an AI that supports MCP connectors? Add this and it can validate ' +
      'and fix songs directly — no copy-paste round trip:',
    exampleActions: songExampleActions,
  },
  // No connector and no examples: REQ-the-sound-window-is-the-short-version.
  sound: {
    noun: 'sound',
    briefPlaceholder:
      'e.g. a warm string pad that drifts like an old tape — or a set: ' +
      'five basses, from round to nasty.',
    buildPrompt: buildPresetPrompt,
  },
  kit: {
    noun: 'drum kit',
    briefPlaceholder:
      'e.g. a dusty hip-hop kit from a small room, with a dead snare — or a set: ' +
      'three techno kits, from clean to wrecked.',
    buildPrompt: buildKitPrompt,
  },
};
