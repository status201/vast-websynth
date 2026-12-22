# Voicing, unison, glide & drift (voice management)

```yaml
id: voicing
status: implemented
version: 16
owner: core
related:
  - architecture
  - oscillators
  - scale-quantization
  - chord-tools
  - arpeggiator
  - note-latch           # holds back note-offs; stands beside PRIO
  - runtime-performance  # REQ-an-idle-voice-is-unplugged answers its open question
  - sequencer            # the spread stage is the voice's second output edge; the legato tie
  - envelopes            # what a retrigger is
  - ../decisions/adr-028-a-tie-never-re-strikes
source:
  - src/audio/polyphony.ts     # voice pool, alloc, unison, glide, drift (ADR-008)
  - src/audio/engine.ts        # builds voices; thin playNote/releaseNote delegators
  - src/audio/engine-params.ts  # bindVoiceParams, called from Engine.subscribeParams
  - src/audio/voice.ts
  - src/audio/oscillator.ts    # Osc.setFrequency: the anchored glide
  - src/state/params.ts
  - src/ui/shell/header.ts           # the VOICE segmented
  - src/ui/panels/synth-panels.ts    # UNI (unison) + PRIORITY + GLIDE + the AMP ENV trigger switch
  - src/ui/shell/wheels.ts           # pitch-bend, transpose and mod strips, PRIO
  - src/audio/transport/note-output.ts  # NoteOptions.legatoFrom
```

How notes become voices: poly vs mono, unison stacking, glide, analogue drift,
pitch bend and keyboard transpose. These are the engine-level "how it plays"
controls, distinct from per-voice tone ([oscillators](oscillators.md)).

## Background / Why

Voice allocation is as much a synth's character as its oscillators: mono with glide
for bass and leads, poly for chords, unison for a fat stack, and per-voice
**drift** for an "alive" quality. `glide.mode` defaults to `always` (1), because
`always` at glide time 0 plays exactly like no glide, so presets are unchanged.

## Requirements

- **REQ-mode-switch-kills-all-voices** — `voicing.mode` toggles mono/poly, and
  switching **kills all voices** so no note hangs across the change.
- **REQ-a-live-note-starts-ahead-of-the-render** — A note with no time of its
  own, and its release, land at `liveStartTime(ctx)`, one render burst ahead
  ([live-trigger-timing](live-trigger-timing.md)
  REQ-a-live-trigger-starts-ahead-of-the-render).
- **REQ-unison-stacks-detuned-copies** — Unison stacks `1..4` detuned copies per
  note (`unison.detune` cents).
- **REQ-glide-controls-portamento** — Glide time + mode control portamento; the
  defaults are a no-op.
