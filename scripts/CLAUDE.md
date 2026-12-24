# Scripts — generators, benches, the MCP server

Loaded when working with files under `scripts/`. The commands are in the root
`CLAUDE.md` and `README.md`. `features/` and `recipes/` are in `specs/`.

| Touching | Read |
| --- | --- |
| the **signal-flow poster / map** — `scripts/diagram/signal-flow.mjs`, `docs/signal-flow-*`, `src/ui/signal-flow/` | `features/signal-flow-map.md` — edit the script, never the SVGs, then `npm run docs:diagram`. What goes where is `scripts/diagram/signal-flow/layout.mjs`; the drawing kit, palettes and zone copy sit beside it. The app inlines the posters under the CSP, so every style is a presentation attribute and every id starts `sf-` (the generator throws otherwise). Zones and spots come from the layout, and `help-links.ts` names blocks by their layout id, so renaming a block breaks a help topic's link (`tests/signal-flow/help-links.test.ts` catches it). After a layout change, `npm run check:diagram` measures the posters in Chromium (as shipped and in Arial) for text out of its box and labels on blocks, frames or foreign wires; CI runs the same rules in `e2e/signal-flow-poster.spec.ts`. The poster illustrates `architecture.md` "Audio graph"; an audio-graph change updates both |
| `scripts/mcp/` | `features/mcp-server.md` — two transports: stdio (local, all fifteen tools) and Streamable HTTP (public, read-only twelve, ADR-020). `read_midi`'s parser is `src/state/midi-file.ts` → `features/midi-file-reader.md`; `draft_midi` is the app's drafter → `features/midi-import.md`. Hosting it: `DEPLOYMENT.md` |
