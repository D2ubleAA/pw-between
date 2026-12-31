# pw-between

[![Version](https://img.shields.io/npm/v/pw-between.svg?label=version&color=2563eb)](https://www.npmjs.com/package/pw-between)
[![Monthly npm downloads](https://img.shields.io/npm/dm/pw-between.svg?label=downloads&color=0f766e)](https://www.npmjs.com/package/pw-between)
[![Tests](https://img.shields.io/github/actions/workflow/status/D2ubleAA/pw-between/test.yml?branch=main&label=tests)](https://github.com/D2ubleAA/pw-between/actions/workflows/test.yml)
[![ISC license](https://img.shields.io/npm/l/pw-between.svg?label=license&color=6554c0&style=flat)](https://github.com/D2ubleAA/pw-between/blob/main/LICENSE)

**Catch the UI bugs that disappear before your next Playwright assertion.**

A search flashes “No results found” while a request is pending. A moment later, 32 results appear. Your assertion passes. The user just saw two conflicting answers.

`pw-between` watches a page or frame for the duration of a callback. Keep your final `expect` and add a rule for what must hold along the way.

**[Try the live demo](https://d2ubleaa.github.io/pw-between/)** · [Inspect a real timeline](https://d2ubleaa.github.io/pw-between/example.html) · [Read the measurements](https://github.com/D2ubleAA/pw-between/blob/main/docs/MEASUREMENTS.md) · [API reference](https://github.com/D2ubleAA/pw-between/blob/main/docs/API.md)

[![The final assertion passes, while the transition rule catches the empty state in a real Chromium run.](https://raw.githubusercontent.com/D2ubleAA/pw-between/main/docs/demo.png)](https://d2ubleaa.github.io/pw-between/)

[Run inside Shadow DOM](https://d2ubleaa.github.io/pw-between/?shadow) · [Match violations to a Playwright trace](https://d2ubleaa.github.io/pw-between/trace.html) · [Compare CI runs](https://d2ubleaa.github.io/pw-between/comparison.html)

## Try it in a minute

In an existing Playwright Test project, install the package and add a spec. The example runs entirely in memory. It deliberately reproduces a bug.

```sh
npm install --save-dev pw-between @playwright/test
npx playwright install chromium
```

```ts
// tests/flash.spec.ts
import { test, expect, neverVisible } from 'pw-between/test';

test('search stays clear of false empty states', async ({ page, between }) => {
  await page.setContent('<p id="empty" hidden>No results</p><output></output>');

  await between(
    {
      name: 'Search',
      rules: [neverVisible('#empty', { label: 'No empty state during search' })],
    },
    async () => {
      await page.evaluate(async () => {
        const empty = document.querySelector('#empty') as HTMLElement;
        empty.hidden = false;
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
        empty.hidden = true;
        document.querySelector('output')!.textContent = '32 results';
      });

      await expect(page.locator('output')).toHaveText('32 results');
    },
  );
});
```

```sh
npx playwright test tests/flash.spec.ts --reporter=html
npx playwright show-report
```

The final assertion passes. The test fails with `BetweenError` because the empty state matched during the callback. Open the HTML attachment to see its timing. Remove `empty.hidden = false` and run the test again to see it pass. For a passing example with a simulated response, see [search.spec.ts](https://github.com/D2ubleAA/pw-between/blob/main/examples/search.spec.ts).

## Guard a real search

An empty response is legitimate. Scope the rule to the period when the app marks the search as busy. Keep the final assertion **inside** the callback. A click can finish long before the request does.

```ts
import { test, expect, attribute, neverVisible } from 'pw-between/test';

test('filter products', async ({ page, between }) => {
  // Use your project's baseURL and the selectors in your application.
  await page.goto('/products');

  await between(
    {
      name: 'Filter products',
      rules: [
        neverVisible('[data-testid="empty"]', {
          when: attribute('#catalog', 'aria-busy', 'true'),
          label: 'No empty state while loading',
        }),
      ],
    },
    async ({ mark }) => {
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await mark('Filters applied');
      await expect(page.getByTestId('result-count')).toHaveText('32 results');
    },
  );
});
```

Use stable **native CSS selectors** for rules. Use Playwright locators as usual for actions and final assertions. Rules execute inside the document to avoid a protocol round trip for every sample.

## More than a search flicker

| What could go wrong?                         | Rule                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| The Pay button reactivates during submission | `always(disabled('#pay'), { when: attached('#pending') })`                  |
| Focus escapes an open dialog                 | `always(focusedWithin('dialog[open]'), { when: attached('dialog[open]') })` |
| A spinner and an empty state appear together | `never(allOf(visible('#spinner'), visible('#empty')))`                      |
| An error appears and immediately clears      | `never(text('[role="alert"]', /failed/i))`                                  |
| Two copies of the same modal get mounted     | `never(count('dialog[open]', 2, null))`                                     |
| Success arrives before the pending state     | `sequence([attached('#pending'), attached('#success')], { strict: true })`  |

Import the helpers you use from `pw-between` or `pw-between/test`. Add `severity: 'warning'` and `attach: 'always'` when evaluating a new rule. Tune `minMs` and `minFrames` only after inspecting the evidence.

## Keep your existing test fixture

The standalone entry point also supports plain Node scripts and custom Playwright fixtures. Pass `testInfo` to get attachments. Use `observe` to inspect a result without failing on violations, or `watch` for manual boundaries.

```ts
import { test, expect } from '@playwright/test';
import { between, neverVisible } from 'pw-between';

test('save without an error flash', async ({ page }, testInfo) => {
  await page.goto('/settings');
  await between(
    page,
    {
      name: 'Save',
      testInfo,
      rules: [neverVisible('[role="alert"]')],
    },
    async () => {
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Saved')).toBeVisible();
    },
  );
});
```

## Follow the same bug into a component and a trace

Set `shadowDom: 'open'` to include nested open roots and `trace: true` to add anonymous markers to an existing Playwright recording. Both options are off by default. Keep the report and the ZIP from the **same test attempt**.

The [runnable component example](https://github.com/D2ubleAA/pw-between/blob/main/examples/components.spec.ts) writes `run.json` alongside the runner's `trace.zip` when you run it with `--trace on`. Use the paths to those artifacts in the next command.

```sh
npm install --save-dev yauzl@^3.4.0
npx pw-between trace run.json trace.zip -o matched.html
npx playwright show-trace trace.zip
```

In the [recorded example](https://d2ubleaa.github.io/pw-between/trace.html), a DOM rule first matches during a click. A frame rule qualifies later, while Playwright waits for the result. The report shows the call IDs and timestamps for both. Open the Console panel in Trace Viewer to find the corresponding markers.

## Catch regressions between builds

An error in search and a fix in payment can leave the total failure count unchanged. Compare by observation name and rule label to see both changes. Supply individual JSON files or folders containing one report per observation.

```sh
npx pw-between compare baseline current -o comparison.html
npx pw-between compare baseline current --format json --fail-on-warning
```

[![Two CI runs show a new search error, a warning and a resolved payment defect.](https://raw.githubusercontent.com/D2ubleAA/pw-between/main/docs/comparison.png)](https://d2ubleaa.github.io/pw-between/comparison.html)

The command writes the report and exits with `1` on regression or incomplete coverage. Existing violations with unchanged counts do not fail a comparison. Use `check` to require a clean run. See the [complete workflows](https://github.com/D2ubleAA/pw-between/blob/main/docs/WORKFLOWS.md) for recording policies, warning gates, timing budgets, examples and exit codes.

## Inspect and share a run

```sh
npx pw-between demo -o demo.html
npx pw-between report run.json -o timeline.html
npx pw-between check run.json
```

The first command writes an interactive demo that works offline. Use its **JSON** button to save a report as `run.json`. The timeline is a self-contained HTML file. The check command exits with `0` for passing reports, `1` for a failure or incomplete observation and `2` for invalid input.

The fixture attaches HTML and JSON to failed observations. To request a separate viewport PNG, set `capture: 'on-violation'`. Capture is asynchronous and may finish after a transient state has gone away. Screenshots are off by default. Pass `mask: [page.locator('[data-private]')]` to cover matching regions. A missing target cancels that capture. Review the image before sharing. Choose labels and marks that are safe to share.

## What counts as evidence?

[Playwright's retrying assertions](https://playwright.dev/docs/test-assertions) wait for conditions to become true. A transition rule records what it sampled while your action and assertions ran.

- A DOM mutation can expose a state too brief to reach the next frame.
- Visibility rules require one matching animation frame by default. Frame callbacks run before paint. They cannot establish that pixels reached the display.
- A synchronous change that reverses within one task can escape every sample. Full-document navigation interrupts observation. Use one watch per document.
- In [720 light DOM trials with 0.1.0](https://github.com/D2ubleAA/pw-between/blob/main/docs/MEASUREMENTS.md), the frame rule caught all 240 cases with 32–250 ms requested delays and flagged none of the 120 controls. With a 1 ms requested delay it caught 3 of 20 Chromium cases. Browser scheduling and system load matter.
- In [720 more trials with 0.2.0](https://github.com/D2ubleAA/pw-between/blob/main/docs/SHADOW-MEASUREMENTS.md), the same experiment used two nested open shadow roots. The frame rule caught 240/240 cases with 32–250 ms requested delays and flagged 0/120 controls. At 1 ms, it caught 4/20 Chromium cases.

## Compatibility and development

Node.js 20+ · Playwright Test 1.56.1 through 1.x · ESM and CommonJS · TypeScript declarations · Chromium, Firefox and WebKit.

Starting with 0.4.0, you can install the CLI without Playwright. Generate a demo, read reports and compare runs with Node alone. Install `@playwright/test` for browser tests, the `pw-between/test` fixture and Playwright types. Only trace ZIPs need `yauzl@^3.4.0`. Recording trace markers works without it.

**Upgrading from 0.1.0** · Existing imports, default selectors, fixtures, CLI commands and schema version 1 reports remain supported. Start a fresh baseline when you opt into a different observation scope. Keep labels stable within a baseline.

The compatibility suite pairs Playwright Test 1.56.1 with TypeScript 5.9.3 and Playwright Test 1.66.1 with TypeScript 7.1.2. TypeScript 6 rejects older declarations in `playwright-core@1.56.1` with TS1540. Upgrade Playwright when moving to TypeScript 6.

[API and recipes](https://github.com/D2ubleAA/pw-between/blob/main/docs/API.md) · [Evidence and limitations](https://github.com/D2ubleAA/pw-between/blob/main/docs/EVIDENCE.md) · [Contributing](https://github.com/D2ubleAA/pw-between/blob/main/CONTRIBUTING.md) · [Changelog](https://github.com/D2ubleAA/pw-between/blob/main/CHANGELOG.md)

ISC © [AlexGF](https://github.com/D2ubleAA). Independent community project.

---

Finally caught that flicker? You can buy me a coffee. ☕

[![Sponsor Alex on GitHub](https://raw.githubusercontent.com/D2ubleAA/D2ubleAA/main/assets/sponsor.svg)](https://github.com/sponsors/D2ubleAA)
