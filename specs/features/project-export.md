# Project export (song + sampler audio in one zip)

```yaml
id: project-export
status: implemented
version: 11
owner: core
related:
  - song-mode
  - sampler
  - audio-export
  - sample-recorder
  - dialog
  - untrusted-input
  - workspace             # the Export dialog's third row, and the codec's other user
  - ../decisions/adr-015-untrusted-input-is-bounded
source:
  - src/utils/compression.ts            # shared deflate-raw helpers (extracted from webrtc-signaling)
  - src/utils/zip.ts                    # minimal dependency-free ZIP codec
  - src/state/project.ts                # pure bundle build/parse (AudioContext-free)
  - src/audio/recorder/encode.ts        # encodeClipWav/encodeClipMp3 + clipChannels (REQ-a-mono-clip-exports-as-mono)
  - src/audio/recorder/audio-buffer.ts  # audioBufferView — the uncopied read the export encodes from
  - src/ui/components/export-song-modal.ts
  - src/ui/panels/song-panel.ts         # opens the export modal + the demo-zip buttons
  - src/ui/panels/song-io.ts            # the facade the Song panel holds (REQ-file-io-loads-on-first-use)
  - src/ui/panels/song-io-impl.ts       # applyProjectBundle, the export and the zip import
  - src/ui/panels/clip-decode.ts        # decodeClipsInOrder — every load decodes before it applies (REQ-a-load-lands-with-its-clips)
  - src/state/song.ts                   # ZIP_DEMOS (?url glob)
```

## Background / Why

Sampler slot audio lives only in `SamplerMachine.buffers`; a saved/exported song
persists just the filenames (`SongFile.sampleNames`), so every export/import loses
the audio and the sampler panel falls back to the `.needs-reload` hint
([song-file](song-file.md) REQ-audio-is-never-embedded-in-the-json, [sampler](sampler.md) REQ-only-sample-filenames-persist). This feature adds a
**"Project"** export: a `<name>.websynth.zip` containing the canonical compact song
JSON plus each loaded slot's audio clip, importable in one step, and a loader path
so future demos can ship as zips with audio. The `.json` song format is untouched.

## Requirements

- **REQ-zip-holds-the-canonical-song** — A project zip contains the **unmodified
  canonical compact** song JSON (`Song.toJSON`, ADR-011) as `song.json`, plus
  one `samples/<slot>-<name>.<ext>` entry per loaded sampler slot. `SongFile`
  stays whatever the current canonical version is — the zip is a container,
  never a new song format, so a format bump needs no edit here. Clip slot
  assignment is keyed by the **slot index in the entry name**; `sampleNames` in
  `song.json` remains the display-name source of truth.
- **REQ-zip-codec-is-hand-written-and-budgeted** — The zip codec is
  **hand-written and dependency-free** (ADR-003): writer emits method 0 (stored)
  for audio + method 8 (deflate, via `CompressionStream('deflate-raw')` when
  available) for `.json`; reader accepts methods 0 + 8, locates the EOCD by
  backward scan (tolerates trailing bytes), trusts central-directory metadata,
  verifies CRC-32, and throws a typed `ZipError` on zip64 / unknown methods /
  bad CRC / truncation. **A zip is an untrusted container**, so the reader
  is also *budgeted* ([untrusted-input](untrusted-input.md) REQ-bounds-in-the-validator-sizes-in-the-codec): it refuses a
  central directory declaring more than `MAX_ZIP_ENTRIES`, uses each entry's
  **declared uncompressed size as a pre-flight budget** against
  `MAX_ZIP_ENTRY_BYTES` *before* inflating, caps the inflate itself at the same
  figure, and refuses once the running total across entries passes
  `MAX_ZIP_TOTAL_BYTES`. Previously the declared size was read but only compared
  *after* a full uncapped inflate, so a deflate bomb was spent before it was
  noticed.
- **REQ-one-codec-two-shapes** — The codec has one writer and one reader, each in two
  shapes. `zipWrite`/`zipRead` take and give whole byte arrays, for a project.
  `zipBlob` writes from an async iterable into a `Blob`, so only one entry's bytes are
  in memory at a time; `openZip` reads a `Blob`'s central directory first and each
  entry on demand. Both readers run every check of
  REQ-zip-codec-is-hand-written-and-budgeted. The limits are the project's unless the
  caller passes its own, as a [workspace](workspace.md) does.
