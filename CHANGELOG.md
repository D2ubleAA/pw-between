# Changelog

## Unreleased

- Make `@playwright/test` an optional peer so npm can install the standalone report CLI without downloading Playwright.

## 0.3.0 — 2026-12-29

- Mask selected locators in optional screenshots. Install yauzl separately for ZIP trace correlation. The main entry points work without the ZIP reader.
- Adopt ISC for this release and standardize the README badges.

## 0.2.0 — 2026-12-29

### Added

- Observe nested open shadow roots with `shadowDom: 'open'`. The sampler follows component replacement, assigned slots, focus and host opacity. The interactive demo can move the same search UI into an open shadow root.
- Set `trace: true` to record anonymous boundary and violation markers in a Playwright trace. Use `correlateTrace` or `pw-between trace` to match them to recorded call intervals and export text, JSON or a standalone HTML timeline.
- Use `compareReports` or `pw-between compare` to compare individual reports or CI directories. The comparison separates regressions, improvements, advisories and lost coverage. Optional policies gate new warnings and increases in observation duration.
- Add a [component example](https://github.com/D2ubleAA/pw-between/blob/v0.2.0/examples/components.spec.ts), [recorded trace correlation](https://d2ubleaa.github.io/pw-between/trace.html), [CI comparison](https://d2ubleaa.github.io/pw-between/comparison.html) and [720 nested-root trials](https://github.com/D2ubleAA/pw-between/blob/v0.2.0/docs/SHADOW-MEASUREMENTS.md).

### Fixed

- Use singular nouns for single counts in HTML and terminal report summaries.

### Compatibility

- No breaking changes to the documented 0.1.0 API. The new options default to off. Existing imports, callbacks, fixtures, error semantics, CLI commands and schema version 1 reports remain supported. New scope and trace fields are optional.
- All 202 original tests passed against the new build. The expanded suite passed 107 unit tests and 216 browser tests. Clean installs check 0.1.0 and 0.2.0 side by side, including TypeScript assignments and both directions of JSON report parsing.
- The package bundles the ZIP reader and its license notices. Reading trace archives depends on Playwright's event format. Open roots are discovered at sampling boundaries. Closed roots and exact pixel visibility remain outside the coverage model.
- Start a fresh baseline when switching observation scope. The [workflow guide](https://github.com/D2ubleAA/pw-between/blob/v0.2.0/docs/WORKFLOWS.md) covers trace recording, privacy and exit codes.

## 0.1.0 — 2026-12-29

Initial public preview.

- Assert invariants and ordered steps across a transition on a Playwright page or frame.
- Combine CSS-based conditions, conditional guards, time and frame thresholds, and warning-only rules.
- Collect a bounded timeline, named marks, frame gaps and optional viewport screenshots.
- Use Playwright Test fixtures, the standalone API, or the offline report CLI in ESM and CommonJS projects.
- Explore the search demo and reproduce the cross-browser detection measurements.

The 0.x series may evolve. Pin the version when depending on a particular API or report format.