- **REQ-the-glide-switch-reads-on** — (v9) MIX / FEEL's glide switch reads **OFF /
  ON / LEGATO**. Only the button text differs: `glide.mode`'s labels stay `['off',
  'always', 'legato']`, so files, the MCP tools and the authoring guide say
  `always`. The text is derived from `GLIDE_MODE_LABELS` with `always` swapped,
  so count and order cannot drift. `ALWAYS` overflowed the MIX / FEEL body
  (responsive-synth-panels.md REQ-selectors-never-outgrow-their-panel). OFF is not
  GLIDE 0 ms: demos switch glide off while keeping a time stored.

  **A glide starts from the pitch the previous one had reached, on both engines.**
  `Osc.setFrequency` must cancel, because a stolen voice may still carry the old
  note's pitch scheduled a lookahead ahead. The cancel is **anchored** (ADR-027),
  and the anchor is **computed, not read back**: `Osc` keeps the `{from, to, at,
  tau}` of the glide it scheduled and evaluates the one-pole in closed form (as
  `SamplerMachine.cutHit` does for gain). A bare cancel made Gecko glide from the
  constructed 440 Hz.
- **REQ-analogue-drift-is-off-by-default** — Drift adds subtle per-voice pitch
  wander (default 0). Its 110 ms interval runs **only while drift > 0**: `setDrift`
  starts it on 0→>0 and, on >0→0, settles the detune source to 0 and clears it.
- **REQ-bend-and-transpose-shift-pitch** — Pitch bend (`±` cents) and keyboard
  transpose (`±2` oct) shift pitch globally.
- **REQ-note-events-flow-through-the-bus** — Note events flow `bus.onNote →
  Engine.playNote / releaseNote` unless the arp's `passthroughSuppressed` is set
  (the arpeggiator then owns triggering; the sequencer never suppresses).
- **REQ-voice-lifecycle-gates-the-ladder** — (v2) Voices boot with the filter
  inactive, `noteOn` activates it unconditionally, and release-completion / `kill`
  deactivate it ([ladder-filter](ladder-filter.md) REQ-the-filter-idles-when-gated).
- **REQ-an-idle-voice-is-unplugged** — The same lifecycle decides whether a voice
  is **connected to the voice bus at all**. An idle voice's output edges (the dry
  edge, and the panned edge while the spread stage is engaged — [sequencer](sequencer.md)
  REQ-the-spread-stage-engages-off-centre) are **disconnected**, so the renderer,
  which pulls only what reaches the destination, skips the whole voice: its three
  oscillators, gains, sources and filter worklet (ADR-012's true bypass, applied to
  voices). Pool voices boot unplugged; `noteOn` plugs the voice in, synchronously
  and before its attack (which lands at `when >= liveStartTime`), whatever its
  state; release completion and `kill`'s fade window unplug it, at the same
  moments they deactivate the filter, when its VCA has already reached silence
  (11 time constants into the release, ≈ −95.5 dB, about a 16-bit floor — a longer
  wait only keeps a busy song's pool awake for nothing audible; 30 ms after
  `kill`'s 3 ms cut). The spread
  stage keeps its own engaged state while a voice is unplugged and applies it when
  the voice is plugged back in, so engaging it never reconnects an idle voice.
  The saving is what `npm run bench:perf`'s idle and held-note scenarios print;
  with every voice sounding there is nothing to skip.
- **REQ-passthrough-remembers-what-it-played** — (v3) A raw key may be re-pitched
  by the key or expanded into a chord ([scale-quantization](scale-quantization.md),
  [chord-tools](chord-tools.md)). `Polyphony.releaseNote` looks up by note number,
  so a note-off that re-derived the mapping after a change would strand a voice.
  So `Engine.heldIn` maps raw key → the notes actually sounded, and who holds
  them (REQ-a-note-sounds-while-any-source-holds-it). The first note-on stores;
  the last holder's note-off replays and deletes. This is the sequencer's rule
  ([sequencer](sequencer.md) REQ-every-note-is-shifted-by-the-slot-transpose), and
  it lets a player change key or engage chord memory while holding a chord. The
  map is bounded (128 keys × ≤4 notes) and cleared with `killAll`.
  **A note the passthrough played is always released, arp or no arp**: the arp
  gate applies to note-on only. A note-off for a key the passthrough never played
  (pressed while the arp owned the stream), or that a Panic has silenced since, is
  ignored: released by pitch it would cut a sequencer's note on the same one. Switching the arp mid-hold
  moves the held keys between the two paths ([arpeggiator](arpeggiator.md)
  REQ-a-held-chord-changes-hands). *Accepted:* two
  *different* keys can quantize onto one note, so releasing either stops it.
  That is how hardware quantizers behave.
- **REQ-a-note-sounds-while-any-source-holds-it** — One raw key can be held by
  several sources at once: two fingers on one on-screen key, a finger and the
  computer key, a MIDI keyboard and either (`source` on the bus,
  [input-control](input-control.md) REQ-all-input-goes-through-the-bus). The
  note sounds until the **last** of them lets go. A source holds a key **at most
  once**: a second note-on from a source already holding it re-strikes the note
  without adding a hold, so one note-off from that source still ends its hold.
  That is the point of holding by source rather than counting presses. MIDI gear
  repeats note-ons with a single note-off, and a sustained key re-pressed under
  the pedal does too ([midi-input](midi-input.md)); a counter would hang those
  notes. A note-off from a source that is not holding the key changes nothing.
  A re-strike plays the notes the key is already sounding, never a fresh mapping,
  so a key change mid-hold cannot strand the first ones. The sound and the lit
  key therefore end together, with the last hold.
- **REQ-a-stolen-voice-leaves-the-held-list** — (v4) `heldNotes` maps a sounding
  note to its voices. When the pool is full, `pickVoice` steals the oldest playing
  voice. So taking a voice **evicts it from whatever note holds it**, and an empty
  entry is dropped. The invariant: *a voice appears in at most one `heldNotes`
  entry*. Without it, releasing the robbed note stops the thief. **Mono is not
  exempt**: in mono every note plays `voices[0..count-1]`, so `evictVoice` runs
  there too, leaving one entry, the newest note. A mono note also releases any voice
  an older note still holds above the current unison count, since UNI may have come
  down while the key was held. Which held key that note belongs
  to, and what sounds when it is let go, is not this rule's business: that is
  note priority (REQ-mono-keys-fall-back-by-priority).
  A note never steals a voice it has just taken for another of its own unison copies,
  and of voices struck at the same time the one taken longest ago goes first. So a
  chord too big for the pool keeps its last notes whole. This is not refcounting. The map is keyed by
  note number, so two sequencer tracks on one pitch share a voice and the later
  pan wins ([sequencer](sequencer.md) REQ-two-tracks-on-one-pitch-share-a-pan).
- **REQ-a-legato-note-takes-over-the-held-voices** — (v13) `playNote(note, velocity,
  when, { legatoFrom })` asks the pool to **continue** `legatoFrom` as `note` rather
  than strike it. When `legatoFrom` is held and every voice under it is `playing`,
  those voices are re-filed under `note` (a voice still appears in one entry
  only) and each gets `noteOn(..., { retriggerAmp: false, retriggerFil: false })`: the
  new pitch, glide, bend and key tracking land as for any note, while neither envelope
  is triggered and `noteOnAt` keeps the first strike's time. The caller's
  `legatoGlide` rides along as the voice's `levelGlide`: a new velocity rescales both
  envelopes and glides the velocity source over it ([envelopes](envelopes.md)
  REQ-a-continued-note-rescales-without-restarting), and an unchanged one writes
  nothing. Each envelope compares against **its own** peak, since a single-trigger
  switch on one of them can leave the two struck at different velocities. A strike
  cancels a velocity-source glide still queued after it (anchored by the strike's
  own value), so a live note never inherits a sequenced step's velocity. Only a continuation carries it — a single-trigger overlap below never
  does, so live legato playing keeps its first strike's level. A tie continues both envelopes whatever the trigger switches below say. If `note` is already held by something else (another sequencer track on that
  pitch), the voices **join** its entry, which is the same collapse
  REQ-two-tracks-on-one-pitch-share-a-pan records. When the voices are gone, it
  releases whatever `legatoFrom` still holds and plays `note` as a normal note-on, so
  the caller never has to release `legatoFrom` itself. Mono continues on its fixed
  voices whenever `legatoFrom` is held. Only the [sequencer](sequencer.md) passes it
  (REQ-a-tie-continues-the-note-without-retriggering).
- **REQ-single-trigger-legatos-a-mono-line** — (v13) `env.amp.trigger` and
  `env.fil.trigger` pick, **each for its own envelope**, how a **mono** voice treats a
  note that arrives while another is held: **Multi** (0, default, ADR-006) re-strikes
  that envelope as before; **Single** (1) lets it run on, as `legatoFrom` does. That is
  the Minimoog's single-trigger, split per envelope as on the Sub 37 and Voyager,
  because the split is the musical part: a SINGLE amp over a MULTI filter plays a
  legato line with no dip in level while every note still gets its own filter sweep;
  the reverse keeps one filter sweep opening across a phrase of re-attacked notes. Both
  are patch params, so presets carry them. **Poly ignores them**: there each note has
  its own voice and nothing to continue. They pair with `glide.mode` LEGATO (glide
  only when overlapping), which decides the pitch where these decide the envelopes.
  The velocity source and `noteOnAt` follow the **amp** envelope: a note that re-strikes
  its level is a new strike, one that only re-sweeps its filter is not. A re-swept
  filter takes the new note's velocity for its depth (envelopes.md
  REQ-filter-env-follows-velocity).
- **REQ-mono-keys-fall-back-by-priority** — In mono, the keys held through the
  passthrough (on-screen and computer keys, MIDI: everything `Engine.handleNote`
  plays) form a stack, and `voicing.priority` picks which of them sounds:
  **LAST** (0, default) the newest, **LOW** (1) the lowest sounded note, **HIGH**
  (2) the highest; a tie on pitch goes to the newer key. A press sounds the winner
  when the winner is the pressed key (so a re-pressed key re-strikes, as before) or
  when the winner is not sounding; a key that loses under LOW or HIGH stays silent
  until it wins. Releasing the **sounding** key **falls back** to the new winner, at
  the velocity that key was pressed with; releasing the last key releases the note;
  releasing a key that is not sounding changes nothing. That is how every mono
  hardware synth plays, and leads and basslines are played that way: before this,
  releasing the newest key while an older one was held left silence.
  **Only keys enter the stack.** The sequencer and the arpeggiator schedule each
  release when they schedule the note (`releaseNote(n, gateEnd)`), so at call time
  nothing of theirs is "held", and a priority that could refuse a sequenced note
  would break the pattern. They play exactly as before, which is also why the
  default LAST, though it changes how a mono patch answers overlapping keys, changes
  no song, demo or render (ADR-006: the stored sound is untouched; the old behaviour
  was the defect). A key held by the MIDI sustain pedal is still held, since the
  pedal defers its note-off ([midi-input](midi-input.md)). A priority change applies
  from the next key event; `killAll` (Panic, a mode switch) forgets the stack;
  POLY ignores the param. The stack is keyed by sounded note, so two keys that
  quantize onto one note share an entry, the quirk
  REQ-passthrough-remembers-what-it-played already accepts. Handing the held keys
  to the arp releases them as **one** batch, so no fallback sounds on the way out.
- **REQ-notes-let-go-together-fall-back-once** — Keys that one gesture lets go of are
  released as **one** batch, so mono falls back at most once and never strikes a key
  that is itself on its way out. `ParamBus.noteBatch(fn)` marks such a gesture. The
  note events inside it still reach every listener one by one, since the arp, **Send
  notes** and the key lights count each of them; `Engine` collects the notes they
  release and hands them to `Polyphony.releaseKeys` together when the batch closes. A
  press inside a batch releases what was collected before it sounds, so a note both
  let go and struck in one batch ends up sounding. The batches are: the sustain pedal
  coming up, All Notes Off and All Sound Off, a MIDI port or sync master going away,
  the computer keys on a lost focus or a layout change, the on-screen keys on a range
  change, and [note-latch](note-latch.md).
- **REQ-a-fallback-obeys-the-trigger-switches** — A fallback is a note arriving
  while another is still sounding, so it plays through the same mono path as any
  overlapping note: **Single** continues it on the running envelope (no re-strike,
  and no level glide: it keeps the first strike's level), **Multi** re-strikes it,
  and glide **LEGATO** glides to it (REQ-single-trigger-legatos-a-mono-line). The
  old note is never released first, which would make every fallback a fresh strike.
- **REQ-the-panel-reads-mix-feel** — The panel holding LEVEL, NOISE, GLIDE, DRIFT
  and the glide mode is titled **MIX / FEEL**, after the pattern of
  SUB / UNI: a sound source, then a behaviour. MIX is the sound's level into its
  effects ([channel-strip](channel-strip.md) REQ-the-synth-level-belongs-to-the-sound)
  and the noise mixed into the voice;
  FEEL is how notes play into each other (glide, LEGATO, drift). It is not
  MIXER, because the oscillators' levels sit on their own panels, and not VOICE,
  the header's MONO | POLY switch. Only the title changed: the panel's id, tint and
  help topic stay `mixer`, so no testid, info badge or help link moves.
- **REQ-priority-sits-beside-the-wheels** — The note-priority switch
  (`seg-voicing.priority`) stands in the **wheels box above the keyboard, right
  of MOD**, its three segments stacked top to bottom over a PRIO label, the way
  the strips carry theirs. Priority decides which held key sounds, so it belongs
  with the controls a player reaches for while holding keys (PITCH, OCT, MOD),
  not on the faceplate among the sound's knobs. It stays a sound param — a preset
  carries it, as it carries MONO | POLY in the header; only its place moved.
  - **It reads LST / LO / HI**, short enough to stand beside LATCH
    ([note-latch](note-latch.md) REQ-latch-sits-beside-priority). Only the button text
    is short (a screen reader hears the full word): files, the MCP tools and the authoring guide keep `NOTE_PRIORITY_LABELS`
    (`last`, `low`, `high`), as the glide switch keeps its own labels
    (REQ-the-glide-switch-reads-on).
  - **The box grows sideways, never taller.** `--wheel-col` is 180 px: three strips
    and the two switch columns (PRIO, LATCH), at the scope's expense. Narrower, the
    strips are too thin to grab and the labels run into each other; wider costs a
    phone too much scope. The EQ's control column follows the same
    property ([equalizer](equalizer.md) REQ-the-eq-page-mirrors-the-scope-row).
  - **Why not in MIX / FEEL.** That panel holds the glide switch in its top zone
    over a 2×2 block (LEVEL, NOISE, GLIDE, DRIFT), the height of SUB / UNI and
    AMP ENV. A second switch below or above that block is a third zone: it grows
    the one-row faceplate by 40 px at 1920 px and wider and pushes the keyboard
    off a 1080p screen ([keyboard-range](keyboard-range.md)). A dropdown in the
    panel's title was tried and read wrong: OSC's and FILTER's titles switch what
    the panel *is*, and priority does not.
- **REQ-the-trigger-switches-dim-in-poly** — While `voicing.mode` is POLY both
  MULTI | SINGLE switches, and the LST | LO | HI priority switch beside the
  wheels, are **dimmed** (opacity 0.45, the `Knob` disabled look) and
  take no clicks, with a tooltip saying they are Mono only. They keep their place
  rather than hiding, as SHAPE does under GROWL (filter-models.md
  REQ-shape-is-scream-only, ADR-014): the switch reads as "not in play in this mode",
  never as a layout that jumps. The stored value is untouched, so switching back to
  MONO brings the setting back as it was. `Segmented.setDisabled(on, why?)` does the
  dimming, and the native `disabled` on its buttons blocks the click and the
  keyboard alike.

## Technical design

### Data shapes (registry)

```yaml
voicing.mode:      { discrete, labels: VOICING_LABELS, range: 0..1, default: 1 }
voicing.priority:  { discrete, labels: NOTE_PRIORITY_LABELS, range: 0..2, default: 0 }  # last; append-only
unison.voices:     { discrete, labels: UNISON_LABELS, range: 1..4, default: 1 }   # no-op default
unison.detune:     { range: 0..50, default: 12, unit: cents }
mixer.glide:       { range: 0..1, default: 0, format: ms }
glide.mode:        { discrete, labels: GLIDE_MODE_LABELS, range: 0..2, default: 1 }  # 'always'
env.amp.trigger:   { discrete, labels: [multi, single], range: 0..1, default: 0 }   # no-op default
env.fil.trigger:   { discrete, labels: [multi, single], range: 0..1, default: 0 }   # no-op default
analog.drift:      { range: 0..1, default: 0 }                                       # no-op default
master.pitchBend:  { range: -1..1, default: 0, unit: semitones }
keyboard.transpose:{ discrete, range: -2..2, default: 0 }
```

### Layer touchpoints

```yaml
engine (subscribeParams → bindVoiceParams, engine-params.ts) -> Polyphony setters (poly/unison/glide/drift live there):
  voicing.mode  -> Engine.setPoly(v >= 0.5) -> polyphony.setPoly   # kills all voices on change, and with
                                                     #   them the latched notes (note-latch.md)
  voicing.priority -> polyphony.setPriority(x)        # mono key stack only
  unison.voices -> polyphony.setUnisonCount(x)        # max(1, round(x))
  unison.detune -> polyphony.setUnisonDetune(x)
  mixer.glide   -> all((v, x) => v.setGlide(x))        # per-voice
  glide.mode    -> polyphony.setGlideMode(x)
  env.amp.trigger -> polyphony.setSingleTrigger('amp', v >= 0.5)
  env.fil.trigger -> polyphony.setSingleTrigger('fil', v >= 0.5)
  analog.drift  -> polyphony.setDrift(x)               # drift source owned by Polyphony
  master.pitchBend -> rampTo(this.pitchBend.offset, x * PITCH_BEND_RANGE_CENTS, FAST)
