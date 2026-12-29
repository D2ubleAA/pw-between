# API reference

Use `pw-between/test` for the ready-made Playwright Test fixtures. It exports `test`, `expect` and the entire `pw-between` API. Import the standalone functions from `pw-between` when you already extend `test`, use a custom test runner or need a child frame. Both entry points support ESM, CommonJS and TypeScript.

## Choose a boundary

| Standalone function                      | Result   | Behavior on rule violations                                                           |
| ---------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `await between(target, options, action)` | `Report` | Throws `BetweenError` for a failed or incomplete observation. Inspect `error.report`. |
| `await observe(target, options, action)` | `Report` | Returns the report, including violations. Check `report.status`.                      |
| `await watch(target, options)`           | `Watch`  | `await session.stop()` returns `{ report, screenshot? }` without asserting.           |

`target` is a Playwright `Page` or `Frame`. A page selects its main frame at the start. The fixtures `between(options, action)` and `observe(options, action)` supply the test's `page` and `testInfo` automatically.

The observer is ready before `action` begins. End the callback after the UI has settled at a meaningful, asserted state. Returning immediately after a click can cut off the interesting part. Actions can be synchronous or asynchronous. Their return value is ignored. Throwing actions keep their original error, even if attaching the incomplete report fails. Invalid configurations, setup failures and report delivery errors can reject the call.

```ts
import { observe, never, attached, formatReport } from 'pw-between';
import type { Page } from '@playwright/test';

export async function inspectSave(page: Page) {
  const report = await observe(
    page,
    {
      name: 'Save',
      rules: [never(attached('.fatal'), { label: 'No fatal errors' })],
    },
    async ({ mark }) => {
      await page.getByRole('button', { name: 'Save' }).click();
      await mark('Submitted');
      await page.getByText('Saved', { exact: true }).waitFor();
    },
  );
  console.log(formatReport(report));
  return report;
}
```

`await mark(label)` adds a timestamp and takes a sample. There is a limit of 256 marks per observation. Each mark requires a Playwright round trip. Use them for meaningful events, away from timing-critical loops.

### Manual boundaries and child frames

```ts
import { neverVisible, watch } from 'pw-between';
import type { Frame } from '@playwright/test';

export async function inspectCheckout(frame: Frame) {
  const session = await watch(frame, {
    name: 'Embedded checkout',
    rules: [neverVisible('.payment-error')],
  });
  try {
    await session.mark('Confirm');
    await frame.getByRole('button', { name: 'Confirm' }).click();
    await frame.getByText('Payment accepted').waitFor();
  } finally {
    const { report } = await session.stop();
    console.log(report.status);
  }
}
```

Always stop a manual watch. Repeated stops share one result. Marks after stop reject. A manual watch cannot infer that the code inside your own `try` failed. Prefer `between` if a violation should fail a test.

## Options

| Option          | Default      | Meaning                                                                                                                                                |
| --------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`          | Required     | Human-readable observation name. Also used for attachment filenames.                                                                                   |
| `rules`         | Required     | Array of 1–128 rules. Labels must be unique within the observation.                                                                                    |
| `shadowDom`     | `'off'`      | Set `'open'` to observe the document and nested open roots. Closed roots and other documents stay outside the scope.                                   |
| `trace`         | `false`      | Emit opaque console markers at boundaries and qualification. Configure Playwright recording separately.                                                |
| `visibility`    | `'viewport'` | Select `'layout'` to include offscreen and transparent elements with a positive visible box. See [Evidence](EVIDENCE.md).                              |
| `maxEpisodes`   | `100`        | Keep 1–1000 detailed intervals per rule. Counts include omitted intervals.                                                                             |
| `maxFrameGapMs` | Unset        | Positive budget. Zero frames or a larger gap makes the observation incomplete.                                                                         |
| `testInfo`      | Unset        | Object providing Playwright's [attach](https://playwright.dev/docs/api/class-testinfo#test-info-attach) method. Supplied by the fixtures.              |
| `attach`        | `'failure'`  | Attach JSON and HTML for failed or incomplete observations, including thrown actions. Choose `'always'` or `'never'` to override. Requires `testInfo`. |
| `capture`       | `'off'`      | `'on-violation'` requests one viewport PNG on the first qualifying episode, including warnings. Attachments follow `attach`.                           |
| `mask`          | `[]`         | Playwright locators on the observed page. All matches are masked in the optional screenshot. A missing target or a capture error omits the PNG.        |
| `onReport`      | Unset        | Awaited callback receiving `{ report, screenshot? }` after any attachments. Useful outside Playwright Test.                                            |

Names, labels and marks require non-blank strings of at most 240 UTF-16 code units. Use safe display names as they are part of the output.

## Rules

- `never(condition, options?)` records an episode while the condition holds.
- `always(condition, options?)` records an episode while the condition is false.
- `neverVisible(css, options?)` and `alwaysVisible(css, options?)` wrap `visible(css)`.
- `sequence(steps, { strict?, severity?, label? })` requires two or more conditions to be observed in order. It advances at most one step per sample. Repeated matches are allowed. A step already true at the start can advance immediately. If `strict` is true and the expected step is absent, a matching later step fails the sequence immediately. If the expected step and a later step both match, the expected step takes precedence. Unfinished sequences fail at stop. Sequence steps use any sample, including visibility steps.

For every rule, `label` defaults to `Rule 1`, `Rule 2` and so on. `severity` defaults to `'error'`. Warnings count as violations and appear in reports, but alone keep the status `passed`.

For `always` and `never`, `when` is an optional condition. A false guard ends the current episode. If the guard never becomes true, the rule can pass without checking the intended state. Assert the trigger separately or add a sequence.

Both `minMs` and `minFrames` must be met within the **same episode**. The duration defaults to 0 ms. The frame threshold defaults to 1 if either the condition or its guard contains `visible`, otherwise 0. Thresholds must be finite and non-negative, and frames must be a whole number. A threshold of 0 frames includes DOM-only observations.

```ts
import { always, attribute, disabled, neverVisible, sequence } from 'pw-between';

