import { chromium, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  neverVisible,
  attribute,
  sequence,
  observe,
  renderHtml,
  formatReport,
} from '../dist/index.js';

const out = 'artifacts/demo';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const html = await readFile('dist/demo.html', 'utf8');
try {
  for (const mode of ['bug', 'fixed', 'empty']) {
    const page = await browser.newPage({ viewport: { width: 1250, height: 800 } });
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route('**/*', async (route) => {
      if (route.request().url().endsWith('/api/search')) {
        await gate;
        return route.fulfill({ json: { total: mode === 'empty' ? 0 : 32 } });
      }
      return route.fulfill({ contentType: 'text/html', body: html });
    });
    await page.goto('https://archive.test/search?network');
    await page.locator('[data-mode=' + mode + ']').click();
    const pending = attribute('#app', 'aria-busy', 'true');
    const report = await observe(
      page,
      {
        name: 'Archive search · ' + mode,
        rules: [
          neverVisible('#empty', { when: pending, label: 'No empty state while loading' }),
          sequence([pending, attribute('#app', 'data-done', 'true')], {
            label: 'Search before results',
            strict: true,
          }),
        ],
        capture: 'on-violation',
        onReport: async ({ screenshot }) => {
          if (screenshot) await writeFile(out + '/' + mode + '-capture.png', screenshot);
        },
      },
      async ({ mark }) => {
        const request = page.waitForRequest('**/api/search');
        await page.getByRole('button', { name: 'Run search' }).click();
        await request;
        await mark('Request sent');
        await expect(page.locator(mode === 'bug' ? '#empty' : '#loading')).toBeVisible();
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        await page.screenshot({ path: out + '/' + mode + '-pending.png' });
        // Deliberate demonstration interval. The test synchronizes on the request gate.
        await new Promise((resolve) => setTimeout(resolve, 240));
        release();
        await expect(page.locator('#app')).toHaveAttribute('data-done', 'true');
        await expect(page.locator(mode === 'empty' ? '#empty' : '#results')).toBeVisible();
        await expect(page.locator('#final')).toHaveText('PASS');
        await mark('Final assertion passed');
      },
    );
    expect(report.status).toBe(mode === 'bug' ? 'failed' : 'passed');
    expect(report.rules[1].violations).toBe(0);
    await page.screenshot({ path: out + '/' + mode + '.png', fullPage: true });
    await writeFile(out + '/' + mode + '.json', JSON.stringify(report, null, 2) + '\n');
    await writeFile(out + '/' + mode + '.html', renderHtml(report));
    console.log(formatReport(report));
    if (mode === 'bug') {
      await page.setContent(renderHtml(report));
      await page.screenshot({ path: out + '/timeline.png', fullPage: true });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(
  'Open dist/demo.html to explore the live demo, or artifacts/demo/bug.html to inspect the failed rule.',
);
