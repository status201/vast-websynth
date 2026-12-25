# Recipe — add a factory preset

```yaml
id: add-a-factory-preset
status: implemented
version: 4
owner: core
related:
  - presets
source:
  - src/state/factory-presets.ts         # the FACTORY bank (loaded after boot)
  - src/state/preset.ts                  # FACTORY_NAMES (on the boot path)
  - src/state/preset-basic.ts            # PLAIN_VOICE and the boot patch
```

How to add a built-in sound preset. A two-line-plus-one-entry change.

## Background / Why

A [preset](../features/presets.md) is just a `Snapshot` (`Record<string, number>`)
of params. The `FACTORY` bank in `factory-presets.ts` loads right after boot, off the
boot chunk ([presets](../features/presets.md) REQ-the-factory-bank-loads-after-boot),
and is seeded into `localStorage` by `ensureFactoryPresets()` (only if absent, so
user edits to a factory name are not clobbered). Its names are on the boot path as
`FACTORY_NAMES`, which `Presets.list()` merges.

## Steps

### 1. Add a named `Snapshot` to `FACTORY` — `src/state/factory-presets.ts`

```ts
export const FACTORY: FactoryBank = {
  // … basic, bass, lead, pad, …, upright, wobble …
  myPreset: {
    ...PLAIN_VOICE,             // cross-mod, sync, pulse widths, every mod row off
    'osc1.wave': 2, 'osc1.level': 0.7,
    'filter.cutoff': 90, 'filter.resonance': 1.0,
    'env.amp.attack': 0.005, 'env.amp.release': 0.4,
    // … set every param that defines the sound …
    'mixer.level': -1.5, 'voicing.mode': 1,  // the sound's level, set by the survey (below)
  },
};
```

### 2. Add its name to `FACTORY_NAMES` — `src/state/preset.ts`

In the same position as in the bank: `tests/state/preset-lazy-bank.test.ts` pins
the two lists equal, order included.

### 3. Verify

It shows up in the preset dropdown after a reload (the boot seeder runs
`ensureFactoryPresets()`). `npm run typecheck` + `npm test`. Then measure it:
`npm run survey:loudness -- --only presets --presets myPreset`, and set
`mixer.level` until its chord sits in the bank's band
([output-loudness](../features/output-loudness.md) REQ-factory-presets-sit-in-a-band).
A sound through Dirt is the exception: Dirt evens out its own output, so
`mixer.level` there mostly changes how dirty it is. Leave it at 0 and set
`fx.dist.level` instead ([dirt-types](../features/dirt-types.md)
REQ-dirt-has-an-output-level). `--set fx.dist.level=-8` tries a value without
editing the bank.
A preset never sets `master.volume`: that is the player's
([presets](../features/presets.md) REQ-a-preset-is-only-a-sound).

## Gotchas

- **Set the full sound.** The loader resets every sound param a preset omits
  ([presets](../features/presets.md) REQ-loading-a-preset-starts-from-the-default-sound),
  but a bank file must still stand on its own, and a test pins it
  (REQ-a-factory-preset-sets-the-full-sound). Spread `PLAIN_VOICE`
  (`src/state/preset-basic.ts`) first. It turns
  off the oscillators' FM, ring, sync and pulse width, every mod-matrix row and
  every effect but the reverb, and it sets the values most banks share (no sub,
  one unison voice, both LFOs parked). List only what defines your sound, plus
  `fx.reverb.on`, which every bank sets explicitly. A row you switch on also needs its
  `dst` and `amt`, and `osc2.sync` needs `osc2.syncPitch`.
  `tests/state/preset.test.ts` fails on a bank that misses any of these
  ([presets](../features/presets.md) REQ-a-factory-preset-sets-the-full-sound).
- **A new param that a preset can engage joins `PLAIN_VOICE`** (or the per-bank
  list the tests pin), at its no-op value. A load resets it anyway
  (REQ-loading-a-preset-starts-from-the-default-sound), but a bank file should say what it means.
- Changing an existing bank is safe for returning users: a stored copy that is
  only an older seed is refreshed on boot (REQ-an-older-factory-seed-is-refreshed).
  A retuned *value* looks like an edit, so add the old value to `RETUNED` in
  `src/state/factory-presets.ts`.
- Stick to registered param ids — unknown ids are stored but do nothing.
- **A sound's name may name what it imitates** (`rhodes`, `solina`, `b3`): the
  no-brands rule covers what the panels label, not what a patch is called
  ([control-labels](../features/control-labels.md) REQ-sound-names-are-not-controls).
- **The MIDI import may suggest it.** A MIDI file's General MIDI program suggests a
  factory sound (`GM_FAMILY_SOUNDS` and `GM_PROGRAM_SOUNDS` in
  `src/state/midi-draft.ts`; [midi-import](../features/midi-import.md)
  REQ-a-gm-program-suggests-a-sound). If the new sound suits a GM program better
  than today's pick, name it there; a test pins every name to `FACTORY_NAMES`.
- A factory preset is a *sound only* — patterns/banks/chains belong in a
  [song](../features/song-mode.md), not a preset.

## Scenarios (BDD)

```gherkin
Scenario: The factory preset seeds and loads
  Given a fresh localStorage
  When the app boots
  Then "myPreset" appears in the list and loading it restores its snapshot
# pinned by: tests/state/preset.test.ts
```

## Tests & verification

- `tests/state/preset.test.ts`, `e2e/presets.spec.ts`. `npm test`.
