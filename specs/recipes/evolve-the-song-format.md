# Recipe — evolve the song format (versioning)

```yaml
id: evolve-the-song-format
status: implemented
version: 9
owner: core
related:
  - song-mode
  - step-settings
  - song-authoring-dialect
source:
  - src/state/song-version.ts            # SONG_VERSION + KNOWN_SONG_VERSIONS (the one constant)
  - src/state/song.ts                    # SongFile, capture/apply/fromJSON
  - src/state/patterns.ts                # PatternStore.restore
  - src/state/pattern-model.ts           # StepSettings, TRIGGER_CELL_DEFAULTS, the cell types
  - src/state/limits.ts                  # the bound on every value a file can carry
  - src/state/song-author.ts             # the authoring dialect's version ladder
  - public/llms.txt                      # advertises the canonical version to crawling agents
```

How to add fields / a new `version` to the song format **without breaking existing
saved songs or demos**. This is the load-bearing backward-compatibility playbook.

## Background / Why

Users save song files and demos ship as data, so the load path must keep parsing
older files forever. The format has done this nine times; the ladder is
[song-file](../features/song-file.md) REQ-song-file-is-a-versioned-union.
The contract: **additive, optional, defaulted** — never required, never repurposed.

> **Two kinds of bump.** Most add an optional field, which is what the steps below
> walk through. A few instead **widen an existing dimension** — v8 let each machine
> carry 4..8 banks instead of exactly 4 ([banks](../features/banks.md)
> REQ-a-machine-owns-its-bank-count, [ADR-022](../decisions/adr-022-bank-count-is-the-array-length.md)).
> For that kind, steps 2 and 5 are near no-ops (nothing new to declare, nothing new
> to compact — `compactSongForExport`'s bank paths were already length-agnostic
> `.map()`s and needed no edit at all), and **all** the risk lands in step 4b: the
> validator's exact-length checks, the `minItems`/`maxItems` and range bounds in
> both published schemas, the chain-letter regexes, and `llms.txt`'s dimension
> prose. Those last are invisible to every version pin, so a dimension bump owes
> the backstop new assertions of its own — that is what makes the *next* raise a
> one-line change. "Additive" still holds, read as: **a v(N) reader accepts every
> v(<N) file**. A widened range satisfies that; a narrowed one never could.
>
> **The exception: an exact move.** v11, v12 and v14 are the bumps that changed what
> stored values mean. In v11 a param moved in the graph: each lane's `*.master` now sits
> after its effects ([channel-strip](../features/channel-strip.md),
> [ADR-033](../decisions/adr-033-a-lane-fader-sits-after-its-effects.md)). In v12 a
> range widened under values stored normalized: motion on `transport.swing`
> ([ADR-035](../decisions/adr-035-swing-is-bipolar.md)). In v14 a list grew under
> motion that stores a position along it
> ([ADR-042](../decisions/adr-042-a-longer-scale-list-rescales-its-motion.md)). Each is
> allowed only because an older file can be rewritten so it sounds **exactly** as
> before (`upgradeChannelStrips` moves the old value into the new LEVEL;
> `upgradeSwingMotion` rescales the motion value). A widened range alone needs no
> bump, unless something stores a value normalized across it. Such a
> move is one pure function, idempotent, run at every door into the app — the
> validator *and* `Song.apply`, since built-in demos never pass the validator — and
> it returns a file it has nothing to move as it was, so the authoring dialect's
> lowest-version rule still holds. A change that no rewrite can make exact is not a
> format bump; it is a new param. The one exception is v13: it moves a stored
> limiter ceiling of 0 to −1 dBTP (`upgradeLimiterCeiling`), which changes how a hot
> song sounds. The owner chose it deliberately, and
> [ADR-036](../decisions/adr-036-the-master-limiter-holds-true-peak.md) records why.
> Any further inexact rung needs an ADR of its own.
>
> v9 proved it: raising the ceiling from 8 to 16 banks was `MAX_BANK_COUNT`, the
> `SONG_VERSION` bump, the literals in both schemas and `llms.txt` that the
> backstop named, and one new dialect rung (`V8_BANK_CEILING` in
> `src/state/song-author.ts` keeps the old ceiling so the v8 rung still means
> "grown, but within eight"). A *raised* ceiling still owes the bump: without it
> an older build reads a twelve-bank file as corrupt rather than as newer.

## Steps (an additive field bump, e.g. v10 → v11)

### 1. Bump the one constant — `src/state/song-version.ts`

```ts
export const SONG_VERSION = 11;
```