- **REQ-the-zip-codec-loads-with-the-first-zip** — **The zip codec loads with the
  first zip** ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request). `project.ts` (the import router) is itself
  off the boot path (REQ-file-io-loads-on-first-use), and `import()`s `utils/zip.ts` inside `parseProjectZip` and
  `buildProjectZip`, so a JSON import never fetches it. A codec that cannot load
  is an *operation's* failure, owned by the flow that asked
  ([lazy-load-failure](lazy-load-failure.md) REQ-lazy-scope-is-surfaces-not-operations):
  on import it is a refused parse (`ZIP_READER_UNAVAILABLE`), shown in the normal
  import-error dialog; on export it is an **Export failed** alert, not a click that
  does nothing. The **Export** dialog itself is a surface and loads on its click
  through `loadSurface`. Both chunks are warmed on idle
  ([pwa-install](pwa-install.md) REQ-deferred-chunks-are-warmed-on-idle).
- **REQ-file-io-loads-on-first-use** (v8) — **Song file I/O loads with the first
  operation** ([runtime-performance](runtime-performance.md)
  REQ-a-deferred-surface-keeps-its-edges). The Song panel holds `createSongIo`, a
  synchronous facade (`song-io.ts`); its body (`song-io-impl.ts`), with
  `project.ts` and the share-link encoder, is a lazy chunk the first Import,
  Export, Copy Link, drop, launch, link or zip demo fetches. The import promise is
  memoized and a failure forgotten, so the next operation retries. A failed load
  on an import or an export is reported through `loadSurface`, whose Retry re-runs
  that operation; `applyProjectBundle` and `makeShareUrl` throw instead, and their
  callers already report a throw (the zip demo's *Demo failed to load*, Copy
  Link's failure flash). `applyProjectBundle` takes a `stale` check, asked after
  the body loads and again after the clips decode
  (REQ-a-load-lands-with-its-clips): a superseded zip demo applies nothing
  ([session-autosave](session-autosave.md)
  REQ-superseded-async-work-must-not-leak). The zip demo imports `project.ts` itself, as part of the
  demo's load. The failure dialogs the demo loader shares live apart
  (`song-io-alerts.ts`). Warmed on idle ([pwa-install](pwa-install.md)
  REQ-deferred-chunks-are-warmed-on-idle).
- **REQ-deflate-helpers-are-shared** — The shared deflate helpers live in
  `src/utils/compression.ts` (extracted from `webrtc-signaling.ts`, behaviour
  identical) so the zip module does not depend on an audio/signaling module.
- **REQ-export-modal-offers-song-or-project** — **Export** opens a modal
  offering **Song (.json)** (default), **Project (.zip)** and **Workspace (.zip)**,
  which is everything in this browser and is [workspace](workspace.md)'s to define. The Project row is
  **disabled with an explanation when no sampler slot has audio loaded**.
  Project export offers a WAV (default) / MP3 clip-format toggle; MP3 shows a
  caveat that encoder padding slightly alters clip length. Clip extension
  derives from the encoded blob's MIME type — `encodeMp3`'s unsupported-rate WAV
  fallback must yield `.wav`. `encodeClip` is **async** because `encodeMp3`
  lazily imports lamejs ([audio-export](audio-export.md)
  REQ-the-mp3-encoder-loads-lazily); the export flow already awaits per clip, so this
  adds no round trip.
- **REQ-import-sniffs-magic-bytes** — **Import** auto-detects zip vs JSON by
  magic bytes (`PK` first, extension fallback). The JSON path is unchanged. The
  zip path validates `song.json` via `Song.parse` (reused), tolerates one level
  of folder nesting (Explorer re-zip), and **degrades gracefully**: a missing or
  undecodable clip never aborts the apply — the slot just keeps the existing
  `.needs-reload` hint; out-of-range slots are skipped.
- **REQ-slots-stay-json-only** — **Save (slots) stays JSON-only** — a zip cannot
  live in localStorage. After importing a project then reloading the page,
  `.needs-reload` correctly reappears (the buffers were session-only, as
  before).
- **REQ-zip-demos-auto-register** — Demo projects: any
  `src/state/demos/*.websynth.zip` is auto-registered at build time via an
  `import.meta.glob` `?url` (fetched lazily on click, which is a user gesture).
  The display name comes from `demos-index.json`, which `npm run clean:demos`
  fills by opening every zip through `parseProjectZip` in Node and reading the
  song's own `name` — so a zip demo is named exactly like a JSON one. The
  filename-minus-extension mangle (`Run_Away_2.websynth.zip` → "Run Away 2")
  survives only as the fallback for a zip the index has not seen; export
  filenames are underscore-sanitized (`projectFilename`), so that fallback
  round-trips the common case. An empty glob (no zip assets) costs nothing.
  The **JSON** drop-in demos are fetched on click the same way — see
  [song-mode](song-mode.md) REQ-drop-in-demos-are-fetched-on-click — so zips are no longer the odd one out in
  either naming or loading.
- **REQ-clip-codec-is-memory-aware** — Decode/encode is memory-aware: clips are
  encoded/decoded **sequentially** (8 × multi-MB WAVs), and `decodeAudioData`
  gets a **copy** of the clip bytes (`.slice()`) because entries are subarray
  views of the whole zip buffer and `decodeAudioData` detaches its input.
- **REQ-a-load-lands-with-its-clips** (v10) — **A song arrives with its audio,
  never ahead of it.** Every load that brings clips — a zip demo, a project
  import, and a saved song's stored clips ([sample-persistence](sample-persistence.md)
  REQ-loading-a-saved-song-restores-its-clips) — decodes all of them first
  (`decodeClipsInOrder`, one at a time per REQ-clip-codec-is-memory-aware) and only
  then applies the song, handing the decoded buffers to
  `SongSession.applyWithUndo(file, verb, clips)`, which installs them
  (`setBuffer`, then `setSampleName`) in the **same synchronous call** as the
  apply. Load-bearing details:
    - **Why:** the apply returns a playing transport to bar 1
      ([song-mode](song-mode.md) REQ-a-load-lands-on-bar-one), and step 0 is due
      within the look-ahead. Applied first, bar 1's hits fired into slots that
      were still decoding — and the apply had already evicted their old audio —
      so a lane that fires one long clip per bar lost the whole bar (#213, Run
      Away 2). No tick can run inside one synchronous call, so installed with
      the apply, step 0 always finds its buffer.
    - Until the apply, the outgoing song plays on untouched, tails and all: a
      decode is a wait the player hears as the old song continuing, not as a gap.
    - The superseded check is asked **after** the decodes: a newer apply of any
      kind (the token moved) or a `stale()` caller drops the whole load, decoded
      buffers and all ([session-autosave](session-autosave.md)
      REQ-superseded-async-work-must-not-leak).
    - A clip that fails to decode is left out and its slot keeps its
      `.needs-reload` hint; the failures are reported in one alert **after** the
      apply, as before.
    - Peak memory does not grow: the incoming buffers coexist with the outgoing
      ones only as long as the Undo stash would keep the outgoing ones anyway.
