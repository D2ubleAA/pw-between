import {
  test,
  expect,
  never,
  always,
  visible,
  neverVisible,
  alwaysVisible,
  attached,
  count,
  text,
  disabled,
  focusedWithin,
  attribute,
  not,
  anyOf,
  allOf,
  sequence,
  BetweenError,
} from 'pw-between/test';
import type { Page } from '@playwright/test';

const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
const pending = attribute('main', 'aria-busy', 'true');
const guard = neverVisible('#empty', { label: 'Empty while busy', when: pending });

test('a final assertion passes despite the flash', async ({ page, between }, info) => {
  await page.setContent('<main aria-busy="true"><div id="empty" hidden>No results</div></main>');
  const run = between({ name: 'Filter', rules: [guard] }, async ({ mark }) => {
    await mark('Search');
    await page.locator('#empty').evaluate((el) => el.removeAttribute('hidden'));
    await frames(page);
    await page.locator('main').evaluate((el) => {
      el.innerHTML = '<p>32 results</p>';
      el.setAttribute('aria-busy', 'false');
    });
    await expect(page.getByText('32 results')).toBeVisible();
  });
  await expect(run).rejects.toBeInstanceOf(BetweenError);
  const json = info.attachments.find((a) => a.contentType === 'application/json');
  const r = JSON.parse(json!.body!.toString());
  expect(r.status).toBe('failed');
  expect(r.rules[0].episodes[0].frames).toBeGreaterThan(0);
  expect(r.marks[0].label).toBe('Search');
  expect(info.attachments.map((x) => x.contentType)).toEqual(['application/json', 'text/html']);
});

test('legitimate empty response is allowed after loading', async ({ page, between }, info) => {
  await page.setContent('<main aria-busy="true"><div id=empty hidden>Empty</div></main>');
  const r = await between({ name: 'Empty', rules: [guard] }, async () => {
    await page.locator('main').evaluate((el) => {
      el.setAttribute('aria-busy', 'false');
      el.querySelector('div')!.hidden = false;
    });
    await frames(page);
  });
  expect(r.status).toBe('passed');
  expect(r.rules[0]!.observations).toBe(0);
  expect(info.attachments).toHaveLength(0);
});

for (const [label, style, layout] of [
  ['opacity', 'opacity:0', true],
  ['offscreen', 'position:absolute;left:-2000px', true],
  ['zero size', 'width:0;height:0;overflow:hidden', false],
  ['hidden', 'visibility:hidden', false],
  ['display', 'display:none', false],
  ['collapsed', 'visibility:collapse', false],
] as const) {
  test('visibility mode · ' + label, async ({ page, observe }) => {
    await page.setContent('<div id=target style="' + style + '">Test</div>');
    for (const visibility of ['viewport', 'layout'] as const) {
      const result = await observe(
        { name: 'CSS', rules: [neverVisible('#target')], visibility, attach: 'never' },
        () => frames(page),
      );
      expect(result.status).toBe(visibility === 'layout' && layout ? 'failed' : 'passed');
    }
  });
}