note flow: bus.onNote -> Engine.handleNote -> Engine.pressKey / releaseKeys -> Polyphony (unless passthroughSuppressed)
  sequencer / arp -> Engine.playNote / releaseNote -> Polyphony (never the key stack)
ui: src/ui/shell/header.ts (VOICE), src/ui/shell/wheels.ts (an LST | LO | HI
  Segmented right of MOD, seg-voicing.priority), src/ui/panels/synth-panels.ts (UNI, GLIDE, and a
  MULTI | SINGLE Segmented in the top zone of AMP ENV (seg-env.amp.trigger) and of
  FILTER ENV (seg-env.fil.trigger)), src/ui/shell/bottom.ts (pitch-bend + transpose)
  gestures (ADR-014) for the trigger and priority switches: click a segment; no drag, wheel
  or long-press; in POLY none at all (dimmed, REQ-the-trigger-switches-dim-in-poly)
```

### Contract

```yaml
Polyphony:                       # src/audio/polyphony.ts
  playNote(note, velocity, when?, opts?)   # opts.legatoFrom continues that held note
  setSingleTrigger(env: 'amp' | 'fil', on)  # single-trigger per envelope (mono only)
  setPriority(index)                         # NOTE_PRIORITY_LABELS index (mono only)
  pressKey(note, velocity)                   # a held key: mono goes through the priority stack,
                                             #   poly is playNote
  releaseKeys(notes)                         # let go of keys at once; mono falls back at most once,
                                             #   poly (and an untracked note) is releaseNote
