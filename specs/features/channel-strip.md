# Channel strip (LEVEL in, MASTER out)

```yaml
id: channel-strip
status: implemented
version: 1
owner: core
related:
  - architecture
  - sequencer
  - drum-machine
  - sampler
  - song-mode
  - song-file
  - render-to-sampler
  - output-loudness
  - ../decisions/adr-033-a-lane-fader-sits-after-its-effects
  - ../decisions/adr-006-no-op-param-defaults
source:
  - src/audio/engine.ts               # synthFader / drumFader / samplerFader, the splices
  - src/audio/engine-params.ts        # the level and master subscriptions
  - src/audio/lane-mixer.ts           # the faders' values
  - src/state/channel-strip.ts        # upgradeChannelStrips: the v10 → v11 upgrade
  - src/state/song.ts                 # the upgrade at Song.apply
  - src/state/params.ts               # mixer.level, drum.level, sampler.level
  - src/ui/panels/synth-panels.ts     # LEVEL on MIX / FEEL
  - src/ui/panels/drum-panel.ts       # LEVEL beside MASTER
  - src/ui/panels/sampler-panel.ts    # LEVEL beside MASTER
```

Each of the three audio lanes (synth, drums, sampler) is a mixing-desk channel: a
**LEVEL** that sets how hot the source feeds its effect chain, and a **MASTER**
fader after the chain that sets how loud the channel is in the mix.

## Background / Why

Each lane used to have one volume, and it sat at the **head** of the lane's chain:
`seq.master` on `voiceBus`, `drum.master` on `drumBus`, `sampler.master` on
`samplerBus`. So a mix move also changed how hard Dirt, the drum compressor and
the sampler's Dirt were driven, and a lane could not be made louder without
changing its sound. The synth also had no level of its own that a *sound* could
carry: its presets spread over 36 dB, and the only per-sound gain, `master.volume`,
stops at 1. Splitting the volume into an input LEVEL and an output MASTER gives the
desk model a player expects, and gives the synth a level its presets can be
balanced with ([output-loudness](output-loudness.md)).

## Requirements

- **REQ-a-lane-has-a-level-and-a-master** — Every audio lane has two gains:

  | lane | LEVEL (before the inserts) | MASTER (after the inserts) |
  | --- | --- | --- |
  | synth | `mixer.level` on `voiceBus` | `seq.master` on `synthFader`, after `synthPan` |
  | drums | `drum.level` on `drumBus` | `drum.master` on `drumFader`, after `drumOut` |
  | sampler | `sampler.level` on `samplerBus` | `sampler.master` on `samplerFader`, after the sampler chain |

  Every fader feeds `preMaster`. Both gains are smoothed (`rampTo`), so a knob
  sweep never zippers.
- **REQ-a-master-move-changes-no-effect** — A MASTER only scales what its chain
  already made: no insert, compressor or ducker hears it. Driving an effect
  harder is LEVEL's job. A lane mute is unchanged by this split
  ([song-mode](song-mode.md) REQ-a-lane-mute-silences-the-pattern-not-the-hands).
- **REQ-the-synth-level-belongs-to-the-sound** — `mixer.level` is in dB
  (`LEVEL_DB_MIN`..`LEVEL_DB_MAX`, default 0) and is a **patch** param, so a preset
  saves it and a preset load sets it ([presets](presets.md)
  REQ-a-preset-is-only-a-sound). 0 dB is unity, so a sound that never set it plays
  as it always did (ADR-006). `drum.level` and `sampler.level` are song params, like
  the rest of their machines.
- **REQ-a-fresh-session-sounds-as-before** — `drum.level` and `sampler.level`
  default to 0.85, the headroom the single volume used to carry, and `drum.master`
  and `sampler.master` default to 1. So with nothing touched, every lane's gain is
  what it was and every insert sees the level it saw.
- **REQ-a-render-taps-before-the-master** — The bank render taps `synthPan` and
  `drumOut` ([render-to-sampler](render-to-sampler.md)
  REQ-a-drum-render-taps-the-drum-chain), which sit **before** the MASTER fader. A
  rendered bank therefore carries the lane's LEVEL and its inserts, never a mix
  move.
