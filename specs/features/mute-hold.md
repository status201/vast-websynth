# Mute hold (tap to toggle, hold for a momentary drop-out)

```yaml
id: mute-hold
status: implemented
version: 1
owner: core
related:
  - touch-press          # the tap rule every other switch follows
  - motion-lane-mute     # motion lanes can drive a mute
  - param-holds          # a held mute is a touch: motion waits for the release
  - machine-status       # the lane mutes live on two surfaces
source:
  - src/ui/components/switch.ts      # the mute gesture, chosen by the param id
  - src/ui/styles/switch.module.css  # touch-action and the held mark
  - src/ui/onboarding/help/machines.ts
```

Every mute switch does two jobs on one finger: a **tap** toggles the mute and
leaves it there; a **hold** mutes only for as long as the finger stays down. It
is the drop-out move: hold the drums' mute across the last beat of a bar, let go
on the one.

## Background / Why

Issue #136 asked what multi-touch could add once every control answered under a
held chord. A drop-out — silencing a part for a beat or a bar and bringing it
back on the downbeat — is the most common live move on a groovebox, and with a
tap-only mute it takes two taps timed to the beat. A hold costs one gesture and
cannot come back late. The mute keeps its one outcome per gesture (ADR-014 law 2):
the tap still toggles, and only a gesture that a tap is not — staying down past
`MUTE_HOLD_MS` — gets the new job.

## Requirements

- **REQ-a-mute-acts-on-press** — **A mute changes the moment it is pressed.** A
  `pointerdown` (primary button, any pointer type) flips the mute at once; a
  drop-out timed to the beat cannot wait to learn whether the press is a tap. That
  makes the mute an instrument control like a key or a Live FX momentary, so it
  carries `touch-action: none` and is not subject to
  [touch-press](touch-press.md)'s act-on-release rule: a finger that lands on a
  mute presses it rather than scrolling the page. It still answers while other
  fingers hold a chord, because it listens to its own pointer. A keyboard or
  assistive-technology `click` (no pointer press before it) toggles as before;
  the `click` that follows a pointer press is swallowed, so a press is never
  counted twice. Only a pointer's click is swallowed (`detail` above 0): Enter,
  Space and a script's `el.click()` carry `detail` 0 and always toggle. A
  disabled mute is inert to a press as to a click
  ([touch-press](touch-press.md) REQ-a-disabled-control-never-presses).

- **REQ-a-held-mute-is-momentary** — **Held past `MUTE_HOLD_MS` (500 ms), a mute
  springs back when released.** A press released sooner is a tap and the mute
  stays where the press put it. A press held longer is a hold: on its
  `pointerup` (or `pointercancel`) the mute returns to the value it had before
  the press. Further fingers on a mute already held change nothing; the first
  finger owns the gesture. A hold whose pointer has lost its capture (the switch
  left the DOM mid-hold, an OS gesture swallowed the release) is ended as a
  release at the next press, so a lost release can never leave a mute deaf. Every switch whose param id ends in `.mute` behaves
  this way — the seq, drum and sampler tracks, the motion lanes and the lane
  mutes on the Song tab and in the machine header — so no mute can be built
  without it. Solo and the other switches stay tap-only (`touch-press.md`).

- **REQ-a-release-undoes-only-the-hold** — **Release writes the mute only if the
  hold's own value is still there.** A song can load, or the other surface's copy of
  the same switch can be pressed. If the param no longer holds the value the press
  set, the release writes nothing.

- **REQ-a-pressed-mute-beats-a-motion-lane** — **A finger on a mute is heard over a
  motion lane that drives it** ([motion-lane-mute](motion-lane-mute.md)
  REQ-a-lane-can-mute-another-lane): the press touches the param and the release lets
  go ([param-holds](param-holds.md) REQ-a-hand-on-the-control-beats-motion), and the
  lane takes the mute back on its next frame. A long hold is a drop-out, not an edit, so
  it puts back the **authored** mute, not the value the lane happened to be playing when
  the finger landed.

- **REQ-the-hold-is-seen-and-said** — **A hold shows that it will spring back, and
  every mute says so.** From `MUTE_HOLD_MS` until release the switch carries the
  `held` state (an outline, no transition), so the player sees the mute is
  temporary before letting go. A mute's `title` names both gestures ("Tap to
  mute, hold to mute only while held"), and the help topics that mention a mute
  say it once.