Voice.noteOn(note, velocity, when, opts?: VoiceNoteOptions)  # opts.retriggerAmp = false: amp envelope runs on,
                                           #   velocity source and noteOnAt untouched
                                           # opts.retriggerFil = false: filter envelope runs on
                                           # both default true
```

## Scenarios (BDD)

```gherkin
Scenario: A pool voice boots unplugged (REQ-an-idle-voice-is-unplugged)
  Given a voice connected to the voice bus by connectTo
  Then neither of its output edges reaches the bus until a note arrives
# pinned by: tests/audio/voice.test.ts

Scenario: A note plugs the voice in before its attack (REQ-an-idle-voice-is-unplugged)
  Given an unplugged voice
  When noteOn fires
  Then its dry edge is connected to the bus within that call
  And a second noteOn on the plugged voice connects nothing twice
# pinned by: tests/audio/voice.test.ts

Scenario: Release completion and kill unplug the voice (REQ-an-idle-voice-is-unplugged)
  Given a sounding voice
  When its release completes, or kill's fade window passes with no new note
  Then its output edges are disconnected from the bus
  And a noteOn inside kill's window keeps it plugged
# pinned by: tests/audio/voice.test.ts

Scenario: A released voice idles once it is inaudible (REQ-an-idle-voice-is-unplugged, regression)
  Given a voice released with an amp release of R seconds
  Then it is still plugged in and releasing just before 11 time constants (R × 11/3 + 0.1 s)
  And it is idle and unplugged just after
  And the level it idles at lies between −90 and −100 dB
