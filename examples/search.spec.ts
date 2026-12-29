import { test, expect, attribute, neverVisible } from 'pw-between/test';

test('results arrive without a false empty state', async ({ page, between }) => {
  await page.setContent(`
    <main aria-busy="false">
      <button>Search</button>
      <p id="empty" hidden>No results</p>
      <p id="result"></p>
    </main>
    <script>
      document.querySelector("button").onclick = async () => {
        const main = document.querySelector("main")
        main.setAttribute("aria-busy","true")
        // Simulate a delayed response. The assertion below waits for the UI.
        await new Promise(resolve => setTimeout(resolve, 120))
        document.querySelector("#result").textContent = "32 results"
        main.setAttribute("aria-busy","false")
      }
    </script>`);

  await between(
    {
      name: 'Search',
      attach: 'always',
      rules: [
        neverVisible('#empty', {
          label: 'No false empty state',
          when: attribute('main', 'aria-busy', 'true'),
        }),
      ],
    },
    async ({ mark }) => {
      await page.getByRole('button', { name: 'Search' }).click();
      await mark('Submitted');
      await expect(page.locator('#result')).toHaveText('32 results');
    },
  );
});
