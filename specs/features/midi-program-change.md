# MIDI program change

```yaml
id: midi-program-change
status: implemented
version: 1
owner: core
related:
  - midi-input           # the port, the channel filter, channel 10
  - playlist             # the rows a program names, and their numbers
  - playlist-playback    # REQ-a-program-selects-a-row: what selecting a row does
  - presets              # a sound is picked as the header picks it
  - midi-clock-sync      # a slaved clock cannot wait for a bar line
  - storage-keys
  - untrusted-input      # both stored values are validated on read
  - lazy-load-failure
  - dialog
source:
  - src/audio/midi.ts                    # 0xC0 → onProgram
  - src/boot/start-gate.ts               # onProgram → UiBridge.midiProgram
  - src/state/midi-program.ts            # what programs pick, remembered
  - src/state/midi-sounds.ts             # program → sound, the validator
  - src/ui/midi-program-door.ts          # at boot: Off returns, anything else loads the rest
  - src/ui/midi-programs.ts              # the target, the picker, the pick
  - src/ui/components/midi-sounds-dialog.ts  # Assign…
  - src/ui/components/sync-section.ts    # hosts the picker beside MIDI in
  - src/ui/panels/song-panel.ts          # builds the door
  - src/ui/playlist/playlist-player.ts   # select()
```

## Background / Why