# pinned by: tests/audio/voice.test.ts

Scenario: A second release re-arms the idle timer instead of adding one (REQ-an-idle-voice-is-unplugged, regression)
  Given a releasing voice
  When noteOff arrives again for a later time
  Then only the later release's timer is armed
  And the voice is not idled and unplugged while its later tail still sounds
# pinned by: tests/audio/voice.test.ts

Scenario: The spread stage never plugs an idle voice back in (REQ-an-idle-voice-is-unplugged, edge)
  Given an unplugged voice and the spread stage engaging
  Then its panned edge stays disconnected
  When a note plugs the voice in
  Then both its dry and its panned edge reach the bus
  And unplugging it again takes both edges down
# pinned by: tests/audio/voice.test.ts

Scenario: An idle synth costs a fraction of what it did (REQ-an-idle-voice-is-unplugged, perf)
  Given the default patch with no note held
  When npm run bench:perf measures idle and 1 note
  Then the audio load falls well below the all-voices-rendering baseline
  And a note started on an unplugged voice still starts without a click
# pinned by: npm run bench:perf --compare (a before/after pair); onsets by ear and 3rd-difference scan, Blink and Gecko

Scenario: Releasing an older key in mono does not cut the sounding note (regression)
  Given voicing.mode is mono
  And the user holds C3, then holds E3 while still holding C3
  When the user releases C3
  Then E3 is still sounding
  And releasing E3 then stops it
