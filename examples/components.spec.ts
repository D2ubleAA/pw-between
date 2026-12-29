import { test, expect, attribute, neverVisible } from 'pw-between/test';
import { writeFile } from 'node:fs/promises';

test('component search', async ({ page, observe }, info) => {
  await page.setContent('<search-panel></search-panel>');
  await page.evaluate(() => {
    customElements.define(
      'search-panel',
      class extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: 'open' });
          root.innerHTML = '<button>Search</button><p hidden>No results</p><output></output>';
          root.querySelector('button')!.onclick = () => {
            this.setAttribute('aria-busy', 'true');
            const empty = root.querySelector('p')!;
            // Deliberately show an empty state while the request is pending.
            empty.hidden = false;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                this.setAttribute('aria-busy', 'false');
                empty.hidden = true;
                root.querySelector('output')!.textContent = '32 results';
              }),
            );
          };
        }
      },
    );
  });

  const report = await observe(
    {
      name: 'Search in a component',
      shadowDom: 'open',
      trace: true,
      attach: 'always',
      rules: [
        neverVisible('p', {
          label: 'No empty state before the reply',
          when: attribute('search-panel', 'aria-busy', 'true'),
        }),
      ],
    },
    async () => {
      await page.getByRole('button', { name: 'Search' }).click();
      await expect(page.locator('output')).toHaveText('32 results');
    },
  );

  await writeFile(info.outputPath('run.json'), JSON.stringify(report, null, 2));
  // This is a detector self-test. Real suites can use between() to fail the test.
  expect(report.status).toBe('failed');
});
