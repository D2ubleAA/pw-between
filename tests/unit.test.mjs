import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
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
