import type { Report, RuleResult } from './types.js';
import { esc, safe, validate } from './report.js';

export interface CompareOptions {
  /** Treat increases in warning counts as regressions. */
  failOnWarning?: boolean;
  /** Gate increases in the observation window. Disabled unless explicitly set. */
  maxDurationIncreaseMs?: number;
}
export type Change =
  'regression' | 'advisory' | 'improvement' | 'unchanged' | 'added' | 'incomplete' | 'timing';
export interface ComparisonRow {
  name: string;
  rule: string | null;
  metric: 'violations' | 'durationMs' | 'coverage';
  before: number | null;
  after: number | null;
  change: Change;
  reason: string;
}
export interface Comparison {
  schemaVersion: 1;
  status: 'passed' | 'regressed' | 'incomplete';
  baselineRuns: number;
  currentRuns: number;
  counts: Record<Change, number>;
  rows: ComparisonRow[];
}
function index(input: Report | readonly Report[], side: string) {
  const reports: readonly Report[] = Array.isArray(input) ? input : [input as Report];
  if (!reports.length) throw new Error('Empty ' + side + ' report set');
  const map = new Map<string, Report>();
  for (const entry of reports) {
    const r = validate(entry);
    if (map.has(r.name))
      throw new Error('Duplicate ' + side + ' observation name: ' + safe(r.name));
    if (new Set(r.rules.map((rule) => rule.label)).size !== r.rules.length)
      throw new Error('Duplicate rule label in ' + safe(r.name));
    map.set(r.name, r);
  }
  return map;
}
function sameRule(a: RuleResult, b: RuleResult) {
  return (
    a.kind === b.kind &&
    a.severity === b.severity &&
    a.minFrames === b.minFrames &&
    a.minMs === b.minMs &&
    a.steps.length === b.steps.length
  );
}
const names = <T>(a: Map<string, T>, b: Map<string, T>) =>
  [...new Set([...a.keys(), ...b.keys()])].sort();
function rules(r: Report | undefined) {
  return new Map(r?.rules.map((rule) => [rule.label, rule]));
}
/** Compare once per observation name and rule label. Never net unrelated changes. */
export function compareReports(
  baseline: Report | readonly Report[],
  current: Report | readonly Report[],
  options: CompareOptions = {},
): Comparison {
  const budget = options.maxDurationIncreaseMs;
  if (budget !== undefined && (!Number.isFinite(budget) || budget < 0))
    throw new TypeError('Expected a non-negative duration budget');
  if (options.failOnWarning !== undefined && typeof options.failOnWarning !== 'boolean')
    throw new TypeError('Invalid warning policy');
  const a = index(baseline, 'baseline'),
    b = index(current, 'current');
  const counts: Record<Change, number> = {
    regression: 0,
    advisory: 0,
    improvement: 0,
    incomplete: 0,
    added: 0,
    unchanged: 0,
    timing: 0,
  };
  const rows: ComparisonRow[] = [];
  for (const name of names(a, b)) {
    const prev = a.get(name),
      next = b.get(name);
    function add(
      rule: string | null,
      metric: ComparisonRow['metric'],
      before: number | null,
      after: number | null,
      change: Change,
      reason: string,
    ) {
      rows.push({ name, rule, metric, before, after, change, reason });
      counts[change]++;
    }
    if (
      !next ||
      next.status === 'incomplete' ||
      prev?.status === 'incomplete' ||
      (prev && (prev.shadowDom !== next.shadowDom || prev.visibility !== next.visibility))
    ) {
      add(
        null,
        'coverage',
        prev?.durationMs ?? null,
        next?.durationMs ?? null,
        'incomplete',
        !next
          ? 'Observation missing'
          : next.status === 'incomplete'
            ? 'Current run incomplete'
            : prev?.status === 'incomplete'
              ? 'Baseline incomplete'
              : 'Observation scope changed',
      );
      continue;
    }
    const before = rules(prev),
      after = rules(next);
    for (const label of names(before, after)) {
      const left = before.get(label),
        right = after.get(label);
      const old = left?.violations ?? null,
        now = right?.violations ?? null;
      const change = (verdict: Change, why: string) =>
        add(label, 'violations', old, now, verdict, why);
      if (!right) change('incomplete', 'Rule missing');
      else if (left && !sameRule(left, right)) change('incomplete', 'Rule settings changed');
      else if (right.violations > (old ?? 0)) {
        const warning = right.severity === 'warning';
        change(
          warning && !options.failOnWarning ? 'advisory' : 'regression',
          warning ? 'More warnings' : 'More errors',
        );
      } else if (!left) change('added', prev ? 'New rule' : 'New observation');
      else if (right.violations < left.violations)
        change('improvement', right.violations ? 'Fewer violations' : 'Resolved');
      else change('unchanged', right.violations ? 'Existing violations' : 'Clear');
    }
    if (prev) {
      const increase = Math.round((next.durationMs - prev.durationMs) * 1000) / 1000;
      const slow = budget !== undefined && increase > budget;
      add(
        null,
        'durationMs',
        prev.durationMs,
        next.durationMs,
        slow ? 'regression' : 'timing',
        slow
          ? 'Exceeded +' + budget + ' ms'
          : budget === undefined
            ? 'Timing only'
            : 'Within +' + budget + ' ms',
      );
    }
  }
  const rank: Record<Change, number> = {
    incomplete: 0,
    regression: 1,
    advisory: 2,
    improvement: 3,
    added: 4,
    unchanged: 5,
    timing: 6,
  };
  rows.sort((a, b) => rank[a.change] - rank[b.change]);
  return {
    schemaVersion: 1,
    status: counts.incomplete ? 'incomplete' : counts.regression ? 'regressed' : 'passed',
    baselineRuns: a.size,
    currentRuns: b.size,
    counts,
    rows,
  };
}
function value(n: number | null, metric: ComparisonRow['metric']) {
  return n === null ? '—' : metric === 'violations' ? String(n) : n.toFixed(1) + ' ms';
}
function delta(row: ComparisonRow) {
  if (row.before === null || row.after === null || row.metric === 'coverage') return '—';
  const n = row.after - row.before;
  return (n > 0 ? '+' : '') + value(n, row.metric);
}
export function formatComparison(c: Comparison): string {
  const lines = [
    '[pw-between] ' +
      safe(c.status.toUpperCase()) +
      '  ·  ' +
      c.baselineRuns +
      ' → ' +
      c.currentRuns +
      ' runs',
    'Regressions ' +
      c.counts.regression +
      '  ·  Coverage gaps ' +
      c.counts.incomplete +
      '  ·  Advisories ' +
      c.counts.advisory +
      '  ·  Improvements ' +
      c.counts.improvement,
  ];
  for (const row of c.rows) {
    lines.push(
      '  ' +
        safe(row.change) +
        '  ' +
        safe(row.name) +
        ' / ' +
        safe(row.rule ?? 'Window') +
        '  ' +
        value(row.before, row.metric) +
        ' → ' +
        value(row.after, row.metric) +
        '  ' +
        safe(row.reason),
    );
  }
  return lines.join('\n');
}