## Technical design

```ts
// src/ui/components/switch.ts
export const MUTE_HOLD_MS = 500;
/** Whether a switch on this param takes the mute gesture (REQ-a-held-mute-is-momentary). */
export function isMuteParam(paramId: string): boolean;   // /\.mute$/
```

`Switch`'s constructor picks the gesture: a mute wires `pointerdown` /
`pointerup` / `pointercancel` on the button and a `click` guard; every other switch
keeps `onPress` (touch-press). The hold's state is one record per switch:
`{ pointerId, before, set, at }`.

### Gesture inventory — a mute switch (ADR-014)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| tap / click | toggle, at press | every mixer mute |
| press and hold ≥ 500 ms | mute while held, restore on release | Ableton Push, Maschine (latch vs momentary on one button) |
| second finger on a held mute | — (the first finger owns it) | — |
| tap while other fingers hold notes | toggle, as alone | [touch-press](touch-press.md) |
| drag starting on a mute | — (it presses; no page scroll from a mute) | the keys and pads |
| double-tap | — (two toggles: back where it was) | — |
| right-click / long-press menu | — | — |
| Enter / Space | toggle | native button |

## Scenarios (BDD)

```gherkin
Scenario: A tap toggles at press and stays (REQ-a-mute-acts-on-press)
  Given an unmuted track
  When its mute is pressed and released within 500 ms
  Then it is muted from the press on, and stays muted
# pinned by: tests/ui/mute-hold.test.ts

Scenario: A hold mutes only while held (REQ-a-held-mute-is-momentary)
  Given an unmuted track
  When its mute is pressed and held for 500 ms or more, then released
  Then it is muted from the press until the release, and unmuted after
  And a muted track held the same way is unmuted only while held
# pinned by: tests/ui/mute-hold.test.ts, e2e/multi-touch.spec.ts

Scenario: A hold under a held chord (REQ-a-held-mute-is-momentary)
  Given a finger holding a key
  When a second finger holds a mute for 500 ms or more and lifts
  Then the mute drops out and comes back, and the note keeps sounding
# pinned by: e2e/multi-touch.spec.ts

Scenario: The click after a press is not a second toggle (REQ-a-mute-acts-on-press)
  When a mouse presses and releases a mute, and the browser follows with a click
  Then the mute toggled once
  And Enter on a focused mute still toggles it
# pinned by: tests/ui/mute-hold.test.ts

Scenario: Something else changed the mute during the hold (REQ-a-release-undoes-only-the-hold)
  Given a mute held down, the param at the hold's value
  When another write changes the mute, then the finger lifts
  Then the release writes nothing
# pinned by: tests/ui/mute-hold.test.ts

Scenario: A mute held over a lane that drives it (REQ-a-pressed-mute-beats-a-motion-lane)
  Given a track authored unmuted, which a motion lane has muted
  When its mute is pressed, held for 500 ms or more and released
  Then the track sounds while held, whatever the lane writes
  And the lane has the mute back on the next frame, and Stop leaves the track unmuted
# pinned by: tests/ui/mute-hold.test.ts

Scenario: A lost release does not leave the mute deaf (REQ-a-held-mute-is-momentary, regression)
  Given a mute held for 500 ms or more whose pointer then lost its capture without a release
  When the mute is pressed again
  Then the old hold ends as a release (the mute springs back), and the new press toggles it
# pinned by: tests/ui/mute-hold.test.ts

Scenario: Only mutes hold (REQ-a-held-mute-is-momentary)
  Given a solo switch and an effect's on switch
  When either is held for 500 ms or more and released
  Then it toggled once, on release, and stays
# pinned by: tests/ui/mute-hold.test.ts

Scenario: The hold is seen and said (REQ-the-hold-is-seen-and-said)
  Given a mute held for 500 ms or more
  Then it carries the held state until release
  And every mute's title names the tap and the hold
# pinned by: tests/ui/mute-hold.test.ts
```

## Tests & verification

- `tests/ui/mute-hold.test.ts`; `e2e/multi-touch.spec.ts` holds a mute with a
  chord down through Chromium's touch pipeline.
- By hand, on a tablet and with a mouse: hold the drum mute across a bar's last
  beat and release on the one; the part drops out and returns on the downbeat.