- **REQ-a-mono-clip-exports-as-mono** (v7) — **A mono clip exports as mono.**
  `encodeClip` encodes through `encodeClipWav` / `encodeClipMp3`, which ask
  `clipChannels` which channels a clip actually has and write one channel when
  its left and right are **sample-for-sample identical**, two otherwise. Those two
  are the only place the rule is applied — the clip store
  ([sample-persistence](sample-persistence.md) REQ-clips-persist-in-indexeddb) comes
  through the same `encodeClipWav`. It holds for WAV and MP3 alike (lamejs takes a
  one-channel encoder) and for the MP3 path's WAV fallback. The channel list is
  typed as one or two channels (`PcmChannels`), so an empty list or a third
  channel cannot reach the encoder.

  The test is on the *samples*, not on `AudioBuffer.numberOfChannels`, because
  the channel count lies: [sample-persistence](sample-persistence.md) used to
  store every clip as stereo, so a mono sample came back from a reload as a
  two-channel buffer with identical halves. Every project export then wrote
  each such clip at twice its size. A shipped demo exported this way was 30.5
  MB; written as the mono its clips were, it is about 15 MB (the writer stores
  WAV entries uncompressed — deflated by hand, the shipped file is 11.6 MB).

  Nothing audible changes: a one-channel clip reaches the sampler's slot channel,
  whose volume stage forces stereo at unity ([sampler](sampler.md)
  REQ-each-slot-has-a-channel), so it plays exactly as the dual-mono copy did.
  A clip with *any* difference between its channels stays stereo. The export
  reads each slot **uncopied** (`audioBufferView`): a one-channel buffer's
  left and right are then the same array, recognised without comparing a sample;
  only a two-channel buffer costs a pass, over samples the encoder walks anyway.
  Takes from the
  recorder (Export Song, Record) are unaffected: they keep `encodeWav` /
  `encodeMp3`, which stay stereo.

