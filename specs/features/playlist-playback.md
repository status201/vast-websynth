# Playlist playback

```yaml
id: playlist-playback
status: implemented
version: 2
owner: core
related:
  - playlist             # the model and the surfaces this drives
  - transport            # REQ-a-step-router-can-redirect-the-next-step: the handover is a router
  - transport-loop       # an engaged loop holds the playlist
  - song-mode            # REQ-a-load-lands-on-bar-one: the landing is the one apply funnel
  - unsaved-changes      # REQ-a-load-over-unsaved-work-asks-first
  - project-export       # REQ-a-load-lands-with-its-clips: a prepared song carries its decoded clips
  - sampler              # REQ-a-song-change-fades-outgoing-one-shots
  - midi-input           # REQ-cc11-is-expression: the fade rides master.expression
  - midi-program-change  # what selects a row from a MIDI device
  - ../decisions/adr-037-a-playlist-lands-its-next-song-inside-the-step-router.md
source:
  - src/audio/transport/song-handover.ts       # the engine half: count passes, land on the wrap
  - src/audio/transport/step-router-chain.ts   # the loop and the handover share the clock's one router slot
  - src/audio/engine.ts                        # builds the chain; StudioApi.stepRouterSlot
  - src/ui/playlist/playlist-player.ts         # the UI half: what plays next, prepare, ask, ramps
  - src/ui/panels/song-prepare.ts              # a song fetched and decoded, not yet applied
  - src/ui/panels/song-panel.ts                # binds UiBridge.prepareSong / onSongApplied
  - src/ui/panels/song-session.ts              # onApply
```

## Background / Why

A song never ends: its chains wrap at `songBars()` and play again
([arrangement](arrangement.md)). So a playlist has to say when a song is *done*,
and the moment it changes must be musical — on a bar line, with the next song's
bar 1 exactly where the outgoing song's bar 1 would have been. A load today lands
whenever its fetch and decode finish (a click, a download), which is a cut at a
random moment. This spec is how a playlist moves on: after its passes, on the
song's last bar line, through the same apply every load uses.

## Requirements

- **REQ-one-playlist-is-engaged** — At most one playlist is **engaged**: the one
  whose song is loaded and whose transport (Play, Next, Prev, a row) the player
  last used. Its dock tile is lit and its playing row shows the passes left.
  - Play, Next, Prev or a row tap on a playlist engages it, disengaging any other.
  - A song applied by anything else — Load, a demo button, an import, New, an
    Undo toast — disengages it (REQ-a-load-from-elsewhere-disengages).
  - Stopping the transport, from anywhere, does not: Play on the playlist then
    continues the song it holds.
  - Deleting the engaged playlist disengages it.

- **REQ-play-starts-the-playlist** — Play on a playlist that is not engaged loads
  its first entry (the first of the shuffled order, with Shuffle on) and starts the
  transport. Play on the engaged playlist starts the transport on the song it holds;
  while the transport runs, the same button is Stop, which stops the transport and
  keeps the playlist engaged.

- **REQ-a-song-changes-on-its-last-bar-line** — While the engaged playlist plays,
  its song changes **on the bar line where the song wraps** after its passes
  (REQ-passes-are-counted-at-the-wrap). The handover is a step router
  ([transport](transport.md) REQ-a-step-router-can-redirect-the-next-step): as the
  clock advances to the wrap step it lands the next song — the one apply funnel,
  synchronously — and that song's bar 1 is the very next step emitted, on the
  unchanged grid. Nothing of the outgoing song's next pass is scheduled; its last
  bar and its tails play out. ADR-037 records why it lands inside the router.

- **REQ-passes-are-counted-at-the-wrap** — A pass is counted each time the clock
  crosses the song's end: an advance onto a step that is a multiple of
  `max(1, songBars()) × barTicks`. A song with no chain is one bar long. A seek or
  a restart neither counts a pass nor forgets one; the count starts at zero when a
  song lands, and an edit to the list while it plays (an entry added, Shuffle,
  Repeat) forgets none. The song changes on the first wrap at which its passes are counted
  **and** the next song is ready (REQ-the-next-song-is-prepared-ahead,
  REQ-unsaved-work-is-asked-before-the-change); a wrap at which it is not ready
  plays the song again.

- **REQ-the-next-song-is-prepared-ahead** — As soon as a song lands, the playlist
  **prepares** the next one: reads its slot or fetches its demo, validates it, and
  decodes its clips — everything a load does except the apply. A prepared song
  lands in one synchronous call, so its clips are in their slots for its bar 1
  ([project-export](project-export.md) REQ-a-load-lands-with-its-clips). One song is
  prepared at a time; a change of what is next (an edit to the list, Shuffle,
  Repeat) prepares again.

