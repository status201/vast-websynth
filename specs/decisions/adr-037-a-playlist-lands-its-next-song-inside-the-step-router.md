# ADR-037 — A playlist lands its next song inside the step router

```yaml
id: adr-037-a-playlist-lands-its-next-song-inside-the-step-router
status: accepted
date: 2026-12-13
deciders: core
related:
  - ../features/playlist-playback
  - ../features/transport
  - ../features/transport-loop
  - ../features/song-mode
```

## Context / Forces

A playlist changes song on the bar line where the outgoing song wraps (issue
#212). The clock hands every 16th to the machines up to the look-ahead early
(100 ms, 200 ms on the weak tier), so "on the bar line" means: before the clock
emits the wrap step, the incoming song must already be applied — its params, its
chains, its clips — and the clock must be at its step 0. Applying a song is
UI-layer work (`SongSession.apply`: one-shot fade, `Song.apply`, the pinned sound,
loop clear, `seekTo(0)`, the baseline). The clock is audio-layer and must not call
the UI (architecture REQ-ui-and-audio-never-call-each-other).

## Decision

The handover is a **step router** ([transport](../features/transport.md)
REQ-a-step-router-can-redirect-the-next-step) armed by the UI with a `land()`
callback, and it calls that callback **synchronously, inside the clock's drain**,
as the counter advances onto the wrap step. `land()` runs the ordinary apply
funnel; its `seekTo(0)` is a plain `clock.seek(0)`, which keeps `nextStepTime`,
so the incoming song's step 0 is the very next step emitted on the unchanged grid.
The router then returns the clock's step, which already equals the counter, so no
second jump is made.

The UI never reaches into the clock: the engine hands out a router slot after the
loop's (`StudioApi.stepRouterSlot`), and the playlist's lazy `SongHandover` sits in
it, so none of it is on the boot path. The song is
**prepared** (fetched, validated, clips decoded) well before, so `land()` does only
the synchronous part, and it returns `false` — "not ready, try the next wrap" —
whenever the song or the unsaved-work answer is not there yet.

The clock's one router slot is shared through a `StepRouterChain`: the loop first
(a loop is the performer's hold), the handover second, and the bare router
installed when only one is engaged, so an idle transport pays nothing new.

## Alternatives considered

- **Apply from a timer aimed at the bar line's audio time** — rejected: a
  main-thread timer fires late by an unbounded amount under load, and the clock has
  usually emitted the wrap step (and more) by then, so the outgoing song's next bar
  would start before the switch — the click-at-a-random-moment problem the playlist
  exists to remove.
- **`Clock.seekAt` (a scheduled jump) plus an apply when it lands** — rejected:
  the jump moves the counter but the apply would still come from a listener that
  runs after the step's fan-out, so the first step of the new song would be played
  with the old song's patterns.
- **`limitSteps` to stop, apply, restart** — rejected: a restart re-origins the
  grid (`start()`), so the downbeat drifts by the time the apply takes, and stop
  listeners release notes and restore motion baselines — audible as a gap.
- **Give the clock a song model** — rejected: the clock knows no bars or songs
  (transport.md), and the loop already proved the router is the seam for "where
  does the next step go".

## Consequences

- The apply now runs inside the drain. The router runs just after the wrap's last
  16th is emitted, so the incoming step 0 is still a look-ahead plus one 16th away
  (about 200 ms at 120 BPM, 300 ms on the weak tier): that is the landing's budget.
  Measured with `performance.now()` around `land()` on a desktop, dev build: 54–72 ms
  for the zip demo and the largest JSON demo. A landing over the budget makes the
  first steps of bar 1 late, never lost (the drain catches up).
- A second router owner would be a third slot in the chain, in an order decided
  here, not a new clock API.
