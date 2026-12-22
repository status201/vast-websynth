# ADR-039 — A workspace is a raw snapshot of the stores, and importing one replaces

```yaml
id: adr-039-a-workspace-is-a-raw-snapshot-that-replaces
status: accepted
date: 2026-12-22
deciders: core
related:
  - ../features/workspace
  - ../features/storage-keys
  - ../features/untrusted-input
  - adr-007-songfile-additive-versioning
```

## Context / Forces

Issue #240 asks for one file that carries everything a player has in this browser to
another device, and still opens in later versions. The app keeps that in two stores,
`localStorage` and one IndexedDB store, under about thirty kinds of key that grow with
every feature. Every reader of those keys already validates what it finds and upgrades
older values, because a stored value is untrusted input.

## Decision

A workspace file is a **raw copy** of the two stores: each key with its stored string,
each clip with its bytes, and a small manifest. Importing one **replaces** this
browser's work, after a review, in one all-or-nothing swap, and reloads.

The format's own `version` covers only the container. What is inside keeps the
versions it already has, so opening an old workspace is the same event as opening the
app on an old browser profile.

## Alternatives considered

- **A folder per kind (`presets/`, `songs/`, `settings.json`)**, as the issue sketched.
  Rejected: every feature that stores something would need an export and an import half
  here, and one that forgot would lose data silently, found out only at a restore.
- **Merge on import.** Rejected for a restore: it needs an answer for every song and
  sound that exists on both sides, and for playlists and program numbers that refer to
  them by name. Single songs and banks can already be added one by one.
- **Options for what to export.** Rejected: a partial backup looks like a whole one
  until it is needed.
- **Checksums in the manifest.** Rejected: a zip has a CRC-32 per entry, and the reader
  verifies it.

## Consequences

- **Good:** a new key travels with no change to the workspace code, and upgrades have
  one path.
- **Trade-off:** renaming or reinterpreting a stored key must keep its old reader for
  as long as old workspaces matter. Until now an unused reader could go once browsers
  had moved on.
- **Trade-off:** a new key that holds *work* and not a setting must be added to
  `isWorkKey`, or "Keep mine" would leave it behind.
- **Trade-off:** there is no undo after the reload. The review offers an export first.