`KNOWN_SONG_VERSIONS` derives from it (`1..SONG_VERSION`), so the validator, the
published schema pin and the authoring guide all move with this single edit. The
module is deliberately **pure and import-free** so `authoring-guide.ts` and the
MCP bundle can read it without pulling in `song.ts`'s `import.meta.glob`.

### 2. Widen the `SongFile` union + add OPTIONAL fields — `src/state/song.ts`

```ts
export interface SongFile {
  // …
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;   // hand-maintained: TS can't derive it from a number
  myNewThing?: SomeShape;   // optional, so v1..v10 files still satisfy the type
}
```

`Song.capture(...)` already writes `SONG_VERSION`, never a literal — nothing to do
there. If the new field lives in its own store (like `xy`), thread it in as an
optional `capture(...)` arg and include it only when passed, mirroring the `xy`
precedent.

### 3. Leave `fromJSON` / `parse` alone

Both run the full `validateSongFile` check, and its accepted versions are
`KNOWN_SONG_VERSIONS` — already widened by step 1. (`fromJSON` is also
canonical-only: it never expands the authoring dialect.) What they *do* owe is a
validator rule for the new field, which is step 4b.

### 4. Read new fields with fallbacks in `apply()`

`Song.apply` already does `bus.resetDefaults()` then `bus.restore(file.params)`
(so params an old file omits revert to defaults). Read your new field with a
default (the `xy` field does `xyStore?.set(file.xy ?? XY_DEFAULT_ASSIGN)`):

```ts
applyMyNewThing(file.myNewThing ?? DEFAULT_MY_NEW_THING);
```

### 4b. Let it survive the compaction boundary + validator + the published docs

Six more places must learn the field or it is silently dropped / rejected / or the
docs go stale (they fell a version behind **twice** — song-file.md REQ-song-file-is-a-versioned-union). The last
two bullets each record a miss that really happened here, so read them as history
rather than as caution:

- `compactSongForExport` (`src/state/serialize.ts`) — copy the field through when
  present (it drops unknown keys), else it never reaches disk.
- `validateSongFile` (`src/state/song-validate.ts`) — validate the new field **only
  when present** (path-prefixed message), so older files still pass. The `version`
  set needs no edit: it reads `KNOWN_SONG_VERSIONS` from step 1.
- `src/state/limits.ts` — a number a file can carry gets its bound here, once, and
  the validator checks against it; nothing else writes the bound down
  ([untrusted-input](../features/untrusted-input.md) REQ-the-limits-are-one-module,
  REQ-payload-values-are-bounded). v10's sampler step locks added `STEP_PITCH_MAX`
  and `SLICE_MAX`.
- `public/schema/websynth-song.schema.json` — bump `version.enum`, extend the
  `version.description`'s "capture() always writes N" sentence, and add the optional
  property (docs/tooling mirror).
- `public/llms.txt` — it is what crawling agents read, and it states the version in
  **four** places — plus two more that state *dimensions*. Change all of them:
  1. the `websynth-song` bullet under *Song formats* — `` `websynth-song` (vN) ``,
     plus a line saying what the new version added;
  2. the **Formats and versions table** row;
  3. the "all versions 1..N still load" sentence;
  4. the closing "expands to the LOWEST canonical version …, not always N".

  5. the grid-shape line under the `websynth-song` bullet
     (`seqBanks[…][16]`, `drumBanks[…][8][16]`, …);
  6. the **`Dimensions:`** paragraph, which states the counts in prose.

  The v7 bump updated the bullet and left the table advertising v6, because the
  backstop below pinned only the bullet. It now pins all four and counts the history
  list, so a partial edit fails. Sites 5 and 6 are **dimension** text rather than
  version text, so no version pin can see them go stale — v8 added its own
  assertions for them, and a bump that changes a dimension must do the same.

- `src/state/authoring-guide.ts` (which `buildSongPrompt` and the MCP
  `get_song_format` tool both serve) interpolates `SONG_VERSION`, so its version
  literals move on their own — **but that is the trap**, not the safety net. Its
  TOP-LEVEL SHAPE appendix needs its own `// ---- vN …, OPTIONAL ----` block naming
  the new field, and the descending `"version"` comment above it needs a new leading
  clause (`N-1 lacks …`). Interpolation makes the number right while the shape
  underneath it stays a version behind, which reads as *more* trustworthy, not less.
  This is the bullet the v7 bump actually skipped: `seqTranspose` reached the dialect
  section and the schema but never the appendix, so `get_song_format` described a
  "canonical format" missing the entire v7 addition.

