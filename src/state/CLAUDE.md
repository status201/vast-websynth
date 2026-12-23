# State — params, patterns, songs, sounds

Loaded when working with files under `src/state/`. The rules for the whole repo are in
the root `CLAUDE.md`; a param's sound is in `src/audio/CLAUDE.md`, its control in
`src/ui/CLAUDE.md`. `features/` and `recipes/` are in `specs/`.

| Touching | Read |
| --- | --- |
| `src/state/patterns.ts`, `src/state/pattern-model.ts` (the step/track types and factories `patterns.ts` re-exports) | `features/banks.md`, `features/step-settings.md`, `features/sampler-step-locks.md` (a sampler step's `pitch` and `slice`, song v10), ADR-004 |
| anything that **moves a param and gives it back** — motion, the XY Pad, Tape Stop, or a new one (`src/state/param-holds.ts`) | `features/param-holds.md` + ADR-040 — it is a *layer* (`bus.hold` / `letGo`), never its own remembered value written back with `bus.set`: two of those lose the player's setting. A control you drag brackets the drag with `bus.touch` / `untouch`, or a motion lane overwrites it every frame |
| `src/state/song*.ts`, `src/state/serialize.ts` | `features/song-mode.md`, `features/song-file.md` (the format), `recipes/evolve-the-song-format.md`, ADR-007/011/013 |
| the **workspace** file — everything in this browser as one zip (`src/state/workspace*.ts`, `autosave-control.ts`, `components/workspace-*.ts`, `about-workspace.ts`) | `features/workspace.md` + ADR-039 — a raw copy of both stores, so a new key travels by itself; one that holds something the player *made* also goes in `isWorkKey`. Anything that replaces or wipes a store calls `suspendAutosaves()` first, or the `pagehide` flush writes the old song back over it |
| the **playlists** (`src/state/playlists.ts`, `src/ui/playlist/`, `audio/transport/song-handover.ts`, `step-router-chain.ts`, `ui/panels/song-prepare.ts`) | `features/playlist.md` (the model, window, dock tile, widget), `features/playlist-playback.md` + ADR-037 — the next song is prepared ahead and **applied inside the clock's step router** on the wrap bar line, so `land()` must stay inside a look-ahead plus one 16th; the loop and the handover share the clock's one router slot through `StepRouterChain`, loop first. A colour bed is a 30% mix under `--text`: a stronger one fails contrast in some theme |
| `src/state/preset*.ts`, `factory-presets.ts` (the sounds) | `features/presets.md`, `features/preset-authoring.md`, `features/preset-share-link.md` (`#preset=`, on the song link's codec in `link-payload.ts`), `recipes/add-a-factory-preset.md` |
| `src/state/demos/` | `recipes/add-a-demo-song.md` (data drop-in — SDD-exempt) |
| a **rate / delay-time knob**, or any `*.sync` param | `features/tempo-lock.md` — one table (`src/state/tempo-lock.ts`) decides what is lockable; `Knob` self-wires from it |
| a **bar**, a **step count** or anything `% SEQ_LENGTH`-shaped | `features/meter.md` + ADR-019 — the bar is `barTicks`, the grid is `GRID_CELLS`, a lane's window is `laneCells()`. `src/state/meter.ts` names the three apart; in the UI go through `src/ui/lane-grid.ts` |
| a **MIDI program change** (`src/ui/midi-program*.ts`, `src/state/midi-program.ts`, `midi-sounds.ts`) | `features/midi-program-change.md` — `midi.ts` only hands the number on; a number names a playlist row or a sound taught by name, never an index into the presets or slots. Off by default, and nothing of it but the door is at boot |
| a **MIDI import** — `src/state/midi-draft.ts`, `components/midi-import-modal.ts` | `features/midi-import.md` (the drafter, the review, the doors) on `features/midi-file-reader.md` (the parser). The drafter is pure and ships in the MCP core too (`draft_midi`), so it never imports `preset.ts`; a factory sound is a plain name, pinned to `FACTORY_NAMES` by test |