A foot controller, a master keyboard or a DAW changes sounds with one message: a
program change, a number from 1 to 128. VAST ignored it, because a number has to name
something and nothing in VAST is numbered for good: an index into the presets or the
song slots would name another sound as soon as one is added (issue #178).

Two things can carry a number that stays put, because the player decides what it
means. A **playlist** is the player's own ordered list, so program 3 is its third
song. And a **sound** can be *taught*: send a program while a sound is chosen, and the
number keeps that sound by name.

## Requirements

- **REQ-programs-pick-one-kind-of-thing** — What a program change picks is one
  setting, the **Programs** picker: **Off** (the default), **Sounds**, or one of the
  playlists (`Playlist: <name>`).
  - Off is the default because keyboards and DAWs send program changes of their own
    accord, and a song that loads by itself is worse than one that does not.
  - It is device-scoped and remembered (`websynth.midi.program`), like the MIDI in
    channel: it describes the rig, not the song. A stored value that is not `sounds` or
    `list:<id>` reads as Off.
  - A target whose playlist was deleted reads as Off, and picks nothing, for as long
    as the playlist is gone. Delete's Undo brings the target back with it.

- **REQ-a-program-follows-the-midi-in-channel** — A program change is a
  channel-voice message and obeys the MIDI in channel
  ([midi-input](midi-input.md) REQ-the-midi-input-channel-is-selectable). On channel
  10 it does nothing: that channel is the sampler's. It is not forwarded to a synced
  device.

- **REQ-a-program-picks-a-playlist-row** — With a playlist chosen, program *n* is its
  *n*-th row, as the list is ordered now and whatever Shuffle drew; program 1 is the
  value 0 on the wire. Each row shows its number ([playlist](playlist.md)
  REQ-the-playlist-window). What happens next is
  [playlist-playback](playlist-playback.md) REQ-a-program-selects-a-row. A number past
  the last row does nothing.

- **REQ-a-program-picks-a-learned-sound** — With Sounds chosen, program *n* applies
  the sound assigned to it, as picking that name in the header does, so the selector
  shows it. A number with no sound does nothing.
  - The program of the sound already chosen does nothing, edited or not: a DAW sends
    its program again on every start, and must not throw away what was dialled in
    since.
  - A sound that was deleted is not applied; a toast names the program and the sound.

- **REQ-a-sound-is-taught-by-sending-its-program** — **Assign…** beside the picker,
  shown only with Sounds chosen, opens a dialog. While it is open a program change
  does not switch sounds: it gives that program the sound chosen now, replacing what
  the program had, and the dialog says so.
  - The dialog has its own preset picker, which picks as the header does, so a whole
    bank is taught in one visit: choose, listen, send, choose the next.
  - Only a saved sound can be taught, since a program keeps a name. With an edited
    preset, or the sound a song brought with it, the dialog says to save it first or
    choose another, and a program change assigns nothing.
  - Every assignment is a row, `5 · Ember`, in number order, with a ✕ that forgets
    it. A row whose sound is gone is dimmed and says so.

- **REQ-taught-sounds-are-stored-by-name** — The assignments are one stored value,
  `websynth.midi.sounds`. By name, so a new preset shifts nothing. On read
  ([untrusted-input](untrusted-input.md)
  REQ-deserialized-state-is-validated-never-cast) anything but a JSON object is no
  assignments; a key that is not a whole number from 0 to 127 is dropped, and so is a
  value that is not a name; a name is cleaned and capped as every name is. The key
  range is the bound: 128 entries.

- **REQ-a-program-never-spoils-a-render** — While an export or a bank render runs, a
  program change does nothing. It arrives from a device, not from the player's hand on
  the app, and a song loading into the take would ruin it.

- **REQ-programs-cost-nothing-until-a-keyboard-is-there** — At boot there is the
  stored setting's reader and a door. The picker, the dialog and the playlist code
  load when a MIDI input is first seen, off the boot path. If that load fails nothing is said, since
  nobody asked, and the next connected input tries again. A program change that
  needs code which will not load does report it
  ([lazy-load-failure](lazy-load-failure.md)). While it loads, only the newest
  program is kept.

- **REQ-the-programs-picker-sits-by-midi-in** — The picker is in the Song tab's Sync
  section, after MIDI in, and shows under the same rule: only while a MIDI input is
  connected, in every sync mode.

### Known limit

While VAST follows an external clock it cannot wait for a bar line of its own
([playlist-playback](playlist-playback.md) REQ-no-handover-while-a-seek-is-refused), so
a song loads as soon as it is ready. Send the program a bar early, or before the start.

### Gesture inventory

| Gesture | Target | Outcome | Precedent |
| --- | --- | --- | --- |
| tap | Programs picker | choose Off, Sounds or a playlist | MIDI in |
| tap | Assign… | open the dialog | — |
| a program change | dialog open | teach it the chosen sound | a synth's MIDI learn |
| tap | ✕ on a row | forget that assignment; sending the program again restores it | the dock's ✕ |
| Escape · ✕ · backdrop | dialog | close; nothing is pending, so nothing is asked | every dialog |
| long-press · double-tap · drag | anywhere | — (ADR-014 law 1) | — |

## Technical design

### Contract / public interface

```yaml
# src/audio/midi.ts
initMIDI(engine, bus, onProgram?: (program: number) => void)   # 0..127, after the channel filter

# src/ui/ui-bridge.ts
UiBridge.midiProgram(program: number): void        # bound by the Song panel to the door

# src/state/midi-program.ts — a leaf, at boot
MidiProgramTarget: 'off' | 'sounds' | `list:${string}`
midiProgramTarget(): MidiProgramTarget
setMidiProgramTarget(t): void

# src/state/midi-sounds.ts — lazy
parseMidiSounds(raw: string | null): Map<number, string>   # program 0..127 → preset name
readMidiSounds() / writeMidiSounds(map)

# src/ui/midi-program-door.ts — at boot
createMidiProgramDoor(deps): { pick(program): void; controls(): Promise<HTMLElement | null> }

# src/ui/midi-programs.ts — lazy, one per app
createMidiPrograms(deps, runtime?): { el: HTMLElement; pick(program): void }
```

### Layer touchpoints & ordering

```yaml
midi.ts → start-gate.ts's callback → bridge.midiProgram → the door → midi-programs → player.select | bridge.pickPreset
# audio never calls UI (architecture.md): midi.ts knows only the callback it was given
sync-section: asks door.controls() once an input is connected, and puts the element after MIDI in
```

### Persistence

```yaml
websynth.midi.program: 'sounds' | 'list:<playlist id>'    # absent or anything else = Off
websynth.midi.sounds: '{"4":"Ember"}'                     # wire value → preset name
```

## Scenarios (BDD)

```gherkin
Scenario: A program change reaches the app through the channel filter (REQ-a-program-follows-the-midi-in-channel)
  Given the MIDI in channel is set to 2
  When program changes arrive on channels 1, 2 and 10
  Then only the one on channel 2 is handed on, as its 0-based number
  And with Omni, channel 10's is still ignored
# pinned by: tests/audio/midi.test.ts

Scenario: The setting is validated (REQ-programs-pick-one-kind-of-thing)
  Given nothing stored, or "list:", "list:../x" or "songs"
  Then programs pick nothing
  And "sounds" and "list:abc1" read back as stored
# pinned by: tests/state/midi-program.test.ts

Scenario: The assignments are validated (REQ-taught-sounds-are-stored-by-name)
  Given a stored object with the keys "4", "128", "-1", "1.5", "04" and "__proto__", and a number as a value
  Then only a name under "4" survives, cleaned and cut to 50 characters
  And an array, a string or broken JSON reads as no assignments
# pinned by: tests/state/midi-sounds.test.ts

Scenario: A program picks its playlist row (REQ-a-program-picks-a-playlist-row)
  Given Programs is set to a playlist of A, B, C
  When program value 1 arrives
  Then B is selected
  And value 9 does nothing
# pinned by: tests/ui/midi-programs.test.ts, e2e/midi-program.spec.ts

Scenario: A deleted target is Off, and Undo revives it (REQ-programs-pick-one-kind-of-thing)
  Given Programs is set to a playlist
  When the playlist is deleted
  Then the picker reads Off and a program change does nothing
  When it is restored
  Then the picker names it again
# pinned by: tests/ui/midi-programs.test.ts

Scenario: A learned sound is picked as the header picks it (REQ-a-program-picks-a-learned-sound)
  Given program value 4 has "acid"
  When it arrives
  Then "acid" is picked through the header's picker
  When it arrives again, with the sound edited since
  Then nothing is picked
# pinned by: tests/ui/midi-programs.test.ts, e2e/midi-program.spec.ts

Scenario: A deleted sound is named (REQ-a-program-picks-a-learned-sound)
  Given program value 4 has a preset that was deleted
  When it arrives
  Then nothing is picked and a toast names program 5 and the sound
# pinned by: tests/ui/midi-programs.test.ts

Scenario: The dialog teaches instead of switching (REQ-a-sound-is-taught-by-sending-its-program)
  Given the Assign dialog is open and "acid" is the chosen sound
  When program value 4 arrives
  Then it is stored for "acid", a row reads 5 and acid, and no sound is picked
  When its ✕ is pressed
  Then the row and the assignment are gone
# pinned by: tests/ui/midi-programs.test.ts, e2e/midi-program.spec.ts

Scenario: An unsaved or a song's sound is not taught (REQ-a-sound-is-taught-by-sending-its-program)
  Given the Assign dialog is open and the chosen preset was edited, or the sound is a song's
  When a program change arrives
  Then nothing is stored and the dialog says to save it first
# pinned by: tests/ui/midi-programs.test.ts

Scenario: A render is left alone (REQ-a-program-never-spoils-a-render)
  Given an export is running
  When a program change arrives
  Then nothing is picked
# pinned by: tests/ui/midi-programs.test.ts

Scenario: Off loads nothing, and a burst keeps the newest (REQ-programs-cost-nothing-until-a-keyboard-is-there)
  Given programs are Off
  When a program change arrives
  Then nothing is loaded
  Given a target is set and the code has not loaded yet
  When three program changes arrive together
  Then the code loads once and only the last is picked
# pinned by: tests/ui/midi-program-door.test.ts

Scenario: The picker shows only with a MIDI input (REQ-the-programs-picker-sits-by-midi-in)
  Given no MIDI input
  Then the Programs picker was not asked for
  When an input connects
  Then it appears after MIDI in, and hides when the input goes
# pinned by: tests/ui/sync-section.test.ts
```

## Tests & verification

- Unit: the suites named above — `npm test`.
- E2E: `e2e/midi-program.spec.ts`, with a fake MIDI input — `npm run e2e`.
- **By hand, with a keyboard or foot controller**: a program change mid-song lands on
  the bar line with the playlist's transition, and one sent while a chord is held
  leaves nothing hanging.

## Open questions / future

- Bank Select (CC0 / CC32) is ignored, so 128 is the most one target holds.
- Song Select (0xF3) is ignored. Few devices send it.
