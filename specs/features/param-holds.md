# Param holds (one owner per automated param)

```yaml
id: param-holds
status: implemented
version: 1
owner: core
related:
  - architecture
  - motion-sequencer      # the motion layer
  - motion-lane-mute      # which lane owns a param, inside that layer
  - xy-pad                # the pad layer
  - performance           # the tape layer
  - mute-hold             # a held mute is a touch
  - runtime-performance   # REQ-automation-is-not-an-edit
source:
  - src/state/param-holds.ts            # the records and the rules, pure
  - src/state/params.ts                 # ParamBus owns one and applies its answers
  - src/audio/transport/motion-machine.ts
  - src/audio/transport/performance.ts
  - src/ui/components/xy-pad.ts
  - src/ui/components/knob.ts           # touch / untouch
  - src/ui/components/strip.ts
  - src/ui/components/eq-graph.ts
  - src/ui/components/switch.ts
```

## Background / Why

A param has one slot on the `ParamBus`, and three things move it without meaning to
change the song: a motion lane, the XY Pad and Tape Stop. Each has to put the value
back afterwards. When each kept its own copy of "the value to put back", they recorded
each other's values: a tap on the pad over a playing lane left the pad's value behind
after Stop, and a save stored it. So the bus keeps **one** return value per param and
one order of who is heard ([ADR-040](../decisions/adr-040-one-owner-per-automated-param.md)).

This covers automation only. Modulation sums in the audio graph and never touches the
slot ([ADR-017](../decisions/adr-017-modulation-in-graph.md)).

## Requirements

- **REQ-a-held-param-has-one-home** — While anything holds a param, the bus keeps its
  **home**: the authored value, taken when the first holder claims it. Every holder
  returns to that same home, whatever order they came and went in. A holder never
  records a return value of its own.
- **REQ-the-top-hold-is-heard** — A param has up to three holders, and the live value is
  the topmost one's: **`tape`** (Tape Stop), then **`pad`** (the XY Pad), then
  **`motion`** (the motion sequencer), then home. A holder underneath may keep writing;
  its value is stored and not heard. Letting go drops to whatever is beneath *now*, so a
  release lands on a lane that is still moving, not on where it was.
- **REQ-a-hold-is-not-an-edit** — A hold's writes and its letting go fire the per-param
  listeners (knobs, the audio graph) and never `onChange`. Playing with the pad does not
  mark the sound as edited and does not arm the autosave.
- **REQ-a-hand-on-the-control-beats-motion** — While a control is **touched**, motion's
  writes to its param are refused, and the hand is heard. When the finger lifts, motion
  takes the param back on its next frame. A write with no release to wait for (a wheel, a
  key, a MIDI CC, a menu) counts as a touch for `HAND_IDLE_MS` (500 ms) after the last
  one. There is no setting for this: the pad's HOLD is the way to keep a param.
- **REQ-an-edit-moves-the-home** — A user's `set()` on a held param is an edit of the
  song: it moves home and fires `onChange`. It is heard at once: it ends a pad's hold on
  that param and replaces motion's stored value, so a knob turned while the playing bank
  leaves that param alone stays where it was put. Under `tape` it is not heard until the
  tape lets go, and is then what it lands on.
- **REQ-a-load-ends-the-holds** — A bulk apply (`restore`, `resetDefaults`) sets home and
  is heard at once: it drops the `pad` and `motion` holds on each id it names. Motion
  claims again on its next frame. `tape` stays, because the button is still down. A finger
  still on a control still counts as a touch.
- **REQ-a-capture-stores-the-home** — `snapshot()` reports every held param at its home,
  so a save, export, share link, preset or autosave taken at any moment stores the
  authored value. `get()` stays live.
- **REQ-an-unheld-param-costs-nothing** — With nothing held, a `set()` pays one
  size check. A hold allocates only when a param is first claimed, never per frame
  ([runtime-performance](runtime-performance.md) REQ-no-allocation-in-a-hot-loop), and
  the idle time is a comparison at motion's next write, not a timer.
- **REQ-a-hold-is-dropped-before-the-write** — Letting go removes the hold *before* it
  writes. The write can mute or unmute a motion lane
  ([motion-lane-mute](motion-lane-mute.md) REQ-a-lane-can-mute-another-lane), whose
  handling must not find the hold still there.

## Technical design

### Contract / public interface

```yaml
ParamBus:                       # src/state/params.ts, delegating to ParamHolds
  hold(layer, id, value)        # claim or move; clamped and finite like set(); unknown id: ignored
  letGo(layer, id)              # no-op when that layer does not hold it
  isHeld(layer, id): boolean
  under(layer, id): number      # what letting go would land on now; the live value when unheld
  home(id): number              # the authored value: home when held, else the live value
  touch(id) / untouch(id)       # counted, so two controls on one param nest; untouch ends the idle time too
  set(id, value)                # an edit (REQ-an-edit-moves-the-home)
HoldLayer: 'tape' | 'pad' | 'motion'
HAND_IDLE_MS: 500
```

A control brackets its drag: `touch` on `pointerdown`, `untouch` wherever the drag ends,
including a lost pointer and `destroy()`. A write that belongs to the release (a
spring-back) comes before `untouch`. A press while a drag is still marked live ends that
drag first, also when it is the same pointer: a mouse keeps one id for good, so its next
press after a lost release would otherwise count twice and be let go once.

### Data shapes

```yaml
Hold:                           # one per held param; exists only while a layer holds it
  home: number
  tape | pad | motion: number   # NaN = not holding
  handAt: number                # ms of the last edit
touched: Map<ParamId, count>    # separate: a finger may be down before anything holds the param
```

