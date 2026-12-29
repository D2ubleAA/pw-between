import {
  test,
  expect,
  observe,
  watch,
  always,
  never,
  attached,
  count,
  visible,
  neverVisible,
  attribute,
  disabled,
  text,
  focusedWithin,
  sequence,
  allOf,
  not,
  parseReport,
} from 'pw-between/test';
import type { Page } from '@playwright/test';

const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
const base = { name: 'Component', shadowDom: 'open' as const };
async function nested(page: Page) {
  await page.setContent('<x-panel><span slot="status" id="light">Slotted</span></x-panel>');
  await page.evaluate(() => {
    const root = document.querySelector('x-panel')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<slot name="status"></slot><x-editor aria-disabled="true"></x-editor>';
    const nested = root.querySelector('x-editor')!.attachShadow({ mode: 'open' });
    nested.innerHTML = '<section><button id="submit" data-ready="yes">Save</button></section>';
  });
}

test('open roots are opt-in and reports keep the legacy shape by default', async ({ page }) => {
  await nested(page);
  for (const options of [{}, { shadowDom: 'off' as const }]) {
    const r = await observe(
      page,
      { ...options, name: 'Light', rules: [never(attached('#submit'))] },
      () => frames(page),
    );
    expect(r.status).toBe('passed');
    expect(Object.keys(r).sort()).toEqual([
      'durationMs',
      'marks',
      'name',
      'notes',
      'rules',
      'schemaVersion',
      'stats',
      'status',
    ]);
  }
});
test('nested roots support composition, attributes, counts and text without duplicating slots', async ({
  page,
}) => {
  await nested(page);
  const checks = [
    count('#light', 1),
    count('button', 1),
    attached('slot'),
    visible('#submit'),
    text('button', /save/i),
    attribute('button', 'data-ready', 'yes'),
    disabled('button'),
    not(attached('x-panel button')),
  ];
  const r = await observe(
    page,
    { ...base, rules: [always(allOf(...checks)), neverVisible('#submit')] },
    () => frames(page),
  );
  expect(r.rules.map((r) => r.violations)).toEqual([0, 1]);
  expect(r.shadowDom).toBe('open');
  expect(parseReport(JSON.stringify(r))).toEqual(r);
});
test('focus follows nested active elements and hosts', async ({ page }) => {
  await nested(page);
  await page.locator('#submit').focus();
  const r = await observe(
    page,
    {
      ...base,
      rules: ['x-panel', 'x-editor', 'section', '#submit'].map((s) => always(focusedWithin(s))),
    },
    () => frames(page),
  );
  expect(r.status).toBe('passed');
});
test('focus leaving a custom element triggers a rule', async ({ page }) => {
  await nested(page);
  await page.locator('#submit').focus();
  const r = await observe(page, { ...base, rules: [always(focusedWithin('section'))] }, () =>
    page.evaluate(() => {
      document.body.appendChild(document.createElement('input')).focus();
    }),
  );
  expect(r.status).toBe('failed');
});
test('the nearest aria-disabled declaration wins across a host', async ({ page }) => {
  await nested(page);
  await page.locator('section').evaluate((el) => el.setAttribute('aria-disabled', 'false'));
  const r = await observe(page, { ...base, rules: [never(disabled('button'))] }, () => {});
  expect(r.status).toBe('passed');
});
test('viewport visibility accounts for host and slot opacity', async ({ page }) => {
  await nested(page);
  for (const selector of ['slot', 'x-editor'])
    await page.locator(selector).evaluate((el) => ((el as HTMLElement).style.opacity = '0'));
  for (const visibility of ['viewport', 'layout'] as const) {
    const r = await observe(
      page,
      { ...base, visibility, rules: [neverVisible('#submit'), neverVisible('#light')] },
      () => frames(page),
    );
    expect(r.rules.map((x) => x.violations)).toEqual(visibility === 'viewport' ? [0, 0] : [1, 1]);
  }
});
test('sequences and busy guards work across light and shadow boundaries', async ({ page }) => {
  await nested(page);
  const busy = attribute('x-panel', 'aria-busy', 'true');
  const r = await observe(
    page,
    {
      ...base,
      rules: [
        never(attached('.empty'), { when: busy }),
        sequence([busy, attached('.empty')], { strict: true }),
      ],
    },
    async ({ mark }) => {
      await page.locator('x-panel').evaluate((n) => n.setAttribute('aria-busy', 'true'));
      await mark('Started');
      await page.locator('section').evaluate((el) => (el.innerHTML = '<div class="empty"></div>'));
    },
  );
  expect(r.rules.map((x) => x.violations)).toEqual([1, 0]);
});
test('shadow mutations that clear in a microtask are distinguishable from frames', async ({
  page,
}) => {
  await nested(page);
  const r = await observe(
    page,
    { ...base, rules: [never(attached('.blink')), neverVisible('.blink')] },
    async () => {
      await page.locator('section').evaluate(async (el) => {
        const blink = el.appendChild(document.createElement('p'));
        blink.className = 'blink';
        blink.textContent = 'Pending';
        await Promise.resolve();
        blink.remove();
      });
    },
  );
  expect(r.rules.map((x) => x.violations)).toEqual([1, 0]);
  expect(r.rules[0]!.episodes[0]!.startSource).toBe('mutation');
});
test('a late root on an existing host is discovered without patching attachShadow', async ({
  page,
}) => {
  await page.setContent('<x-late></x-late>');
  const fn = await page.evaluateHandle(() => Element.prototype.attachShadow);
  const r = await observe(page, { ...base, rules: [neverVisible('#late')] }, async () => {
    await page.evaluate(() => {
      document.querySelector('x-late')!.attachShadow({ mode: 'open' }).innerHTML =
        '<p id="late">Late</p>';
    });
    await frames(page);
  });
  expect(r.status).toBe('failed');
  expect(await fn.evaluate((f) => Element.prototype.attachShadow === f)).toBe(true);
  await fn.dispose();
});
test('real custom elements, replacement and reattachment maintain the correct count', async ({
  page,
}) => {
  await page.evaluate(() => {
    customElements.define(
      'search-panel',
      class extends HTMLElement {
        constructor() {
          super();
          this.attachShadow({ mode: 'open' }).innerHTML = '<p class="item">A</p>';
        }
      },
    );
  });
  const session = await watch(page, {
    ...base,
    rules: [never(attached('.item')), never(count('.item', 2, null))],
  });
  await page.evaluate(() => document.body.appendChild(document.createElement('search-panel')));
  await session.mark('Attached');
  await page.evaluate(() => (document.body.innerHTML = '<search-panel></search-panel>'));
  await session.mark('Replaced');
  const host = await page.locator('search-panel').elementHandle();
  await host!.evaluate((e) => e.remove());
  await session.mark('Detached');
  await host!.evaluate((e) => document.body.appendChild(e));
  const { report } = await session.stop();
  expect(report.rules.map((x) => x.violations)).toEqual([2, 0]);
  await host!.dispose();
});
test('closed roots and other frame documents remain outside the scope', async ({ page }) => {
  await page.setContent('<x-private></x-private><iframe></iframe>');
  await page.evaluate(() => {
    document.querySelector('x-private')!.attachShadow({ mode: 'closed' }).innerHTML =
      '<p id="private"></p>';
    document
      .querySelector('iframe')!
      .contentDocument!.body.attachShadow({ mode: 'open' }).innerHTML = '<p id="private"></p>';
  });
  const options = { ...base, rules: [never(attached('#private'))] };
  expect((await observe(page, options, () => frames(page))).status).toBe('passed');
  expect((await observe(page.frames()[1]!, options, () => {})).status).toBe('failed');
});
test('non-composed events sample the root, composed events count only once', async ({ page }) => {
  await nested(page);
  const r = await observe(page, { ...base, rules: [never(attached('.bad'))] }, () =>
    page.locator('section').evaluate((el) => {
      el.setAttribute('class', 'bad');
      el.dispatchEvent(new Event('input', { bubbles: true, composed: false }));
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.removeAttribute('class');
    }),
  );
  expect(r.stats.events).toBe(2);
  expect(r.rules[0]!.episodes[0]!.startSource).toBe('event');
});
test('shadow observers are removed on detach and exception', async ({ page }) => {
  await nested(page);
  await page.evaluate(() => {
    const Original = window.MutationObserver;
    Object.assign(window, { watchers: 0 });
    window.MutationObserver = class extends Original {
      override observe(...args: Parameters<MutationObserver['observe']>) {
        (window as any).watchers++;
        super.observe(...args);
      }
      override disconnect() {
        (window as any).watchers--;
        super.disconnect();
      }
    };
  });
  const active = () => page.evaluate(() => (window as any).watchers);
  await expect(
    observe(page, { ...base, rules: [never(attached('.none'))] }, async ({ mark }) => {
      expect(await active()).toBe(3);
      await page.evaluate(() => document.querySelector('x-panel')!.remove());
      await mark('Unmounted');
      expect(await active()).toBe(1);
      throw new Error('Cancel');
    }),
  ).rejects.toThrow('Cancel');
  expect(await active()).toBe(0);
});
test('form controls named shadowRoot are not mistaken for components', async ({ page }) => {
  await page.setContent('<form><input name="shadowRoot"></form>');
  const r = await observe(page, { ...base, rules: [always(attached('input'))] }, () =>
    frames(page),
  );
  expect(r.status).toBe('passed');
});
