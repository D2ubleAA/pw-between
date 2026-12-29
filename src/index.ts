import { randomUUID } from 'node:crypto';
import type { Frame, Page } from '@playwright/test';
import type { Action, Observation, Options, Report, Target, Watch } from './types.js';
import { install } from './probe.js';
import { label, normalize } from './rules.js';
import { formatReport, renderHtml } from './report.js';

export {
  visible,
  attached,
  disabled,
  focusedWithin,
  count,
  text,
  attribute,
  not,
  allOf,
  anyOf,
  never,
  always,
  neverVisible,
  alwaysVisible,
  sequence,
} from './rules.js';
export type {
  Action,
  Condition,
  Controls,
  Episode,
  Observation,
  Options,
  Report,
  Rule,
  RuleOptions,
  RuleResult,
  Severity,
  Stats,
  Status,
  Target,
  Trigger,
  Watch,
} from './types.js';
export { formatReport, renderHtml, parseReport } from './report.js';

export { correlateTrace, formatTrace, renderTraceHtml } from './trace.js';
export type { TraceCorrelation, TraceAction, TraceMatch } from './trace.js';

export { compareReports, formatComparison, renderComparisonHtml } from './compare.js';
export type { CompareOptions, Comparison, ComparisonRow, Change } from './compare.js';

export class BetweenError extends Error {
  readonly report: Report;
  constructor(report: Report) {
    super(formatReport(report));
    this.name = 'BetweenError';
    this.report = report;
  }
}

async function publish(options: Options, observation: Observation, actionFailed: boolean) {
  const { testInfo, attach = 'failure' } = options;
  const { report, screenshot } = observation;
  if (
    testInfo &&
    (attach === 'always' || (attach === 'failure' && (actionFailed || report.status !== 'passed')))
  ) {
    const prefix = 'pw-between-' + report.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60);
    await testInfo.attach(prefix + '.json', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify(report, null, 2)),
    });
    await testInfo.attach(prefix + '.html', {
      contentType: 'text/html',
      body: Buffer.from(renderHtml(report)),
    });
    if (screenshot)
      await testInfo.attach(prefix + '.png', { contentType: 'image/png', body: screenshot });
  }
  await options.onReport?.(observation);
}

function incomplete(name: string): Report {
  return {
    schemaVersion: 1,
    name,
    status: 'incomplete',
    durationMs: 0,
    rules: [],
    marks: [],
    stats: {
      samples: 0,
      frames: 0,
      mutations: 0,
      mutationBatches: 0,
      events: 0,
      longestFrameGapMs: 0,
      hidden: false,
    },
    notes: [
      'Observation was interrupted. The target document navigated, detached, closed, or became unavailable.',
    ],
  };
}

async function start(target: Target, options: Options) {
  const config = normalize(options);
  if (options.trace) config.traceId = randomUUID();
  const frame: Frame = 'mainFrame' in target ? target.mainFrame() : target;
  const page: Page = frame.page();
  if (
    options.mask !== undefined &&
    (!Array.isArray(options.mask) || !options.mask.every((locator) => locator?.page?.() === page))
  ) {
    throw new TypeError('pw-between: mask must contain locators for the observed page');
  }
  const mask = [...(options.mask ?? [])];
  const handle = await frame.evaluateHandle(install, config);

  // One outstanding notification per watch. A sample is never delayed by a Node round trip.
  const photo =
    options.capture === 'on-violation'
      ? handle
          .evaluate((probe) => probe.wait())
          .then(async (requestedAtMs) => {
            if (requestedAtMs === null) return;
            try {
              // Never retry with an unmasked screenshot if a requested target is missing.
              for (const locator of mask) {
                if (!(await locator.count())) throw new Error('Missing mask target');
              }
              const screenshot = await page.screenshot({ type: 'png', timeout: 3000, mask });
              const completedAtMs = await handle.evaluate((probe) => probe.now()).catch(() => null);
              return {
                screenshot,
                capture: { requestedAtMs, completedAtMs, outcome: 'saved' as const },
              };
            } catch {
              return {
                capture: { requestedAtMs, completedAtMs: null, outcome: 'unavailable' as const },
              };
            }
          })
          .catch(() => undefined)
      : undefined;

  let stopping: Promise<Observation> | undefined;
  async function finish(actionFailed: boolean): Promise<Observation> {
    const observation: Observation = { report: incomplete(config.name) };
    try {
      observation.report = await handle
        .evaluate((probe) => probe.end())
        .catch(() => incomplete(config.name));
      const shot = await photo;
      if (shot) {
        observation.report.capture = shot.capture;
        if (shot.screenshot) observation.screenshot = shot.screenshot;
        else observation.report.notes.push('The optional screenshot could not be captured.');
      }
      if (actionFailed) {
        observation.report.status = 'incomplete';
        observation.report.notes.push(
          'The action threw before verification completed. Its original error was preserved.',
        );
      }
    } finally {
      await handle.dispose().catch(() => {});
    }
    await publish(options, observation, actionFailed);
    return observation;
  }
  return {
    async mark(name: string) {
      if (stopping) throw new Error('pw-between: cannot mark a stopped watch');
      label(name);
      await handle.evaluate((probe, label) => probe.mark(label), name);
    },
    stop(actionFailed = false) {
      stopping ??= finish(actionFailed);
      return stopping;
    },
  };
}

/** For manual boundaries. Always call stop in finally, then inspect the status. */
export async function watch(target: Target, options: Options): Promise<Watch> {
  const session = await start(target, options);
  return { mark: session.mark, stop: () => session.stop() };
}

/** Return a report without throwing on rule violations. Action errors still propagate. */
export async function observe(target: Target, options: Options, action: Action): Promise<Report> {
  if (typeof action !== 'function')
    throw new TypeError('pw-between: an action callback is required');
  const session = await start(target, options);
  try {
    await action({ mark: session.mark });
  } catch (error) {
    // A diagnostic failure must never replace a failed Playwright action.
    await session.stop(true).catch(() => {});
    throw error;
  }
  return (await session.stop()).report;
}

/** Assert that no error-level rule was violated during the supplied callback. */
export async function between(target: Target, options: Options, action: Action): Promise<Report> {
  const report = await observe(target, options, action);
  if (report.status !== 'passed') throw new BetweenError(report);
  return report;
}
