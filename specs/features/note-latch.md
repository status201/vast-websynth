# Latch (hold what is played)

```yaml
id: note-latch
status: implemented
version: 1
owner: core
related:
  - architecture
  - input-control        # the note funnel it sits on, and the key lights
  - voicing              # the note batch, the wheels box
  - midi-input           # the sustain pedal, All Sound Off, a port that leaves
  - arpeggiator          # a latched chord keeps the arp going
  - audio-export
  - render-to-sampler
  - segmented-group
source:
  - src/state/note-latch.ts      # NoteLatch — what is down, what is latched (pure)
  - src/state/note-source.ts     # the note sources by name
  - src/state/params.ts          # ParamBus.noteOn / noteOff / setLatch / releaseLatched
  - src/audio/engine.ts          # Panic, MONO | POLY, the captures
  - src/ui/shell/wheels.ts       # the switch
  - src/ui/shell/bottom.ts       # latched keys stay lit
  - src/ui/shortcuts.ts          # Shift+H
```

A switch beside the keyboard that keeps a note or chord sounding after the keys are
let go, so both hands are free for the knobs.

## Background / Why

Designing a sound means holding a note while turning a knob, and with one mouse that
is impossible. The sustain pedal does it, but only over MIDI
([midi-input](midi-input.md) REQ-the-sustain-pedal-is-midi-layer). Latch is a live
playing aid, like the pedal, not part of a sound or a song.

## Requirements

- **REQ-latch-holds-back-note-offs** — While Latch is on, a key that is let go is
  **latched**: its note-off is held back at `ParamBus.noteOff` and reaches no
  listener. The note, the arp's pool, the mono key stack, chord memory and **Send
  notes** therefore all see a key that is still down, and none of them has Latch code
  of its own. It covers every local source: `pointer:<id>`, `keys` and `midi`.
  Keys already down when Latch comes on latch as they are let go, so a chord can be
  caught by tapping On while holding it. With Latch off every event passes exactly as
  it was sent.
- **REQ-a-new-chord-replaces-the-latched-one** — A key pressed while **no other key is
  down** lets go of every latched note and then sounds. A key pressed while another
  is still down is **added**, so a chord may be rolled in. The rule is the same in
  POLY and MONO, and with the arp on or off. The latched notes go **before** the new
  one sounds, so it is struck as a detached note is; a chord note both share is
  struck again rather than cut.
  Stacking is deliberately not what Latch does: in MONO a latched low note would win
  over every later key under LOW, the arp's pool would only grow, and in POLY the
  eight voices would be stolen one by one. The sustain pedal does stack, and still
  does with Latch on: a pedalled key counts as down.
- **REQ-a-latched-key-pressed-again-is-live** — Pressing a latched key while another
  is down makes it a held key again: it is struck again, and is latched once more
  when it is let go.
- **REQ-latch-off-lets-go** — Switching Latch off releases every latched note as one
  batch ([voicing](voicing.md) REQ-notes-let-go-together-fall-back-once). A key still
  down keeps sounding until it is let go. If the arp started the transport, letting go
  of the last note stops it, as lifting the keys would
  ([arpeggiator](arpeggiator.md) REQ-a-held-key-starts-the-transport).
- **REQ-latch-is-not-a-param** — Latch is session state on the bus, not a
  `ParamDef`. It is never in a song, sound, autosave, share link or undo step, no
  motion lane or macro reaches it, and it is **off after a reload**. Loading a sound
  or a song leaves the switch and the latched notes alone, unless it switches
  MONO | POLY (REQ-silenced-notes-are-not-latched): hearing sounds one after another
  over one chord is what it is for. A song load resets every param first, so
  `Song.apply` takes `voicing.mode` and `arp.on` straight to the new song's values
  ([song-mode](song-mode.md) REQ-a-load-does-not-pass-through-the-default-mode).
- **REQ-silenced-notes-are-not-latched** — What silences the keys also lets go of the
  latched notes; the switch stays On.
  - **Panic**, always.
  - **Switching MONO | POLY**, by hand or by a loaded sound, since it kills every
    voice ([voicing](voicing.md) REQ-mode-switch-kills-all-voices). Not while the arp
    is on: it strikes the chord afresh on its next step, so the latched chord plays on.

  A key that was down at that moment is forgotten too: letting it go later does not
  latch a note nobody hears.
- **REQ-a-capture-starts-without-latched-notes** — **Export Song** and a render to the
  sampler let go of latched notes before they start, or a forgotten chord would be in
  the file. Their voices are **cut**, not left to ring out: a pad's release can outlast
  the first bar. An effect tail that is already ringing is still captured, as it is
  when an export starts over a running song. A free-form Record keeps the notes: there
  they are part of the take.
- **REQ-midi-can-end-its-latched-notes** — All Notes Off means the keys came up, so
  latched notes stay. **All Sound Off** on the channel MIDI in listens to, and an input
  port that leaves, let go of the notes MIDI latched. A latched key is no longer
  pressed, so its pressure goes to 0, as under the pedal
  ([midi-input](midi-input.md) REQ-pressure-belongs-to-its-keys).
