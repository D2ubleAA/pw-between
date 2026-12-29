import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { observe, attribute, neverVisible, sequence, parseReport, renderHtml } from 'pw-between';

const html = readFileSync('dist/demo.html', 'utf8');

for (const mode of ['bug', 'fixed', 'empty']) {
  test('gated demo · ' + mode, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route('**/*', async (route) => {
      if (route.request().url().endsWith('/api/search')) {
        await gate;
        return route.fulfill({ json: { total: mode === 'empty' ? 0 : 32 } });
      }
      return route.fulfill({ contentType: 'text/html', body: html });
    });
    await page.goto('https://archive.test/search?network');
    await page.locator('[data-mode=' + mode + ']').click();
    const busy = attribute('#app', 'aria-busy', 'true');
    const rules = [
      neverVisible('#empty', { when: busy }),
      sequence([busy, attribute('#app', 'data-done', 'true')], { strict: true }),
    ];
    const r = await observe(page, { name: mode, rules }, async ({ mark }) => {
      const request = page.waitForRequest('**/api/search');
      await page.locator('#run').click();
      await request;
      await mark('Search');
      try {
        await expect(page.locator(mode === 'bug' ? '#empty' : '#loading')).toBeVisible();
        await page.evaluate(
          () =>
            new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
      } finally {
        release();
      }
      await expect(page.locator('#app')).toHaveAttribute('data-done', 'true');
      await expect(page.locator(mode === 'empty' ? '#empty' : '#results')).toBeVisible();
      await expect(page.locator('#final')).toHaveText('PASS');
      await expect(page.locator('#transition')).toHaveText(mode === 'bug' ? 'FAIL' : 'PASS');
    });
    expect(r.rules[1]!.violations).toBe(0);
    expect(r.status).toBe(mode === 'bug' ? 'failed' : 'passed');
    expect(parseReport(JSON.stringify(r))).toEqual(r);
  });
}

test('standalone demo works offline, reruns, and fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.context().setOffline(true);
  await page.setContent(html);
  await expect(page.locator('#transition')).toHaveText('FAIL');
  await page.getByRole('button', { name: 'Fixed search' }).click();
  await page.locator('#delay').selectOption('120');
  await page.locator('#run').click();
  await expect(page.locator('#transition')).toHaveText('PASS');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
test('offline demo exports a matching JSON report and HTML timeline', async ({ page }) => {
  await page.context().setOffline(true);
  await page.setContent(html);
  await expect(page.locator('#transition')).toHaveText('FAIL');
  async function save(button: string, ext: string) {
    const pending = page.waitForEvent('download');
    await page.locator(button).click();
    const item = await pending;
    expect(item.suggestedFilename()).toBe('pw-between-search.' + ext);
    return readFileSync(await item.path(), 'utf8');
  }
  const report = parseReport(await save('#save', 'json'));
  expect(report.status).toBe('failed');
  expect(await save('#save-html', 'html')).toEqual(renderHtml(report));
});
test('portable timeline escapes user labels and renders details offline', async ({ page }) => {
  const payload = '<img src=x onerror=alert(1)> & "quotes"';
  const r = await observe(
    page,
    { name: payload, rules: [neverVisible('#secret', { label: payload })] },
    ({ mark }) => mark(payload),
  );
  await page.setViewportSize({ width: 375, height: 720 });
  await page.context().setOffline(true);
  await page.setContent(renderHtml(r));
  await expect(page.locator('h1')).toHaveText(payload);
  await expect(page.locator('img,script')).toHaveCount(0);
  await page.locator('summary').click();
  await expect(page.locator('.detail')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
test('live Shadow DOM switch moves the real application and exports its scope', async ({
  page,
}) => {
  await page.setContent(html);
  await expect(page.locator('#transition')).toHaveText('FAIL');
  await page.getByLabel('Open Shadow DOM').check();
  await page.locator('#delay').selectOption('120');
  expect(await page.evaluate(() => document.querySelector('#empty'))).toBeNull();
  await page.locator('#run').click();
  await expect(page.locator('#transition')).toHaveText('FAIL');
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  expect(parseReport(readFileSync(await (await pending).path(), 'utf8')).shadowDom).toBe('open');
  await page.getByRole('button', { name: 'Fixed search' }).click();
  await page.locator('#run').click();
  await expect(page.locator('#transition')).toHaveText('PASS');
  await page.getByLabel('Open Shadow DOM').uncheck();
  expect(await page.evaluate(() => document.querySelector('#empty') !== null)).toBe(true);
});