## Technical design

### Contract / public interface

```yaml
zip:  # src/utils/zip.ts (pure; async only for the Compression/DecompressionStream hops)
  ZipEntry: { name: string, data: Uint8Array }
  zipWrite(entries): Promise<Uint8Array>   # UTF-8 names (bit 11), fixed DOS timestamp (deterministic)
  zipRead(bytes): Promise<ZipEntry[]>      # skips directory entries; CRC-verified
  zipBlob(entries: AsyncIterable<ZipEntry>): Promise<Blob>   # REQ-one-codec-two-shapes
  openZip(file: Blob, limits?: ZipLimits): Promise<ZipArchive>   # { entries: { name, size }[], read(entry) }
  crc32(bytes): number                     # table-based; exported for tests
  ZipError extends Error                   # mirrors SignalDecodeError idiom

compression:  # src/utils/compression.ts (extracted; feature-detected platform globals)
  hasCompression(): boolean
  deflateRaw(bytes) / inflateRaw(bytes): Promise<Uint8Array>

project:  # src/state/project.ts (pure — no AudioContext, no DOM beyond Blob)
  ClipExt: 'wav' | 'mp3'
  ProjectClipOut: { slot: number, data: Uint8Array, ext: ClipExt }   # input to buildProjectZip
  ProjectClipIn:  { slot: number, entryName: string, data: Uint8Array }  # normalized '/' entryName
  encodeClip(a: CapturedAudio, fmt: ClipExt): Promise<{ blob: Blob, ext: ClipExt }>
    # ext from blob.type, not fmt; caller adds slot + materializes data
    # v7: encodeClipWav / encodeClipMp3 — one channel when left and right are identical;
    #     the export passes audioBufferView(buf), never a copy
    # async since v2: encodeMp3 lazily imports lamejs (audio-export REQ-the-mp3-encoder-loads-lazily)
  buildProjectZip(file: SongFile, clips: ProjectClipOut[]): Promise<Uint8Array>
    # clip entry names derive from file.sampleNames[slot] (sanitized)
  parseProjectZip(bytes): Promise<ProjectParse>
    # { ok:true, file, clips: ProjectClipIn[] } | { ok:false, errors: string[] }
  projectFilename(songName): string        # Song.download's sanitize idiom + '.websynth.zip'
  sniffImportKind(head, filename): 'zip' | 'json'

ui:  # src/ui/components/export-song-modal.ts
  openExportSongModal({ hasSamplerAudio, onExport }): void
  # onExport(kind: 'json' | 'project' | 'workspace', fmt: 'wav' | 'mp3')
```

### Data shapes (the zip layout)

```yaml
MySong.websynth.zip:
  song.json:              Song.toJSON(file)   # deflated when CompressionStream exists, else stored
  samples/<slot>-<sanitized>.<ext>:           # stored (method 0); one per loaded slot
    slot:      0..7 — the sampler slot index (authoritative for re-assignment)
    sanitized: name minus extension, [^A-Za-z0-9._-]+ -> _, capped (40), fallback 'clip'
    ext:       wav | mp3 — the encoded clip's real container (from blob.type)
import matching (tolerates one folder level from an Explorer re-zip):
  song.json:  by basename
  clips:      /(?:^|\/)samples\/(\d+)-[^/]*\.(wav|mp3)$/i
  separators: entry names are '\'->'/' normalized first — PowerShell's
              Compress-Archive writes backslash separators (verified on Win11)
```

