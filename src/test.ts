import { test as base } from '@playwright/test';
import { between, observe } from './index.js';
import type { Action, Options, Report } from './index.js';

export { expect } from '@playwright/test';
export * from './index.js';

type Bound = (options: Omit<Options, 'testInfo'>, action: Action) => Promise<Report>;
export const test = base.extend<{ between: Bound; observe: Bound }>({
  between: async ({ page }, use, testInfo) => {
    await use((options, action) => between(page, { ...options, testInfo }, action));
  },
  observe: async ({ page }, use, testInfo) => {
    await use((options, action) => observe(page, { ...options, testInfo }, action));
  },
});
