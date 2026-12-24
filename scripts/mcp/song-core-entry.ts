/**
 * Entry for the MCP server's Node bundle of the *pure* song core
 * (mcp-server.md REQ-song-core-entry-exports-only-pure-code). Built by `npm run build:mcp` (or the server's
 * self-build) into `scripts/mcp/dist/song-core.mjs` via Vite lib mode, because
 * `src/**` can't run under plain Node (extensionless TS imports).
 *
 * Everything re-exported here must stay pure: no DOM, no AudioContext, and —
 * critically — no transitive import of `src/state/song.ts`, whose
 * `import.meta.glob` demo registration doesn't bundle for Node. The subtree
 * is params → patterns → utils/array plus the validators/guide.
 */
export { validateSongFile } from '../../src/state/song-validate';
export type { SongValidation } from '../../src/state/song-validate';
// The canonical version, from the import-free module (never from `song.ts`), so
// server-side text can cite it instead of hardcoding a literal that goes stale.
export { SONG_VERSION, KNOWN_SONG_VERSIONS } from '../../src/state/song-version';
export { isAuthorSong, expandAuthorSong, AUTHOR_FORMAT } from '../../src/state/song-author';
export { compactSongForExport } from '../../src/state/serialize';
export { buildAuthoringGuide, buildSongPrompt, buildPresetGuide, buildKitGuide } from '../../src/state/authoring-guide';
export { ParamBus, registerDefaults } from '../../src/state/params';
// The structured parameter catalogue `get_params` serves — the same registry the
// guides render as prose, minus the prose (param-catalogue.md REQ-mcp-serves-the-catalogue).
export { buildParamCatalog, PARAMS_FORMAT } from '../../src/state/param-catalog';
export type { ParamCatalog, ParamCatalogEntry } from '../../src/state/param-catalog';
// Presets are the other half of what the synth stores (preset-authoring.md).
// The subtree is preset-validate → preset-session (pure) and preset-file →
// serialize; `preset.ts` itself is never pulled in (localStorage), only its
// `Snapshot` type, which erases.
export {
  validatePresetPayload,
  expandPresetParams,
  defaultPatchParams,
  PRESET_FORMAT,
  BANK_FORMAT,
} from '../../src/state/preset-validate';
export type { PresetParse, PresetFile, PresetBankFile } from '../../src/state/preset-validate';
export {
  buildPresetFile,
  buildBankFile,
  presetFilename,
  bankFilename,
} from '../../src/state/preset-file';
// Drum kits (drum-kit-authoring.md): the file's check and builder. The store they are
// saved in (`drum-kit-store.ts`, localStorage) is never pulled in.
export { validateKitsPayload, buildKitsFile, kitsFilename } from '../../src/state/drum-kit-file';
// The sparse file a `#preset=` link carries (preset-share-link.md REQ-an-agent-can-share-a-sound).
export { sparsePresetLinkFile } from '../../src/state/preset-link';
export {
  SEQ_LENGTH,
  MIN_BANK_COUNT,
  MAX_BANK_COUNT,
  DRUM_TRACK_COUNT,
  SAMPLER_SLOT_COUNT,
} from '../../src/state/patterns';
// The public endpoint's bounds (mcp-server.md REQ-the-public-endpoint-is-bounded-not-authenticated, untrusted-input.md REQ-the-public-endpoint-is-bounded).
// `http.mjs` is plain .mjs and cannot import the TS module, so it reads them from
// here — which is what keeps `src/state/limits.ts` the single place a bound is
// written down (untrusted-input.md REQ-the-limits-are-one-module) rather than the place it is written
// down twice.
export {
  MAX_MCP_REQUEST_BYTES,
  MAX_MCP_REQUESTS_PER_MINUTE,
  MAX_MCP_RATE_KEYS,
  MAX_MCP_REQUEST_MS,
  MAX_MIDI_FILE_BYTES,
} from '../../src/state/limits';
// read_midi (mcp-server.md REQ-read-midi-reads-a-file-for-an-arranger): the pure
// SMF reader + analysis (midi-file-reader.md); it imports only limits, GM names and the pure music theory.
export { parseMidiFile, analyzeMidi } from '../../src/state/midi-file';
export type { MidiFile, MidiParse, MidiAnalysis, MidiAnalysisResult } from '../../src/state/midi-file';
// draft_midi (mcp-server.md REQ-draft-midi-drafts-a-song): the app's own MIDI drafter
// (midi-import.md), pure like the reader.
export { draftMidiSong, defaultMidiParts } from '../../src/state/midi-draft';
