/**
 * What a dropped JSON/text file is, and where it goes — the half of the window
 * drop that needs the paste classifier and the preset reader, so it is a chunk
 * of its own, loaded by the drop (paste-import.md REQ-the-drop-reader-loads-on-drop).
 */
import { classifyPayload } from '../state/paste-payload';
import { parsePresetPayload } from '../state/preset-file';
import { parseKitsPayload } from '../state/drum-kit-file';
import type { DropRoutes } from './file-drop';
import { showToast } from './components/toast';

export async function routeDroppedText(text: string, name: string, routes: DropRoutes): Promise<void> {
  const c = classifyPayload(text);
  if (c.kind === 'song' || c.kind === 'author') {
    await routes.onSong(new TextEncoder().encode(c.json!), name);
  } else if (c.kind === 'preset' || c.kind === 'bank') {
    routes.onPresets(parsePresetPayload(c.json!, routes.bus));
  } else if (c.kind === 'kits') {
    routes.onKits(parseKitsPayload(c.json!, routes.bus));
  } else {
    showToast({ testId: 'file-drop-toast', message: c.reason ?? `"${name}" is not a song, project, preset, drum-kit or MIDI file.` });
  }
}
