# MIDI input (notes · pedal · channels · expression)

```yaml
id: midi-input
status: implemented
version: 5
owner: core
related:
  - architecture
  - input-control      # the bus funnel MIDI notes join
  - midi-clock-sync    # the clock bytes midi.ts hands off
  - sampler            # channel 10's slots
  - audio-lifecycle    # the gesture MIDI access waits for
  - presets
  - song-file
  - mod-matrix         # the `pressure` source
  - note-latch         # what All Sound Off and a lost port do to latched notes
  - midi-program-change  # what a program change picks
source:
  - src/audio/midi.ts
  - src/audio/sustain-pedal.ts
  - src/audio/key-pressure.ts     # KeyPressure — who is pressing, and how hard
  - src/state/midi-channel.ts
  - src/state/master-level.ts     # masterLevel — the one volume law, read by the engine and the knob
  - src/ui/components/sync-section.ts
```

External MIDI through Web MIDI: notes join the same `bus.noteOn` / `bus.noteOff`
funnel as the on-screen and computer keyboards ([input-control](input-control.md)
REQ-all-input-goes-through-the-bus), and the pedal, channel, expression and pressure
rules that only a MIDI device can exercise.

## Background / Why

Web MIDI is optional and permission-gated, so everything here degrades to a silent
no-op when it is absent or denied. `midi.ts` is the one place raw bytes arrive: the
clock bytes go to the sync transport ([midi-clock-sync](midi-clock-sync.md)) and
the rest become bus notes, a sampler trigger, or writes to the master performance
params. Those performance params (expression, the pitch wheel) belong to the
performer's hands, not to a sound, which is why they are never saved.

## Requirements

- **REQ-midi-maps-note-on-and-off** — MIDI (Web MIDI) maps Note On (vel 0 = off)
  / Note Off to the bus; absence of Web MIDI is a no-op (logged), not an error.
  The on-screen keyboard lights the notes it plays ([input-control](input-control.md)
  REQ-midi-and-peer-notes-light-their-keys).

- **REQ-midi-access-follows-a-gesture** — MIDI access is requested only after a
  **user gesture** — the "Tap to start" click where there is one, and otherwise
  the first touch anywhere after an auto-start
  ([audio-lifecycle](audio-lifecycle.md) REQ-post-gesture-work-is-deferred) — and never at page load:
  Chrome ≥124 shows a permission prompt for *all* MIDI access (sysex or not),
  and an unprompted load-time permission dialog is hostile to the (majority)
  MIDI-less visitor. The request passes an explicit `{ sysex: false }`; a denied
  prompt degrades exactly like absence of Web MIDI (logged, no error).

- **REQ-one-module-owns-the-midi-access** — `midi.ts` is the **sole owner** of
  the shared `MIDIAccess` handler properties (`onmidimessage`/`onstatechange`
  are single-assignment — a second owner would silently clobber them). System
  Real-Time bytes (≥ 0xF8) and a leading **`0xF2` Song Position Pointer** are
  dispatched **before** the `& 0xf0` channel-voice mask (0xF8 & 0xF0 = 0xF0 would
  mis-dispatch) to the clock-sync transport ([midi-clock-sync](midi-clock-sync.md)
  REQ-song-position-pointer-jumps-the-slave), never to note/CC handling.
  `midi.ts` registers that transport, and `onstatechange` refreshes its port
  counts.

- **REQ-the-sustain-pedal-is-midi-layer** — **Sustain pedal (CC64)**, MIDI-layer:
  while the pedal is down (CC64 value ≥ 64) a MIDI note-off (0x80, or 0x90
  vel 0) is **deferred** — it never reaches `bus.noteOff`; the note is
  remembered as *sustained*. Pedal release (value < 64) flushes `bus.noteOff`
  for every sustained note, as one batch ([voicing](voicing.md)
  REQ-notes-let-go-together-fall-back-once). A note re-pressed while sustained is live again (its
  later note-off obeys the pedal state at that moment — no stuck note, no double
  note-off). The pedal sits **before** the bus funnel, so it applies to MIDI
  input only (on-screen / computer keys are unaffected) and every bus consumer
  sees the deferral — with the arpeggiator on, the pedal behaves as an arp latch
  (accepted behaviour). State lives in the pure `SustainPedal` helper
  (`src/audio/sustain-pedal.ts`).

### Channels

