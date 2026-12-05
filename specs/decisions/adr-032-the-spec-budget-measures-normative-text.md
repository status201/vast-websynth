# ADR-032 — The spec budget measures normative text, and over budget is a split

```yaml
id: adr-032-the-spec-budget-measures-normative-text
status: accepted
date: 2026-12-05
deciders: core
related:                     # the method it governs is specs/README.md, which is not a spec
  - adr-021-req-ids-are-slugs  # the other spec-lint rule recorded as a decision
```

## Context / Forces

`spec-lint` warns on a spec over 40 kB, a size that "usually means a spec is
accreting" (`scripts/lib/spec-lean.mjs`). The warning never blocks, yet it was read as
a cap: by December 2026 the ten largest specs sat within 800 bytes of it, the top five
within 8, and at least eight commits had trimmed specs "under the size budget". A trim
that removes history or a post-mortem is the rule working ([README](../README.md) "Not
in a spec"); a trim that rewrites a rule shorter to fit loses the detail a reader came
for, and nothing checks which kind it was.

Most of a large feature spec is not its rules: the Gherkin scenarios are 20-40 % of
its bytes. They restate REQs as examples and name the tests that pin them; a reader
needs the REQs whole and the scenarios one at a time. Counted without them, every
spec but one is at most 32 kB. The exception, `architecture.md`, has no scenarios.

## Decision

**The budget measures a spec's normative text, and a spec over it is split along a
seam, never squeezed.**

- **Normative text** is the file without its `## Scenarios` section, measured as LF
  text: 40 kB (`SPEC_BYTES_WARN`).
- **The whole file** has a ceiling of 50 kB (`SPEC_FILE_BYTES_WARN`), so scenarios
  cannot grow without limit either.
- **A spec may raise its own budget** with `budget: <bytes>  # <reason>` in its
  metadata block, up to the 50 kB ceiling. The reason is required, so the exception
  is visible in review. A malformed `budget:` is a lint error.
- **Over budget, split.** Move a group of REQs that has its own reader into a new
  spec, verbatim, with its scenarios and pins ([README](../README.md) "When a spec
  outgrows its budget"). Or remove what does not belong in a spec. Never compress a
  rule to fit.

Both sizes remain warnings.

## Alternatives considered

- **Raise the single limit (to 50 kB)** — rejected on its own: it buys a year of
  growth and then the same squeeze returns, because the measure still counts the
  examples as if they were rules. The 50 kB number survives as the whole-file ceiling.
- **Measure tokens instead of bytes** — rejected: the count would depend on a
  tokenizer, and the lint is zero-dependency so CI runs it without `npm install`.
- **Make the budget an error** — rejected: a hard stop at a fixed size pushes harder
  toward exactly the squeezing this record exists to stop.
- **Split every spec near 40 kB now** — rejected: under the normative measure only
  `architecture.md` is near it. A split costs citation churn and a second file to
  read, so it is made when a reader needs one half alone, not to satisfy a number.

## Consequences

- **Good:** today's specs have room to state their rules whole. Text trimmed to fit
  the old count can come back. An outlier says why it is one, in its own metadata.
- **Good:** the warning names the fix (split) rather than the symptom (bytes).
- **Trade-off:** a spec read in full is now up to 50 kB, about 12k tokens, against 40
  kB before. Most reads stop at the REQs.
- **Trade-off:** "a seam with its own reader" is a judgement. The lint finds the size;
  review decides the split.
