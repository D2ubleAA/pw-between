# Reading the evidence

A green final assertion tells you where the flow ended. A transition report describes the states sampled on the way there. Treat the two as complementary evidence.

[Open the interactive search](https://d2ubleaa.github.io/pw-between/) · [Open the recorded timeline](https://d2ubleaa.github.io/pw-between/example.html) · [Inspect its JSON](https://github.com/D2ubleAA/pw-between/blob/main/docs/example.json)

![A recorded report with a violation interval, frame count and timing details](https://raw.githubusercontent.com/D2ubleAA/pw-between/main/docs/timeline.png)

## How sampling works

The observer runs inside a single document. It checks all rules at the start and end, on marks, after [MutationObserver](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver) batches, during `focusin`, `input`, `change`, `toggle` and `visibilitychange` events, and on [requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame) callbacks. CSS selectors and visibility results are cached for one sample. The next sample can pick up replacement nodes.

An episode starts at the first violating sample. It closes when the condition clears, its guard turns off or the watch ends. Time is measured relative to the start using the document's `performance.now()`. Duration is an estimate based on sampled boundaries. A rule can reach its duration threshold at the closing sample. Only matching animation frame callbacks count toward `minFrames`. A callback runs before repaint, so even a qualifying frame cannot establish what a person saw.

| Question                                                       | Suggested check                                       | Interpretation                                                 |
| -------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| Did the empty state enter the DOM?                             | `never(attached('#empty'))`                           | Includes hidden matches.                                       |
| Did the empty state satisfy the visibility test at any sample? | `neverVisible('#empty', { minFrames: 0 })`            | Can flag a mutation that cleared before a frame.               |
| Did a frame callback see the empty state?                      | `neverVisible('#empty')`                              | Requires at least one matching frame.                          |
| Did it persist across two callbacks and at least 40 ms?        | `neverVisible('#empty', { minFrames: 2, minMs: 40 })` | Both thresholds must be met in one continuous sampled episode. |

## Visibility and coverage

Both visibility modes require positive bounding-box width and height and computed `visibility: visible`. The default `viewport` mode also requires intersection with the document viewport and excludes exact zero opacity on the element and its ancestors. `layout` skips those extra checks. These definitions are specific to this library. Keep Playwright locators for user actions and endpoint checks.

- Occlusion, clipping by ancestors, visual contrast, filters, canvas content and individual pixels are outside the model. A covered element can still qualify.
- The default scope covers light DOM only. With `shadowDom: 'open'`, each selector is also queried inside reachable open roots. CSS combinators remain local to each tree. New roots are discovered on a sample and closed roots remain inaccessible. Pass a Playwright `Frame` to target that document. Its viewport is local to the frame, even when the parent hides the iframe.
- A synchronous show and hide can complete before any sample. Mutation records describe changes in a batch. The observer tests the current state at delivery and does not reconstruct each intermediate state.
- A hidden tab, a blocked main thread or a paused browser clock can suppress frames. Check `stats.frames` and `stats.longestFrameGapMs`. Set `maxFrameGapMs` to make a lack of frames or long gaps fail closed.
- A full navigation, a detached frame or a closed page can discard the observation. Use a separate watch per document. A client-side route change within the same document can be covered.
- Reading layout has a cost. Prefer a short watch around one action, a few specific selectors and inexpensive regular expressions. Run the [measurement harness](https://github.com/D2ubleAA/pw-between/blob/main/docs/MEASUREMENTS.md) in the environment where you intend to use it.

## JSON schema version 1

| Field                 | How to read it                                                                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`              | `passed` means no error-level rule qualified. `failed` means one or more did. `incomplete` means coverage or execution was interrupted. Incomplete takes priority over failures.                           |
| `durationMs`, `marks` | Window length and named timestamps in milliseconds.                                                                                                                                                        |
| `stats`               | Total samples, frames, mutation batches, individual mutation records, event samples, longest gap including both boundaries and whether the document was ever sampled hidden.                               |
| `rules[]`             | Label, kind, severity, thresholds, total observations, qualified violations, retained episodes and number omitted. `steps` holds the first advancement time for each sequence step or `null` if unreached. |
| `episodes[]`          | Start and end time and source, estimated duration, matching samples and frames, qualification and reason. A gray interval fell below threshold.                                                            |
| `notes`               | Diagnostics, including missing frames and capped details.                                                                                                                                                  |
| `capture`             | Optional screenshot request time, completion time if available and outcome. The PNG is separate.                                                                                                           |

The cap applies to detailed episodes per rule. When the cap is full, a later qualifying interval can replace a below-threshold one. Aggregate counts remain available. An interrupted document can return a minimal incomplete report with no rules or timings.

Version 0.2.0 keeps schema version 1. An observation can also include `shadowDom: 'open'`, `visibility: 'layout'` and optional `trace` metadata. A trace contains a UUID, emitted and skipped counts and up to 256 numbered markers with watch-relative qualification times. Each retained marked episode has a `trace.marker` and `trace.atMs`. Match the marker against the corresponding ZIP as explained in the [workflow guide](WORKFLOWS.md).

## Sharing artifacts

The default report excludes selectors, element text, page URLs and screenshots. Names, labels and marks are included. Keep credentials, account names and private input out of those fields. Screenshots are opt-in and capture the page viewport, even for an observation targeting a frame. For screenshots, `mask: [page.locator('[data-private]')]` covers matching elements. Use stable locators. A missing match suppresses capture, but moving content can change between the check and the PNG. Masks have no effect on separate Playwright videos or traces. The first qualifying episode starts an asynchronous request. The captured image may show a later state. Review artifacts before sharing and apply your CI retention policy.

The offline timeline contains no scripts. The interactive demo runs local JavaScript and can export its report. Playwright traces, videos and screenshots from your own test runner have independent settings.