- **REQ-an-older-song-keeps-its-sound** — A song file older than
  `CHANNEL_STRIP_VERSION` is upgraded by `upgradeChannelStrips` so it sounds
  exactly as it did: its lane volume was a gain at the head of the chain, so it
  moves to the LEVEL, and the MASTER goes to 1. For each lane whose volume the file
  sets or its motion drives (a lane it does neither to keeps the defaults, which
  already match):
  - drums / sampler: `<lane>.level` := (the file's `<lane>.level`, else 1) × the
    file's `<lane>.master`, then `<lane>.master` := 1. Motion that targets
    `<lane>.master` (a motion track's `param`, the song's XY axes, a bank's axis
    override) is retargeted to `<lane>.level`: the two share a range and a linear
    taper, so every step plays the gain it did.
  - synth, when its chain is **linear** (`fx.dist.on` off, and `fx.delay.on` off or
    its type DIGITAL or PING PONG), or when motion drives `seq.master`: the volume
    stays on `seq.master`. Through a linear chain a gain sounds the same before or
    after it, and on the fader the song's balance survives picking another sound,
    which replaces `mixer.level` (REQ-the-synth-level-belongs-to-the-sound). Motion
    on `seq.master` stays exact; in a driven chain only the drive into Dirt or the
    delay differs.
  - synth, otherwise (Dirt or a saturating delay, whose sound depends on how hot it
    is fed): `mixer.level` := the file's `mixer.level` (else 0) +
    20·log10(`seq.master`), clamped to `LEVEL_DB_MIN`..`LEVEL_DB_MAX`; `seq.master`
    keeps whatever the clamp left over, so the product is exact. A volume of 0
    stays 0 on the fader. The balance is then part of the sound, and picking
    another sound replaces it.

  A file it reaches is stamped v11, and one whose params and motion name no lane
  volume comes back as-is (it plays the same either way), so the upgrade is
  idempotent. It is the one place the format
  changed the **meaning** of stored keys ([ADR-033](../decisions/adr-033-a-lane-fader-sits-after-its-effects.md)).
- **REQ-the-upgrade-runs-at-every-door** — Every ingested song passes the upgrade:
  the validating door (`Song.parse`, `Song.fromJSON`, so Import, zips, links, paste,
  slots and the autosave) and `Song.apply`, which also covers the built-in demos
  that never pass the validator. The authoring dialect emits v11 when its params
  name a LEVEL key (`LEVEL_KEYS`); a file naming only `<lane>.master` is emitted
  below v11 and upgraded like any older song, so an authored file written before
  the split keeps its meaning ([song-authoring-dialect](song-authoring-dialect.md)
  REQ-the-emitted-version-is-the-lowest-that-fits).
- **REQ-the-strip-is-on-the-lane-surfaces** — The synth's LEVEL is the first knob
  of MIX / FEEL. The drum and sampler headers show LEVEL beside MASTER. The Song
  tab's lane strip keeps its Vol knob, which is the MASTER.

## Technical design

### Contract / public interface

```yaml
upgradeChannelStrips(file: SongFile): SongFile   # pure; v>=11 returned as-is
CHANNEL_STRIP_VERSION: 11
LEVEL_DB_MIN: -36
LEVEL_DB_MAX: 24
LaneMixer.setDrumVol(v) / setSamplerVol(v)       # now ramp drumFader / samplerFader
```

### Data shapes

```yaml
mixer.level:    { range: -36..24 dB, default: 0, patch: true }
seq.master:     { range: 0..1, default: 1 }      # synthFader, post-FX
drum.level:     { range: 0..1, default: 0.85 }   # drumBus, pre-FX
drum.master:    { range: 0..1, default: 1 }      # drumFader, post-FX
sampler.level:  { range: 0..1, default: 0.85 }   # samplerBus, pre-FX
sampler.master: { range: 0..1, default: 1 }      # samplerFader, post-FX
```

### Layer touchpoints & ordering

```
voices → voiceBus[mixer.level] → synth inserts → synthPan ─(render tap)→ synthFader[seq.master] ─┐
drumBus[drum.level] → drum inserts → drumOut ─(render tap)→ drumFader[drum.master] ──────────────┤→ preMaster
samplerBus[sampler.level] → sampler inserts → samplerFader[sampler.master] ─────────────────────┘
```

### Persistence

The six ids persist with the song (`mixer.level` with a preset too). A file's
version decides how its lane volumes read (REQ-an-older-song-keeps-its-sound).

## Scenarios (BDD)

```gherkin
Scenario: Each lane's MASTER sits after its chain (REQ-a-lane-has-a-level-and-a-master, REQ-a-master-move-changes-no-effect)
  Given a booted engine
  Then synthPan feeds synthFader, drumOut feeds drumFader, the sampler chain feeds samplerFader
  And each fader feeds preMaster
  When seq.master, drum.master and sampler.master move
  Then only the three faders' gains move, never voiceBus, drumBus or samplerBus
# pinned by: tests/audio/channel-strip.test.ts

Scenario: LEVEL drives the head of each chain (REQ-a-lane-has-a-level-and-a-master)
  When mixer.level is -6 dB and drum.level and sampler.level are 0.5
  Then voiceBus ramps to 10^(-6/20) and drumBus and samplerBus ramp to 0.5
# pinned by: tests/audio/channel-strip.test.ts

Scenario: A fresh session's lane gains are unchanged (REQ-a-fresh-session-sounds-as-before)
  Given every param at its default
  Then drumBus and samplerBus carry 0.85 and the three faders carry 1
# pinned by: tests/audio/lane-mixer.test.ts, tests/audio/channel-strip.test.ts

Scenario: A v10 song keeps its sound (REQ-an-older-song-keeps-its-sound)
  Given a v10 file with Dirt on, seq.master 0.5, drum.master 0.9 and sampler.master 0.7
  When it is upgraded
  Then mixer.level is 20·log10(0.5) dB and seq.master is 1
  And drum.level is 0.9, sampler.level is 0.7 and both masters are 1
  And the file says version 11
# pinned by: tests/state/channel-strip.test.ts

Scenario: A linear synth chain keeps its volume on the fader (REQ-an-older-song-keeps-its-sound)
  Given a v10 file with seq.master 0.5, and Dirt off with a DIGITAL delay
  Or with Dirt on and a motion track on seq.master
  When it is upgraded
  Then seq.master is still 0.5 and mixer.level is not set
  And the file says version 11
  But with a TAPE delay on, the volume moves to mixer.level
# pinned by: tests/state/channel-strip.test.ts

Scenario: Motion on a lane volume follows it (REQ-an-older-song-keeps-its-sound)
  Given a v10 file with no drum.master, a motion track on drum.master,
    the XY pad's x on sampler.master and a bank's y override on drum.master
  When it is upgraded
  Then each of them targets drum.level / sampler.level, with its steps unchanged
  And drum.master and sampler.master are 1
# pinned by: tests/state/channel-strip.test.ts

Scenario: The upgrade's edges (REQ-an-older-song-keeps-its-sound)
  Given a v10 file whose seq.master is 0, and one that omits every lane volume
  When each is upgraded
  Then the first keeps seq.master 0, and the second gains no strip key
  And upgrading either a second time changes nothing
# pinned by: tests/state/channel-strip.test.ts

Scenario: Every door upgrades (REQ-the-upgrade-runs-at-every-door)
  Given a v10 song with drum.master 0.6
  When it is read by Song.parse, or applied straight from a built-in demo
  Then the bus holds drum.level 0.6 and drum.master 1
  And an authored song naming drum.level expands at v11 and is not upgraded
  And one naming only drum.master expands below v11 and is upgraded, as written before the split
# pinned by: tests/state/channel-strip.test.ts

Scenario: A preset carries the synth level (REQ-the-synth-level-belongs-to-the-sound)
  Given mixer.level is set on the bus
  Then Presets.capture includes it and drum.level is not captured
# pinned by: tests/state/channel-strip.test.ts

Scenario: The knobs are on the lane surfaces (REQ-the-strip-is-on-the-lane-surfaces)
  Given the app is booted
  Then MIX / FEEL shows a LEVEL knob bound to mixer.level
  And the drum and sampler headers show LEVEL bound to drum.level / sampler.level beside MASTER
# pinned by: tests/ui/channel-strip-knobs.test.ts
```

## Tests & verification

- Unit: `tests/state/channel-strip.test.ts`, `tests/audio/channel-strip.test.ts`,
  `tests/audio/lane-mixer.test.ts`, `tests/ui/channel-strip-knobs.test.ts` — `npm test`
- By measurement: `npm run survey:loudness` renders every demo the same before and
  after the split ([output-loudness](output-loudness.md) REQ-loudness-is-measured-not-judged).