test('opacity inherited from a parent', async ({ page, between }) => {
  await page.setContent('<div style="opacity:0"><b>secret</b></div>');
  await between({ name: 'Ancestor', rules: [neverVisible('b')] }, () => frames(page));
});
test('re-evaluates selectors after replacement and across multiple matches', async ({
  page,
  observe,
}) => {
  await page.setContent('<b hidden>First</b><b hidden>Second</b>');
  const r = await observe(
    { name: 'Replacement', rules: [neverVisible('b'), always(count('b', 2))] },
    async () => {
      await page.evaluate(() => (document.body.lastElementChild!.outerHTML = '<b>Now visible</b>'));
      await frames(page);
    },
  );
  expect(r.rules.map((r) => r.violations)).toEqual([1, 0]);
});
test('detached nodes fail an always rule', async ({ page, observe }) => {
  await page.setContent('<output>10</output>');
  const r = await observe(
    { name: 'Output', rules: [alwaysVisible('output'), always(attached('output'))] },
    async () => {
      await page.locator('output').evaluate((el) => el.remove());
      await frames(page);
    },
  );
  expect(r.rules.map((rule) => rule.violations)).toEqual([1, 1]);
});
test('CSS animation without DOM changes is observed', async ({ page, observe }) => {
  await page.setContent('<b style="opacity:0">Fade</b>');
  const r = await observe({ name: 'Fade', rules: [neverVisible('b')] }, async () => {
    await page.evaluate(() => {
      const a = document
        .querySelector('b')!
        .animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100, fill: 'both' });
      a.finish();
    });
    await frames(page);
  });
  expect(r.rules[0]!.violations).toBe(1);
  expect(r.stats.mutations).toBe(0);
});
test('does not claim to detect a synchronous add and remove', async ({ page, observe }) => {
  const r = await observe(
    { name: 'Same task', rules: [never(attached('b')), neverVisible('b')] },
    async () => {
      await page.evaluate(() => {
        const el = document.createElement('b');
        el.textContent = 'Instant';
        document.body.append(el);
        el.remove();
      });
      await frames(page);
    },
  );
  expect(r.stats.mutations).toBeGreaterThanOrEqual(2);
  expect(r.rules.map((v) => v.observations)).toEqual([0, 0]);
});
test('a microtask flash is a DOM-only observation', async ({ page, observe }) => {
  await page.setContent('<b hidden>Empty</b>');
  const r = await observe(
    { name: 'Microtask', rules: [neverVisible('b'), neverVisible('b', { minFrames: 0 })] },
    async () => {
      await page.evaluate(async () => {
        const el = document.querySelector('b')!;
        el.hidden = false;
        await Promise.resolve();
        el.hidden = true;
      });
      await frames(page);
    },
  );
  expect(r.rules.map((v) => v.violations)).toEqual([0, 1]);
  expect(r.rules[0]!.episodes[0]).toMatchObject({
    frames: 0,
    qualified: false,
    startSource: 'mutation',
  });
});
test('duration and frame thresholds must both hold', async ({ page, observe }) => {
  await page.setContent('<b>Empty</b>');
  const r = await observe(
    {
      name: 'Threshold',
      rules: [
        neverVisible('b', { minFrames: 2, minMs: 1 }),
        neverVisible('b', { minFrames: 10000 }),
        neverVisible('b', { minMs: 60000 }),
      ],
    },
    async () => {
      await frames(page);
      await frames(page);
    },
  );
  expect(r.rules.map((rule) => rule.violations)).toEqual([1, 0, 0]);
  expect(r.rules[0]!.episodes[0]!.startSource).toBe('start');
  expect(r.rules[0]!.episodes[0]!.endSource).toBe('end');
});
test('counts distinct episodes and caps retained details', async ({ page, observe }) => {
  await page.setContent('<main/>');
  const r = await observe(
    { name: 'Bursts', rules: [never(attached('b'))], maxEpisodes: 2 },
    async () => {
      await page.evaluate(async () => {
        for (let i = 0; i < 8; i++) {
          const b = document.createElement('b');
          document.body.appendChild(b);
          await Promise.resolve();
          b.remove();
          await Promise.resolve();
        }
      });
    },
  );
  expect(r.rules[0]).toMatchObject({ observations: 8, violations: 8, omitted: 6 });
  expect(r.rules[0]!.episodes).toHaveLength(2);
});
test('late evidence displaces an ignored episode under the limit', async ({ page, observe }) => {
  await page.setContent('<b hidden>Flagged</b>');
  const r = await observe(
    { name: 'Later', rules: [neverVisible('b')], maxEpisodes: 1 },
    async () => {
      await page.evaluate(async () => {
        const b = document.querySelector('b')!;
        b.hidden = false;
        await Promise.resolve();
        b.hidden = true;
        await Promise.resolve();
        b.hidden = false;
      });
      await frames(page);
    },
  );
  expect(r.rules[0]!.episodes[0]!.qualified).toBe(true);
  expect(r.rules[0]!.omitted).toBe(1);
});
test('disabled includes aria-disabled, a disabled fieldset and every matching element', async ({
  page,
  observe,
}) => {
  await page.setContent(
    '<fieldset disabled><button>Pay</button></fieldset><div aria-disabled=true><button>Again</button></div>',
  );
  const r = await observe(
    { name: 'Pay', rules: [always(disabled('button')), never(disabled('input'))] },
    async () => {
      await page.locator('div').evaluate((el) => el.removeAttribute('aria-disabled'));
    },
  );
  expect(r.rules.map((rule) => rule.violations)).toEqual([1, 0]);
});
test('focus briefly leaves a modal without DOM writes', async ({ page, observe }) => {
  await page.setContent('<section><input id=a><input id=b></section><button>Outside</button>');
  await page.focus('#a');
  const r = await observe(
    { name: 'Focus', rules: [always(focusedWithin('section'))] },
    async () => {
      await page.evaluate(() => {
        document.querySelector('button')!.focus();
        document.querySelector<HTMLInputElement>('#b')!.focus();
      });
    },
  );
  expect(r.rules[0]!.episodes[0]!.startSource).toBe('event');
  expect(r.stats.events).toBeGreaterThanOrEqual(2);
});
test('text, regex, attributes, and nested predicates', async ({ page, between }) => {
  await page.setContent('<div aria-label="Items">Renée 42</div><div hidden>Second</div>');
  await between(
    {
      name: 'Predicates',
      rules: [
        always(text('div', /renée\s+\d+/giu)),
        always(text('div', 'Second')),
        always(allOf(attribute('div', 'aria-label'), not(attribute('div', 'hidden', 'false')))),
        always(anyOf(count('div', 3), count('div', 1, null))),
        never(allOf(visible('div'), visible('div[hidden]'))),
      ],
    },
    () => frames(page),
  );
});
test('warning rules record evidence but leave the test green', async ({ page, between }) => {
  await page.setContent('<b>Alert</b>');
  const result = await between(
    { name: 'Rollout', rules: [neverVisible('b', { severity: 'warning' })] },
    () => frames(page),
  );
  expect(result.rules[0]!.violations).toBe(1);
  expect(result.status).toBe('passed');
});
test('strict sequence detects early steps and incomplete sequences', async ({ page, observe }) => {
  await page.setContent('<main class=done>Done</main>');
  const r = await observe(
    {
      name: 'Order',
      rules: [
        sequence([attached('.busy'), attached('.done')], { strict: true }),
        sequence([attached('.busy'), attached('.done')]),
        sequence([attached('.busy'), attached('.missing')]),
      ],
    },
    async () => {
      await page.evaluate(async () => {
        const el = document.querySelector('main')!;
        el.className = 'busy';
        await Promise.resolve();
        el.className = 'done';
      });
    },
  );
  expect(r.rules.map((rule) => rule.violations)).toEqual([1, 0, 1]);
  expect(r.rules[0]!.episodes[0]!.reason).toBe('out-of-order');
  expect(r.rules[2]!.episodes[0]!.reason).toBe('missing-step');
});
