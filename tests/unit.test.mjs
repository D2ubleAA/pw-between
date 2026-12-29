import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, linkSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  always,
  never,
  attached,
  attribute,
  visible,
  count,
  allOf,
  anyOf,
  not,
  text,
  watch,
  observe,
  sequence,
  parseReport,
  formatReport,
  renderHtml,
  BetweenError,
  compareReports,
  formatComparison,
  renderComparisonHtml,
  correlateTrace,
} from 'pw-between';

const base = { name: 'Search', rules: [never(visible('div'))] };
const rule = (o) => ({ ...base, rules: [always(attached('p'), o)] });
const cases = [
  ['no options', undefined],
  ['missing name', { rules: base.rules }],
  ['blank name', { ...base, name: '  ' }],
  ['long name', { ...base, name: 'x'.repeat(241) }],
  ['no rules', { name: 'Empty', rules: [] }],
  ['many rules', { ...base, rules: Array(129).fill(never(attached('p'))) }],
  [
    'duplicate names',
    { ...base, rules: [...rule({ label: 'Step' }).rules, ...rule({ label: 'Step' }).rules] },
  ],
  ['unknown rule', { ...base, rules: [{ kind: 'sometimes' }] }],
  ['missing condition', { ...base, rules: [{ kind: 'never' }] }],
  ['bad condition', { ...base, rules: [always({ kind: 'random' })] }],
  ['missing selector', { ...base, rules: [always({ kind: 'attached' })] }],
  ['empty selector', { ...base, rules: [never(attached(' '))] }],
  ['empty group', { ...base, rules: [never(allOf())] }],
  ['empty nested group', { ...base, rules: [always(not(anyOf()))] }],
  ['empty text pattern', { ...base, rules: [never({ kind: 'text', selector: 'p' })] }],
  ['empty attribute name', { ...base, rules: [never(attribute('b', ''))] }],
  ['negative range', { ...base, rules: [always(count('p', -1))] }],
  ['flipped range', { ...base, rules: [always(count('p', 4, 3))] }],
  [
    'invalid group depth',
    { ...base, rules: [always(Array.from({ length: 16 }).reduce((c) => not(c), attached('div')))] },
  ],
  ['empty sequence', { ...base, rules: [sequence([])] }],
  ['one step', { ...base, rules: [sequence([visible('button')])] }],
  ['strict type', { ...base, rules: [sequence([attached('p'), attached('b')], { strict: 1 })] }],
  ['unknown severity', rule({ severity: 'info' })],
  ['fractional frames', rule({ minFrames: 1.5 })],
  ['negative time', rule({ minMs: -1 })],
  ['unbounded time', rule({ minMs: Infinity })],
  ['not a number', rule({ minMs: NaN })],
  ['invalid guard', rule({ when: { kind: 'none' } })],
  ['invalid shadow mode', { ...base, shadowDom: 'closed' }],
  ['invalid shadow boolean', { ...base, shadowDom: true }],
  ['invalid trace mode', { ...base, trace: 'on' }],
  ['visibility mode', { ...base, visibility: 'css' }],
  ['negative frame budget', { ...base, maxFrameGapMs: -1 }],
  ['zero frame budget', { ...base, maxFrameGapMs: 0 }],
  ['zero detail budget', { ...base, maxEpisodes: 0 }],
  ['too many episodes', { ...base, maxEpisodes: 1001 }],
  ['unknown media option', { ...base, capture: 'sometimes' }],
  ['unknown attachment policy', { ...base, attach: 'auto' }],
];
for (const [name, opts] of cases) {
  test('invalid input · ' + name, async () => {
    await assert.rejects(watch(null, opts), /pw-between:/);
  });
}
test('missing action fails before starting a watch', async () =>
  assert.rejects(observe(null, base, null), /action callback/));
test('strips stateful regex flags without modifying caller regex', () => {
  const re = /hello/giy;
  const cond = text('#message', re);
  assert.equal(cond.flags, 'i');
  assert.equal(re.flags, 'giy');
  assert.equal(text('div', 'test').flags, null);
});
test('CommonJS and ESM expose the same functions', () => {
  const require = createRequire(import.meta.url);
  const core = require('pw-between');
  assert.equal(core.visible('a').selector, 'a');
  assert.equal(core.BetweenError, require('pw-between/test').BetweenError);
});