**`tests/state/authoring-docs.test.ts` is the backstop for this whole step**: it
pins the schema enum, the schema description, **all four** `llms.txt` sites and every
canonical example in the authoring guide to `SONG_VERSION`; separately asserts
that the *superseded* version survives nowhere outside the history list; and — since
none of those could see the v7 miss — asserts that **every top-level property the
published schema declares is named in the appendix**. If you skip a bullet here, that
suite fails — trust it rather than your memory of this list.

### 4c. Teach the authoring dialect the new field

The compact author format ([song-authoring-dialect.md](../features/song-authoring-dialect.md))
expands to the **lowest** canonical version that can hold what was authored — *not*
the latest (its REQ-the-emitted-version-is-the-lowest-that-fits) — so a format change usually touches it too:

- `src/state/song-author.ts` — accept/expand the new field (or deliberately leave
  it canonical-only and reject it with a clear error). If you do accept it, add a
  **new top rung** to the version ladder (`… ? 11 : <the old ladder>`); never
  replace an existing rung with `SONG_VERSION`, or every simple author song
  silently jumps version and old expectations break.
- `public/schema/websynth-song-author.schema.json` — mirror the dialect change;
  `tests/state/authoring-docs.test.ts` pins its dimensions against `patterns.ts`.
- `src/state/authoring-guide.ts` — document it in the COMPACT AUTHOR FORMAT
  section (the prompt + MCP guide come from here).

### 5. New step-cell fields → defaults under

If you add a field to a step cell, add it to `StepSettings` /
`TRIGGER_CELL_DEFAULTS` (`src/state/pattern-model.ts`, which `patterns.ts`
re-exports). A field only one machine's cells carry gets that machine's own
defaults object, as v10's `pitch` and `slice` did with `SAMPLER_STEP_DEFAULTS`.
`PatternStore.restore` spreads defaults
**under** incoming cells (`Object.assign(dst, DEFAULTS, cell)`), so legacy cells
gain the field and sound unchanged. The export side mirrors this: the
default-sparse serializer (`compactSongForExport`, `src/state/serialize.ts`) drops
the field whenever it equals the default — so teach the matching `compact*Cell`
helper about it (and decide whether it's safe to drop for the **seq** shape, whose
`restore` only spreads `SEQ_EXTRA_DEFAULTS`). See
[ADR-011](../decisions/adr-011-export-precision-and-default-sparse-serialization.md).
After changing the format, re-run `npm run clean:demos`.

## Gotchas

- **Never** make a new field required, and **never** remove or repurpose an existing
  field's meaning — that breaks old files. The one way round it is an exact move on
  load (above), with an ADR saying why.
- Add a regression test that applies a `v2` (and `v1`) fixture under the new code.
- **Never hardcode the canonical version** anywhere but `song-version.ts` and the
  `SongFile` union. Both drift sites this recipe has actually suffered were literals:
  the authoring guide's example block, and the MCP `expand_song` tool description
  (which agents read). Interpolate `SONG_VERSION`, or don't name a version at all.
- Committed demos keep the version they were saved at — that spread is
  the backward-compat coverage, not drift. Don't "fix" it; `npm run clean:demos`
  re-canonicalizes content, not versions.

## Scenarios (BDD)

```gherkin
Scenario: An old file still loads under the new version
  Given a prior-version SongFile without the new field
  When apply() runs on the new code
  Then it parses, the new field uses its default, and prior content is unchanged
# pinned by: tests/state/song.test.ts (v1/v2/v3 apply cases)

Scenario: The published docs never fall behind the constant
  Given SONG_VERSION was bumped but a doc still names the old version
  When the suite runs
  Then tests/state/authoring-docs.test.ts fails, naming the stale artifact
# pinned by: tests/state/authoring-docs.test.ts ('the published canonical version')

Scenario: A new field reaches the authoring guide's canonical appendix
  Given a new optional field was added to the published song schema
  And the authoring guide's TOP-LEVEL SHAPE was not given its "---- vN ----" block
  When the suite runs
  Then tests/state/authoring-docs.test.ts fails, naming the field the appendix omits
  And it fails even though every interpolated version literal already reads N
# pinned by: tests/state/authoring-docs.test.ts
#            ('names every field of the published schema in its canonical appendix')
```

## Tests & verification

- `tests/state/song.test.ts` (extend with a prior-version fixture),
  `tests/state/patterns.test.ts`. `npm test` / `npm run typecheck`.