- **REQ-channel-ten-plays-the-sampler** — **MIDI channel 10 plays the
  sampler's slots.** Channel 10 is the General MIDI drum channel, where every
  pad controller and drum module already sends, so it needs no setup: a note-on on channel 10 triggers slot
  `note − 36` (C1 = slot 1 … G1 = slot 8) through `SamplerMachine.triggerSlot`
  at the note's velocity. Notes outside 36..43 are ignored; note-offs are
  ignored (a slot plays its own length, like a step). **Channel 10 never reaches
  the synth** — not its notes, CCs, bend or pressure — so a drum pad cannot
  also play a lead. This is the one input that does not go through the bus
  ([input-control](input-control.md) REQ-all-input-goes-through-the-bus): a slot
  trigger is not a note, and the sampler panel's own click already calls
  `triggerSlot` directly. Sustain does not apply. The sampler **lane's** mute and
  solo apply — they act on its bus — but a **slot's** own mute does not: it
  filters the pattern's hits, and a pad is played by hand, like the slot-name
  audition.
- **REQ-the-midi-input-channel-is-selectable** — **The synth's MIDI
  channel is selectable.** With two devices on one interface, omni plays both
  into the synth. A **MIDI in** picker in the Song tab's Sync section
  (`sync-midi-channel`) offers **Omni** and channels 1–16 except 10 (which is
  the sampler's). It shows only while at least one MIDI input port is connected,
  whatever the sync mode: with no input there is nothing to filter, and a MIDI
  keyboard plays the synth with sync off too. It appears when a port does. Omni is the default and means every channel but 10. The
  choice is device-scoped and remembered (`websynth.midi.channel`,
  `src/state/midi-channel.ts`), like the sync mode — not a param, because it
  describes the rig, not the song. A stored value that is not a valid channel
  reads as omni. It filters channel-voice messages only; clock and Song Position
  have no channel.
- **REQ-a-midi-note-is-released-by-whatever-ended-it** — **A MIDI note
  the synth sounded is always released.** `midi.ts` remembers, per input port,
  the (channel, note) pairs it sent `noteOn` for. Two rules follow:
  - **The channel filter gates note-ons, not note-offs.** A note-off for a
    pair the synth sounded is honoured even if the input channel has changed
    since (REQ-the-midi-input-channel-is-selectable), so changing the channel
    with a key down cannot hang its note.
  - **A port that goes away releases what it was holding.** On every
    `statechange`, a remembered port that is missing from `access.inputs` or
    reads `disconnected` has its notes released. If that port is holding the
    sustain pedal, the pedal is lifted, which flushes its deferred note-offs,
    and if it set the pitch bend last, the bend goes back to centre. A pedal
    held on another, still-connected device stays down, and an unplugged keyboard
    never leaves a note, the pedal or the bend stranded until a Panic.
  - **The pedal and the bend are released the same way.** The (port, channel)
    holding the pedal down, and the one that moved the bend off centre, are
    remembered. Their pedal-up (CC64 below 64) and their bend messages pass the
    channel filter until the pedal is up and the bend is back at centre, so a
    channel change with the pedal down cannot strand it.
- **REQ-channel-mode-messages-release-and-reset** — **A sender can say "let go".**
  A DAW that stops mid-note may send these channel mode messages instead of the
  note-offs. Each acts for the (port, channel) that sent it, whatever its value byte:
  - **CC123 All Notes Off**, and CC124–127, which MIDI defines as implying it:
    the notes that pair sounded are released as their note-offs would be, so a
    pedal that is down still sustains them.
  - **CC120 All Sound Off**: the pair's pedal is lifted first, then its notes are
    released. They end on their own release; nothing is cut. It also ends what Latch
    holds ([note-latch](note-latch.md) REQ-midi-can-end-its-latched-notes).
  - **CC121 Reset All Controllers**: the pair's pedal comes up, its bend goes back
    to centre and its pressure to 0; the mod wheel goes to 0 and expression to 1.
    Volume, cutoff and resonance stay, since they are settings rather than gestures.

  What a pair is holding is let go even on a channel the filter has since dropped.
  The wheel and expression have no holder, so they follow the filter. None
  of the three is a Panic: the transport runs on, and the sequencer's notes, another
  port's and another channel's keep sounding. On channel 10 they do nothing
  (REQ-channel-ten-plays-the-sampler).

### Expression, pressure and the master controls

- **REQ-cc11-is-expression** — **CC11 is expression.** An expression
  pedal or breath controller sends CC11. It writes
  `master.expression` (0..1, **default 1 — a no-op**, ADR-006), which scales the
  master gain together with the volume: the gain is `volume² × expression²`,
  the same law the volume already uses, so CC7 sets the level and CC11 rides
  inside it instead of fighting it for one value. It is a performance control,
  not part of a sound (`isPatchParam` excludes it, like the mod wheel), and the
  graph gains no node: the one master gain value is computed from both.
  It is also **never saved** — not in a song, the session autosave or a preset
  (`UNSAVED_PARAMS` / `savedParams`, applied by `Song.capture` and
  `Presets.capture`): a pedal resting heel-down when Save is pressed would
  otherwise produce a song that loads silent. Loading a song resets it to 1, its
  default, until the pedal next moves.
- **REQ-the-pitch-wheel-is-never-saved** — `master.pitchBend` joins
  `UNSAVED_PARAMS`, for the reason REQ-cc11-is-expression gives. The PITCH strip,
  `P` / `L`, MIDI pitch bend and Tape Stop's dive all write it, and all of them
  spring back. So a song, session autosave or preset taken while one is held, or
  mid-dive, would otherwise load detuned. Loading resets it to 0, its default.
  Only the live wheel is excluded. A sequencer step's `bend` / `bendShape`
  ([step-settings](step-settings.md) REQ-a-seq-step-carries-a-bend) is pattern data
  and saves as before, and so does a motion lane assigned to `master.pitchBend`.
- **REQ-the-volume-knob-reads-the-gain-it-applies** — **The volume knob
  reads the gain it applies.** The `master.volume` readout is the dB of the gain
  the engine applies at expression 1: `20·log10(masterLevel(volume, 1))`, which
  is `40·log10(volume)`. Expression is left out on purpose — the pedal is a
  gesture riding inside the level, and the knob shows the level. So is the fixed
  output calibration ([output-loudness](output-loudness.md)
  REQ-the-output-is-trimmed-for-streaming-loudness): the readout is relative to the
  calibrated level, so full volume reads 0 dB. The engine's gain (`masterGain`) and
  the knob's text both build on `masterLevel` in `src/state/master-level.ts`,
  so the number and the sound cannot disagree (the role `src/state/eq.ts` plays
  for the EQ's filters and its drawn curve).
- **REQ-aftertouch-joins-the-mod-wheel** — **Aftertouch joins the mod wheel
  unless the sound routes it.** Pressing into the keys is the most common expressive
  gesture a keyboard offers. Channel (0xD0) and polyphonic (0xA0) aftertouch drive
  the same destination as the mod wheel — LFO 1 depth and the matrix's mod-wheel
  source — so pressing means something on every patch with no new routing. The two
  do not fight: `master.modWheel` takes the **larger** of the last CC1 and the
  strongest pressure, so letting go of the keys falls back to wherever the wheel
  was left.
- **REQ-a-pressure-route-takes-over-from-the-wheel** — While a live matrix route
  reads `pressure` ([mod-matrix](mod-matrix.md) REQ-pressure-is-a-per-voice-source),
  pressing drives that route only. Pressure → cutoff would otherwise also bring in
  LFO 1's vibrato on every sound that has one. Pressure then leaves `master.modWheel`
  alone; if a route goes live while the keys are pressed, the next pressure message
  takes the push off the wheel once.
- **REQ-pressure-belongs-to-its-keys** — Pressure is remembered per port, channel and
  key, and a key's pressure is the larger of its own (0xA0) and its channel's (0xD0).
  So a channel's pressure reaches only the keys held on that channel, which also
  makes an MPE controller's press per note in Omni. Four consequences:
  - 0xA0 for a key that is not down is ignored.
  - A key struck while its channel is pressed starts at that pressure.
  - A key let go under the pedal is no longer pressed, so its pressure goes to 0.
    Let go without the pedal, its tail keeps the last value: dropping it there would
    be heard as a jump.
  - Pressure is let go as a bend is (REQ-a-midi-note-is-released-by-whatever-ended-it):
    its messages pass a changed channel filter until it is back at 0, and a port that
    leaves takes its pressure with it.

## Technical design

### Contract / public interface

```yaml
initMIDI(engine, bus, onProgram?): Promise<MIDIAccess | null>   # src/audio/midi.ts
  requestMIDIAccess({ sysex: false })  # explicit; called post-gesture (REQ-midi-access-follows-a-gesture)
  status >= 0xF8 -> MidiSyncTransport.handleRealtimeByte(byte, ev.timeStamp)  # REQ-one-module-owns-the-midi-access, before the mask
  data[0] === 0xF2 -> MidiSyncTransport.handleSongPosition(((d2)<<7)|d1, ev.timeStamp)  # before the mask
  0x90 Note On (d2==0 -> noteOff) ; 0x80 Note Off  -> bus.noteOn/noteOff
  note on/off route through SustainPedal first (REQ-the-sustain-pedal-is-midi-layer); CC64 -> pedal.setPedal(v>=64)
  CC120 | CC121 | CC123..127 -> release / reset for (port, channel), before the channel filter  # REQ-channel-mode-messages-release-and-reset
  builds MidiSyncTransport(access) -> engine.sync.addTransport('midi', ...)  # midi-clock-sync
  0xA0 | 0xD0 -> KeyPressure, then engine.setKeyPressure(note, v) per key it reaches
                 and engine.setPoolPressure(strongest), only while engine.pressureRouted
  0xC0 -> onProgram(d1)                                 # midi-program-change
KeyPressure                                             # src/audio/key-pressure.ts (pure, REQ-pressure-belongs-to-its-keys)
  setChannel(port, channel, v) / setKey(port, key, v): void
  of(port, key): number       # the larger of the key's own and its channel's
  strongest(): number         # over everything held, for the wheel and the arp
SustainPedal                                            # src/audio/sustain-pedal.ts (pure, REQ-the-sustain-pedal-is-midi-layer)
  noteOn(note): void          # marks held; un-sustains a retriggered note
  noteOff(note): boolean      # false = deferred (pedal down); true = pass to bus.noteOff
  setPedal(down): number[]    # on release: the sustained notes to flush via bus.noteOff
```

### Layer touchpoints

```yaml
start gesture (boot/start-gate.ts showStartModal): initMIDI(...) fires on tap-to-start (REQ-midi-access-follows-a-gesture)
Song tab Sync section (sync-section.ts): the MIDI in picker (REQ-the-midi-input-channel-is-selectable)
```

## Scenarios (BDD)

```gherkin
Scenario: Channel 10 plays the sampler, never the synth (REQ-channel-ten-plays-the-sampler)
  Given MIDI input
  When a note-on for note 36 velocity 100 arrives on channel 10
  Then sampler slot 1 is triggered at velocity 100/127 and no synth note plays
  And note 43 triggers slot 8, and note 44 or a channel-10 CC does nothing
# pinned by: tests/audio/midi.test.ts

Scenario: The input channel filters what plays the synth (REQ-the-midi-input-channel-is-selectable)
  Given the MIDI in channel is set to 2
  When notes arrive on channels 1 and 2
  Then only the channel 2 note plays
  And with Omni, both play
  And a stored channel of 10 or 99 reads as Omni
# pinned by: tests/audio/midi.test.ts, tests/state/midi-channel.test.ts

Scenario: The picker shows only with a MIDI input connected (REQ-the-midi-input-channel-is-selectable)
  Given no MIDI input port, or no Web MIDI at all
  Then the MIDI in picker is hidden
  When an input port connects
  Then it shows, in every sync mode
# pinned by: tests/ui/sync-section.test.ts

Scenario: CC11 rides inside the volume (REQ-cc11-is-expression)
  Given master.volume is 0.8
  When CC11 sends 64
  Then master.expression is 64/127 and master.volume is unchanged
  And neither a preset nor a saved song carries master.expression
# pinned by: tests/audio/midi.test.ts, tests/state/preset-session.test.ts, tests/audio/engine-resume.test.ts, tests/state/song.test.ts

Scenario: A bend held at Save time is not saved (REQ-the-pitch-wheel-is-never-saved, regression)
  Given the pitch wheel (or `P`, or MIDI bend, or a Tape Stop dive) holds master.pitchBend at 1
  When a song, the session autosave or a preset is captured
  Then the capture carries no master.pitchBend, so the song loads in tune
  And a sequencer step's bend of +2 is still in the captured song
# pinned by: tests/state/song.test.ts

Scenario: The volume readout is the applied gain (REQ-the-volume-knob-reads-the-gain-it-applies)
  Given master.volume is 0.5
  Then the knob reads -12.0dB, and the engine's master gain is 0.25
  And at 0.8 it reads -3.9dB, and at 1 it reads 0.0dB
# pinned by: tests/state/master-level.test.ts

Scenario: Aftertouch and the mod wheel take the larger (REQ-aftertouch-joins-the-mod-wheel)
  Given the mod wheel at 0.25
  When channel pressure rises to 1 and falls back to 0
  Then master.modWheel goes to 1 and returns to 0.25
# pinned by: tests/audio/midi.test.ts

Scenario: Polyphonic aftertouch pushes the wheel too (REQ-aftertouch-joins-the-mod-wheel)
  Given two held keys, no pressure route and the wheel at 0
  When one key is pressed to 64 and the other to 100
  Then master.modWheel is 100/127
  And releasing the harder key leaves it at 64/127
# pinned by: tests/audio/midi.test.ts

Scenario: A pressure route leaves the wheel alone (REQ-a-pressure-route-takes-over-from-the-wheel)
  Given a live route reads pressure, and the wheel strip on screen is at 0.4
  When channel pressure rises to 1
  Then the held keys are sent pressure 1 and master.modWheel is still 0.4
# pinned by: tests/audio/midi.test.ts

Scenario: A route going live mid-press takes the push off the wheel (REQ-a-pressure-route-takes-over-from-the-wheel, edge)
  Given no pressure route, CC1 at 0.25 and the keys pressed to 1
  When a route goes live and the next pressure message arrives
  Then master.modWheel is 0.25
# pinned by: tests/audio/midi.test.ts

Scenario: Channel pressure reaches its own channel's keys (REQ-pressure-belongs-to-its-keys)
  Given a live pressure route, key 60 held on channel 1 and key 64 on channel 2
  When channel 2 is pressed
  Then only key 64 is sent the pressure
  And a key then struck on channel 2 starts at it
# pinned by: tests/audio/midi.test.ts

Scenario: A key's pressure is the larger of its own and its channel's (REQ-pressure-belongs-to-its-keys)
  Given a held key whose channel is pressed to 40
  When its own pressure goes to 90 and back to 10
  Then the key reads 90 and then 40
  And 0xA0 for a key that is not down changes nothing
# pinned by: tests/audio/key-pressure.test.ts, tests/audio/midi.test.ts

Scenario: A pedalled key is no longer pressed (REQ-pressure-belongs-to-its-keys, edge)
  Given a live pressure route and a pressed key with the pedal down
  When the key is let go
  Then it is sent pressure 0 and keeps sounding
# pinned by: tests/audio/midi.test.ts

Scenario: Pressure never sticks (REQ-pressure-belongs-to-its-keys, regression)
  Given channel 1 pressed with no route
  When the input channel is switched to 2 and channel 1's pressure falls to 0
  Then master.modWheel is back at the wheel
  And the same when the port is unplugged instead
# pinned by: tests/audio/midi.test.ts

Scenario: Changing the MIDI channel with a key down still releases it (REQ-a-midi-note-is-released-by-whatever-ended-it, regression)
  Given the synth listens on channel 1 and a channel-1 key is held
  When the input channel is switched to 2 and the key is released
  Then the note is released
  And a channel-1 note-on is still ignored
  And a channel-1 pedal-up, or a bend back to centre, from the holder of that pedal or bend still lands
# pinned by: tests/audio/midi.test.ts

Scenario: Unplugging a keyboard releases its notes, pedal and bend (REQ-a-midi-note-is-released-by-whatever-ended-it, regression)
  Given a key held, the sustain pedal down and the bend pushed up on one port
  When that port disappears and statechange fires
  Then every note it held is released, the sustained ones too, and the bend is centred
  And a second port's held note keeps sounding
  And a pedal held down on a second, still-connected port stays down
# pinned by: tests/audio/midi.test.ts

Scenario: All Notes Off releases only its sender's notes (REQ-channel-mode-messages-release-and-reset)
  Given a key held on channel 1, one on channel 2 and one on a second port's channel 1
  When CC123 arrives on the first port's channel 1
  Then only the first key is released
  And CC124 to CC127 do the same
# pinned by: tests/audio/midi.test.ts

Scenario: All Notes Off obeys the pedal, All Sound Off lifts it (REQ-channel-mode-messages-release-and-reset)
  Given a held key and the sustain pedal down on the same channel
  When CC123 arrives
  Then the key keeps sounding until the pedal comes up
  And with CC120 instead, it is released at once, exactly once
# pinned by: tests/audio/midi.test.ts

Scenario: Reset All Controllers puts the gestures back (REQ-channel-mode-messages-release-and-reset)
  Given the wheel, pressure, expression, bend and pedal moved, and the volume, cutoff and resonance set
  When CC121 arrives
  Then the wheel and the bend are 0, expression is 1 and the pedal is up
  And the volume, cutoff and resonance are unchanged, and a key still down keeps sounding
  And a wheel moved afterwards reads its own value, not the old pressure
# pinned by: tests/audio/midi.test.ts

Scenario: The resets reach a dropped channel's holds, and nothing else there (REQ-channel-mode-messages-release-and-reset, edge)
  Given a key held and the bend up on channel 1, and the input channel then set to 2
  When CC123 and CC121 arrive on channel 1
  Then the key is released and the bend is centred
  And the mod wheel and expression are unchanged
# pinned by: tests/audio/midi.test.ts

Scenario: MIDI Note On with velocity 0 is a Note Off (edge)
  Given a MIDI device sends 0x90 note 60 velocity 0
  Then bus.noteOff(60) is called
# pinned by: tests/audio/midi.test.ts (channel-voice messages)

Scenario: Clock pulses and Song Position never reach note handling (edge)
  Given a MIDI device interleaves 0xF8 clock bytes and 0xF2 lsb msb with note messages
  Then each routes to the sync transport before the 0xf0 status mask — 0xF2 as handleSongPosition(((msb)<<7)|lsb, ts)
  And no note or CC handler runs for either
# pinned by: tests/audio/midi.test.ts, tests/audio/transport/sync/midi-sync-transport.test.ts

Scenario: No Web MIDI is a silent no-op
  Given navigator.requestMIDIAccess is undefined
  When initMIDI runs
  Then it logs and returns without throwing
# pinned by: tests/audio/midi.test.ts (initMIDI wiring)

Scenario: MIDI permission is not requested before the start gesture
  Given the page has just loaded (start modal showing)
  Then requestMIDIAccess has not been called
  When the user taps to start
  Then initMIDI runs (a browser permission prompt may appear)
  And a denied prompt is a logged no-op, like absence of Web MIDI
# pinned by: tests/audio/midi.test.ts (the denial no-op); the ordering itself is
#            boot/start-gate.ts showStartModal onStart -> initMIDI

Scenario: Sustain pedal defers note-offs until release
  Given a MIDI device sends CC64 value 127 (pedal down)
  And note-on 60 then note-off 60 arrive
  Then bus.noteOff(60) is NOT called (the voice keeps ringing)
  When CC64 value 0 arrives (pedal up)
  Then bus.noteOff(60) is called exactly once
# pinned by: tests/audio/midi.test.ts (control change map), tests/audio/sustain-pedal.test.ts

Scenario: A note retriggered while sustained does not get a stale note-off (edge)
  Given the pedal is down and note 60 was released (sustained)
  When note-on 60 arrives again and the pedal is then released
  Then no bus.noteOff(60) fires from the flush (the new press is still held)
  And the note's own later note-off passes through normally
# pinned by: tests/audio/sustain-pedal.test.ts

Scenario: Velocity-0 note-on obeys the pedal (edge)
  Given the pedal is down and note 60 is playing
  When 0x90 note 60 velocity 0 arrives (a note-off in disguise, REQ-midi-maps-note-on-and-off)
  Then it is deferred exactly like an 0x80 note-off
# pinned by: tests/audio/midi.test.ts (both paths through midi.ts), tests/audio/sustain-pedal.test.ts

Scenario: CC64 63/64 boundary (edge)
  Given CC64 value 64 arrives, then a note-off
  Then the note-off is deferred (64 is "down")
  Given CC64 value 63 arrives instead
  Then sustained notes flush and later note-offs pass through (63 is "up")
# pinned by: tests/audio/midi.test.ts (the 63 case over the wire), tests/audio/sustain-pedal.test.ts
```

## Tests & verification

- `tests/audio/midi.test.ts` (the byte-level dispatch: the CC map, the vel-0
  note-off, System Real-Time / Song Position routing ahead of the channel mask,
  and REQ-one-module-owns-the-midi-access's sole ownership of `onmidimessage`, driven through `initMIDI`
  against `tests/audio/fake-midi-access.ts`).
- `tests/audio/sustain-pedal.test.ts` (the CC64 deferral state machine, REQ-the-sustain-pedal-is-midi-layer).
- `tests/state/midi-channel.test.ts` (the stored channel, untrusted),
  `tests/state/master-level.test.ts` (the volume law and its readout),
  `tests/state/song.test.ts` (expression is never saved),
  `tests/audio/key-pressure.test.ts` (who is pressing, and how hard). **By ear, with
  a pedal**: sweep CC11 during a demo — a smooth swell, no zipper or click.

## Open questions / future

- Half-pedalling stays out: CC64 is a switch. It needs a continuous pedal, suits a
  piano more than this synth, and would retime releases that are already running.
- MPE: a per-note bend and slide need per-channel handling (issue #232).