### Layer touchpoints & ordering

```yaml
export (song-panel opens the modal; song-io.ts builds the file):
  song-export click -> openExportSongModal({ hasSamplerAudio: sampler.buffers.some(b => b != null) })
  kind json    -> Song.download(Song.capture(...))            # unchanged path
  kind project -> capture; per loaded slot audioBufferToCaptured -> await encodeClip(fmt)
                  -> await blob.arrayBuffer()  (sequentially — REQ-clip-codec-is-memory-aware)
                  -> buildProjectZip -> triggerDownload(application/zip, projectFilename)
import (song-io.ts, behind the Song panel's Import):
  fileInput accepts .json,.zip; sniff first 4 bytes (sniffImportKind)
  zip -> parseProjectZip; errors reuse the alertDialog bullet-list idiom
      -> applyProjectBundle (REQ-a-load-lands-with-its-clips):
         decodeClipsInOrder: ctx.decodeAudioData(clip.data.slice().buffer), one at a time
         -> superseded (applyToken moved, or stale())? apply nothing
         -> SongSession.applyWithUndo(file, verb, decoded): apply, then in the same call
            sampler.setBuffer and ALWAYS setSampleName (the song's own name, or the
            zip entry name as fallback) — its meta event is what tells the sampler
            panel to drop the .needs-reload hint now the buffer is live
         -> Song.saveSlot (JSON only — REQ-slots-stay-json-only)
         per-clip decode failures collect into ONE alert after the apply
help copy (onboarding.md): the song.export / song.import topics in
  src/ui/onboarding/help-content.ts describe the chooser and the zip import
demo zips (song.ts + the song-panel demo row + demo-loader.ts):
  ZIP_DEMOS from import.meta.glob('./demos/*.websynth.zip', { query: '?url' })
  name = DEMO_INDEX[file] (clean:demos reads it out of the zip); the basename
    mangle is only the fallback (REQ-zip-demos-auto-register)
  one button per entry, sorted with every other demo by display name
    (compareSongNames) — NOT last (testid song-demo-<name>)
  click -> fetch(url) + import(project) -> parseProjectZip -> applyProjectBundle
  Song.list() stays sync and loadSlot() JSON-only, and list() omits zip demos entirely
    (a project bundle is not a song file)
  loadDemo(name) is async and RESOLVES WHEN APPLIED — it dispatches built-in /
    JSON drop-in / zip; callers that act on the loaded song (the guided tour, the
    empty-play modal) await it (song-mode.md REQ-drop-in-demos-are-fetched-on-click)
```

### Persistence

```yaml
file:  "<name>.websynth.zip" (download only)
NOT persisted: the zip itself — localStorage slots stay JSON (REQ-slots-stay-json-only); decoded
               buffers stay session-only exactly as before (sampler.md REQ-only-sample-filenames-persist)
```

## Scenarios (BDD)

