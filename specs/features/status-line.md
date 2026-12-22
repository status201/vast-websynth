# Status line (shared component)

```yaml
id: status-line
status: implemented
version: 1
owner: core
related:
  - play-offline     # the About card's download section
  - workspace        # the About card's workspace section, and the import review
  - progress-bar     # the bar that usually sits under it
  - typography
source:
  - src/ui/components/status-line.ts
  - src/ui/styles/status-line.module.css
```

## Background / Why

An action inside a modal cannot report in a [toast](toast.md), which sits below the
modal's backdrop. It reports in a line under its button instead: what the action is for,
what it is doing, how it ended. Three surfaces need that line, and copies of it would
come to disagree about size, colour and what a screen reader hears.

## Requirements

- **REQ-a-status-line-is-announced** — `createStatusLine(testId)` returns a paragraph
  with `aria-live="polite"`, so a result is read out without taking the focus. An empty
  line takes no space.
- **REQ-a-tone-lasts-one-message** — `say(text, tone?)` replaces the text and the tone
  together. `ok` and `bad` colour the line; without a tone it is the plain dim line, so
  a message never keeps the colour of the one before it.

## Technical design

### Contract / public interface

```yaml
# src/ui/components/status-line.ts
createStatusLine(testId: string): StatusLine
StatusLine: { el: HTMLElement, say(text: string, tone?: 'ok' | 'bad' | null): void }
```

### Layer touchpoints & ordering

```yaml
about-offline.ts, about-workspace.ts: [button(s), status line, progress bar]
workspace-import-modal.ts:            above the buttons
status-line.module.css:               layer controls, so a dialog may space it from its own sheet
```

## Scenarios (BDD)

```gherkin
Scenario: A result is announced (REQ-a-status-line-is-announced)
  Given a status line
  Then it is a polite live region under the caller's test id
# pinned by: tests/ui/status-line.test.ts

Scenario: The next message drops the last one's colour (REQ-a-tone-lasts-one-message)
  Given a line that said something with the tone "bad"
  When it says something without a tone
  Then the text is replaced and no tone is left
# pinned by: tests/ui/status-line.test.ts
```

## Tests & verification

- Unit: `tests/ui/status-line.test.ts`; its callers' suites check what is said.
