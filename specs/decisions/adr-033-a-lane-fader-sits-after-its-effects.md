# ADR-033 — A lane's fader sits after its effects, and older songs are upgraded to keep their sound

```yaml
id: adr-033-a-lane-fader-sits-after-its-effects
status: accepted
date: 2026-12-11
deciders: core
related:
  - ../features/channel-strip
  - ../features/song-file
  - adr-006-no-op-param-defaults
  - adr-007-songfile-additive-versioning
  - adr-013-authoring-dialect-input-only
```

## Context / Forces

Each audio lane had one volume (`seq.master`, `drum.master`, `sampler.master`), and
it was a gain at the **head** of the lane's chain. Turning a lane down in the mix
also drove Dirt, the drum compressor and the sampler's Dirt more softly, so it
changed the sound. The synth had no level a *sound* could carry either, and the
factory presets could not be balanced without one. A mixing desk splits these two
jobs: an input gain before the processing, and a fader after it.

The volume ids are stored in every song ever saved. [ADR-007](adr-007-songfile-additive-versioning.md)'s
contract is "additive, optional, defaulted — never repurposed". Moving a stored
key's node changes what an old value means, and some songs with Dirt or the drum
compressor on would then sound different.

## Decision

Each lane gets a **LEVEL** before its inserts (`mixer.level` for the synth, which
is a patch param in dB; `drum.level`, `sampler.level`). The existing `*.master`
ids become the **fader after the inserts**. Song format **v11** marks the change,
and `upgradeChannelStrips` rewrites every older file on load: the old volume
moves into the LEVEL (where its gain always was) and the MASTER goes to 1. An old
song therefore plays sample-for-sample as before
([channel-strip](../features/channel-strip.md) REQ-an-older-song-keeps-its-sound).

This is the first value-transforming step on the version ladder. It is allowed
here because the transform is **exact** (a pure gain move, so nothing about the
old sound is approximated), it runs at the one door every song passes, and the
old meaning is fully recoverable from the version. A future change that cannot be
expressed exactly still has to be additive.

The authoring dialect is input-only ([ADR-013](adr-013-authoring-dialect-input-only.md))
and always speaks the current meaning, so it stamps v11 whenever its params name a
strip key.

## Alternatives considered

- **Keep the ids where they are and add new post-FX fader ids** — rejected: it is
  additive, but it leaves the stored `*.master` as a pre-FX gain with no knob of
  its own (the Song tab's Vol would move to the new id), so an old song would carry
  an invisible control that shapes its sound. It also leaves the synth without a
  per-sound level, so a third gain would be needed.
- **Move the faders without an upgrade** — rejected: 16 demos run the synth
  through Dirt with `seq.master` below 1, and most run the drum compressor at
  `drum.master` 0.85–0.9. Each of them would drive its effects harder than it was
  mixed with.
- **Make the synth's LEVEL a song param (`seq.level`)** — rejected: the presets
  could not be balanced with it, because a preset carries only patch params, and
  `master.volume` cannot boost.