# pinned by: tests/audio/polyphony.test.ts

Scenario: A glide leaves from the pitch in flight, not the last one assigned (regression)
  Given mixer.glide is above zero and a note is gliding from C3 toward C4
  When a new note arrives before the glide has settled
  Then the frequency curve is pinned at the value the glide had reached
  And the new approach starts from that value on Blink and on Gecko alike
# pinned by: tests/audio/oscillator-glide.test.ts, recipes/verify-audio-by-ear.md

Scenario: A live note is scheduled a render burst ahead (REQ-a-live-note-starts-ahead-of-the-render, regression)
  Given the context reports a baseLatency
  When a key plays a note with no time of its own, and releases it
  Then the attack is anchored at currentTime + baseLatency, not at currentTime
  And the release is placed with the same margin, after the attack
  And a note given its own time is scheduled exactly there
# pinned by: tests/audio/polyphony.test.ts

Scenario: Switching mono<->poly never leaves a hanging note
  Given a note is sounding
  When the user toggles voicing.mode
  Then all voices are killed and no note hangs
# pinned by: tests/state/params.test.ts (subscription); manual/e2e controls

Scenario: Changing the key while a note is held never hangs it (REQ-passthrough-remembers-what-it-played, regression)
  Given a key is held and sounding through the passthrough
  When scale.root changes and the key is then released
  Then the note that was started is the note released, and no voice is left sounding
# pinned by: tests/audio/engine-scale.test.ts

