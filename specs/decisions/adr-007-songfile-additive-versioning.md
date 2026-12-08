# ADR-007 — SongFile additive versioning

```yaml
id: adr-007-songfile-additive-versioning
status: accepted
date: 2026-05-15
deciders: core
related:
  - ../features/song-mode
  - ../features/song-file
  - ../recipes/evolve-the-song-format
```

## Context / Forces

Songs persist as JSON — both in `localStorage` slots (`websynth.song.*`) and as
exported files users keep on disk — and the built-in `DEMO_SONGS` are
hand-authored `SongFile` literals. All of those must **keep loading, and keep
sounding identical, forever**: a user's saved song from an old build can't become
unreadable when the app grows a new subsystem (the sampler was added after the
first song format existed). No-op param defaults
([ADR-006](adr-006-no-op-param-defaults.md)) handle new *scalars*, but new
*structural* sections (whole banks/chains) need a format story too.

## Decision

The `SongFile` format grows **additively** behind a `version` discriminator
(`version: 1 | 2`). v2 adds *optional* `samplerBanks` / `samplerChain` /
`sampleNames`; `Song.fromJSON` accepts both versions unchanged, and
`PatternStore.restore` spreads defaults under incoming cells so a v1 file's plain
`{on, velocity}` drum/sampler cells gain `gate: 1` etc. and sound unchanged. New
fields are always optional and defaulted — never required — so old files load and
new files degrade gracefully. The procedure is captured in
[`recipes/evolve-the-song-format`](../recipes/evolve-the-song-format.md).

## Alternatives considered

- **Breaking schema bumps** (require the new shape) — rejected: it orphans every
  saved song and exported file from before the bump, and breaks the `DEMO_SONGS`
  literals.
- **No version field at all** — rejected: without a discriminator the loader can't
  tell an old file from a new one, so it can't know which fields to default vs
  trust — robust back-compat becomes guesswork.

## Consequences

- **Good:** songs saved by any past build keep loading and sounding the same; one
  `fromJSON` path handles every version; demos stay as plain literals.
- **Trade-off:** new structural fields must always be **optional + defaulted**,
  never required — the format can only grow, and a removed/renamed field needs a
  new version that still reads the old one (see the recipe).

> **Follow-up (2026-07-07):** v3 applied this same contract — the optional `xy`
> field (XY Pad axis assignment, [`features/xy-pad`](../features/xy-pad.md));
> v1/v2 files keep loading with default axes. The decision is unchanged.

> **Follow-up (2026-07-15):** v4 applied it again — the optional `motionBanks` /
> `motionAssigns` / `motionChain` fields
> ([`features/motion-sequencer`](../features/motion-sequencer.md)); v1–v3 files
> keep loading with empty motion state (and `motion.on` defaults to 0, so
> nothing is written). The decision is unchanged.

> **Follow-up (2026-07-27):** two more, both still additive-optional. **v5** —
> `motionTracks`, motion's two extra single-param tracks per bank
> ([`features/motion-sequencer`](../features/motion-sequencer.md) REQ-song-file-v5-adds-motion-tracks); absent
> means the tracks are unassigned and write nothing. **v6** — `seqTracks`,
> sequencer tracks 2-4 ([`features/sequencer`](../features/sequencer.md) REQ-song-file-v6-adds-seq-tracks);
> `seqBanks` keeps its exact v1–v5 meaning (track 1), the new field is **omitted
> entirely** when unused, so a one-track song serializes byte-identically to its
> pre-v6 form. v1–v5 files load as one-track songs. The decision is unchanged.
>
> The follow-ups above lapsed for v5 and v6 until this audit, which is the same
> class of drift the trade-off below warns about: the contract holds in code, but
> the *record* of it has to be maintained deliberately. The mechanical parts are
> now pinned by `tests/state/authoring-docs.test.ts`; this narrative is not.

> **Follow-up (2026-08-09):** **v7** — the optional `seqTranspose`, one semitone
> offset per `seqChain` slot ([`features/arrangement`](../features/arrangement.md)
> REQ-a-seq-slot-carries-a-transpose). Additive in the strictest form the contract allows: it is a **sibling**
> of `seqChain` rather than a field inside `ChainData`, so `steps` keeps its exact
> meaning and no existing reader changes; and it is **omitted entirely when every
> offset is 0**, the same trick v6's `seqTracks` used, so a song that does not
> transpose still serializes byte-for-byte as it did before v7 and still declares
> the lowest version that holds it. v1–v6 files load with every slot at 0 and
> sound identical. The decision is unchanged.

> **Follow-up (2026-09-18):** **v8** — the first bump that adds **no field at
> all**. It widens an existing dimension: each machine's bank array may now be
> 4..8 long instead of exactly 4 ([`features/banks`](../features/banks.md)
> REQ-a-machine-owns-its-bank-count, [ADR-022](adr-022-bank-count-is-the-array-length.md)).
> That reads at first like a breach of "additive, optional, defaulted", so state
> the contract the way v8 satisfies it: **a v(N) reader accepts every v(<N)
> file**. A widened range satisfies that — a four-bank file is still a legal
> eight-bank-capable file and serializes byte-for-byte as it did — while a
> narrowed one never could. The five exact-length checks in `validateSongFile`
> became range checks, which is a relaxation, and no field changed meaning.
> Because nothing is added, `compactSongForExport` needed no edit and a song that
> never grows a machine is unchanged down to the byte but for the version number.
> The bump exists only so an older build says "unsupported song version 8" rather
> than "seqBanks must have 4 banks", which reads like a corrupt file. The decision
> is unchanged.

> **Follow-up (2026-10-02):** **v9** raises the same dimension's ceiling from 8 to
> 16 banks per machine ([`features/song-file`](../features/song-file.md)
> REQ-song-file-v9-raises-the-bank-ceiling) — again no field, again a relaxation,
> again bumped only so an older build names the version instead of a range. The
> decision is unchanged.

> **Follow-up (2026-12-08):** **v10** adds the sampler step locks, `pitch` and
> `slice` ([`features/song-file`](../features/song-file.md)
> REQ-song-file-v10-adds-sampler-step-locks): optional and defaulted, the ordinary
> case. What it settles is *when* an optional field bumps at all. A seq step's
> `bend` went in without one, because an older build that drops it still plays the
> note, only unbent. An older build that drops `slice` plays the whole break on
> every step, which is a different song. So the test is what the older build
> *does* with the file: a field it may lose quietly rides on the current version;
> one whose loss changes what plays bumps, so that build refuses the file by name.
> The decision is unchanged.
