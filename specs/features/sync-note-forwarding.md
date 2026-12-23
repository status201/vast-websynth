# Sync note forwarding (a master's keys play on its slaves)

```yaml
id: sync-note-forwarding
status: implemented
version: 1
owner: core
related:
  - midi-clock-sync    # the roles, the controller and the MIDI wire
  - webrtc-sync        # the WiFi wire and its validator
  - midi-input         # how a MIDI slave voices what arrives
  - voicing            # REQ-a-note-sounds-while-any-source-holds-it: sources; the note batch
  - note-latch         # a master's latched notes; a peer's are left alone
  - untrusted-input    # REQ-deserialized-state-is-validated-never-cast: a peer's note is bounded
  - storage-keys
source:
  - src/audio/transport/sync/sync-controller.ts   # forwardNote, the held-note bookkeeping
  - src/audio/transport/sync/sync-types.ts        # the 'note' SyncMessage
  - src/audio/transport/sync/midi-sync-transport.ts
  - src/audio/transport/sync/webrtc-sync-transport.ts
  - src/audio/engine.ts                           # bus.onNote -> forwardNote; a peer's note -> bus
  - src/state/note-source.ts                      # PEER_NOTE_SOURCE
  - src/state/sync-mode.ts                        # the Send-notes switch's storage
  - src/ui/components/sync-section.ts             # the switch
```

## Background / Why

Sync shares a tempo and a transport between two devices, so each plays its own
part in time. It did not let one player's keyboard sound on the other device. A
second instance with a different patch then can't layer what the master plays,
and a MIDI master can't play a hardware synth from VAST's keys. Both sync specs
left room for it: the `SyncMessage` union can grow, and the WiFi control channel
is reliable and ordered.

## Requirements

- **REQ-a-master-can-send-its-notes** — A device-scoped **Send notes** switch
  (`websynth.sync.notes`, default **off**) lets a master send the notes its player
  plays live: the on-screen keyboard, the computer keys and MIDI input. A note is
  sent as the **raw key**, before the master's scale and chord mapping, so the
  receiver applies its own. The sequencer, the arpeggiator's output and a note
  received from a peer are never sent. Notes go out only while the switch is on
  **and** the active role is master
  ([midi-clock-sync](midi-clock-sync.md) REQ-selected-mode-versus-active-role).
  The switch is setup state, like the sync mode: never a param, never in a song.
  It is shown only while **Master** is the selected mode (armed or running), the
  one mode where it does anything, so the Sync row stays short enough to share a
  line with Audio ([song-mode](song-mode.md) REQ-sync-and-audio-pair-up).
- **REQ-one-note-on-per-held-key** — A key held by two sources at once (a MIDI key
  and the same on-screen key) is sent **once**: the first source to press it sends
  the note-on, and the last to let go sends the note-off. So the receiver never
  hears a key end while the master still holds it.
- **REQ-midi-carries-notes-on-channel-one** — The MIDI transport sends a note-on
  as `0x90 note vel` on channel 1, with `vel = max(1, round(velocity × 127))`
  (velocity 0 would read as a note-off), and a note-off as `0x80 note 0`, to every
  output, at once. A VAST slave on MIDI voices them through its ordinary MIDI
  input ([midi-input](midi-input.md) REQ-midi-maps-note-on-and-off), so its MIDI
  channel filter applies: a slave listening on another channel does not play them.
- **REQ-wifi-carries-notes-on-the-control-channel** — The WiFi transport sends
  `{t:'note', on, n, v}` on the **control** channel, which is reliable and ordered,
  so a note-off is never lost and never overtakes its note-on. The receiving guard
  accepts it only with `on` a boolean, `n` an integer in `0..MIDI_NOTE_MAX` and `v`
  a finite number in `[0, 1]`. Anything else is dropped
  ([untrusted-input](untrusted-input.md) REQ-deserialized-state-is-validated-never-cast).
- **REQ-a-slave-voices-a-peers-notes** — A device whose selected mode is slave
  plays a WiFi peer's notes through `bus.noteOn` / `bus.noteOff` under the note
  source `peer`. So they pass through its own scale, chord, voicing and
  arpeggiator like any key, and a `peer` note held alongside a local key follows
  [voicing](voicing.md) REQ-a-note-sounds-while-any-source-holds-it. A note
  message also counts as traffic for the link's liveness, like a pulse.
- **REQ-no-note-is-left-hanging** — Every note that was started gets a note-off:
  - On the master, turning **Send notes** off, or the master role ending (a mode
    change, the last output going away), sends a note-off for every key it has
    sent on.
  - On the slave, the slave role ending (a mode change, a link that drops or goes
    quiet) releases every `peer` note it is holding. A wire that loses its link
    releases the notes that came over it even while another wire keeps the role
    alive, such as a MIDI keyboard's input port on a playing slave.
- **REQ-forwarding-costs-nothing-when-off** — With Send notes off, a played note
  costs one boolean read in the sync controller and nothing reaches a transport.

## Technical design

### Contract / public interface

```yaml
SyncMessage:   # src/audio/transport/sync/sync-types.ts — one variant added
  { type: 'note'; on: boolean; note: number; velocity: number }
SyncController:
  sendNotes: boolean                         # the switch, read from / written to websynth.sync.notes
  setSendNotes(on: boolean): void            # off sends note-offs for every held key (REQ-no-note-is-left-hanging)
  forwardNote(on, note, velocity, source): void   # the Engine calls it for every bus note; source 'peer' is ignored
SyncControllerOptions:
  playNote?(on, note, velocity): void        # the Engine: bus.noteOn/noteOff under PEER_NOTE_SOURCE
  noteBatch?(fn): void                       # the Engine: bus.noteBatch, around a lost master's note-offs
PEER_NOTE_SOURCE: 'peer'                     # state/note-source.ts
sync-mode.ts:
  readSendNotes(): boolean / writeSendNotes(on): void
```