- **REQ-playback-steps-over-what-will-not-load** — An entry that will not prepare
  — its slot deleted, its demo gone, its fetch or parse failed — is skipped: the
  next one is prepared instead, and a toast names what was skipped. When nothing
  after the playing song will load, the playlist says so and stops advancing; the
  song playing keeps playing — or, with Repeat `off`, it becomes the last song and
  the transport stops at its end. A Next or row tap onto an entry that will not
  load leaves the next song prepared as before.

- **REQ-unsaved-work-is-asked-before-the-change** — Before a song is replaced, the
  session's unsaved work is asked about exactly as for any load
  ([unsaved-changes](unsaved-changes.md) REQ-a-load-over-unsaved-work-asks-first).
  The playlist asks when the transition window opens — `bars` before the landing,
  one bar for a Cut — never at the landing itself, which cannot wait for a dialog.
  A saved session is not asked. While the question is open nothing ramps and the
  song plays on; **Load anyway** lets it change at the next wrap; **Keep editing**
  stops the auto-advance (the playlist stays engaged; Next asks again).

- **REQ-three-transitions** — A playlist's transition is one of three, over `bars`
  bars (1, 2, 4 or 8) before the landing:
  - **Cut**: nothing ramps; the song changes on the bar line.
  - **Sweep**: `transport.bpm` moves in a straight line, written once per 16th,
    from its value when the window opens to the next song's tempo, so the song
    changes at the tempo it lands at.
  - **Fade**: `master.expression` moves in a straight line to 0 over the window;
    the next song lands at 0 and comes back up, over the same number of its own
    bars, to the level it faded from (a CC11 pedal's, not full). It rides expression because expression scales the whole mix and is never
    saved ([midi-input](midi-input.md) REQ-cc11-is-expression): the fade can never
    leave the song changed.
  A hand on the moving param takes it over: a CC11 pedal during a Fade, the tempo
  knob during a Sweep. The ramp lets go where the hand left it, nothing is put back
  for it, and after a taken Fade the next song does not fade in. A window longer
  than what is left of the song starts where it is. A song that faded in gives at
  most half of its playing time, passes included, to each of its two fades, so a Fade
  longer than that is shortened rather than left to meet the other. Next pressed
  while a song still fades in turns it down from where it is, and a cancel then puts
  back the level it was coming up to.

- **REQ-a-cancelled-transition-puts-the-song-back** — A transition that does not
  end in a landing — the transport stopped, the playlist stopped or disengaged,
  Keep editing, a loop engaged or an export begun inside its window, a wrap that
  did not land — puts back the values it moved; no window opens while nothing can
  land: the tempo it swept from and the
  expression it faded from. An outgoing song is never left half-swept, and so
  never reads as unsaved because of a sweep. The tempo is also put back just before
  the landing, so the Undo toast's copy of the outgoing song has its own tempo.

- **REQ-next-and-prev-start-the-transition-now** — Next and Prev on the engaged
  playlist while the transport runs start the transition at once: the song changes
  on the bar line `bars` bars ahead (a Cut: the next bar line). Stopped, or while a
  seek is refused (REQ-no-handover-while-a-seek-is-refused), they load at once, as
  the Load button does. Prev from the first entry plays the first again — or, with
  Repeat `all` or `one`, the last. Next from the last entry with Repeat `off` does
  nothing.

- **REQ-a-row-tap-plays-that-song** — A tap on a row of the engaged playlist is a
  Next to that entry; on any other playlist's row it engages that playlist on that
  entry and starts the transport.

- **REQ-a-program-selects-a-row** — A MIDI program change
  ([midi-program-change](midi-program-change.md)) selects a row. It brings the song up
  and leaves the transport as it is:
  - **playing**, the transition starts now and the song changes on the bar line, as for
    Next, even when this playlist was not engaged yet;
  - **stopped**, the song loads and waits for Play. So it does while a seek is refused
    by a slaved clock, transport running or not.
  - The row already playing, or already on its way, is left alone: a DAW sends its
    program again on every start. The playing row called while another is on its way
    calls that one off.
  - A row that will not load is named in a toast and nothing else is loaded in its
    place: the player asked for that song, not for the next one.
  - While the unsaved-work question is open, a program does nothing, so one press
    cannot stack a second question on the first.

- **REQ-shuffle-and-repeat** — **Shuffle** draws a fresh random order of the
  entries when the playlist is engaged with it on, or when it is switched on while
  engaged; the song playing stays first. **Repeat**:
  - `all`: after the last entry, the first. With Shuffle on, the next pass is a
    fresh order, drawn once and kept, that never opens with the song that closed
    the last one, so every song plays once per pass and none twice running;
  - `one`: the song playing repeats; passes are ignored, Next and Prev still move;
  - `off`: after the last entry's passes, the transport stops at its last bar line
    instead of wrapping (the step is never emitted, as `limitSteps` stops), and
    the playlist disengages, so Play starts it from the top.

- **REQ-a-loop-holds-the-playlist** — While the [transport loop](transport-loop.md)
  is engaged, the loop routes first: a wrap it makes is not the song's, so no pass
  is counted and nothing lands — the performer's hold wins. Clearing the loop lets
  the count go on.

- **REQ-no-handover-while-a-seek-is-refused** — While `canSeek()` is false (an
  export, a bank render, a slaved clock), the handover counts nothing and lands
  nothing: an export renders the song as a song, and a slave follows its master.

- **REQ-a-load-from-elsewhere-disengages** — The Song panel tells its listeners
  after every apply (`SongSession.onApply`); an apply the playlist did not make
  disengages the playlist, disarms the handover and drops the prepared song.

- **REQ-the-handover-costs-nothing-unless-armed** — The clock has one router slot
  ([transport](transport.md) REQ-a-step-router-can-redirect-the-next-step), shared
  by the loop and the handover through a chain that installs a router only while
  one of them is engaged, and the bare router when only one is. The handover's
  code is not on the boot path: the player builds it, in a slot the Engine hands
  out after the loop's (`StudioApi.stepRouterSlot`), when a playlist first loads.
  With no playlist engaged the transport pays what it paid before; the playlist's own tick listener
  (the windows and the ramps) is subscribed only while it is engaged and the
  transport runs.

## Technical design

### Contract / public interface

```yaml
# src/audio/transport/step-router-chain.ts
StepRouterChain(clock: Pick<Clock, 'setStepRouter'>)
  slot(): (router: StepRouter | null) => void   # in creation order: the first slot routes first
  # A later slot runs only when every earlier one left the step alone.

# src/audio/transport/song-handover.ts
SongHandover:
  arm(plan: HandoverPlan, keepCount?: boolean): void   # replaces any plan; keepCount keeps a wrap plan's passes
  disarm(): void
  readonly armed: boolean
  ticksLeft(): number | null           # 16ths from the clock's step to the next possible landing; null unarmed
  passesLeft(): number | null          # a wrap plan's passes still to play, this one included
  setPasses(n: number): void           # an edit to the playing entry's passes, kept on the armed plan
SongHandoverDeps: { clock; setRouter; songBars(); canSeek(); loopEngaged(); barTicks() }  # barTicks read live
HandoverPlan:
  { at: 'wrap'; passes: number; land(): boolean }   # true = landed; false = not ready, try the next wrap
  | { at: 'step'; step: number; land(): boolean }   # the bar line at or after `step`
  # land() may also stop the transport (Repeat off) instead of applying a song.
StudioApi.stepRouterSlot(): (router: StepRouter | null) => void   # a slot after the loop's

# UiBridge seams (bound by the Song panel)
UiBridge.prepareSong(ref: SongRef): Promise<PreparedSong | PrepareFailure>
UiBridge.mayReplaceSong(name: string): Promise<boolean>   # SongSession.mayReplace
UiBridge.onSongApplied(cb: () => void): () => void        # SongSession.onApply
PreparedSong: { ref; file: SongFile; bpm: number; land(): void }   # land = applyWithUndo + install clips + the tails
PrepareFailure: { failed: string }                        # why, for the skip toast

# src/ui/playlist/playlist-player.ts (lazy; one per app)
PlaylistPlayer:
  engagedId(): string | null
  playingKey(): string | null          # entryKey of the song it holds
  passesLeft(): number | null
  nextKey(): string | null             # the entry that plays next, prepared ahead
  toggle(id) / next(id) / prev(id) / playEntry(id, key): Promise<void>
  select(id, key): Promise<void>       # a program change: never starts the transport
  onChange(cb): () => void             # engaged, playing row, transition state; after a landing, outside the drain
  onBar(cb): () => void                # each bar line as heard (ui/audible.ts): the passes-left count only
```

### Layer touchpoints & ordering

```yaml
engine: StepRouterChain on the clock; slot 1 = LoopDriver at construction, then any slot handed out by
  stepRouterSlot() — the loop first (REQ-a-loop-holds-the-playlist)
player: builds its SongHandover in a stepRouterSlot() when the playlist runtime first loads
land, inside Clock.route(): prepared.land() -> SongSession.apply -> engine.loop.clear(); engine.seekTo(0)
  -> clock.seek(0) keeps nextStepTime, so step 0 is the next one emitted; the router returns clock.step,
  which equals the counter, so route() makes no second jump
player: arms the handover after every landing (wrap, entry passes; Repeat one arms nothing); a tick
  listener while engaged + playing opens the transition window from ticksLeft(), asks, then ramps
```

### Persistence

None: engagement, the shuffled order, the counted passes, the prepared song and the
values a transition moved live in memory only.

## Scenarios (BDD)

```gherkin
Scenario: The song changes on its wrap after its passes (REQ-a-song-changes-on-its-last-bar-line, REQ-passes-are-counted-at-the-wrap)
  Given a 2-bar song in 4/4 and a handover armed for 2 passes
  When the clock plays 4 bars
  Then land ran once, as the clock advanced onto step 32
  And the next step emitted is 0, at the grid time step 32 would have had
# pinned by: tests/audio/transport/song-handover.test.ts

Scenario: A wrap that is not ready plays the song again (REQ-passes-are-counted-at-the-wrap)
  Given a handover armed for 1 pass whose land returns false the first time
  When the clock plays two passes
  Then land ran at both wraps and landed at the second
# pinned by: tests/audio/transport/song-handover.test.ts

Scenario: An engaged loop holds the playlist (REQ-a-loop-holds-the-playlist)
  Given a handover armed for 1 pass and a loop over the song's last bar
  When the clock plays 8 bars
  Then land never ran
# pinned by: tests/audio/transport/song-handover.test.ts

Scenario: An export plays through (REQ-no-handover-while-a-seek-is-refused)
  Given a handover armed for 1 pass and canSeek() false
  When the clock crosses the wrap
  Then land never ran and no pass was counted
# pinned by: tests/audio/transport/song-handover.test.ts

Scenario: The router slot is free with nothing engaged (REQ-the-handover-costs-nothing-unless-armed)
  Given no loop engaged and no handover armed
  Then the clock has no step router
  When only the handover is armed
  Then the clock's router is the handover's own
# pinned by: tests/audio/transport/step-router-chain.test.ts

Scenario: Play starts the playlist on its first song (REQ-play-starts-the-playlist)
  Given a playlist A, B with nothing engaged
  When Play is pressed
  Then A lands, the transport runs and B is being prepared
# pinned by: tests/ui/playlist-player.test.ts, e2e/playlist.spec.ts

Scenario: Unsaved work is asked before the change, and Keep editing holds (REQ-unsaved-work-is-asked-before-the-change)
  Given the engaged playlist playing A with an edit made to it
  When its transition window opens
  Then the unsaved-changes question is asked once
  When Keep editing is chosen
  Then A keeps playing past its wrap and nothing is armed
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A sweep reaches the next song's tempo, and a cancel puts it back (REQ-three-transitions, REQ-a-cancelled-transition-puts-the-song-back)
  Given A at 100 bpm, B at 120 bpm, a 2-bar Sweep
  When A's window opens and one bar plays
  Then transport.bpm is near 110
  When the transport is stopped
  Then transport.bpm is 100
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A fade lands at zero and comes back up (REQ-three-transitions)
  Given a 1-bar Fade from A to B
  When A's last bar plays and B lands
  Then master.expression reached 0 by the landing and is 1 again one bar into B
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A Fade longer than half the song leaves no jump (REQ-three-transitions, regression #257)
  Given 2-bar songs and a 4-bar Fade
  When the second song plays through
  Then it comes up to full over its first bar and goes down to 0 over its last
  And the third lands at 0 too
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Next during a fade-in goes down from there (REQ-three-transitions, edge)
  Given a song half way up its fade-in
  When Next is pressed
  Then the level never jumps, and a stop before the landing puts it at full
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A pedal takes a Fade over (REQ-three-transitions)
  Given the engaged playlist fades over 2 bars and the fade has begun
  When a CC11 pedal sets expression to 0.8
  Then expression stays at 0.8, and after the landing the next song does not fade in
# pinned by: tests/ui/playlist-player.test.ts

Scenario: The tempo knob takes a Sweep over (REQ-three-transitions)
  Given the engaged playlist sweeps from 100 to 120 BPM and the sweep has begun
  When the tempo is set to 90 and then the transport stops
  Then the tempo stays at 90
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A Fade comes back up to the player's level (REQ-three-transitions)
  Given a CC11 pedal holds expression at 0.6 and the engaged playlist fades over 1 bar
  When the next song lands and its fade-in ends
  Then expression is 0.6
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A loop inside a Fade's window puts the level back (REQ-a-cancelled-transition-puts-the-song-back)
  Given the engaged playlist's fade has begun
  When a loop is engaged over the song's middle bars
  Then expression returns to 1 and stays there while the loop holds the song
# pinned by: tests/ui/playlist-player.test.ts

Scenario: An edit while a song plays forgets no pass (REQ-passes-are-counted-at-the-wrap)
  Given the song playing is × 4 with 2 passes left
  When a song is added after it
  Then 2 passes are still left
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Next while playing lands on the next bar line (REQ-next-and-prev-start-the-transition-now)
  Given the engaged playlist playing A mid-bar with a Cut
  When Next is pressed
  Then B lands as the clock reaches the next bar line
# pinned by: tests/ui/playlist-player.test.ts, e2e/playlist.spec.ts

Scenario: A program loads a song without starting it (REQ-a-program-selects-a-row)
  Given a playlist A, B with nothing engaged and the transport stopped
  When B is selected
  Then B lands, the playlist is engaged and the transport is still stopped
# pinned by: tests/ui/playlist-player.test.ts, e2e/midi-program.spec.ts

Scenario: A program changes song on the bar line (REQ-a-program-selects-a-row)
  Given the transport plays mid-bar, with this playlist engaged on A or with none engaged
  When B is selected
  Then B lands as the clock reaches the next bar line, and the transport never stopped
# pinned by: tests/ui/playlist-player.test.ts

Scenario: The same program again changes nothing (REQ-a-program-selects-a-row)
  Given the engaged playlist plays A
  When A is selected
  Then nothing lands before A's own wrap
  When B is selected, and A again before the bar line
  Then A keeps playing
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A program whose song is gone loads nothing else (REQ-a-program-selects-a-row)
  Given a playlist A, B, C whose B will not load, stopped
  When B is selected
  Then a toast names B and nothing lands
# pinned by: tests/ui/playlist-player.test.ts

Scenario: One question at a time (REQ-a-program-selects-a-row)
  Given unsaved work, and B selected with the question open
  When C is selected
  Then no second question is asked, and Load anyway lands B
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Repeat off stops at the end (REQ-shuffle-and-repeat)
  Given a one-song playlist with Repeat off, playing
  When the song's pass ends
  Then the transport stops at the wrap and the playlist is no longer engaged
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Shuffle keeps the playing song first (REQ-shuffle-and-repeat)
  Given the engaged playlist playing C of A, B, C, D
  When Shuffle is switched on
  Then the order starts with C and holds each entry once
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A dead entry is skipped (REQ-playback-steps-over-what-will-not-load)
  Given a playlist A, B, C whose B fails to prepare
  When A lands
  Then C is prepared and a toast names B as skipped
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Shuffle with Repeat all plays each song once per pass (REQ-shuffle-and-repeat)
  Given four one-bar songs with Shuffle and Repeat all
  When eight songs have landed
  Then each pass of four holds every song once, and no song plays twice running
# pinned by: tests/ui/playlist-player.test.ts

Scenario: Nothing else will load (REQ-playback-steps-over-what-will-not-load)
  Given the engaged playlist plays A, and B and C will not load
  Then a toast says nothing else would load, and A keeps playing
  And with Repeat off and only B after A, the transport stops at A's end
  And where only C will not load, a row tap onto C leaves B prepared
# pinned by: tests/ui/playlist-player.test.ts

Scenario: A load from elsewhere disengages (REQ-a-load-from-elsewhere-disengages)
  Given the engaged playlist playing A
  When a demo button loads another song
  Then no playlist is engaged and the handover is disarmed
# pinned by: tests/ui/playlist-player.test.ts
```

## Tests & verification

- Unit: `tests/audio/transport/song-handover.test.ts`, `tests/audio/transport/step-router-chain.test.ts`,
  `tests/ui/playlist-player.test.ts` — `npm test`.
- E2E: `e2e/playlist.spec.ts` — `npm run e2e`.
- **By ear** ([ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md)), Firefox then
  Chrome: a Cut between demos at different tempi, a 4-bar Sweep, a 2-bar Fade, and a
  zip demo into a JSON demo with no missed downbeat. `bench:audio` cannot drive a song
  change, so this is a hands-on listen.
- The landing's cost: `performance.now()` around `land()` for the heaviest demo stays
  well under the look-ahead (100 ms; 200 ms on the weak tier).
