import type { Condition, Options, ProbeOptions, Rule, RuleOptions } from './types.js';

export const visible = (selector: string): Condition => ({ kind: 'visible', selector });
export const attached = (selector: string): Condition => ({ kind: 'attached', selector });
export const disabled = (selector: string): Condition => ({ kind: 'disabled', selector });
export const focusedWithin = (selector: string): Condition => ({ kind: 'focus', selector });
export const count = (selector: string, min: number, max: number | null = min): Condition => ({
  kind: 'count',
  selector,
  min,
  max,
});
export const text = (selector: string, pattern: string | RegExp): Condition => ({
  kind: 'text',
  selector,
  pattern: typeof pattern === 'string' ? pattern : pattern.source,
  flags: typeof pattern === 'string' ? null : pattern.flags.replace(/[gy]/g, ''),
});
export const attribute = (
  selector: string,
  name: string,
  value: string | null = null,
): Condition => ({ kind: 'attribute', selector, name, value });
export const not = (condition: Condition): Condition => ({ kind: 'not', condition });
export const allOf = (...conditions: Condition[]): Condition => ({ kind: 'and', conditions });
export const anyOf = (...conditions: Condition[]): Condition => ({ kind: 'or', conditions });

export const never = (condition: Condition, options: RuleOptions = {}): Rule => ({
  ...options,
  kind: 'never',
  condition,
});
export const always = (condition: Condition, options: RuleOptions = {}): Rule => ({
  ...options,
  kind: 'always',
  condition,
});
export const neverVisible = (selector: string, options: RuleOptions = {}): Rule =>
  never(visible(selector), options);
export const alwaysVisible = (selector: string, options: RuleOptions = {}): Rule =>
  always(visible(selector), options);
export const sequence = (
  steps: Condition[],
  options: Pick<RuleOptions, 'label' | 'severity'> & { strict?: boolean } = {},
): Rule => ({ ...options, kind: 'sequence', steps });

function check(value: unknown, message: string): asserts value {
  if (!value) throw new TypeError('pw-between: ' + message);
}

export function label(value: unknown): asserts value is string {
  check(
    typeof value === 'string' && value.trim() && value.length <= 240,
    'expected a non-empty label (up to 240 characters)',
  );
}

function number(value: number, integer = false) {
  check(
    Number.isFinite(value) && value >= 0 && (!integer || Number.isSafeInteger(value)),
    'invalid numeric threshold',
  );
}
function validateCondition(c: Condition, depth = 0): void {
  check(
    c && typeof c === 'object' && depth < 16,
    'expected a condition (maximum nesting depth 16)',
  );
  if ('selector' in c)
    check(typeof c.selector === 'string' && c.selector.trim(), 'expected a CSS selector');
  switch (c.kind) {
    case 'and':
    case 'or':
      check(Array.isArray(c.conditions) && c.conditions.length, 'empty condition group');
      c.conditions.forEach((x) => validateCondition(x, depth + 1));
      return;
    case 'not':
      validateCondition(c.condition, depth + 1);
      return;
    case 'visible':
    case 'disabled':
    case 'attached':
    case 'focus':
    case 'attribute':
    case 'text':
    case 'count':
      check('selector' in c, 'missing CSS selector');
      break;
    default:
      throw new TypeError('pw-between: unknown condition');
  }
  if (c.kind === 'text') {
    check(
      typeof c.pattern === 'string' && (c.flags === null || typeof c.flags === 'string'),
      'invalid text pattern',
    );
    if (c.flags !== null) new RegExp(c.pattern, c.flags);
  }
  if (c.kind === 'attribute')
    check(
      typeof c.name === 'string' &&
        c.name.trim() &&
        (c.value === null || typeof c.value === 'string'),
      'invalid attribute',
    );
  if (c.kind === 'count') {
    number(c.min, true);
    if (c.max !== null) {
      number(c.max, true);
      check(c.min <= c.max, 'count range is reversed');
    }
  }
}
export function normalize(o: Options): ProbeOptions {
  check(o && typeof o === 'object', 'options required');
  label(o.name);
  check(
    Array.isArray(o.rules) && o.rules.length > 0 && o.rules.length <= 128,
    'expected 1–128 rules',
  );
  const seen = new Set<string>();
  for (const [i, r] of o.rules.entries()) {
    check(r && ['never', 'always', 'sequence'].includes(r.kind), 'unknown rule');
    const name = r.label ?? 'Rule ' + (i + 1);
    label(name);
    check(!seen.has(name), 'duplicate rule label');
    seen.add(name);
    check(
      r.severity === undefined || ['warning', 'error'].includes(r.severity),
      'invalid severity',
    );
    if (r.kind === 'sequence') {
      check(Array.isArray(r.steps) && r.steps.length >= 2, 'sequence needs at least two steps');
      check(r.strict === undefined || typeof r.strict === 'boolean', 'invalid strict option');
      for (const c of r.steps) validateCondition(c);
    } else {
      number(r.minMs ?? 0);
      number(r.minFrames ?? 0, true);
      validateCondition(r.condition);
      if (r.when !== undefined) validateCondition(r.when);
    }
  }
  const maxEpisodes = o.maxEpisodes ?? 100;
  number(maxEpisodes, true);
  check(maxEpisodes >= 1 && maxEpisodes <= 1000, 'expected 1–1000 episodes per rule');
  if (o.maxFrameGapMs !== undefined) {
    number(o.maxFrameGapMs);
    check(o.maxFrameGapMs > 0, 'frame gap budget must be positive');
  }
  check(
    o.shadowDom === undefined || o.shadowDom === 'off' || o.shadowDom === 'open',
    'invalid shadow DOM mode',
  );
  check(o.trace === undefined || typeof o.trace === 'boolean', 'invalid trace option');
  const visibility = o.visibility ?? 'viewport';
  check(['viewport', 'layout'].includes(visibility), 'invalid visibility');
  check(['off', 'on-violation'].includes(o.capture ?? 'off'), 'invalid capture mode');
  check(
    ['failure', 'never', 'always'].includes(o.attach ?? 'failure'),
    'invalid attachment policy',
  );
  return {
    name: o.name,
    rules: o.rules,
    visibility,
    maxEpisodes,
    ...(o.shadowDom === 'open' ? { shadowDom: o.shadowDom } : {}),
    ...(o.maxFrameGapMs === undefined ? {} : { maxFrameGapMs: o.maxFrameGapMs }),
  };
}
