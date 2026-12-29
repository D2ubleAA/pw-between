import { chromium, firefox, webkit, expect } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
import { platform, arch } from 'node:os';
import { createRequire } from 'node:module';
import { attribute, neverVisible, observe } from '../dist/index.js';

const require = createRequire(import.meta.url);
const shadow = process.argv.includes('--shadow');
const prefix = shadow ? 'shadow-' : '';
const repeats = Number(process.env.REPEATS ?? 20);
if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 500)
  throw new Error('REPEATS must be between 1 and 500');
const scenarios = ['same-task', 'microtask', 1, 4, 8, 16, 32, 64, 120, 250, 'fixed', 'valid-empty'];
const data = {
  version: require('../package.json').version,
  playwright: require('@playwright/test/package.json').version,
  system: platform() + ' ' + arch(),
  node: process.version,
  repeats,
  scope: shadow ? 'two nested open roots' : 'document',
  engines: [],
};
const rules = [
  neverVisible('#empty', { when: attribute('main', 'aria-busy', 'true'), label: 'Frame' }),
  neverVisible('#empty', {
    when: attribute('main', 'aria-busy', 'true'),
    minFrames: 0,
    label: 'Any sample',
  }),
];
await mkdir('artifacts', { recursive: true });
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<main aria-busy="false"><p id="empty" hidden>No results</p><p id="results">32 results</p></main>',
    );
    if (shadow)
      await page.evaluate(() => {
        const main = document.querySelector('main');
        const host = document.createElement('search-results');
        const inner = host
          .attachShadow({ mode: 'open' })
          .appendChild(document.createElement('result-list'));
        inner.attachShadow({ mode: 'open' }).append(...main.children);
        main.append(host);
      });
    const entry = { engine: engine.name(), version: browser.version(), trials: [] };
    for (let round = 0; round < repeats; round++) {
      // Cycle scenario order and offset relative to rAF. Never use detection
      // itself as a synchronization point in a measurement.
      for (let i = 0; i < scenarios.length; i++) {
        const scenario = scenarios[(round + i) % scenarios.length];
        const offset = (round * 7) % 17;
        let actual;
        const report = await observe(
          page,
          { name: 'Search', rules, ...(shadow ? { shadowDom: 'open' } : {}) },
          async () => {
            actual = await page.evaluate(
              async ({ scenario, offset }) => {
                const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                const main = document.querySelector('main');
                const root =
                  document.querySelector('search-results')?.shadowRoot.querySelector('result-list')
                    .shadowRoot ?? document;
                const empty = root.querySelector('#empty');
                const results = root.querySelector('#results');
                empty.hidden = true;
                results.hidden = true;
                main.setAttribute('aria-busy', 'true');
                await new Promise((resolve) => requestAnimationFrame(resolve));
                await delay(offset);
                const bug =
                  typeof scenario === 'number' ||
                  scenario === 'same-task' ||
                  scenario === 'microtask';
                const start = performance.now();
                if (bug) empty.hidden = false;
                if (scenario === 'microtask') await Promise.resolve();
                else if (scenario !== 'same-task') await delay(bug ? scenario : 32);
                main.setAttribute('aria-busy', 'false');
                empty.hidden = scenario !== 'valid-empty';
                results.hidden = !empty.hidden;
                const elapsed = performance.now() - start;
                await new Promise((resolve) => requestAnimationFrame(resolve));
                return Math.round(elapsed * 100) / 100;
              },
              { scenario, offset },
            );
            await expect(
              page.locator(scenario === 'valid-empty' ? '#empty' : '#results'),
            ).toBeVisible();
            await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
          },
        );
        const [frame, sample] = report.rules;
        if (report.status === 'incomplete') throw new Error('Incomplete benchmark run');
        entry.trials.push({
          round,
          scenario,
          offset,
          actual,
          frame: frame.violations > 0,
          sample: sample.violations > 0,
          frames: frame.episodes[0]?.frames ?? 0,
          gap: report.stats.longestFrameGapMs,
        });
      }
    }
    data.engines.push(entry);
    console.log(entry.engine, entry.version, entry.trials.length, 'completed');
  } finally {
    await browser.close();
  }
}
const median = (list) => {
  const sorted = list.toSorted((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) /
    2
  ).toFixed(1);
};
const table = [
  '| Browser | Scenario | Median elapsed (ms) | Frame hits | Any-sample hits | Misses at one frame |',
  '|---|---|---:|---:|---:|---:|',
];
for (const engine of data.engines) {
  for (const scenario of scenarios) {
    const rows = engine.trials.filter((row) => row.scenario === scenario);
    const frames = rows.filter((r) => r.frame).length;
    const samples = rows.filter((r) => r.sample).length;
    const control = ['fixed', 'valid-empty'].includes(scenario);
    table.push(
      `| ${engine.engine} ${engine.version} | ${scenario}${typeof scenario === 'number' ? ' ms' : ''} | ${median(rows.map((r) => r.actual))} | ${frames}/${repeats} | ${samples}/${repeats} | ${control ? '—' : repeats - frames} |`,
    );
    if (control && samples + frames > 0) process.exitCode = 1;
  }
}
console.log(table.join('\n'));
await writeFile('artifacts/' + prefix + 'measurements.json', JSON.stringify(data, null, 2) + '\n');
await writeFile('artifacts/' + prefix + 'table.md', table.join('\n') + '\n');
