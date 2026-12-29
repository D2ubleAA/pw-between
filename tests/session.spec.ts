import {
  test,
  expect,
  watch,
  observe,
  between,
  neverVisible,
  always,
  attached,
  never,
  text,
  parseReport,
  formatReport,
  BetweenError,
} from 'pw-between/test';
import type { Report } from 'pw-between/test';
import type { Page } from '@playwright/test';
const config = { name: 'Transition', rules: [neverVisible('#flag')] };
const tick = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

test('stopping is repeatable and labels cannot be added retroactively', async ({ page }) => {
  const w = await watch(page, config);
  await w.mark('Started');
  const [a, b] = await Promise.all([w.stop(), w.stop()]);
  expect(a).toBe(b);
  expect(a.report.marks.map((m) => m.label)).toEqual(['Started']);
  await expect(w.mark('late')).rejects.toThrow('stopped');
  expect(await w.stop()).toBe(a);
});
test('parallel watches remain isolated', async ({ page }) => {
  const before = await watch(page, config);
  const after = await watch(page, config);
  await before.stop();
  await page.evaluate(() => (document.body.innerHTML = '<b id=flag>Hi</b>'));
  await tick(page);
  expect((await after.stop()).report.status).toBe('failed');
  expect((await before.stop()).report.status).toBe('passed');
});
test('a same-document hash navigation keeps observing', async ({ page }) => {
  await page.setContent('<b id=flag>Flag</b>');
  const r = await observe(page, config, async () => {
    await page.evaluate(() => (location.hash = 'anchor'));
    await tick(page);
  });
  expect(r.status).toBe('failed');
});
test('navigation to another document cannot report success', async ({ page }) => {
  await page.route('https://next.test/**', (r) =>
    r.fulfill({ body: '<p>New route</p>', contentType: 'text/html' }),
  );
  const result = await observe(page, { ...config, capture: 'on-violation' }, async () =>
    page.goto('https://next.test/page'),
  );
  expect(result.status).toBe('incomplete');
  expect(formatReport(result)).toContain('interrupted');
});
test('closing a page ends a pending screenshot listener', async ({ page }) => {
  const r = await observe(page, { ...config, capture: 'on-violation' }, () => page.close());
  expect(r.status).toBe('incomplete');
});
test('detaching a monitored frame throws a diagnostic error', async ({ page }) => {
  await page.setContent('<iframe></iframe>');
  const child = page.frames()[1]!;
  await expect(
    between(child, config, () => page.locator('iframe').evaluate((el) => el.remove())),
  ).rejects.toBeInstanceOf(BetweenError);
});
test('uses the child frame only when explicitly targeted', async ({ page }) => {
  await page.setContent('<iframe></iframe>');
  const frame = page.frames()[1]!;
  await frame.setContent('<p id=flag>Nested</p>');
  const top = await watch(page, config);
  const sub = await watch(frame, config);
  await frame.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  expect((await top.stop()).report.status).toBe('passed');
  expect((await sub.stop()).report.status).toBe('failed');
});
test('an exception in diagnostics never obscures the original action', async ({ page }) => {
  const original = new Error('upstream failure');
  let seen: Report | undefined;
  const result = observe(
    page,
    {
      ...config,
      onReport: ({ report }) => {
        seen = report;
        throw new Error('writer unavailable');
      },
    },
    () => {
      throw original;
    },
  );
  await expect(result).rejects.toBe(original);
  expect(seen!.status).toBe('incomplete');
  expect(JSON.stringify(seen)).not.toContain('upstream failure');
});
test('report writer errors surface after successful actions', async ({ page }) => {
  await expect(
    observe(
      page,
      {
        ...config,
        onReport: () => {
          throw new Error('disk full');
        },
      },
      () => {},
    ),
  ).rejects.toThrow('disk full');
});
test('invalid selectors fail before even a guarded action', async ({ page }) => {
  let ran = false;
  await expect(
    observe(
      page,
      { ...config, rules: [neverVisible('div[', { when: attached('#missing') })] },
      () => {
        ran = true;
      },
    ),
  ).rejects.toThrow();
  expect(ran).toBe(false);
});
test('coverage budgets reject unsampled windows', async ({ page }) => {
  const r = await observe(page, { ...config, maxFrameGapMs: 0.01 }, () => tick(page));
  expect(r.status).toBe('incomplete');
  expect(r.notes.join()).toContain('coverage budget');
});
test('warning-only run can attach report artifacts', async ({ observe, page }, info) => {
  await page.setContent('<p>Example</p>');
  const r = await observe(
    { ...config, rules: [never(attached('p'), { severity: 'warning' })], attach: 'always' },
    () => tick(page),
  );
  expect(r.status).toBe('passed');
  expect(info.attachments.map((a) => a.contentType)).toEqual(['application/json', 'text/html']);
});
test('failure policy can be disabled', async ({ observe, page }, info) => {
  await page.setContent('<p id=flag>Flag</p>');
  const r = await observe({ ...config, attach: 'never' }, () => tick(page));
  expect(r.status).toBe('failed');
  expect(info.attachments).toHaveLength(0);
});
test('first violation can produce one screenshot with timing metadata', async ({
  page,
  observe,
}, info) => {
  await page.setContent('<b id=flag>Flag</b>');
  const r = await observe(
    { ...config, capture: 'on-violation', rules: [...config.rules, never(attached('b'))] },
    () => tick(page),
  );
  expect(r.capture?.outcome).toBe('saved');
  expect(r.capture!.completedAtMs!).toBeGreaterThanOrEqual(r.capture!.requestedAtMs);
  const pngs = info.attachments.filter((a) => a.contentType === 'image/png');
  expect(pngs).toHaveLength(1);
  expect(pngs[0]!.body!.subarray(1, 4).toString()).toBe('PNG');
});
test('no screenshot is requested for a clean run', async ({ page }) => {
  const w = await watch(page, { ...config, capture: 'on-violation' });
  await tick(page);
  const result = await w.stop();
  expect(result.screenshot).toBeUndefined();
  expect(result.report.capture).toBeUndefined();
});
test('redacts selectors, sensitive text and URL by construction', async ({
  page,
  observe,
}, info) => {
  await page.setContent('<b id=account-123>Private customer</b>');
  await page.evaluate(() => (location.hash = 'private-path'));
  await observe({ ...config, rules: [never(text('#account-123', 'Private customer'))] }, () =>
    tick(page),
  );
  for (const a of info.attachments) {
    expect(a.body!.toString()).not.toMatch(/account-123|Private customer|private-path/);
  }
});
test('disconnects observers and listeners even on an action exception', async ({ page }) => {
  await page.evaluate(() => {
    const Native = window.MutationObserver;
    Object.assign(window, { openProbes: 0 });
    window.MutationObserver = class extends Native {
      override observe(...args: Parameters<MutationObserver['observe']>) {
        (window as any).openProbes++;
        super.observe(...args);
      }
      override disconnect() {
        (window as any).openProbes--;
        super.disconnect();
      }
    };
  });
  for (let i = 0; i < 5; i++) {
    await expect(
      observe(page, config, () => {
        throw new Error('error');
      }),
    ).rejects.toThrow('error');
  }
  expect(await page.evaluate(() => (window as any).openProbes)).toBe(0);
});
test('zero-frame observations explicitly report limited coverage', async ({ page }) => {
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 1;
  });
  const r = await observe(page, config, () => {});
  expect(r.stats.frames).toBe(0);
  expect(r.notes[0]).toContain('No animation frame');
});
test('error report is inspectable and keeps the first threshold crossing', async ({ page }) => {
  const err = await between(
    page,
    { name: 'Guard', rules: [always(attached('main'), { label: 'Keep main' })] },
    () => {},
  ).catch((e) => e);
  expect(err).toBeInstanceOf(BetweenError);
  expect(err.message).toContain('Keep main');
  expect(parseReport(JSON.stringify(err.report))).toEqual(err.report);
});

test('masks sensitive regions in the PNG without putting locators in the report', async ({
  page,
}) => {
  await page.setContent(
    '<section id="private-account" style="position:fixed;inset:0 auto auto 0;width:120px;height:110px;background:red">Customer</section><div id=flag>Bad state</div>',
  );
  const session = await watch(page, {
    ...config,
    capture: 'on-violation',
    mask: [page.locator('#private-account')],
  });
  await tick(page);
  const { report, screenshot } = await session.stop();
  expect(report.capture?.outcome).toBe('saved');
  expect(JSON.stringify(report)).not.toContain('private-account');
  const pixel = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(30, 30, 1, 1).data);
  }, screenshot!.toString('base64'));
  expect(pixel).toEqual([255, 0, 255, 255]);
});
test('a missing mask target suppresses the PNG', async ({ page }) => {
  await page.setContent('<div id=flag>Flag</div>');
  const session = await watch(page, {
    ...config,
    capture: 'on-violation',
    mask: [page.locator('#missing')],
  });
  await tick(page);
  const result = await session.stop();
  expect(result.report.capture?.outcome).toBe('unavailable');
  expect(result.screenshot).toBeUndefined();
});
