# Web components, trace correlation and CI comparisons

[Try the Shadow DOM demo](https://d2ubleaa.github.io/pw-between/?shadow) · [Inspect a real trace match](https://d2ubleaa.github.io/pw-between/trace.html) · [Compare two runs](https://d2ubleaa.github.io/pw-between/comparison.html)

These three features can be used independently. Existing Playwright projects can keep the same fixtures, trace policy and JSON reports when upgrading from 0.1.0.

## 1. Observe a web component

Imagine a search panel with a busy attribute on its host and an empty message inside a nested component. Keep the final assertion inside the callback, then enable open-root discovery on that observation.

```ts
import { test, expect, attribute, neverVisible } from 'pw-between/test';

test('component search', async ({ page, between }) => {
  await page.goto('/catalog');
  await between(
    {
      name: 'Catalog / search',
      shadowDom: 'open',
      rules: [
        neverVisible('[data-state="empty"]', {
          when: attribute('search-panel', 'aria-busy', 'true'),
          label: 'No empty state before the reply',
        }),
      ],
    },
    async () => {
      await page.getByRole('button', { name: 'Search' }).click();
      await expect(page.getByRole('status')).toHaveText('32 results');
    },
  );
});
```

The default is `shadowDom: 'off'`. Switching it on searches the document and all reachable [open shadow roots](https://developer.mozilla.org/en-US/docs/Web/API/Element/shadowRoot) in that document. Each native selector runs **separately** in each tree. A selector such as `search-panel .empty` cannot cross a boundary. Use `.empty` or a component-specific data attribute inside the root. When multiple widgets expose the same selector, the rule considers all matching widgets. A guard on a host does not associate its descendants with that particular host.

- The sampler discovers nested and late roots at sample boundaries, observes mutations within each and disconnects removed trees. It does not patch `attachShadow`. A root created and cleared before discovery can escape sampling.
- Slotted light DOM nodes are counted once. Viewport opacity and declared disabled state follow assigned slots and hosts. Focus descends through [active elements](https://developer.mozilla.org/en-US/docs/Web/API/ShadowRoot/activeElement). Text matching reads each node's own `textContent`.
- Closed roots stay private. A child frame needs its own observation. A frame's local viewport can differ from its embedding page.
- Discovery visits elements on each sample. Use short observation windows, specific selectors and a representative CI machine. See the [nested-root measurements](https://github.com/D2ubleAA/pw-between/blob/main/docs/SHADOW-MEASUREMENTS.md).

## 2. Find a violation inside a Playwright trace

### Record one run

Use the [self-contained component test](https://github.com/D2ubleAA/pw-between/blob/main/examples/components.spec.ts) in your own test directory. It intentionally produces a failed observation, then asserts that the detector caught it. The Playwright test itself succeeds. Use `--trace on` for this example so a successful test retains the recording.

```sh
npx playwright test tests/components.spec.ts --trace on --workers=1
```

Install the optional ZIP reader with `npm install --save-dev yauzl@^3.4.0` before using the trace command or `correlateTrace`.

The example uses `observe({ trace: true, ... }, action)` and `info.outputPath('run.json')`. Find `run.json` and `trace.zip` under the same test attempt in `test-results`. Change into that directory and run the following commands, or pass their full paths from the project root.

```sh
npx pw-between trace run.json trace.zip -o matched.html
npx pw-between trace run.json trace.zip --format json
npx playwright show-trace trace.zip
```

In real tests, set `trace: true` in the observation options and enable recording in [Playwright Test](https://playwright.dev/docs/trace-viewer) or via [context.tracing](https://playwright.dev/docs/api/class-tracing). They control different things. Playwright starts and saves the recording. pw-between adds console markers and leaves recording policies alone. With `on-first-retry` a retry's archive belongs to the retry's report. A failed initial attempt can have no ZIP.

### Read the match

At watch start and end the sampler calls `console.debug` with an opaque UUID and a boundary name. A qualifying episode emits a marker such as `pw-between:<uuid>:r2-v1`. Rule and violation numbers start at 1. Search for the marker in the Console panel of Trace Viewer. Markers contain no rule names, selectors or page text. They are visible to console listeners even when tracing is off. Leave `trace` unset if that matters.

The correlation includes the elapsed time **when the thresholds were met**, the event timestamp in the recording and any overlapping Playwright calls in that same trace stream. A DOM rule can match during `Frame.click` and a frame rule during a later wait. Several concurrent calls or pages can overlap. A timer can fire between calls. Use the timestamps to investigate the sequence. Overlap alone cannot establish cause.

| Result      | Meaning                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| `matched`   | Both boundaries and every expected marker were found unambiguously, including a clean run with zero violations. |
| `partial`   | Evidence is missing, duplicated, outside the window or capped. Inspect the trace and the reported skip count.   |
| `unmatched` | No usable matching marker was found. Check the attempt, archive and console policy.                             |

The marker budget is 256 qualifying episodes per observation, including warnings. Aggregate counts continue after the cap. A marker can survive even if `maxEpisodes` dropped the detailed interval. A missing or throwing console cannot turn a failed rule into a pass.

The ZIP reader streams only `.trace` entries, without extracting files to disk. It accepts up to 128 MiB of uncompressed event streams, 100,000 ZIP entries, 100,000 calls per stream and 128 overlapping calls per marker. The event format depends on Playwright. Runner and standalone archives are tested with 1.56.1 and 1.66.1. Recheck compatibility after Playwright upgrades.

Treat traces as sensitive. They may include source, network data, snapshots and credentials. The matching output contains report labels, opaque identifiers, timings, call IDs and API names. It omits selectors, call arguments, URLs, image data and source locations. Inspect artifacts before sharing them.

## 3. Compare CI runs

Produce one JSON report per named observation. Assign stable, unique names and rule labels across branches. When browser, project or dataset identity matters, include it in the name. Keep only the intended attempt for each observation. Never mix comparison outputs into the input directories.

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { test, expect, neverVisible } from 'pw-between/test';

test('save', async ({ page, between }, info) => {
  await page.goto('/settings');
  await between(
    {
      name: 'Save / ' + info.project.name,
      rules: [neverVisible('[role="alert"]', { label: 'No save error' })],
      onReport: async ({ report }) => {
        await mkdir('current', { recursive: true });
        await writeFile('current/' + info.testId + '.json', JSON.stringify(report));
      },
    },
    async () => {
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Saved')).toBeVisible();
    },
  );
});
```

Run the same suite on a trusted baseline and the candidate. Start each run with a fresh output directory. Restore the baseline directory from a known-good build. The comparison reads a file or recursively reads all `.json` reports under each directory. It rejects malformed reports, duplicate identities, nested links and empty input sets. Filenames and order do not affect matching.

```sh
npx pw-between compare baseline current -o comparison.html
npx pw-between compare baseline current --format json -o summary.json
npx pw-between compare baseline current --fail-on-warning --max-duration-increase-ms 75
```

The first command **writes the artifact before returning a failing exit code**. In GitHub Actions, keep artifact collection under `if: always()`. When earlier tests can fail, run the comparison under `if: always()` as well. A minimal step after collecting both directories is shown below.

```yaml
- name: Compare transition reports
  if: always()
  run: npx --no-install pw-between compare baseline current -o comparison.html
```

### What changes the result?

| Situation                                                                                | Outcome                                                                                  |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A rule has more errors, including errors in a newly added observation                    | Regression                                                                               |
| A rule has more warnings                                                                 | Advisory, or regression with `--fail-on-warning`                                         |
| A previously failing rule has fewer violations                                           | Improvement, even if another rule regressed                                              |
| An error persists with the same count                                                    | Unchanged. Use `check` to enforce zero existing errors.                                  |
| A report or rule disappeared, an observation is incomplete, or matching settings changed | Incomplete comparison                                                                    |
| A new rule or observation has no violations                                              | Added                                                                                    |
| The observation window grew                                                              | Informational unless the increase strictly exceeds the configured budget in milliseconds |

A comparison checks rule kind, severity, thresholds, sequence length, shadow scope and recorded visibility mode. Selectors, guards and sequence predicates are intentionally absent from reports. A label must keep its meaning across runs. For a changed contract, choose a new label and generate a reviewed baseline. Version 0.1.0 did not record layout mode, so old reports are treated as using the default viewport mode.

A coverage gap takes precedence over the overall regression verdict. Comparable rows still report their own changes. Counts refer to rows, not total episodes. A single timing delta is sensitive to scheduling noise and does not show a statistically significant performance change.

### Programmatic API

```ts
import { readFile, writeFile } from 'node:fs/promises';
import {
  parseReport,
  correlateTrace,
  renderTraceHtml,
  compareReports,
  renderComparisonHtml,
} from 'pw-between';

const baseline = parseReport(await readFile('baseline.json', 'utf8'));
const current = parseReport(await readFile('current.json', 'utf8'));
const diff = compareReports([baseline], [current], { failOnWarning: true });
await writeFile('comparison.html', renderComparisonHtml(diff));
const match = await correlateTrace(current, 'trace.zip');
await writeFile('matched.html', renderTraceHtml(current, match));
if (diff.status !== 'passed' || match.status !== 'matched') process.exitCode = 1;
```

`compareReports` accepts a single `Report` or a nonempty array on each side. Optional settings are `failOnWarning` and `maxDurationIncreaseMs`. Use `formatComparison` and `formatTrace` for terminal output. Comparison JSON and correlation JSON are summaries. Use the original observation JSON with `parseReport`, `report` and `check`.

Both commands support `--format text|json|html` and `-o` or `--output`. The default is text on stdout. A `.json` or `.html` output extension selects the corresponding format unless explicitly overridden. Existing output files require `--force`. An input file cannot be its own destination.

| Exit | `compare`                         | `trace`                                             |
| ---- | --------------------------------- | --------------------------------------------------- |
| 0    | Passed comparison                 | Complete match, even for an observation that failed |
| 1    | Regression or incomplete evidence | Partial or unmatched                                |
| 2    | Invalid input, usage or I/O error | Invalid ZIP, unmarked report, usage or I/O error    |

## Reproduce the published examples

In a checkout of this repository, after installing dependencies and Chromium, run the following commands.

```sh
npm run demo:components
node dist/cli.js trace artifacts/components/current/search.json artifacts/components/current.zip -o matched.html
node dist/cli.js compare artifacts/components/baseline artifacts/components/current -o comparison.html
```

The final command deliberately returns 1. The search gained an error and a warning while the payment guard improved. Inspect the generated files in `artifacts/components`. The public examples include only the synthetic reports and rendered output. The original trace ZIP stays local.
