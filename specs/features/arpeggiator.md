# Arpeggiator

```yaml
id: arpeggiator
status: implemented
version: 9
owner: core
related:
  - architecture
  - transport
  - voicing
  - machine-status
  - scale-quantization
  - chord-tools
source:
  - src/audio/transport/arpeggiator.ts
  - src/audio/transport/scale-quantizer.ts   # REQ-arp-pool-is-expanded-then-quantized
  - src/state/params.ts
  - src/audio/engine.ts
  - src/audio/engine-params.ts  # bindMachineParams, called from Engine.subscribeParams
  - src/ui/panels/arp-panel.ts
  - src/ui/machine-status.ts   # readArpStatus / subscribeArpStatus (REQ-armed-arp-is-visible-outside-the-tab)
  - src/state/preset-session.ts  # isPatchParam: the arp is part of a sound (REQ-the-arp-is-part-of-the-sound)
```

A held-note arpeggiator that owns note triggering while engaged and can auto-start
the transport.

## Background / Why

When the arp is on, raw key/MIDI presses shouldn't sound directly — the arp must
own the schedule and emit timed notes on each clock tick. So the engine suppresses
note passthrough (`passthroughSuppressed`) and the arp tracks held notes itself.
For playability, **holding a key with the arp engaged starts the transport**, and
releasing the last key stops it again (only if the arp was what started it).

## Requirements

- **REQ-arp-takes-over-the-note-stream** — While enabled, key/MIDI presses are
  suppressed at the engine; the arp generates timed notes on `clock.onTick`.
- **REQ-held-notes-keep-press-order** — Held notes are tracked in **press
  order**; patterns reorder them. A note leaves the pool when the **last** source
  holding it lets go, by the same rule as the passthrough ([voicing](voicing.md)
  REQ-a-note-sounds-while-any-source-holds-it). Once the pool empties, the next chord
  starts its pattern afresh: from the first note, and upwards.
- **REQ-each-arp-note-is-released-once** — Each arp note is released exactly once,
  at `when + cellDur × arp.gate`, scheduled with its note-on. The voice pool binds
  that release to the note's own voices when it is scheduled, so it ends that note
  and no other, even where swing brings the next onset earlier. A second release
  would name a pitch the pool has already forgotten, and so cut whatever holds that
  pitch by then, such as a sequencer note ([sequencer](sequencer.md)
  REQ-a-released-note-is-not-released-again).