const valid = {
  schemaVersion: 1,
  name: 'Refresh',
  status: 'passed',
  durationMs: 100,
  stats: {
    samples: 6,
    frames: 4,
    mutationBatches: 0,
    mutations: 0,
    events: 0,
    hidden: false,
    longestFrameGapMs: 25,
  },
  notes: [],
  marks: [{ label: 'Load', atMs: 10 }],
  rules: [
    {
      label: 'Rule 1',
      kind: 'never',
      minFrames: 1,
      minMs: 0,
      observations: 0,
      omitted: 0,
      violations: 0,
      severity: 'error',
      episodes: [],
      steps: [],
    },
  ],
};
const failure = structuredClone(valid);
failure.status = 'failed';
Object.assign(failure.rules[0], {
  violations: 1,
  observations: 1,
  episodes: [
    {
      startMs: 10,
      endMs: 35,
      durationMs: 25,
      frames: 1,
      samples: 2,
      qualified: true,
      startSource: 'mutation',
      endSource: 'frame',
      reason: 'predicate',
    },
  ],
});
for (const [name, mutate] of [
  ['unknown schema', (r) => r.schemaVersion++],
  ['unknown status', (r) => (r.status = 'probable')],
  ['failure disguised as passing', (r) => (r.status = 'passed')],
  ['missing stats', (r) => delete r.stats],
  ['impossible timing', (r) => (r.stats.longestFrameGapMs = -1)],
  ['invalid count', (r) => (r.stats.frames = 1.5)],
  ['no rules', (r) => (r.rules = [])],
  ['invalid label', (r) => (r.rules[0].label = 2)],
  ['negative time', (r) => (r.durationMs = -10)],
  ['inconsistent total', (r) => (r.rules[0].omitted = 5)],
  ['impossible duration', (r) => (r.rules[0].episodes[0].durationMs = 70)],
  ['negative timestamp', (r) => (r.marks[0].atMs = -1)],
  ['invalid threshold', (r) => (r.rules[0].minFrames = 12)],
  ['unsafe episode evidence', (r) => (r.rules[0].episodes[0].reason = '<script>')],
  ['invalid screenshot', (r) => (r.capture = { outcome: 'unsure' })],
  ['invalid visibility', (r) => (r.visibility = 'invisible')],
  ['invalid scope', (r) => (r.shadowDom = 'invalid')],
  ['invalid trace id', (r) => (r.trace = { id: 1 })],
  ['missing marker', (r) => (r.rules[0].episodes[0].trace = { marker: 'not-a-marker', atMs: 10 })],
  ['invalid notes', (r) => (r.notes = [true])],
]) {
  test('reject malformed report · ' + name, () => {
    const r = structuredClone(failure);
    mutate(r);
    assert.throws(() => parseReport(JSON.stringify(r)), /Invalid/);
    assert.throws(() => renderHtml(r), /Invalid/);
  });
}
test('accepts UTF-8 BOM, serializes and reads both outcomes', () => {
  for (const r of [valid, failure]) assert.deepEqual(parseReport('\uFEFF' + JSON.stringify(r)), r);
});
test('report summaries use singular and plural counts', () => {
  const example = structuredClone(failure);
  example.stats.mutations = 1;
  assert.match(renderHtml(example), /1 rule · 1 violation · 6 samples · 1 DOM mutation<\/p>/);
  assert.match(renderHtml(valid), /1 rule · 0 violations · 6 samples · 0 DOM mutations<\/p>/);
  assert.match(formatReport(example), /4 frames[\s\S]+1 frame, predicate/);
});
test('reports include timing and preserve an inspectable error', () => {
  const err = new BetweenError(failure);
  assert.match(err.message, /Rule 1.*10\.0 ms.*25\.0 ms/);
  assert.equal(err.report, failure);
});
test('labels cannot inject HTML, scripts or terminal escape sequences', () => {
  const payload = '</title><script>alert(1)</script>&"\u001b[0m\n';
  const r = { ...valid, name: payload, notes: [payload] };
  const html = renderHtml(r);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!html.includes('<script>'));
  assert.ok(!formatReport(r).includes('\u001b'));
});
const cli = resolve('dist/cli.js');
function run(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'between cli '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = (name) => join(cwd, name);
  writeFileSync(file('pass.json'), JSON.stringify(valid));
  writeFileSync(file('fail.json'), JSON.stringify(failure));
  return {
    file,
    exec: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' }),
  };
}
test('CLI · check returns distinct exit codes', (t) => {
  const { exec } = run(t);
  assert.equal(exec('check', 'pass.json').status, 0);
  assert.equal(exec('check', 'fail.json', 'pass.json').status, 1);
  assert.equal(exec('check', 'pass.json', 'missing.json').status, 2);
});
test('CLI · refusing accidental overwrites and invalid options', (t) => {
  const { exec, file } = run(t);
  assert.equal(exec('report', 'pass.json').status, 0);
  assert.match(readFileSync(file('timeline.html'), 'utf8'), /Refresh/);
  assert.equal(exec('report', 'fail.json').status, 2);
  assert.equal(exec('report', 'fail.json', '--force').status, 0);
  assert.equal(exec('report', 'pass.json', '-o', 'pass.json', '--force').status, 2);
  assert.equal(exec('demo', '--missing').status, 2);
  assert.equal(exec('report', '-o').status, 2);
  assert.equal(exec('check').status, 2);
});
test('CLI · even --force refuses a hard link to an input file', (t) => {
  const { exec, file } = run(t);
  linkSync(file('pass.json'), file('alias.html'));
  assert.equal(exec('report', 'pass.json', '-o', 'alias.html', '--force').status, 2);
  assert.deepEqual(parseReport(readFileSync(file('pass.json'), 'utf8')), valid);
});
test('CLI · interactive demo, help and version', (t) => {
  const { exec, file } = run(t);
  assert.equal(exec('demo', '--output', 'my demo.html').status, 0);
  const html = readFileSync(file('my demo.html'), 'utf8');
  assert.match(html, /Run search/);
  assert.match(html, /MutationObserver/);
  assert.match(exec('-h').stdout, /check/);
  assert.equal(
    exec('--version').stdout.trim(),
    JSON.parse(readFileSync('package.json', 'utf8')).version,
  );
});