const pending = attribute('#payment', 'aria-busy', 'true');
const rules = [
  always(disabled('#pay'), { when: pending, label: 'Prevent repeat payments' }),
  neverVisible('#error', { minFrames: 2, minMs: 16, severity: 'warning' }),
  sequence([pending, attribute('#payment', 'data-state', 'done')], { strict: true }),
];
```

## Conditions

Selectors use the target document's native `querySelectorAll` syntax. Matching nodes are resolved again for each sample. Conditions can match different elements in the same sample. Scope selectors carefully. With `shadowDom: 'open'`, each native selector runs independently inside each reachable open root. See [component and trace workflows](WORKFLOWS.md).

| Helper                                                   | True when                                                                                                                                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attached(css)`                                          | At least one node matches, including hidden nodes.                                                                                                                               |
| `visible(css)`                                           | At least one node passes the selected visibility check.                                                                                                                          |
| `count(css, min, max = min)`                             | Match count is in the inclusive range. Pass `null` as the upper bound for “at least”.                                                                                            |
| `attribute(css, name, value?)`                           | A match has the attribute. A supplied string requires exact equality. Omit the value or use `null` to check presence.                                                            |
| `text(css, pattern)`                                     | A match's raw `textContent` contains the string or matches the regular expression. Hidden descendants count. Stateful `g` and `y` flags are removed.                             |
| `disabled(css)`                                          | At least one node matches and all matches satisfy `:disabled` or their closest `[aria-disabled]` has value `true`. This checks declared state. Test click prevention separately. |
| `focusedWithin(css)`                                     | A match is or contains `document.activeElement`.                                                                                                                                 |
| `not(c)`, `allOf(...conditions)`, `anyOf(...conditions)` | Negation, conjunction and disjunction. Groups must be nonempty. Nesting is limited to 16 levels.                                                                                 |

## Read a saved report

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import { parseReport, formatReport, renderHtml } from 'pw-between';

const report = parseReport(readFileSync('run.json', 'utf8'));
console.log(formatReport(report));
writeFileSync('timeline.html', renderHtml(report));
```

`parseReport` accepts JSON text and checks the version, required fields and consistency of counts, thresholds and status. `formatReport` produces a compact terminal summary. `renderHtml` returns an offline, script-free timeline. See the [schema and interpretation guide](EVIDENCE.md) and a [recorded example](https://github.com/D2ubleAA/pw-between/blob/main/docs/example.json).

## Correlate traces and compare builds

| Export                                                   | Result                                                                                                                                                                            |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `await correlateTrace(report, zipPath)`                  | A `TraceCorrelation` with watch boundaries, matching console markers, trace times and overlapping Playwright API calls. Requires an observation with `trace: true`.               |
| `formatTrace(result)`, `renderTraceHtml(report, result)` | Terminal summary or offline timeline with trace matches.                                                                                                                          |
| `compareReports(baseline, current, options?)`            | A `Comparison` with status, counts and rows. Accepts one report or a nonempty array on each side. Optional `failOnWarning` and `maxDurationIncreaseMs` control regression policy. |
| `formatComparison(diff)`, `renderComparisonHtml(diff)`   | Terminal summary or standalone HTML for CI artifacts.                                                                                                                             |

Use `pw-between trace run.json trace.zip` or `pw-between compare baseline current`. See the [workflow guide](WORKFLOWS.md) for CLI options, examples, statuses and limitations.

The original CLI also supports `demo [-o demo.html]`, `report run.json [-o timeline.html]`, `check run.json [more.json...]`, `--help` and `--version`. Output commands refuse to overwrite existing files unless `--force` is used. The check command returns 0 if all inputs pass, 1 for any failed or incomplete observation, and 2 for invalid input or usage.