### Who holds what

| Holder | Layer | Holds | Lets go |
| --- | --- | --- | --- |
| Tape Stop | `tape` | `master.pitchBend` | when the recovery ends |
| XY Pad | `pad` | its two axes, from the first move, and under HOLD the params parked on earlier axes | after the spring-back; under HOLD, when HOLD goes off |
| Motion lanes | `motion` | every param they write | Stop, `motion.on`/`motion.mute`, a lane's mute |

The playlist's Sweep and Fade ([playlist-playback](playlist-playback.md)) are not
holders. They write with `set()` and put their value back themselves.

### Persistence

None. Holds live as long as the gesture or the play session.

## Scenarios (BDD)

```gherkin
Scenario: The pad over a playing lane gives the authored value back (REQ-a-held-param-has-one-home, regression)
  Given filter.cutoff is 80 and a motion lane drives it to 120
  When the pad is tapped at another value and springs back, and the transport stops
  Then filter.cutoff is 80
# pinned by: tests/ui/xy-pad-motion.test.ts, e2e/xy-pad.spec.ts

Scenario: The pad is heard over the lane, and lands on it moving (REQ-the-top-hold-is-heard)
  Given a motion lane driving filter.cutoff
  When the pad holds it and motion keeps writing
  Then the live value is the pad's
  And after the spring-back it is the lane's current value
# pinned by: tests/ui/xy-pad-motion.test.ts, tests/state/param-holds.test.ts

Scenario: A park outlives Stop, and HOLD off goes home (REQ-a-held-param-has-one-home, regression)
  Given filter.cutoff at 80, a lane driving it, and the pad parked on it under HOLD
  When the transport stops
  Then the parked value is still heard
  And HOLD off returns it to 80
# pinned by: tests/ui/xy-pad-motion.test.ts

Scenario: A knob held over a lane is heard until it is let go (REQ-a-hand-on-the-control-beats-motion)
  Given a motion lane driving filter.cutoff
  When its knob is dragged to 55 and kept still for two seconds
  Then every frame leaves it at 55
  And the first frame after the release writes the lane's value
  And Stop returns to 55
# pinned by: tests/ui/xy-pad-motion.test.ts, tests/state/param-holds.test.ts

Scenario: A MIDI CC lets go after the idle time (REQ-a-hand-on-the-control-beats-motion, edge)
  Given a motion lane driving filter.cutoff
  When it is set once with no touch
  Then motion's writes are refused for 500 ms and taken after that
# pinned by: tests/state/param-holds.test.ts

Scenario: A finger down before Play (REQ-a-hand-on-the-control-beats-motion, edge)
  Given a control touched while nothing holds its param
  When motion starts writing that param
  Then the writes are refused until the finger lifts
# pinned by: tests/state/param-holds.test.ts

Scenario: A mouse whose release was lost does not leave the control touched (REQ-a-hand-on-the-control-beats-motion, regression)
  Given a knob or a strip dragged with the mouse, and the pointerup never arrives
  When the same mouse presses it again and lets go
  Then the control is no longer touched, and motion's writes to its param are heard
# pinned by: tests/ui/xy-pad-motion.test.ts

Scenario: A knob turned while no lane is writing its param stays put (REQ-an-edit-moves-the-home)
  Given motion holds a param at a past bank's last anchor and no longer writes it
  When the param is set to a new value and the idle time passes
  Then it stays at the new value, and Stop leaves it there
# pinned by: tests/state/param-holds.test.ts

Scenario: An edit ends a park (REQ-an-edit-moves-the-home)
  Given the pad is parked on filter.cutoff
  When its knob is set to 80
  Then 80 is heard, and HOLD off changes nothing
# pinned by: tests/ui/xy-pad.test.ts, tests/state/param-holds.test.ts

Scenario: A song loaded over a park sounds as authored (REQ-a-load-ends-the-holds)
  Given the pad is parked on filter.cutoff under HOLD
  When a song with filter.cutoff 40 loads
  Then 40 is heard, HOLD stays lit, and HOLD off changes nothing
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Tape Stop over a lane on the pitch bend (REQ-the-top-hold-is-heard, regression)
  Given a motion lane that starts writing master.pitchBend during a Tape Stop dive
  When both write every frame
  Then only the dive is heard
  And after the release and Stop the bend is 0
# pinned by: tests/audio/transport/performance.test.ts

Scenario: A save at any moment stores the home (REQ-a-capture-stores-the-home, regression)
  Given filter.cutoff at 80 with the pad, motion or both holding it
  When a snapshot is taken
  Then it says 80, while get() says what is heard
# pinned by: tests/state/param-holds.test.ts, tests/audio/transport/motion-machine.test.ts, tests/ui/xy-pad.test.ts

Scenario: Holding is not editing (REQ-a-hold-is-not-an-edit)
  When a param is held, moved and let go
  Then its listeners hear each value and onChange hears none
# pinned by: tests/state/param-holds.test.ts, tests/ui/xy-pad.test.ts
```

## Tests & verification

- Unit: `tests/state/param-holds.test.ts`, `tests/ui/xy-pad-motion.test.ts` (the pad and
  a knob against a real motion machine), `tests/audio/transport/performance.test.ts` —
  `npm test`. E2E: `e2e/xy-pad.spec.ts`.
- Cost: `npm run bench:perf` "motion demo playing", before/after.
- **By ear** (ADR-010), in Firefox and Chrome: the pad and a knob over a sweeping lane,
  including the hand-back on release; Tape Stop with the wheel held.
