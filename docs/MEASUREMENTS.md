# How short a flash can the rule catch?

This page records the original light DOM run for `v0.1.0`. See [nested Shadow DOM measurements](SHADOW-MEASUREMENTS.md) for the separate 0.2.0 experiment.

In this run, the default frame rule detected **240 of 240** flashes with requested delays of 32, 64, 120 and 250 ms. It flagged **0 of 120** controls. All 720 final Playwright checks of the expected result and idle state passed. Shorter intervals are where the choice of evidence matters most.

At a requested delay of 1 ms, Chromium produced 3 frame hits in 20 attempts. WebKit produced 20, with a median elapsed time of **16 ms**. A 1 ms timer request is a scheduling instruction. The measured interval can be much longer. These observations cannot establish a minimum detectable duration or rank engines.

[Raw data for all 720 trials](measurements.json) · [Benchmark source](https://github.com/D2ubleAA/pw-between/blob/v0.1.0/scripts/benchmark.mjs) · [Evidence and limitations](EVIDENCE.md)

## Reproduce the experiment

From a checkout of `v0.1.0`, run the following commands.

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium --only-shell firefox webkit
npm run benchmark
```

The script writes `artifacts/measurements.json` and `artifacts/table.md`. Set the `REPEATS` environment variable to an integer from 1 to 500 to change the number of trials per scenario and engine. The run below used the default of 20, on Windows x64, Node.js 24.14.0, Playwright Test 1.66.1, and headless browsers. Engine versions are listed in the table.

## Method

The harness runs 12 scenarios per round in each engine. It rotates their order and varies the offset after a frame using `(round * 7) % 17` milliseconds. The test page sets `aria-busy`, waits for the offset, optionally exposes the empty state, then clears busy and shows the correct result. The application measures the interval with `performance.now()`, independently of detection. Each trial ends with Playwright checks of the expected result and the busy attribute.

Two rules run together on the same samples. Both guard `neverVisible('#empty')` with `attribute('main', 'aria-busy', 'true')`. A **frame hit** requires a matching animation frame callback. An **any-sample hit** uses `minFrames: 0` and can qualify from a mutation batch alone. Each trial counts at most once per rule.

- **same-task** shows and hides synchronously. Both checks missed all 60 of these changes.
- **microtask** yields to a resolved promise. The any-sample rule caught all 60, while the frame rule saw none. This is a useful distinction for DOM invariants.
- **Timed** rows use a requested timer delay. The elapsed column reports the actual median interval.
- **fixed** never exposes the empty state. **valid-empty** exposes it only after the response. A hit in either control is unwanted. Both checks stayed clear across all 120 controls.

## Results

| Browser               | Scenario    | Median elapsed (ms) | Frame hits | Any-sample hits | Misses at one frame |
| --------------------- | ----------- | ------------------: | ---------: | --------------: | ------------------: |
| chromium 161.0.8219.4 | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| chromium 161.0.8219.4 | microtask   |                 0.1 |       0/20 |           20/20 |                  20 |
| chromium 161.0.8219.4 | 1 ms        |                 2.0 |       3/20 |           20/20 |                  17 |
| chromium 161.0.8219.4 | 4 ms        |                 4.9 |       5/20 |           20/20 |                  15 |
| chromium 161.0.8219.4 | 8 ms        |                 9.0 |      10/20 |           20/20 |                  10 |
| chromium 161.0.8219.4 | 16 ms       |                17.1 |      19/20 |           20/20 |                   1 |
| chromium 161.0.8219.4 | 32 ms       |                37.0 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 64 ms       |                67.1 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 120 ms      |               123.0 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | 250 ms      |               254.8 |      20/20 |           20/20 |                   0 |
| chromium 161.0.8219.4 | fixed       |                36.7 |       0/20 |            0/20 |                   — |
| chromium 161.0.8219.4 | valid-empty |                36.0 |       0/20 |            0/20 |                   — |
| firefox 162.0.1       | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| firefox 162.0.1       | microtask   |                 0.0 |       0/20 |           20/20 |                  20 |
| firefox 162.0.1       | 1 ms        |                 1.0 |       8/20 |           20/20 |                  12 |
| firefox 162.0.1       | 4 ms        |                 4.5 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 8 ms        |                 9.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 16 ms       |                16.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 32 ms       |                37.5 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 64 ms       |                68.5 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 120 ms      |               125.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | 250 ms      |               257.0 |      20/20 |           20/20 |                   0 |
| firefox 162.0.1       | fixed       |                38.0 |       0/20 |            0/20 |                   — |
| firefox 162.0.1       | valid-empty |                35.5 |       0/20 |            0/20 |                   — |
| webkit 27.2           | same-task   |                 0.0 |       0/20 |            0/20 |                  20 |
| webkit 27.2           | microtask   |                 0.5 |       0/20 |           20/20 |                  20 |
| webkit 27.2           | 1 ms        |                16.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 4 ms        |                16.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 8 ms        |                16.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 16 ms       |                30.5 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 32 ms       |                46.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 64 ms       |                77.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 120 ms      |               123.0 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | 250 ms      |               260.5 |      20/20 |           20/20 |                   0 |
| webkit 27.2           | fixed       |                46.0 |       0/20 |            0/20 |                   — |
| webkit 27.2           | valid-empty |                46.0 |       0/20 |            0/20 |                   — |

## Scope

This is a controlled sensitivity experiment on one machine with a small synthetic document. Both observers contribute to the workload. It does not measure overhead, user perception, pixels on screen, false positive rates on production sites or reliability on a different runner. Re-run it on your own CI hosts before setting timing thresholds. Keep the requested delay, actual elapsed time and frame gap together when comparing results.