- **REQ-the-cursor-is-bounded-by-the-live-pool** — (v5) **The pattern cursor is
  bounded by the pool it is about to read, not the one it last walked.**
  The pool is rebuilt every note from the held keys × octaves, so it **shrinks
  the moment a key is released** — while `cursor` keeps whatever value the
  previous, larger pool left it at. It is reset only when *every* key goes
  (REQ-held-notes-keep-press-order's `heldOrder` emptying), which is exactly the
  case that does not matter.

  Every pattern but one reads `pool[cursor % pool.length]`, so the stale cursor
  is harmless. **Up-down** was the exception: it indexes `pool[cursor]` directly,
  because its bounce needs a real position rather than a wrapped one. Hold four
  notes, let it bounce out to the top, release two, and the next note reads past
  the end.

  That is not a silent miss. `pool[i]!` hands `undefined` onward, and
  `Voice.noteOn` computes `clamp((note - 60) / 48, -1, 1)` — `clamp` returns
  `NaN` for `NaN` (both comparisons are false) — so an `AudioParam` receives
  `NaN` and **throws**, an `AudioParam` value being a WebIDL *restricted*
  double. The clock's listener isolation
  ([transport](transport.md) REQ-a-subscriber-may-not-wedge-the-transport)
  catches it, so the audible symptom is one dropped note and a single console
  error rather than a dead transport — which is precisely why it survived: the
  layer that makes it survivable also makes it quiet.

  So up-down re-clamps into the live pool *before* it reads, reversing at the
  new top exactly as it would have at the old one.

- **REQ-a-held-key-starts-the-transport** — Holding a key auto-starts the
  transport; releasing the last key auto-stops it — but only if the arp started
  it (`startedTransport`).
- **REQ-an-external-stop-clears-ownership** — If the transport stops by other
  means (Play, panic, export), the arp resets its auto-start ownership.
- **REQ-a-held-chord-changes-hands** — **Switching the arp while keys are held
  hands them over; it never drops them.** The arp tracks the held keys (press
  order, holders, each key's velocity) whether it is on or off, and plays them
  only while on. `arp.on` is applied by `Engine.setArpEnabled`, the one place
  that owns both note paths:
  - **On:** the voices the passthrough is sounding for held keys are released,
    and the keys are already in the arp's pool in press order. A held key starts
    the transport as a fresh press would (REQ-a-held-key-starts-the-transport),
    so the arpeggio begins at once.
  - **Off:** every key still held sounds through the passthrough at once, at the
    velocity it was pressed with, through chord memory and the key as a fresh
    press would. Its holders carry over, so each source's note-off still ends its
    own hold ([voicing](voicing.md) REQ-a-note-sounds-while-any-source-holds-it).
    A transport the arp auto-started stops, as before.

  This matters now that a preset can switch the arp (REQ-the-arp-is-part-of-the-sound):
  auditioning sounds over a held chord is ordinary playing. Panic forgets the
  arp's held keys as it forgets the passthrough's, so a key whose note-off was
  lost cannot come back at the next switch.
- **REQ-armed-arp-is-visible-outside-the-tab** (armed is visible from outside
  the tab, v2) — The Arpeggiator tab carries a status LED lit by `arp.on`.
  Because REQ-arp-takes-over-the-note-stream means an engaged arp takes the
  keyboard away from direct playing and REQ-a-held-key-starts-the-transport
  means a held key can start the transport, "is the arp armed?" is a
  live-performance question that must be answerable without opening the tab. The
  lamp is the tab-bar indicator owned by [machine-status](machine-status.md)
  REQ-the-arpeggiator-tab-has-a-lamp — two states only (`on`/`off`), and the arp deliberately stays out of
  `MachineId`; that spec holds the detail.

- **REQ-a-sub-16th-rate-schedules-its-own-hits** (every rate plays its own rate,
  v3) — The clock ticks in **16ths**, so a rate finer than 1/16 cannot be
  one-hit-per-tick (one hit per tick would make `1/32` audibly identical to
  1/16). A rate finer than a 16th schedules every hit that falls inside the
  tick at its own sample-accurate offset, with the gate measured against that
  shorter cell. `when` is sample-accurate and the scheduler works ahead, so a
  sub-16th hit lands exactly as precisely as a tick-aligned one. The rule is
  general, not a 1/32 special case — it is the lane grid's
  (REQ-the-arp-runs-on-a-lanes-grid).
- **REQ-the-arp-runs-on-a-lanes-grid** — **The arp's hits fall exactly where a
  lane's cells at the same rate would.** It owns a `LaneMeter` set to the
  `LANE_RATES` row named like its `arp.rate` (`ARP_LANE_RATE`), and fires once per
  hit `forEachHit` hands it, at that hit's time, gating a fraction of its cell.
  So the arp gets the instrument's one definition of a rate: the same onsets, the
  same cell length, and **swing on its own grid**
  ([meter](meter.md) REQ-swing-is-computed-on-the-lanes-grid) — a 1/8 arp swings
  its off-beat eighths with the sequencer instead of playing dead straight under
  swung hats, which is what its own `step % division` grid did. At 1/16, and at
  any rate with swing at 0, every hit is where it always was. The arp passes no
  stutter fold and no chain loop: it follows held keys, not a pattern, so only
  the onsets are read, never the cell index.

- **REQ-saved-arp-on-is-armed-not-broken** (`arp.on` in a song is armed, not
  broken, v3) — A song may save `arp.on: 1` while carrying no arp notes of its
  own. The arp is driven by `bus.onNote` — the keyboard and MIDI — and the
  [sequencer](sequencer.md) does **not** route through it, so on autonomous
  playback an armed arp sounds nothing until someone holds a key. **This is the
  design, not a defect**: a saved song is a *stage setup for a player*, not only
  a description of what sounds by itself, and `arp.on` is an invitation to play
  over the running song (`Tosti` and the `1973` project demo both ship this
  way). The same reading covers an effect saved bypassed or at `mix: 0`, waiting
  for the XY pad or a motion lane ([effects](effects.md),
  [motion-sequencer](motion-sequencer.md)). Nothing here is to be "fixed" by
  making the sequencer feed the arp; what was missing was saying so, which is
  why this REQ exists and why the authoring guide states it.

- **REQ-arp-pool-is-expanded-then-quantized** (the pool is chord-expanded, then
  key-quantized, v4) — `fire()` builds its pool from the held set. Two
  transforms now sit on that build: each held note is expanded through chord
  memory ([chord-tools](chord-tools.md) REQ-chord-memory-reaches-the-arp), and every entry is quantized to
  the key **after** the `n + o * 12` octave stacking, so stacked octaves land in
  scale too ([scale-quantization](scale-quantization.md) REQ-exactly-three-quantize-trigger-sites).

  Expansion has to happen **here as well as** in the engine's passthrough, not instead
  of it: REQ-arp-takes-over-the-note-stream means an engaged arp takes the note stream away from the engine entirely,
  so an expansion that only lived in the passthrough would leave the arp playing single
  notes. That duplication is the direct consequence of REQ-arp-takes-over-the-note-stream owning note triggering, and
  it is what lets one finger drive an arpeggiated progression.

  Release safety comes free from the existing shape: each note's release is
  scheduled with its note-on and names the note that was played, so the quantized
  note is what gets released
  ([scale-quantization](scale-quantization.md) REQ-resolve-once-release-the-stored-note). Both transforms are early returns
  at their defaults (`chromatic`, `chord.voicing: off`), so v4 is inaudible until a key
  is chosen.

- **REQ-the-pool-stays-in-midi-range** (v6) — **The pool never leaves the MIDI
  range.** An octave or chord copy that lands above `MIDI_NOTE_MAX` (127) is
  **dropped** from the pool rather than clamped, because clamping would stack
  repeated 127s into the pattern. The run just ends at the top of the range,
  as a hardware arp's does. Only if dropping would leave nothing to play (a held
  127 quantized upward) does the pool become `[127]`. With nothing dropping notes, a
  note held at 120 with `arp.octaves` at 4 scheduled MIDI 156, about 67 kHz. The
  oscillator aliased above Nyquist and key tracking threw the filter just as
  far ([untrusted-input](untrusted-input.md) REQ-payload-values-are-bounded keeps every other
  note path inside 0..127).

- **REQ-the-arp-is-part-of-the-sound** — **The arp is part of the sound**, so
  a preset can ship with an arp ready to play (the factory `cascade` does). The
  five `arp.*` params are patch params (`isPatchParam`,
  [presets](presets.md) REQ-a-preset-is-only-a-sound): Save keeps them even
  while `arp.on` is 0, as it keeps a bypassed effect's settings; a load applies
  them; an edit marks the preset selector `*`; and a loaded song's pinned sound
  holds them, so re-selecting an armed demo's sound re-arms it. A song stores
  and restores them as it always has, so the song format does not change.
  A preset holding no arp settings, which is every preset saved before this,
  loads with the arp **off** and its settings at their defaults
  ([presets](presets.md) REQ-loading-a-preset-starts-from-the-default-sound).
  A chord held across that switch keeps sounding
  (REQ-a-held-chord-changes-hands).

## Technical design

### Contract / public interface

```yaml
Arpeggiator:  # src/audio/transport/arpeggiator.ts
  passthroughSuppressed: boolean      # engine reads this to gate note passthrough
  setEnabled(on) / setPattern(i) / setRate(i) / setOctaves(n) / setGate(g)
  heldKeys(): { note, velocity, holders }[]   # press order, tracked on or off (REQ-a-held-chord-changes-hands)
  forgetHeld()                        # panic
  # subscribes to bus.onNote (held set) and clock.onTick (schedule)
Engine.setArpEnabled(on)  # the hand-over between the passthrough and the arp (REQ-a-held-chord-changes-hands)
ARP_LANE_RATE: arp.rate index -> LANE_RATES index, by label (1/4, 1/8, 1/16, 1/32)
lane: LaneMeter                     # the arp's onsets, swing and cell length (REQ-the-arp-runs-on-a-lanes-grid)
# The label arrays live in src/state/params.ts, not on Arpeggiator:
#   ARP_PATTERN_LABELS: ['up','down','updn','rand','play']
#   ARP_RATE_LABELS:    ['1/4','1/8','1/16','1/32']
```

### Data shapes (registry)

```yaml
arp.on:      { discrete, labels: [off, on], default: 0 }
arp.pattern: { discrete, labels: ARP_PATTERN_LABELS, range: 0..4, default: 0 }
arp.rate:    { discrete, labels: ARP_RATE_LABELS, range: 0..3, default: 2 }   # 1/16
arp.octaves: { range: 1..4, default: 1 }
arp.gate:    { range: 0.05..1, default: 0.5 }
```

### Layer touchpoints

```yaml
engine (subscribeParams → bindMachineParams, engine-params.ts):
  arp.on -> engine.setArpEnabled(v >= 0.5) -> hand-over + arp.setEnabled
  arp.pattern/rate/octaves/gate -> setters
note ownership: when enabled, engine routes nothing from bus.onNote to voices;
  the arp's own bus.onNote listener fills the held set
ui: src/ui/panels/arp-panel.ts
```

## Scenarios (BDD)

```gherkin
Scenario: Releasing a key mid-bounce does not read past the pool (v5, regression)
  Given arp.pattern is up-down and four keys are held
  And the cursor has bounced out to the top of the pool
  When two of the keys are released
  Then the next arp note is a real note from the smaller pool
  And no AudioParam is written NaN
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: A new chord starts up-down at the bottom, once (REQ-held-notes-keep-press-order, regression)
  Given arp.pattern is up-down and every key is released while it descends
  When the chord is pressed again
  Then its lowest note plays once, then the next one up
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: Holding a key auto-starts the arp transport
  Given arp.on is 1 and the transport is stopped
  When the user holds a key
  Then the transport starts and the arp plays the held note(s)
# pinned by: tests/audio/transport/arpeggiator.test.ts, e2e/arp.spec.ts

Scenario: Releasing the last key stops the transport it started (edge)
  Given the arp auto-started the transport
  When the last held key is released
  Then the transport stops and ownership resets
# pinned by: tests/audio/transport/arpeggiator.test.ts, e2e/arp.spec.ts

Scenario: Play toggled manually is not auto-stopped (ownership)
  Given the transport was started by the Play button (not the arp)
  When the last arp key is released
  Then the transport keeps running
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: The tab LED shows whether the arp is armed (v2, REQ-armed-arp-is-visible-outside-the-tab)
  Given the Arpeggiator tab is not the active tab
  When arp.on goes to 1
  Then tab-arp's LED lights, without the tab being opened
# pinned by: e2e/machine-status.spec.ts

Scenario: 1/32 plays twice per 16th (v3, REQ-a-sub-16th-rate-schedules-its-own-hits)
  Given arp.on is 1, arp.rate is 1/32 and one key is held
  When a single clock tick is dispatched
  Then two notes are scheduled, the second a half-sixteenth after the first
  And each note's gate is measured against the 1/32 step, not the 1/16
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: 1/32 is audibly different from 1/16 (v3, REQ-a-sub-16th-rate-schedules-its-own-hits, regression)
  Given the same held key and the same number of ticks
  When the rate is 1/32 rather than 1/16
  Then twice as many notes are scheduled
  # the bug: both rates fired once per tick, so the dropdown entry did nothing
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: An armed arp in a loaded song sounds nothing until a key is held (v3, REQ-saved-arp-on-is-armed-not-broken)
  Given a song saved with arp.on 1 and no key held
  When the transport runs
  Then the arp emits no notes
  And holding a key arpeggiates over the running song
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: Stacked octaves are quantized too (v4, REQ-arp-pool-is-expanded-then-quantized)
  Given an active key and arp.octaves is 2
  When a held note is arpeggiated
  Then the octave-stacked copies are in the key, not just the base note
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: One held key arpeggiates a whole chord (v4, REQ-arp-pool-is-expanded-then-quantized)
  Given chord.voicing is triad and one key is held
  When ticks are dispatched
  Then the arp cycles the chord's notes rather than repeating the single held note
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: Octaves past the top of the MIDI range are dropped (v6, REQ-the-pool-stays-in-midi-range, regression)
  Given a note held at 120 and arp.octaves is 4
  When the arp runs through its whole pattern, in every mode
  Then it plays 120 only (132, 144 and 156 are dropped), never a note above 127
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: A 1/8 arp swings its off-beat eighths (REQ-the-arp-runs-on-a-lanes-grid, regression)
  Given arp.rate is 1/8, one key is held and swing is at 100%
  When four ticks are dispatched
  Then the second note lands half an eighth late, where a 1/8 sequencer lane's would
  And with swing at 0 it lands on the straight eighth, as before
  # the bug: the arp counted step % 2 and fired on the even ticks, which swing never moves
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: A key two sources hold stays in the pool until both let go (REQ-held-notes-keep-press-order, regression)
  Given the arp is on and C4 is held by a finger and by the computer key
  When the finger lifts
  Then the arp keeps playing C4 until the computer key lets go too
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: The next arp note does not cut another source's note on the last pitch (REQ-each-arp-note-is-released-once, regression)
  Given the arp played C4, its gate has ended, and the sequencer now holds C4
  When the arp plays its next note
  Then the arp releases nothing but the note it just played, at that note's gate end
  And the sequencer's C4 keeps sounding
# pinned by: tests/audio/transport/arpeggiator.test.ts

Scenario: A preset carries its arp, armed or not (REQ-the-arp-is-part-of-the-sound)
  Given the arp is set to up-down, 1/8, three octaves, gate 0.3
  When the sound is saved with the arp off, and again with it on
  Then each saved preset holds all five arp params
  And loading either one after another preset restores them exactly
# pinned by: tests/state/preset.test.ts

Scenario: A preset without arp settings switches the arp off (REQ-the-arp-is-part-of-the-sound, regression)
  Given the arp is on at 1/32 over four octaves
  When a preset that holds no arp key is loaded
  Then arp.on is 0 and the pattern, rate, octaves and gate are at their defaults
# pinned by: tests/state/preset.test.ts

Scenario: Re-selecting an armed song's sound re-arms the arp (REQ-the-arp-is-part-of-the-sound)
  Given a song saved with arp.on 1 has been applied and pinned
  When a preset without arp settings is loaded, switching the arp off
  And the song's pinned sound is selected again
  Then arp.on is 1 with the song's arp settings
# pinned by: tests/state/song-pin.test.ts

Scenario: Every factory bank pins the arp switch (REQ-the-arp-is-part-of-the-sound)
  Given every factory bank
  Then each one sets arp.on, and one that arms the arp sets all four settings
# pinned by: tests/state/preset.test.ts
Scenario: Switching the arp off mid-hold keeps the chord sounding (REQ-a-held-chord-changes-hands, regression)
  Given the arp is on and C-E-G are held
  When the arp is switched off, by its switch or by a preset without it
  Then C, E and G sound at once through the passthrough, at their press velocity
  And each is released when its key is let go
  # the bug: the held set was emptied and the chord fell silent until re-pressed
# pinned by: tests/audio/engine-arp-handover.test.ts

Scenario: Switching the arp on mid-hold arpeggiates the held chord (REQ-a-held-chord-changes-hands, regression)
  Given C-E-G are held and sounding through the passthrough, with the arp off
  When the arp is switched on
  Then the passthrough's three voices are released
  And the transport starts and the arp plays C, E and G in press order
  # the bug: the arp ignored keys pressed before it came on
# pinned by: tests/audio/engine-arp-handover.test.ts, tests/audio/transport/arpeggiator.test.ts

Scenario: A key two sources hold keeps both holds across the switch (REQ-a-held-chord-changes-hands)
  Given the arp is on and C4 is held by a finger and by the computer key
  When the arp is switched off and the finger lifts
  Then C4 keeps sounding until the computer key lets go too
# pinned by: tests/audio/engine-arp-handover.test.ts

Scenario: Panic forgets what the arp holds (REQ-a-held-chord-changes-hands, edge)
  Given the arp is on and a key's note-off was lost
  When Panic is pressed and the arp is then switched off
  Then nothing starts sounding
# pinned by: tests/audio/engine-arp-handover.test.ts
```



## Tests & verification

- `tests/audio/transport/arpeggiator.test.ts`, `e2e/arp.spec.ts`.
- `npm test` / `npm run e2e`.

## Open questions / future

- ~~The arp and the sequencer both suppress passthrough.~~ Stale: only the arp
  ever did. `Engine.handleNote` gates on `arpPassthroughSuppressed`; the sequencer
  plays its pattern alongside live keys and suppresses nothing. The engine's own
  `passthroughSuppressed` field, which nothing set or read, was removed.