- **REQ-a-peers-notes-are-not-latched** — Notes from a sync master (`peer`) pass
  through untouched: they neither latch, nor count as a key that is down, nor replace
  anything. The master's own Latch covers them, because it holds back the note-offs it
  sends.
- **REQ-a-latched-key-stays-lit** — A latched key stays lit on the on-screen keyboard
  until its note is let go. MIDI keys do so by themselves, since their light follows
  the funnel ([input-control](input-control.md)
  REQ-midi-and-peer-notes-light-their-keys); for the sources that light their own keys,
  `Keyboard.showLatchedNotes` adds a light per latched note, on the same count.
- **REQ-latch-sits-beside-priority** — The switch (`seg-latch`) stands in the wheels
  box right of PRIO, **On** over **Off**, with a LATCH label under it. It is a
  `SegmentedGroup`, so it takes a tap while other fingers hold a chord
  ([touch-press](touch-press.md)). It is never dimmed: it means the same in MONO and
  POLY. Testids: `seg-latch`, `seg-latch-on`, `seg-latch-off`. The box's width is [voicing](voicing.md) REQ-priority-sits-beside-the-wheels's.
- **REQ-shift-h-toggles-latch** — **Shift+H** switches Latch on and off, matched on the
  character like Shift+R and Shift+L, and plays no note.

## Technical design

### Contract / public interface

```yaml
ParamBus:                                # src/state/params.ts
  noteOn(note, velocity?, source?)       # may first send note-offs for a replaced chord, in one batch
  noteOff(note, source?)                 # held back while latched
  latchOn: boolean
  setLatch(on): void
  releaseLatched(source?): boolean       # let go of the latched notes (of one source); true if there were any
  dropHeldNotes(): void                  # releaseLatched, and forget which keys are down
  onLatch(fn: (on) => void): unsubscribe              # fires at once, then on a change
  onLatchedNote(fn: (latched, note, source) => void): unsubscribe
Engine.silenceLatched(): void            # releaseLatched, and cut the voices that were ringing out
NoteLatch:                               # src/state/note-latch.ts (pure; returns what to let go of)
  press(note, source): HeldNote[]
  lift(note, source): boolean            # true = pass the note-off on
  setOn(on): HeldNote[]
  release(source?): HeldNote[]
  forget(): void
```

### Gesture inventory (ADR-014)

| Gesture | Effect |
| --- | --- |
| tap / click On or Off | sets it; On when on, or Off when off, does nothing |
| Tab, then Enter or Space | the same, as any segment |
| Shift+H | toggles |
| drag, wheel, long-press, double-tap | nothing |

### Persistence

None, on purpose (REQ-latch-is-not-a-param).

## Scenarios (BDD)