### Data shapes

```yaml
wire.control.note: { t: 'note', on: boolean, n: int 0..127, v: number 0..1 }
midi.note-on:      [0x90, note, max(1, round(v * 127))]
midi.note-off:     [0x80, note, 0]
localStorage.websynth.sync.notes: '1' | '0'   # absent = off
```

### Layer touchpoints & ordering

```yaml
master: bus.onNote(on, note, vel, source) -> Engine -> sync.forwardNote -> broadcast({type:'note'})
slave:  wifi control -> isWire -> emit -> SyncController.onIncoming (mode === slave) -> opts.playNote -> bus.noteOn(note, vel, 'peer')
midi slave: needs nothing new — midi.ts already plays channel-voice note messages
```

### Gesture inventory — the Send notes switch (ADR-014)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| tap / click | toggle sending; off releases every sent note | the XY pad's HOLD |
| tap while another finger holds a key | the same (`onPress`); the held key's note-off still follows | touch-press |
| `Enter` / `Space` (focused) | the same toggle | native button |
| long-press / double-tap | nothing new: one or two toggles | — |

## Scenarios (BDD)

```gherkin
Scenario: A master with Send notes on sends its live keys (REQ-a-master-can-send-its-notes)
  Given the active role is master and Send notes is on
  When the player presses and releases key 60 on the on-screen keyboard
  Then every transport is sent a note-on and then a note-off for 60
  And a note the sequencer plays is not sent
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: The switch shows only with Master selected (REQ-a-master-can-send-its-notes)
  Given the Sync mode is Off or Slave
  Then the Send notes switch is hidden
  When Master is selected
  Then it shows, with its remembered state
# pinned by: tests/ui/sync-section.test.ts

Scenario: Send notes off, or not master, sends nothing (REQ-forwarding-costs-nothing-when-off)
  Given Send notes is off, or the role is slave
  When the player presses key 60
  Then no transport is sent a note
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: A key held from two sources is sent once (REQ-one-note-on-per-held-key)
  Given Send notes is on as master
  When key 60 is pressed over MIDI and on screen, and the MIDI key is let go
  Then one note-on was sent and no note-off yet
  And letting go on screen sends the note-off
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: Switching off mid-chord releases the chord on the slave (REQ-no-note-is-left-hanging)
  Given keys 60 and 64 have been sent on
  When Send notes is turned off
  Then note-offs for 60 and 64 are sent
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: A slave voices a peer's note and releases it when the link drops (REQ-a-slave-voices-a-peers-notes, REQ-no-note-is-left-hanging)
  Given the selected mode is slave and a WiFi peer is linked
  When the peer sends a note-on for 62
  Then the slave plays 62 under the source peer
  When the link goes away
  Then 62 is released
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: A dropped WiFi link releases its notes while MIDI keeps the slave running (REQ-no-note-is-left-hanging, regression)
  Given a playing slave with a MIDI input port and a WiFi peer
  And the peer has sent a note-on for 62
  When the WiFi link goes away
  Then 62 is released, though the role is still slave
# pinned by: tests/audio/transport/sync/sync-note-forwarding.test.ts

Scenario: The MIDI wire carries notes on channel 1 (REQ-midi-carries-notes-on-channel-one)
  When a note-on of velocity 0.5 for 60 and its note-off are sent
  Then every output receives [0x90, 60, 64] and then [0x80, 60, 0]
  And a note-on of velocity 0 is sent with velocity 1
# pinned by: tests/audio/transport/sync/midi-sync-transport.test.ts

Scenario: A malformed peer note is dropped (REQ-wifi-carries-notes-on-the-control-channel, edge)
  When the control channel delivers {t:'note', on:true, n:200, v:0.5}, {t:'note', on:'yes', n:60, v:1} or {t:'note', on:true, n:60.5, v:2}
  Then no message is emitted
  And {t:'note', on:true, n:60, v:0.5} is emitted as a note-on
# pinned by: tests/audio/transport/sync/webrtc-sync-transport.test.ts
```

## Tests & verification

- Unit: `tests/audio/transport/sync/sync-note-forwarding.test.ts`,
  `midi-sync-transport.test.ts`, `webrtc-sync-transport.test.ts`; UI:
  `tests/ui/sync-section.test.ts`. E2E: `e2e/webrtc-sync.spec.ts` pairs two pages over a
  real DataChannel and plays a key across it, then checks the switch's release and
  persistence. Headless Chromium has no MIDI ports, so the MIDI wire is unit-tested only.
- By hand, two devices: pair over WiFi, master with Send notes on, play a chord
  and let go, then pull the link mid-chord; nothing hangs on the slave.

## Open questions / future

- **Timing**: a note is sent when it is played and voiced when it arrives, so
  the slave hears it one network hop late (a few ms on a LAN). Scheduling it on
  the sync clock would line it up with the grid, at the cost of delaying the
  master's own feel or the slave's.
- **Both ways**: only a master sends. A jam where each device's keys play on both
  would need a sender that is not the clock master.
- **Channel**: MIDI out is fixed to channel 1; a channel picker would let one
  master play several hardware synths.
- **MIDI loops**: MIDI-in notes are sent out of every MIDI output too (a soft thru).
  A cable or virtual port that routes VAST's own output back into its input would
  hold a key: the echo becomes a second holder that never lets go. A per-port
  output choice, or not echoing `midi` notes to the MIDI wire, would close it.
