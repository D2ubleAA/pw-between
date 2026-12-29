import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import {
  observe,
  between,
  neverVisible,
  always,
  never,
  disabled,
  attached,
  attribute,
  compareReports,
  renderComparisonHtml,
  correlateTrace,
  renderTraceHtml,
} from '../dist/index.js';

const dir = 'artifacts/components';
const publish = process.argv.includes('--docs');
const write = (file, contents) => writeFile(dir + '/' + file, contents);
const json = (data) => JSON.stringify(data, null, 2) + '\n';
const browser = await chromium.launch();
const busy = attribute('shop-panel', 'aria-busy', 'true');
const options = { shadowDom: 'open', trace: true };
const sets = { baseline: [], current: [] };
try {
  const page = await browser.newPage({ viewport: { width: 1250, height: 800 } });
  await page.setContent('<shop-panel></shop-panel>');
  await page.evaluate(() => {
    customElements.define(
      'shop-panel',
      class extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: 'open' });
          root.innerHTML = '<button>Search</button><result-list></result-list><output></output>';
          const list = root.querySelector('result-list').attachShadow({ mode: 'open' });
          root.querySelector('button').onclick = () => {
            this.setAttribute('aria-busy', 'true');
            root.querySelector('output').textContent = '';
            if (this.hasAttribute('data-bug')) list.innerHTML = '<p class="empty">No results</p>';
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                this.setAttribute('aria-busy', 'false');
                list.replaceChildren();
                root.querySelector('output').textContent = '32 results';
              }),
            );
          };
        }
      },
    );
  });
  const search = {
    ...options,
    name: 'Archive search',
    rules: [
      neverVisible('.empty', { label: 'No visible empty state', when: busy }),
      never(attached('.empty'), {
        label: 'No premature empty node',
        when: busy,
        severity: 'warning',
      }),
    ],
  };
  for (const [side, runs] of Object.entries(sets)) {
    const current = side === 'current';
    await mkdir(dir + '/' + side, { recursive: true });
    const path = dir + '/' + side + '.zip';
    await page.context().tracing.start({ snapshots: true, screenshots: false, sources: false });
    try {
      await page
        .locator('shop-panel')
        .evaluate((el, bug) => el.toggleAttribute('data-bug', bug), current);
      const report = await observe(page, search, async ({ mark }) => {
        await mark('Submit search');
        await page.getByRole('button', { name: 'Search' }).click();
        await expect(page.locator('output')).toHaveText('32 results');
        await mark('32 results confirmed');
      });
      expect(report.status).toBe(current ? 'failed' : 'passed');
      runs.push(report);
      await write(side + '/search.json', json(report));
      await page.evaluate(() => {
        document.querySelector('#pay-host')?.remove();
        const host = document.body.appendChild(document.createElement('payment-form'));
        host.id = 'pay-host';
        host.attachShadow({ mode: 'open' }).innerHTML = '<button id="pay" disabled>Pay</button>';
      });
      const checkout = await observe(
        page,
        {
          ...options,
          name: 'Payment',
          rules: [always(disabled('#pay'), { label: 'Pay stays disabled during submission' })],
        },
        async ({ mark }) => {
          if (!current) await page.locator('#pay').evaluate((el) => el.removeAttribute('disabled'));
          await mark('Submitting');
          await page.locator('#pay').evaluate((el) => el.setAttribute('disabled', ''));
        },
      );
      expect(checkout.status).toBe(current ? 'passed' : 'failed');
      runs.push(checkout);
      await write(side + '/payment.json', json(checkout));
    } finally {
      await page.context().tracing.stop({ path });
    }
    for (const r of runs) {
      const result = await correlateTrace(r, path);
      expect(result.status).toBe('matched');
      console.log(side, r.name, r.status, result.matches.length, 'trace matches');
      if (current && r.name === search.name) {
        await write('trace.html', renderTraceHtml(r, result));
        await write('trace.json', json(result));
      }
    }
  }
  const comparison = compareReports(sets.baseline, sets.current);
  expect(comparison.status).toBe('regressed');
  expect(comparison.counts).toMatchObject({ regression: 1, advisory: 1, improvement: 1 });
  await write('comparison.html', renderComparisonHtml(comparison));
  await write('comparison.json', json(comparison));
  await page.setContent(renderComparisonHtml(comparison));
  await page.screenshot({ path: dir + '/comparison.png', fullPage: true });
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await between(page, { name: 'Comparison', rules: [neverVisible('script')] }, () =>
    expect(page.locator('table')).toBeVisible(),
  );
  if (publish) {
    for (const file of [
      'comparison.html',
      'comparison.png',
      'comparison.json',
      'trace.html',
      'trace.json',
    ]) {
      await copyFile(dir + '/' + file, 'docs/' + file);
    }
    for (const side of ['baseline', 'current']) {
      await mkdir('docs/ci/' + side, { recursive: true });
      for (const name of ['search', 'payment'])
        await copyFile(
          dir + '/' + side + '/' + name + '.json',
          'docs/ci/' + side + '/' + name + '.json',
        );
    }
  }
  console.log(
    'One new error, one new warning and one resolved error. Open ' + dir + '/comparison.html',
  );
} finally {
  await browser.close();
}