/** A portable and script-free CI artifact. */
export function renderComparisonHtml(c: Comparison): string {
  const labels = [
    ['regression', 'Regressions'],
    ['incomplete', 'Coverage gaps'],
    ['advisory', 'Advisories'],
    ['improvement', 'Improvements'],
  ] as const;
  const cards = labels
    .map(([key, title]) => `<div>${title}<strong>${esc(String(c.counts[key]))}</strong></div>`)
    .join('');
  const rows = c.rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.name)}<small>${esc(r.rule ?? (r.metric === 'coverage' ? 'Observation' : 'Window duration'))}</small></th><td>${esc(value(r.before, r.metric))}</td><td>${esc(value(r.after, r.metric))}</td><td>${esc(delta(r))}</td><td><b class="${esc(r.change)}">${esc(r.change)}</b><small>${esc(r.reason)}</small></td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<title>CI comparison · pw-between</title><style>
*{box-sizing:border-box}body{margin:0;color:#182b28;background:#f6f7f5;font:15px/1.5 system-ui,sans-serif}
main{width:min(1080px,93%);margin:auto;padding:36px 0}header,.cards{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
header{font:600 16px monospace}span i{font-style:normal;padding:5px 8px;background:#153e34;color:#75efbe;border-radius:6px}
b{display:inline-block;font:600 12px monospace;text-transform:uppercase;letter-spacing:.04em;border-radius:6px;padding:6px 10px;background:#edf1ef;color:#475c56}
.regression,.regressed{background:#ffe2dc;color:#a12720}.passed,.improvement,.added{background:#d6f5e9;color:#115743}.advisory,.incomplete{background:#fff0c8;color:#804608}
h1{font-size:clamp(34px,6vw,58px);letter-spacing:-.045em;line-height:1.05;margin:44px 0 0}
p,small,footer{color:#4b625b}small{display:block;font:14px/1.5 system-ui,sans-serif;margin-top:5px}
.cards{background:#153e34;color:#dbefe8;border-radius:15px;padding:24px 28px;margin:26px 0}.cards div{flex:1 1 145px}
strong{font:600 30px monospace;display:block;margin-top:8px;color:white}.cards div:first-child strong{color:#7aebc4}
section{overflow:auto;background:white;border-radius:15px;border:1px solid #dce5df}
table{width:100%;border-collapse:collapse;min-width:685px;text-align:left}th,td{padding:16px 18px;overflow-wrap:anywhere;border-bottom:1px solid #e4ece8}
tbody th{width:36%}td:not(:last-child){font:14px monospace;white-space:nowrap}thead{color:#47615a;font:13px monospace;background:#edf2ef}
footer{margin-top:24px;font-size:14px}@media(max-width:580px){.cards div{flex-basis:40%}.cards{padding:16px}main{padding-top:20px}}
</style></head>
<body><main><header><span><i>[·]</i> pw-between</span><b class="${esc(c.status)}">${esc(c.status)}</b></header>
<h1>CI comparison</h1><p>${esc(String(c.baselineRuns))} baseline → ${esc(String(c.currentRuns))} current · Matched by observation name and rule label</p>
<div class="cards">${cards}</div>
<section tabindex="0" aria-label="Comparison results"><table><thead><tr><th>Observation / rule</th><th>Baseline</th><th>Current</th><th>Change</th><th>Assessment</th></tr></thead><tbody>${rows}</tbody></table></section>
<footer>Rule values count qualifying violations. Timings are observation windows. Existing failures can remain unchanged. Use the check command to require a clean run.</footer>
</main></body></html>`;
}