const traced = structuredClone(failure);
const id = 'de81ad54-0b11-4837-8793-9197dac77dbb';
traced.trace = { id, emitted: 1, skipped: 0, markers: [{ rule: 1, violation: 1, atMs: 24 }] };
traced.rules[0].episodes[0].trace = { marker: 'pw-between:' + id + ':r1-v1', atMs: 24 };
for (const [name, mutate] of [
  ['wrong key', (r) => (r.rules[0].episodes[0].trace.marker += 'z')],
  ['wrong time', (r) => (r.rules[0].episodes[0].trace.atMs = 25)],
  [
    'outside the episode',
    (r) => {
      r.rules[0].episodes[0].trace.atMs = 5;
      r.trace.markers[0].atMs = 5;
    },
  ],
  ['unknown rule', (r) => (r.trace.markers[0].rule = 2)],
  ['unknown violation', (r) => (r.trace.markers[0].violation = 7)],
  ['inconsistent counts', (r) => (r.trace.skipped = 4)],
  ['invalid boundary', (r) => (r.trace.markers[0].atMs = 500)],
  [
    'duplicate keys',
    (r) => {
      r.trace.markers.push(r.trace.markers[0]);
      r.trace.emitted++;
    },
  ],
  ['invalid id', (r) => (r.trace.id = '<img>')],
  ['missing marker array', (r) => delete r.trace.markers],
]) {
  test('trace rejects ' + name, () => {
    const r = structuredClone(traced);
    mutate(r);
    assert.throws(() => parseReport(JSON.stringify(r)), /Invalid/);
  });
}
test('legacy trace-free reports have an actionable diagnostic', async () => {
  await assert.rejects(correlateTrace(valid, 'none.zip'), /trace: true/);
});
test('a report can retain a marker after dropping its episode', () => {
  const r = structuredClone(traced);
  r.rules[0].episodes = [];
  r.rules[0].omitted = 1;
  assert.deepEqual(parseReport(JSON.stringify(r)), r);
});
test('0.1.0 reports compare with the current schema including capped observations', () => {
  const old = parseReport(readFileSync('docs/example.json', 'utf8'));
  const original = JSON.stringify(old);
  const copy = structuredClone(old);
  copy.rules.reverse();
  for (const rule of copy.rules) {
    rule.omitted += rule.episodes.length;
    rule.episodes = [];
  }
  const result = compareReports(old, copy);
  assert.equal(result.status, 'passed');
  assert.equal(result.counts.unchanged, 2);
  assert.equal(result.counts.timing, 1);
  assert.equal(JSON.stringify(old), original);
});
test('comparison preserves per-rule changes even with equal totals', () => {
  const a = { ...failure, rules: [failure.rules[0], { ...valid.rules[0], label: 'B' }] };
  const b = { ...failure, rules: [{ ...failure.rules[0], label: 'B' }, valid.rules[0]] };
  const c = compareReports(a, b);
  assert.equal(c.counts.improvement, 1);
  assert.equal(c.counts.regression, 1);
  assert.equal(c.status, 'regressed');
  assert.equal(c.rows[0].rule, 'B');
  assert.match(formatComparison(c), /More errors/);
});
test('duration budget is optional, inclusive and independent of violation counts', () => {
  const other = { ...valid, durationMs: 100.125 };
  assert.equal(compareReports(valid, other).status, 'passed');
  assert.equal(compareReports(valid, other, { maxDurationIncreaseMs: 0.125 }).status, 'passed');
  assert.equal(compareReports(valid, other, { maxDurationIncreaseMs: 0.124 }).status, 'regressed');
  assert.equal(compareReports(valid, other, { maxDurationIncreaseMs: 0 }).status, 'regressed');
});
test('warning gates are configurable', () => {
  const a = structuredClone(valid),
    b = structuredClone(failure);
  a.rules[0].severity = b.rules[0].severity = 'warning';
  b.status = 'passed';
  const c = compareReports(a, b);
  assert.equal(c.status, 'passed');
  assert.equal(c.counts.advisory, 1);
  assert.equal(compareReports(a, b, { failOnWarning: true }).status, 'regressed');
});
test('compare multiple runs with prototype-like names in either order', () => {
  const a = { ...valid, name: '__proto__' },
    b = { ...valid, name: 'constructor' };
  assert.deepEqual(compareReports([a, b], [b, a]), compareReports([b, a], [a, b]));
  assert.equal(compareReports(a, [a, b]).counts.added, 1);
  assert.equal(compareReports(a, [a, { ...failure, name: 'New' }]).status, 'regressed');
  assert.equal(compareReports([a, b], a).status, 'incomplete');
});
test('a new rule with errors is a regression and a missing rule loses coverage', () => {
  const next = { ...failure, rules: [valid.rules[0], { ...failure.rules[0], label: 'New' }] };
  assert.equal(compareReports(valid, next).status, 'regressed');
  assert.equal(compareReports(next, valid).status, 'incomplete');
});
test('incomplete coverage has priority without hiding unrelated regressions', () => {
  const lost = { ...valid, name: 'Lost', rules: [], status: 'incomplete' };
  const result = compareReports([valid, { ...valid, name: 'Lost' }], [failure, lost]);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.counts.regression, 1);
  assert.equal(compareReports(lost, { ...valid, name: 'Lost' }).status, 'incomplete');
});
for (const [field, value] of [
  ['minMs', 2],
  ['minFrames', 3],
  ['severity', 'warning'],
  ['kind', 'always'],
  ['steps', [0, 0]],
]) {
  test('comparison flags a changed ' + field, () => {
    const b = structuredClone(valid);
    b.rules[0][field] = value;
    assert.equal(compareReports(valid, b).status, 'incomplete');
  });
}
test('switching visibility mode makes a comparison incomplete', () => {
  assert.equal(compareReports(valid, { ...valid, visibility: 'layout' }).status, 'incomplete');
});
test('opting into shadow roots changes the comparison scope', () => {
  assert.equal(compareReports(valid, { ...valid, shadowDom: 'open' }).status, 'incomplete');
});
for (const [name, args] of [
  ['empty baseline', [[], valid]],
  ['empty current', [valid, []]],
  ['duplicate observation', [[valid, valid], valid]],
  ['duplicate rule labels', [valid, { ...valid, rules: [...valid.rules, ...valid.rules] }]],
  ['negative duration', [valid, valid, { maxDurationIncreaseMs: -1 }]],
  ['NaN budget', [valid, valid, { maxDurationIncreaseMs: NaN }]],
  ['infinite budget', [valid, valid, { maxDurationIncreaseMs: Infinity }]],
  ['invalid warning policy', [valid, valid, { failOnWarning: 1 }]],
  ['malformed input', [valid, { ...valid, status: 'failed' }]],
]) {
  test('comparison rejects ' + name, () => assert.throws(() => compareReports(...args)));
}
test('comparison escapes HTML and terminal labels', () => {
  const unsafe = '</td><script>alert(1)</script>\u001b[0m';
  const comparison = compareReports({ ...valid, name: unsafe }, { ...failure, name: unsafe });
  assert.doesNotMatch(formatComparison(comparison), /\u001b/);
  const html = renderComparisonHtml(comparison);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /default-src 'none'/);
});
test('CLI · compare supports text, JSON, HTML, duration policies and strict exit codes', (t) => {
  const { exec, file } = run(t);
  assert.equal(exec('compare', 'fail.json', 'fail.json').status, 0);
  const result = exec('compare', 'pass.json', 'fail.json', '--format', 'json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).counts.regression, 1);
  assert.equal(exec('compare', 'fail.json', 'pass.json', '-o', 'result.html').status, 0);
  assert.match(readFileSync(file('result.html'), 'utf8'), /Resolved/);
  assert.equal(exec('compare', 'pass.json', 'fail.json', '-o', 'result.html').status, 2);
  assert.equal(exec('compare', 'pass.json', 'fail.json', '-o', 'fail.json', '--force').status, 2);
  assert.equal(exec('compare', 'pass.json', 'pass.json', '--format', 'xml').status, 2);
  assert.equal(
    exec('compare', 'pass.json', 'pass.json', '--max-duration-increase-ms', 'NaN').status,
    2,
  );
  writeFileSync(file('slow.json'), JSON.stringify({ ...valid, durationMs: 130 }));
  assert.equal(
    exec('compare', 'pass.json', 'slow.json', '--max-duration-increase-ms', '29.99').status,
    1,
  );
});
test('CLI · nested folders are paired by observation names, fail on bad inputs and preserve evidence', (t) => {
  const { exec, file } = run(t);
  mkdirSync(file('before/nested'), { recursive: true });
  mkdirSync(file('after'));
  writeFileSync(file('before/nested/a.json'), JSON.stringify(valid));
  writeFileSync(file('before/nested/a.log'), 'ignored');
  assert.equal(exec('compare', 'before', 'after').status, 2);
  writeFileSync(file('after/b.JSON'), JSON.stringify(failure));
  assert.equal(exec('compare', 'before', 'after', '-o', 'summary.json').status, 1);
  assert.equal(JSON.parse(readFileSync(file('summary.json'), 'utf8')).currentRuns, 1);
  assert.equal(exec('compare', 'before', 'after', '-o', 'after/b.JSON', '--force').status, 2);
  writeFileSync(file('after/duplicate.json'), JSON.stringify(failure));
  assert.equal(exec('compare', 'before', 'after').status, 2);
  writeFileSync(file('after/duplicate.json'), 'private DOM text');
  const bad = exec('compare', 'before', 'after');
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stderr, /private DOM text/);
});
