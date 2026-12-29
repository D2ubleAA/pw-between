import {
  test,
  expect,
  observe,
  never,
  attached,
  attribute,
  correlateTrace,
  formatTrace,
  renderTraceHtml,
  renderHtml,
  parseReport,
  watch,
  sequence,
} from 'pw-between/test';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Page } from '@playwright/test';

test.use({ trace: 'off' });
const settings = {
  name: 'Search',
  trace: true,
  rules: [never(attached('#confidential-selector'), { label: 'No premature state' })],
};
const dom = '<button onclick="this.id=\'confidential-selector\'">Private text</button>';
async function record(page: Page, path: string) {
  const tracing = page.context().tracing;
  await tracing.start({ snapshots: true, screenshots: false });
  try {
    await page.setContent(dom);
    return await observe(page, settings, () => page.locator('button').click());
  } finally {
    await tracing.stop({ path });
  }
}
test('real trace ZIP correlates a violation with a browser call and excludes private parameters', async ({
  page,
}, info) => {
  const path = info.outputPath('real.zip');
  const r = await record(page, path);
  expect(r.status).toBe('failed');
  const match = await correlateTrace(r, path);
  expect(match.status).toBe('matched');
  expect(match.matches).toHaveLength(1);
  const event = match.matches[0]!;
  expect(event.marker).toBe(r.rules[0]!.episodes[0]!.trace?.marker);
  expect(event.traceTime).toBeGreaterThanOrEqual(match.startTime!);
  expect(event.traceTime).toBeLessThanOrEqual(match.endTime!);
  expect(event.actions.some((a) => a.api === 'Frame.click')).toBe(true);
  expect(parseReport(JSON.stringify(r))).toEqual(r);
  expect(renderHtml(r)).toContain(event.marker);
  expect(formatTrace(match)).toContain('Frame.click');
  const html = renderTraceHtml(r, match);
  expect([html, JSON.stringify(match), JSON.stringify(r)].join('')).not.toMatch(
    /confidential-selector|Private text|<script>/,
  );
  await page.setViewportSize({ width: 360, height: 720 });
  await page.setContent(html);
  await expect(page.getByText('Playwright trace · matched')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
test('clean run has boundaries and no episode markers', async ({ page }, info) => {
  const path = info.outputPath('clean.zip');
  await page.context().tracing.start();
  const r = await observe(page, settings, () => {});
  await page.context().tracing.stop({ path });
  const match = await correlateTrace(r, path);
  expect(match.status).toBe('matched');
  expect(match.matches).toEqual([]);
  expect(r.trace?.emitted).toBe(0);
});
test('markers are anonymous, unique and opt-in', async ({ page }) => {
  const messages: string[] = [];
  page.on('console', (m) => messages.push(m.text()));
  await page.setContent('<p id="confidential-selector">Private text</p>');
  await observe(page, { ...settings, trace: false }, () => {});
  expect(messages).toEqual([]);
  const a = await watch(page, settings);
  const b = await watch(page, settings);
  const [first, second] = await Promise.all([a.stop(), b.stop()]);
  expect(first.report.trace?.id).not.toEqual(second.report.trace?.id);
  await expect.poll(() => messages.length).toBe(6);
  for (const key of messages) expect(key).toMatch(/^pw-between:[a-f0-9-]{36}:(start|end|r1-v1)$/);
});
test('a different archive cannot explain this observation', async ({ page }, info) => {
  const path = info.outputPath('wrong.zip');
  const recorded = await record(page, path);
  const other = await observe(page, settings, () => {});
  const result = await correlateTrace(other, path);
  expect(result.status).toBe('unmatched');
  expect(result.matches[0]!.actions).toEqual([]);
  expect(result.startTime).toBeNull();
  expect(() => renderTraceHtml(recorded, result)).toThrow('another observation');
});
test('repeated markers are ambiguous and cannot silently match', async ({ page }, info) => {
  const path = info.outputPath('duplicate.zip');
  await page.context().tracing.start({ snapshots: true });
  await page.setContent('<div id="confidential-selector"></div>');
  const report = await observe(page, settings, () => {});
  await page.evaluate((key) => console.debug(key), report.rules[0]!.episodes[0]!.trace!.marker);
  await page.context().tracing.stop({ path });
  const result = await correlateTrace(report, path);
  expect(result.status).toEqual('partial');
  expect(result.matches[0]!.traceTime).toBeNull();
});
test('trace markers survive episode truncation, warnings and missing sequence steps', async ({
  page,
}, info) => {
  const path = info.outputPath('multiple.zip');
  await page.context().tracing.start();
  await page.setContent('<p></p>');
  const r = await observe(
    page,
    {
      name: 'Guard',
      maxEpisodes: 1,
      trace: true,
      rules: [
        never(attribute('p', 'data-bad'), { severity: 'warning' }),
        sequence([attached('p'), attached('aside')]),
      ],
    },
    async () => {
      await page.evaluate(async () => {
        const el = document.querySelector('p')!;
        for (let n = 0; n < 3; n++) {
          el.toggleAttribute('data-bad');
          await Promise.resolve();
          el.toggleAttribute('data-bad');
          await Promise.resolve();
        }
      });
    },
  );
  await page.context().tracing.stop({ path });
  expect(r.rules[0]!.omitted).toBe(2);
  expect(r.rules[1]!.episodes[0]!.reason).toBe('missing-step');
  const result = await correlateTrace(parseReport(JSON.stringify(r)), path);
  expect(result.status).toBe('matched');
  expect(result.matches.map((m) => m.violation)).toEqual([1, 2, 3, 1]);
});
test('the trace budget bounds console output without losing aggregate counts', async ({ page }) => {
  await page.setContent('<p></p>');
  const r = await observe(
    page,
    { ...settings, rules: [never(attribute('p', 'data-bad'))] },
    async () => {
      await page.evaluate(async () => {
        const el = document.querySelector('p')!;
        for (let i = 0; i < 520; i++) {
          el.toggleAttribute('data-bad');
          await Promise.resolve();
        }
      });
    },
  );
  const result = parseReport(JSON.stringify(r));
  expect(result.trace?.markers).toHaveLength(256);
  expect(result.trace?.skipped).toBe(4);
  expect(result.rules[0]!.violations).toBe(260);
});
test('throwing console does not change observation verdicts', async ({ page }) => {
  await page.setContent('<p id="confidential-selector"></p>');
  await page.evaluate(() => {
    console.debug = () => {
      throw new Error('restricted console');
    };
  });
  const r = await observe(page, settings, () => {});
  expect(r.status).toBe('failed');
  expect(r.trace?.skipped).toBe(1);
  expect(parseReport(JSON.stringify(r))).toEqual(r);
});
test('trace CLI can save offline HTML and JSON while rejecting unrelated archives', async ({
  page,
}, info) => {
  const path = info.outputPath('run trace.zip'),
    file = info.outputPath('report.json'),
    output = info.outputPath('trace.html');
  const r = await record(page, path);
  writeFileSync(file, JSON.stringify(r));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('dist/cli.js'), 'trace', file, path, ...args], {
      encoding: 'utf8',
    });
  const cli = run('--format', 'json');
  expect(cli.status, cli.stderr).toBe(0);
  expect(JSON.parse(cli.stdout).status).toBe('matched');
  expect(run('-o', output).status).toBe(0);
  expect(readFileSync(output, 'utf8')).toContain(r.trace!.id);
  expect(run('-o', path, '--force').status).toBe(2);
  writeFileSync(file, JSON.stringify(await observe(page, settings, () => {})));
  expect(run().status).toBe(1);
  writeFileSync(path, 'Corrupt archive');
  expect(run().status).toBe(2);
});
test('a late trace without start evidence stays partial', async ({ page }, info) => {
  const path = info.outputPath('late.zip');
  await page.setContent(dom);
  const session = await watch(page, settings);
  await page.context().tracing.start();
  await page.locator('button').click();
  const { report } = await session.stop();
  await page.context().tracing.stop({ path });
  const result = await correlateTrace(report, path);
  expect(result.startTime).toBeNull();
  expect(result.status).toBe('partial');
  expect(result.matches[0]!.traceTime).not.toBeNull();
});