```gherkin
Scenario: A chord is held after the keys come up (REQ-latch-holds-back-note-offs)
  Given Latch is on
  When C, E and G are pressed together and let go
  Then all three keep sounding and no note-off has reached a listener
# pinned by: tests/state/note-latch.test.ts, tests/audio/engine-latch.test.ts, e2e/note-latch.spec.ts

Scenario: Latch catches a chord already held (REQ-latch-holds-back-note-offs)
  Given C and E are held with Latch off
  When Latch comes on and both are let go
  Then both keep sounding
# pinned by: tests/state/note-latch.test.ts, e2e/note-latch.spec.ts

Scenario: Off, it changes nothing (REQ-latch-holds-back-note-offs, edge)
  Given Latch was never switched on
  When keys are pressed and let go, by several sources and out of order
  Then every listener gets exactly the events that were sent, and no batch opens
# pinned by: tests/state/note-latch.test.ts

Scenario: A new chord replaces the latched one (REQ-a-new-chord-replaces-the-latched-one)
  Given C, E and G are latched
  When F is pressed, then A while F is still down
  Then C, E and G are let go before F sounds, and F and A sound together
# pinned by: tests/state/note-latch.test.ts, tests/audio/engine-latch.test.ts

Scenario: A note both chords share is not cut (REQ-a-new-chord-replaces-the-latched-one, edge)
  Given chord memory plays triads in C major and the C chord is latched
  When E is pressed
  Then E, G and B all sound
# pinned by: tests/audio/engine-latch.test.ts

Scenario Outline: Mono sounds the new note whatever the priority (REQ-a-new-chord-replaces-the-latched-one)
  Given voicing.mode is mono, voicing.priority is <priority> and E is latched
  When <note> is pressed
  Then it is struck once and nothing else is
  Examples:
    | priority | note |
    | last     | C    |
    | low      | G    |
    | high     | C    |
# pinned by: tests/audio/engine-latch.test.ts

Scenario: A latched arp changes chord without stopping (REQ-a-new-chord-replaces-the-latched-one)
  Given the arp is on, it started the transport and a chord is latched
  When a new chord is played
  Then the transport never stops, and the arp plays only the new notes, from the first
# pinned by: tests/audio/engine-latch.test.ts

Scenario: A latched key pressed again is live (REQ-a-latched-key-pressed-again-is-live)
  Given C and E were held and C was let go, so it is latched
  When C is pressed again and let go
  Then it is struck again, and still sounds
# pinned by: tests/state/note-latch.test.ts

Scenario: Latch off lets go of what no finger holds (REQ-latch-off-lets-go)
  Given C is latched and E is still down
  When Latch goes off
  Then C is let go and E sounds until its key comes up
  And in MONO nothing else is struck on the way out
  And a transport the arp started stops with the last note
# pinned by: tests/state/note-latch.test.ts, tests/audio/engine-latch.test.ts

Scenario: A sound change keeps the chord (REQ-latch-is-not-a-param)
  Given a latched chord
  When another POLY sound is loaded
  Then the chord still sounds, Latch is still on, and no snapshot carries it
# pinned by: tests/audio/engine-latch.test.ts

Scenario: A song load keeps the chord (REQ-latch-is-not-a-param, regression)
  Given a MONO song is loaded and a note is latched
  When another MONO song is loaded
  Then the note still sounds
  And the same holds for a chord the arp plays, when both songs have the arp on
# pinned by: tests/audio/engine-latch.test.ts

Scenario: Panic and MONO | POLY let go (REQ-silenced-notes-are-not-latched)
  Given C is latched and E is down
  When Panic is pressed, or MONO | POLY is switched
  Then C is let go, and letting E go latches nothing
  But with the arp on, switching MONO | POLY keeps the latched chord in its pool
# pinned by: tests/audio/engine-latch.test.ts

Scenario: An export starts without the latched chord (REQ-a-capture-starts-without-latched-notes)
  Given a latched chord
  When Export Song starts
  Then the chord is let go before the song's first step
  But a refused export leaves it sounding
# pinned by: tests/audio/recorder/recorder-controller.test.ts

Scenario: A latched pad does not ring into the file (REQ-a-capture-starts-without-latched-notes, regression)
  Given a latched chord and a key still held
  When a capture silences what is latched
  Then the chord's voices are cut rather than released
  And the held key keeps sounding, and with nothing latched no voice is touched
# pinned by: tests/audio/engine-latch.test.ts

Scenario: All Sound Off ends MIDI's latched notes, All Notes Off does not (REQ-midi-can-end-its-latched-notes)
  Given one note latched over MIDI and one from the on-screen keys
  When CC123 arrives
  Then both keep sounding
  When CC120 arrives, or the MIDI port is unplugged
  Then the MIDI note is let go and the other keeps sounding
# pinned by: tests/audio/engine-latch.test.ts

Scenario: A latched key is no longer pressed (REQ-midi-can-end-its-latched-notes, edge)
  Given Latch is on, a pressure route is live and a MIDI key is pressed hard
  When the key is let go
  Then it is sent pressure 0 and keeps sounding
# pinned by: tests/audio/engine-latch.test.ts

Scenario: Pedalled notes stack under Latch (REQ-a-new-chord-replaces-the-latched-one, edge)
  Given Latch is on and the sustain pedal is down
  When C is played and let go, then E
  Then both sound, and lifting the pedal latches both
# pinned by: tests/audio/engine-latch.test.ts

Scenario: A sync master's notes pass through (REQ-a-peers-notes-are-not-latched)
  Given C is latched on a slave
  When the master plays and lets go of E
  Then E ends with its note-off, and C still sounds
# pinned by: tests/state/note-latch.test.ts

Scenario: Latched keys stay lit (REQ-a-latched-key-stays-lit)
  Given Latch is on
  When a key is played on screen, by computer key or over MIDI, and let go
  Then it stays lit until its note is let go, and is then dark
# pinned by: tests/ui/keyboard.test.ts, e2e/note-latch.spec.ts

Scenario: The switch fits beside PRIO (REQ-latch-sits-beside-priority)
  Given a 390 px phone or a 1440 px screen
  Then On stands over Off right of PRIO, inside the wheels box
# pinned by: tests/ui/wheels.test.ts, e2e/note-latch.spec.ts

Scenario: Shift+H toggles Latch (REQ-shift-h-toggles-latch)
  When Shift+H is pressed twice
  Then Latch goes on and then off, the switch follows, and no note is played
# pinned by: tests/ui/shortcuts.test.ts
```

## Tests & verification

- `tests/state/note-latch.test.ts` (the class and its hook on the bus),
  `tests/audio/engine-latch.test.ts` (the whole note path, on `tests/audio/note-rig.ts`),
  `tests/audio/recorder/recorder-controller.test.ts`, `tests/ui/wheels.test.ts`,
  `tests/ui/keyboard.test.ts`, `tests/ui/shortcuts.test.ts`.
- `e2e/note-latch.spec.ts`: a chord caught by real touch, and the box at phone width.
- **By ear**: a MONO sound with glide on ALWAYS and on LEGATO, and a latched arp while
  the chord changes.