Scenario: A key let go after a Panic releases nothing (REQ-passthrough-remembers-what-it-played, regression #262)
  Given a key held across a Panic, and a sequencer note sounding on the same pitch since
  When the key is released
  Then no note is released
# pinned by: tests/audio/engine-scale.test.ts

Scenario: Releasing a key whose voice was stolen leaves the thief sounding (REQ-a-stolen-voice-leaves-the-held-list, regression)
  Given every voice in the pool is playing a held note
  When one more note is played, stealing the oldest voice
  And the note that voice used to play is released
  Then the stolen voice keeps sounding its new note
  And no note-off reaches a voice playing something else
# pinned by: tests/audio/polyphony.test.ts (voice stealing keeps heldNotes
#            honest — releasing the robbed note does not stop the thief)

Scenario: A unison chord too big for the pool keeps whole notes (REQ-a-stolen-voice-leaves-the-held-list, regression)
  Given 8 voices and 4 unison copies
  When a four-note chord is struck at one time
  Then the last two notes each sound on four different voices
# pinned by: tests/audio/polyphony.test.ts

Scenario: Lowering UNI under a held mono key hangs nothing (REQ-a-stolen-voice-leaves-the-held-list, regression #250)
  Given mono with 4 unison copies and a held key
  When UNI goes down to 1, another key is played, and both are released in either order
  Then every voice is released
# pinned by: tests/audio/polyphony.test.ts

Scenario: A stolen note stops when it is stolen, not when its key is released (REQ-a-stolen-voice-leaves-the-held-list)
  Given every voice in the pool is playing a held note
  When one more note is played
  Then the oldest note stops immediately, because its voice was taken
  And its entry no longer claims that voice
# pinned by: tests/audio/polyphony.test.ts (voice stealing keeps heldNotes
#            honest — still releases the note the stolen voice actually plays)

Scenario: A note keeps its own voices when the pool has room (REQ-a-stolen-voice-leaves-the-held-list, edge)
  Given fewer notes are held than there are voices
  When another note is played
  Then an idle voice is taken and every held note still owns its own voices
# pinned by: tests/audio/polyphony.test.ts

Scenario: A legato note moves the held voices without a retrigger (REQ-a-legato-note-takes-over-the-held-voices)
  Given voicing is poly and note 60 is held on one voice
  When note 64 is played with legatoFrom 60
  Then that same voice receives noteOn(64, …) triggering neither envelope, and no other voice is taken
  And releasing 64 stops it, while releasing 60 does nothing
# pinned by: tests/audio/polyphony.test.ts

Scenario: Only a continuation carries the level glide (REQ-a-legato-note-takes-over-the-held-voices)
  Given a note is held, in poly and in mono
  When a note is played with legatoFrom and legatoGlide
  Then the continued voices receive that glide as levelGlide
  And a mono single-trigger overlap, played with no legatoFrom, receives none
# pinned by: tests/audio/polyphony.test.ts

Scenario: A legato note onto a pitch another track holds joins it (REQ-a-legato-note-takes-over-the-held-voices, edge)
  Given note 64 is held on one voice and note 60 on another
  When 64 is played with legatoFrom 60
  Then both voices are filed under 64 and one release of 64 stops both
# pinned by: tests/audio/polyphony.test.ts

Scenario: A legato note whose voices were stolen falls back to a strike (REQ-a-legato-note-takes-over-the-held-voices, edge)
  Given legatoFrom names a note that no longer holds a voice
  When the note is played
  Then it takes a voice with a normal, retriggering noteOn
# pinned by: tests/audio/polyphony.test.ts

Scenario: A retrigger-free noteOn leaves both envelopes running (REQ-a-legato-note-takes-over-the-held-voices)
  Given a sounding voice
  When noteOn arrives with retriggerAmp and retriggerFil false
  Then neither the amp nor the filter envelope is triggered, and the pitch still moves
  And with only one of them false, only the other envelope is triggered
# pinned by: tests/audio/voice.test.ts

Scenario: Single trigger keeps a mono legato line on one attack (REQ-single-trigger-legatos-a-mono-line)
  Given voicing is mono and env.amp.trigger and env.fil.trigger are single
  When C3 is held and E3 is played over it
  Then E3 does not retrigger the envelopes
  And a note played after every key is up retriggers as usual
  And with both multi, or in poly, E3 retriggers exactly as before
# pinned by: tests/audio/polyphony.test.ts

Scenario: Each envelope keeps its own trigger (REQ-single-trigger-legatos-a-mono-line)
  Given voicing is mono, env.amp.trigger is single and env.fil.trigger is multi
  When C3 is held and E3 is played over it
  Then E3 re-sweeps the filter envelope but leaves the amp envelope running
# pinned by: tests/audio/polyphony.test.ts

Scenario: Releasing the newest key falls back to the one still held (REQ-mono-keys-fall-back-by-priority)
  Given voicing.mode is mono and voicing.priority is last
  And the user holds C3 at velocity 0.5, then E3 over it
  When the user releases E3
  Then C3 sounds again, at velocity 0.5
  And releasing C3 then stops it
# pinned by: tests/audio/polyphony.test.ts

Scenario: Low and high priority keep the lowest or highest key sounding (REQ-mono-keys-fall-back-by-priority)
  Given voicing.mode is mono and voicing.priority is low
  When the user holds C3, then E3 over it
  Then E3 does not sound and C3 keeps sounding
  And releasing C3 sounds E3
  And with voicing.priority high the same keys keep E3 and fall back to C3
# pinned by: tests/audio/polyphony.test.ts

Scenario: Releasing a key that is not sounding changes nothing (REQ-mono-keys-fall-back-by-priority, edge)
  Given voicing.mode is mono, C3 then E3 are held and E3 is sounding
  When the user releases C3
  Then no voice is struck or released, and E3 sounds on
# pinned by: tests/audio/polyphony.test.ts

Scenario: Sequenced and arp notes never enter the key stack (REQ-mono-keys-fall-back-by-priority, back-compat)
  Given voicing.mode is mono and voicing.priority is low
  When the sequencer plays E3 over a held C3 key
  Then E3 sounds, as it did before priority existed
  And Poly ignores voicing.priority, playing every key
# pinned by: tests/audio/polyphony.test.ts

Scenario: Handing the held keys to the arp releases them without a fallback (REQ-mono-keys-fall-back-by-priority, edge)
  Given voicing.mode is mono and C3 and E3 are held through the passthrough
  When the arpeggiator is switched on
  Then both keys are released in one batch and nothing is struck
# pinned by: tests/audio/polyphony.test.ts, tests/audio/engine-scale.test.ts

Scenario: Priority sits beside the wheels (REQ-priority-sits-beside-the-wheels)
  Given the default layout
  Then the priority switch is in the wheels box, right of MOD, its segments stacked
  And MIX / FEEL's body holds the glide switch over its four knobs and nothing more
  And at 1920x1080 and at 2560x1440 the keyboard still ends inside the viewport
    and keeps its key proportions
# pinned by: tests/ui/wheels.test.ts, tests/ui/synth-panels-trigger.test.ts,
#   e2e/keyboard-height.spec.ts, e2e/responsive-panels.spec.ts

Scenario: Lifting the pedal strikes nothing on the way out (REQ-notes-let-go-together-fall-back-once, regression)
  Given voicing.mode is mono, the sustain pedal is down, and C, E and G were played and let go
  When the pedal comes up, with voicing.priority LAST, LOW or HIGH
  Then no note is struck, and the one that was sounding is released
  But a key still held down is fallen back to, once
# pinned by: tests/audio/note-batch.test.ts

Scenario: Lost focus lets go of the computer keys together (REQ-notes-let-go-together-fall-back-once)
  Given three note keys are held
  When the window loses focus
  Then their three note-offs arrive inside one batch
# pinned by: tests/ui/shortcuts.test.ts

Scenario: A fallback follows the trigger switches (REQ-a-fallback-obeys-the-trigger-switches)
  Given voicing.mode is mono and C3 then E3 are held
  When E3 is released with env.amp.trigger and env.fil.trigger single
  Then C3 is played on the running envelopes, with neither retriggered and no level glide
  And with both multi it re-strikes both envelopes
# pinned by: tests/audio/polyphony.test.ts

Scenario: The trigger switches dim in Poly and come back in Mono (REQ-the-trigger-switches-dim-in-poly)
  Given env.amp.trigger is single and voicing.mode is poly
  Then both MULTI | SINGLE switches and the priority switch are dimmed, their buttons disabled and titled Mono only
  And a click on one changes nothing
  When voicing.mode becomes mono
  Then all three are enabled again and AMP ENV still reads SINGLE
# pinned by: tests/ui/segmented.test.ts, tests/ui/synth-panels-trigger.test.ts

Scenario: Glide defaults reproduce legacy behaviour (backward compat, edge)
  Given glide.mode is 'always' (1) and mixer.glide is 0
  Then notes retrigger with no audible portamento
# pinned by: tests/state/preset.test.ts (existing presets unchanged)

Scenario: A key two sources hold sounds until the last lets go (REQ-a-note-sounds-while-any-source-holds-it, regression)
  Given a key is held by one source and then by a second
  When the first source lets go
  Then the note still sounds, and it is released when the second lets go
  And a source repeating its note-on (a MIDI retrigger) is still released by its single note-off
  And a note-off from a source that never pressed the key releases nothing
# pinned by: tests/audio/engine-scale.test.ts

Scenario: A key held as the arp comes on still releases (REQ-passthrough-remembers-what-it-played, regression)
  Given a key held and sounding through the passthrough
  When the arpeggiator is switched on, and then the key is let go
  Then its note is released
   And a key pressed after the arp came on is neither played nor released by the passthrough
# pinned by: tests/audio/engine-scale.test.ts
```

## Tests & verification

- `tests/state/params.test.ts`, `tests/state/preset.test.ts`,
  `tests/audio/polyphony.test.ts`, `tests/audio/voice.test.ts`, `tests/audio/engine-scale.test.ts` (against the
  production `Engine.handleNote`), `tests/audio/oscillator-glide.test.ts`,
  `e2e/controls.spec.ts` — `npm test` / `npm run e2e`.
- **By ear** (ADR-010): voice stealing with a nine-note chord released
  oldest-first, `npm run bench:audio -- --stagger 0.7`
  ([verify-audio-by-ear](../recipes/verify-audio-by-ear.md); a chord released at
  once cannot expose an allocation bug). Note priority is heard live, on a mono
  lead in Firefox and Chrome: each priority's fallback, Single against Multi, and
  glide LEGATO. The anchored glide is pinned by the suite
  and was A/B'd on Blink; the **Gecko** correction is still owed a Firefox listen.
- **Audio-thread cost**: `npm run bench:perf` (Blink tracing) for
  REQ-an-idle-voice-is-unplugged — compare `--name` runs before and after.

## Open questions / future

- New voice params keep **no-op defaults** ([add-a-parameter](../recipes/add-a-parameter.md)).
