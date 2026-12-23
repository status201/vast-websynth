import { MAX_SONG_JSON_BYTES } from '../state/limits';
import type { ParamBus } from '../state/params';
import { parsePresetLink } from '../state/preset-link-hash';
import { parseSongLink } from '../state/song-link-hash';
import { alertDialog, confirmDialog } from '../ui/components/dialog';
import { buildFailureReportFor, thrownMessage } from '../ui/failure-report';
import type { UiBridge } from '../ui/ui-bridge';

/** Bounded wait for a `#songUrl=` download, so a dead host can't hang boot. */
const SONG_FETCH_TIMEOUT_MS = 15_000;

/** Take the files the OS launches the installed app with. */
export function acceptLaunchedFiles(bridge: UiBridge): void {
  // OS-launched song files (installed-PWA file_handlers; Chromium desktop
  // only today). Applying a song is pure state and decodeAudioData works on
  // a suspended context, so a file arriving before the start gate applies fine —
  // behind the modal where there is one. See pwa-install.md REQ-manifest-declares-install-extras.
  if (window.launchQueue) {
    window.launchQueue.setConsumer((params) => {
      void (async () => {
        for (const handle of params.files) {
          // Handed over unread, so it is sized before a byte is buffered
          // (untrusted-input.md REQ-a-file-is-sized-before-it-is-read).
          await bridge.importSongFile(await handle.getFile());
        }
      })();
    });
  }
}

/**
 * Open the link the page was started with. A song embedded in it applies at once;
 * what has to ask first waits for the returned call, made once the start gate is
 * out of the way.
 */
export function openSharedLink(bus: ParamBus, bridge: UiBridge): () => void {
  // Shareable song links (song-share-link.md): #song=<payload> embeds the
  // song, #songUrl=<https url> points at a hosted song/project file. Both
  // funnel through the same import path as the Import button / launchQueue,
  // so parse errors surface in the normal import dialog. The hash is consumed
  // only on success (song-share-link.md REQ-hash-clears-only-on-success), so a bad link stays visible in the address bar for
  // the user to inspect/copy.
  const link = parseSongLink(window.location.hash);

  const applySongLink = async (l: NonNullable<typeof link>): Promise<void> => {
    try {
      let bytes: Uint8Array;
      let name = 'shared-song.json';
      if (l.kind === 'data') {
        // Self-contained: no network, no third party. The payload is size-capped
        // in decodeSongPayload, whose codec loads only for a link
        // (song-share-link.md REQ-the-decoder-loads-only-for-a-song-link).
        const { decodeSongPayload } = await import('../state/song-link');
        bytes = new TextEncoder().encode(await decodeSongPayload(l.payload));
      } else {
        const fetched = await fetchSharedSong(l.url);
        if (!fetched) return; // declined — leave the hash for the user to inspect
        bytes = fetched;
        // Keep the URL's filename tail so a .zip project routes through the
        // magic-byte sniff with its extension fallback intact.
        name = l.url.replace(/[?#].*$/, '').replace(/^.*\//, '') || name;
      }
      const ok = await bridge.importSongBytes(bytes, name);
      if (ok) history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) {
      await alertDialog({
        title: 'Could not load the shared song',
        message: thrownMessage(e),
        copyable: buildFailureReportFor('Could not load the shared song', thrownMessage(e),
          l.kind === 'data' ? 'shared link (embedded payload)' : l.url),
        copyLabel: 'Copy error',
      });
    }
  };

  // An embedded payload applies at boot: it is pure state, so it works behind
  // the start modal (like launchQueue above). A #songUrl= link cannot — it has
  // to ASK first (song-share-link.md REQ-a-linked-fetch-needs-consent), and a dialog raised now would render *under* the start
  // modal, unreachable. So it waits for the start gesture, the same reason the
  // restored-clips toast does.
  if (link?.kind === 'data') void applySongLink(link);

  // A sound link (preset-share-link.md). A song link wins when a hash carries
  // both (REQ-a-preset-link-opens-the-import-wizard). Its whole path waits for
  // the start handler: it opens the import wizard, a modal, which raised now
  // would sit under the start modal, unreachable — and so would its error dialog.
  const presetLink = link ? null : parsePresetLink(window.location.hash);
  const openPresetLink = async (l: NonNullable<typeof presetLink>): Promise<void> => {
    let text: string;
    let reader: typeof import('../state/preset-link');
    try {
      // The decoder loads only for a sound link, and a failed load is reported
      // like a bad payload (REQ-the-decoder-loads-only-for-a-sound-link).
      reader = await import('../state/preset-link');
      text = await reader.decodePresetLink(l.payload); // capped (REQ-a-preset-link-is-bounded)
    } catch (e) {
      await alertDialog({
        title: 'Could not load the shared sound',
        message: thrownMessage(e),
        copyable: buildFailureReportFor('Could not load the shared sound', thrownMessage(e), 'shared link (embedded payload)'),
        copyLabel: 'Copy error',
      });
      return; // the hash stays, to inspect or retry
    }
    // The wizard reviews it; confirming stores (and, for one sound, loads) it and
    // clears the hash (REQ-a-one-sound-link-imports-and-loads, REQ-a-preset-link-clears-when-imported).
    bridge.openPresetImport(reader.readPresetLink(text, bus), {
      onImported: () => history.replaceState(null, '', window.location.pathname + window.location.search),
    });
  };

  return () => {
    // A #songUrl= link needs consent (song-share-link.md REQ-a-linked-fetch-needs-consent); same reason it
    // waited — its dialog would have been trapped under the start modal.
    if (link?.kind === 'url') void applySongLink(link);
    if (presetLink) void openPresetLink(presetLink);
  };
}

/**
 * Fetch a `#songUrl=` target, but only with the user's say-so
 * (song-share-link.md REQ-a-linked-fetch-needs-consent, untrusted-input.md REQ-a-link-may-not-fetch-silently).
 *
 * Without consent, one link made any visitor's browser issue an attacker-chosen
 * GET the moment the page loaded — a beacon, or a probe of the visitor's own
 * LAN. `parseSongLink` already restricts the scheme to `https:`; this adds the
 * gate and the request hardening. Resolves `null` when the user declines.
 */
async function fetchSharedSong(url: string): Promise<Uint8Array | null> {
  const origin = new URL(url).origin;
  const ok = await confirmDialog({
    title: 'Load a song from the web?',
    message: `This link asks to download a song from ${origin}.`,
    detail: 'That site will see your IP address. Only continue if you trust whoever sent you the link.',
    confirmLabel: 'Download song',
  });
  if (!ok) return null;

  const resp = await fetch(url, {
    // No ambient credentials, no following a redirect somewhere else, and a
    // bounded wait — a hostile or merely dead host must not hang boot.
    credentials: 'omit',
    redirect: 'error',
    mode: 'cors',
    signal: AbortSignal.timeout(SONG_FETCH_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`The download failed (HTTP ${resp.status}).`);

  // Read under the cap as it streams — `Content-Length` is advisory, so the
  // read is cancelled mid-flight past the cap. A zip inside is capped again by
  // the zip reader.
  const { readCappedBody } = await import('../state/song-link');
  const bytes = await readCappedBody(resp, MAX_SONG_JSON_BYTES);
  if (!bytes) throw new Error(`That song is larger than the ${MAX_SONG_JSON_BYTES} byte limit.`);
  return bytes;
}
