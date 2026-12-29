# Nested Shadow DOM measurements · 0.2.0

Does a transient empty state still get detected inside two web components? In **720 controlled trials** the default frame rule detected all 240 timed cases with requested delays from 32 to 250 ms. Neither rule flagged any of the 120 controls. Every final Playwright check of the expected result and idle state passed.

[Raw trials](shadow-measurements.json) · [Benchmark script](../scripts/benchmark.mjs) · [Original light DOM measurements](MEASUREMENTS.md) · [Evidence and limitations](EVIDENCE.md)

## Setup

The busy attribute is on a light DOM `main` element. A `search-results` component contains a `result-list` component in its open shadow root. The inner open root owns the empty message and the final results. Two rules share a watch with `shadowDom: 'open'`. Both use a guard on the outer attribute. One counts episodes that reach an animation frame callback. The other sets `minFrames: 0` to accept any matching sample. Trace markers and screenshots were disabled for this experiment.

The script rotates 12 scenarios across 20 rounds per engine, with a varying delay after a frame to shift the start of the flash. Timer requests can be rounded or delayed. Elapsed time is measured inside the page, independently of the observer. The median for a requested 1 ms was 2 ms in Chromium and Firefox and 15 ms in WebKit. Each hit column counts the trials in which that rule qualified at least once.

- **same-task** shows and hides synchronously. All 60 escaped both checks.
- **microtask** gives the mutation observer a chance to run. All 60 matched the any-sample rule, and none matched the frame rule.
- **fixed** never shows the empty state. **valid-empty** shows it only when the busy period has ended. Both are controls.

## Reproduce

Use the `v0.2.0` checkout. This run used Windows x64, Node.js 24.14.0, Playwright Test 1.66.1 and headless browsers. Set `REPEATS` to change the number of rounds.

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium --only-shell firefox webkit
npm run benchmark -- --shadow
```

Read `artifacts/shadow-measurements.json` and `artifacts/shadow-table.md`. The script exits with a failure if either control triggers a rule.

| Browser               | Scenario    | Median elapsed (ms) | Frame hits | Any-sample hits | Misses at one frame |
| --------------------- | ----------- | ------------------: | ---------: | --------------: | ------------------: |
| chromium 161.0.8219.4 | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| chromium 161.0.8219.4 | microtask   |                 0.2 |       0/20 |           20/20 |                  20 |
| chromium 161.0.8219.4 | 1 ms        |                 2.0 |       4/20 |           20/20 |                  16 |
| chromium 161.0.8219.4 | 4 ms        |                 5.0 |       5/20 |           20/20 |                  15 |
| chromium 161.0.8219.4 | 8 ms        |                 8.9 |      11/20 |           20/20 |                   9 |
| chromium 161.0.8219.4 | 16 ms       |                17.0 |      18/20 |           20/20 |                   2 |
| chromium 161.0.8219.4 | 32 ms       |                35.3 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 64 ms       |                67.6 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 120 ms      |               124.2 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 250 ms      |               252.8 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | fixed       |                37.5 |       0/20 |            0/20 |                   — |
| chromium 161.0.8219.4 | valid-empty |                37.2 |       0/20 |            0/20 |                   — |
| firefox 162.0.1       | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| firefox 162.0.1       | microtask   |                 0.0 |       0/20 |           20/20 |                  20 |
| firefox 162.0.1       | 1 ms        |                 2.0 |       7/20 |           20/20 |                  13 |
| firefox 162.0.1       | 4 ms        |                 4.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 8 ms        |                 8.5 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 16 ms       |                16.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 32 ms       |                32.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 64 ms       |                65.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 120 ms      |               120.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 250 ms      |               250.5 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | fixed       |                32.5 |       0/20 |            0/20 |                   — |
| firefox 162.0.1       | valid-empty |                32.0 |       0/20 |            0/20 |                   — |
| webkit 27.2           | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| webkit 27.2           | microtask   |                 0.0 |       0/20 |           20/20 |                  20 |
| webkit 27.2           | 1 ms        |                15.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 4 ms        |                15.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 8 ms        |                15.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 16 ms       |                30.5 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 32 ms       |                46.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 64 ms       |                76.5 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 120 ms      |               124.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 250 ms      |               262.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | fixed       |                46.0 |       0/20 |            0/20 |                   — |
| webkit 27.2           | valid-empty |                46.0 |       0/20 |            0/20 |                   — |

These are observations from one small fixture on one machine. The study does not measure overhead on large component trees. The timings are sensitive to browser scheduling. A frame sample cannot establish that pixels reached the display.