```gherkin
Scenario: Export a project and re-import it in one step
  Given a WAV loaded into sampler slot 0
  When the user exports a Project (WAV) and re-imports the downloaded zip
  Then the song applies AND slot 0 is named without the needs-reload hint
# pinned by: e2e/export-project.spec.ts, tests/state/project.test.ts

Scenario: A zip demo clicked mid-play plays its first bar's clips (REQ-a-load-lands-with-its-clips, regression #213)
  Given a playing transport and a zip demo whose sampler fires a clip on step 0
  When the demo is clicked and its clips take longer to decode than the look-ahead
  Then nothing is applied until every clip has decoded, and the apply installs the
    buffers in the same call, so step 0 of bar 1 finds its slot filled
# pinned by: tests/ui/song-io.test.ts

Scenario: A newer load during the decodes applies nothing (REQ-a-load-lands-with-its-clips, edge)
  Given a project bundle whose clips are still decoding
  When another song is applied before the last decode resolves
  Then the bundle's song is never applied and none of its buffers lands
# pinned by: tests/ui/song-io.test.ts

Scenario: Project row is disabled with no sampler audio
  Given a fresh boot with no sampler slots loaded
  When the user clicks Export
  Then the modal's Project row is disabled and shows the explanation note,
    and confirming exports the plain .websynth.json
# pinned by: e2e/export-project.spec.ts

Scenario: The zip embeds the canonical compact song JSON unchanged
  Given a captured SongFile
  When buildProjectZip runs
  Then the song.json entry's text equals Song.toJSON(file)
# pinned by: tests/state/project.test.ts

Scenario: A hand-re-zipped project still imports (edge)
  Given a project zip whose entries are nested one folder deep with trailing bytes
  When parseProjectZip runs
  Then song.json is found by basename and clips match by the samples/<slot>- pattern
# pinned by: tests/state/project.test.ts, tests/utils/zip.test.ts

Scenario: The Blob shapes write and read the same archive (REQ-one-codec-two-shapes)
  Given the same entries
  When one archive is written with zipWrite and one with zipBlob
  Then the bytes are equal, and openZip reads each entry zipRead reads
  And openZip refuses what zipRead refuses, at the limits it was given
# pinned by: tests/utils/zip.test.ts

Scenario: A missing or undecodable clip degrades to needs-reload (failure)
  Given a project zip whose sampleNames name a slot with no clip entry
  When the project is imported
  Then the song applies, the slot keeps its name, and the needs-reload hint shows
# pinned by: tests/state/project.test.ts (a clip-less slot or out-of-range clip
#   never fails the parse); the hint itself is the sampler panel's existing
#   name-without-buffer behaviour (sampler.md REQ-only-sample-filenames-persist) — e2e/export-project.spec.ts
#   asserts its absence when clips DO decode

Scenario: Corrupt zips are rejected with a typed error (failure)
  Given bytes with a bad CRC, an unknown compression method, or a zip64 EOCD
  When zipRead runs
  Then it throws ZipError (and the import UI shows the alertDialog bullet list)
# pinned by: tests/utils/zip.test.ts

Scenario: A zip bomb is refused before it is materialized (v5)
  Given an entry whose declared size — or whose actual inflate — exceeds
    MAX_ZIP_ENTRY_BYTES
  When zipRead runs
  Then it throws ZipError without buffering the full output
  And a central directory declaring more than MAX_ZIP_ENTRIES is refused up front
  And entries summing past MAX_ZIP_TOTAL_BYTES are refused part-way through
# pinned by: tests/utils/zip.test.ts

Scenario: MP3 clip encoding falls back to WAV at unsupported rates (edge)
  Given a CapturedAudio at a sample rate lamejs cannot handle
  When encodeClip(a, 'mp3') is awaited
  Then the returned ext is 'wav' (derived from blob.type, never from the request)
# pinned by: tests/state/project.test.ts

Scenario: A mono clip is exported as one channel (v7, REQ-a-mono-clip-exports-as-mono, regression)
  Given a slot whose buffer has two channels with identical samples — a mono
    sample restored from the clip store
  When the project is exported as WAV
  Then its clip is a one-channel WAV, about half the stereo size
  And exported as MP3 it is a one-channel MP3
  And a clip whose channels differ by a single sample is still written as stereo
# pinned by: tests/state/project.test.ts, tests/audio/wav-encode.test.ts

Scenario: A zip demo clicked past while the I/O body loads applies nothing (v9, REQ-file-io-loads-on-first-use, regression)
  Given the song I/O body is not loaded yet, and a zip demo has been parsed
  When a newer load supersedes it while the body is still being fetched
  Then the facade asks the demo's stale check after the body lands
  And the stale demo's song is never applied over the newer one
# pinned by: tests/ui/song-io-stale.test.ts
```

## Tests & verification

- Unit: `tests/utils/zip.test.ts` (CRC vectors, stored+deflate round-trips,
  determinism, trailing garbage, truncation/bad-CRC/unknown-method → `ZipError`),
  `tests/state/project.test.ts` (layout, sanitization, nested folders, error paths,
  `sniffImportKind`, `encodeClip` ext), `tests/audio/transport/sync/webrtc-signaling.test.ts`
  (unchanged — guards the compression extraction) — `npm test`
- E2E: `e2e/export-project.spec.ts` (disabled row + JSON export; WAV round-trip via
  download.path() re-import) — `npm run e2e`
- Typecheck: `npm run typecheck`

## Open questions / future

- Embedding slot trim/edit metadata alongside clips would need a manifest entry —
  keep it additive if it ever lands.
