import { execFileSync, spawnSync } from 'node:child_process';
import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const version = process.env.PW_VERSION || require('@playwright/test/package.json').version;
const typescript = version === '1.56.1' ? '5.9.3' : require('typescript/package.json').version;
const dest = resolve('artifacts');
mkdirSync(dest, { recursive: true });
const run = (dir, bin, ...args) =>
  execFileSync(process.execPath, [bin, ...args], { cwd: dir, stdio: 'inherit' });
const npm = process.env.npm_execpath;
const info = JSON.parse(
  execFileSync(
    process.execPath,
    [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', dest],
    { encoding: 'utf8' },
  ),
);
const tar = Array.isArray(info) ? info[0] : info['pw-between'];
const names = tar.files.map((f) => f.path);
assert(
  names.every((f) =>
    /^(dist\/|package\.json$|CHANGELOG\.md$|LICENSE$|README\.md$|docs\/(API|EVIDENCE|WORKFLOWS)\.md$)/.test(
      f,
    ),
  ),
);
for (const required of [
  'dist/index.cjs',
  'dist/index.js',
  'dist/test.js',
  'dist/test.cjs',
  'dist/demo.html',
  'dist/cli.js',
  'LICENSE',
  'CHANGELOG.md',
  'README.md',
  'docs/API.md',
  'docs/EVIDENCE.md',
  'docs/WORKFLOWS.md',
]) {
  assert(names.includes(required), 'Missing ' + required);
}

assert(!names.includes('dist/zip.cjs'));
assert(!names.includes('dist/THIRD-PARTY-NOTICES.txt'));
const dir = mkdtempSync(join(tmpdir(), 'between clean install '));
const install =
  process.env.FROM_REGISTRY === '1' ? 'pw-between@' + tar.version : join(dest, tar.filename);
try {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'clean-install',
      private: true,
      type: 'module',
      scripts: { try: 'pw-between demo' },
    }),
  );
  const installArgs = ['install', '--ignore-scripts', '--no-fund', '--no-audit'];
  run(dir, npm, ...installArgs, install);
  assert.deepEqual(
    readdirSync(join(dir, 'node_modules')).filter((name) => !name.startsWith('.')),
    ['pw-between'],
  );
  run(dir, npm, 'run', 'try');
  assert(existsSync(join(dir, 'demo.html')));
  run(
    dir,
    '--no-global-search-paths',
    '--input-type=module',
    '-e',
    `import { parseReport } from 'pw-between';
     import { createRequire } from 'node:module';
     import assert from 'node:assert/strict';
     assert.equal(typeof parseReport, 'function');
     assert.equal(typeof createRequire(import.meta.url)('pw-between').compareReports, 'function');`,
  );
  console.log('Verified the standalone CLI and both entry points without Playwright or yauzl.');

  run(
    dir,
    npm,
    ...installArgs,
    '@playwright/test@' + version,
    '@types/node@22',
    'previous@npm:pw-between@0.1.0',
    'typescript@' + typescript,
  );
  assert.equal(
    JSON.parse(readFileSync(join(dir, 'node_modules/pw-between/package.json'), 'utf8')).version,
    tar.version,
  );
  const code = `import { test, expect, neverVisible } from 'pw-between/test';
import { watch, BetweenError } from 'pw-between';
test('installed fixture',async({page,between},info)=>{
 await page.setContent('<b id="bad">Unexpected</b>');
 const options={name:'Packaged',rules:[neverVisible('#bad',{minFrames:0})]};
 const session=await watch(page,options);
 expect((await session.stop()).report.status).toBe('failed');
 await expect(between(options,()=>{})).rejects.toBeInstanceOf(BetweenError);
 expect(info.attachments.map(x=>x.contentType)).toEqual(['application/json','text/html']);
});`;
  const snippet = readFileSync('README.md', 'utf8').match(/\x60{3}ts\s*([\s\S]*?)\x60{3}/)?.[1];
  assert(snippet?.includes('empty.hidden = false;'), 'Missing runnable README reproduction');
  const spec = join(dir, 'readme.spec.ts');
  writeFileSync(spec, snippet.replace('empty.hidden = false;', ''));
  writeFileSync(join(dir, 'search.spec.ts'), readFileSync('examples/search.spec.ts', 'utf8'));
  writeFileSync(
    join(dir, 'components.spec.ts'),
    readFileSync('examples/components.spec.ts', 'utf8'),
  );
  writeFileSync(join(dir, 'consumer.spec.ts'), code);
  const compatibility = `import * as previous from 'previous';
import * as next from 'pw-between';
import {test, expect} from '@playwright/test';
import type {Options as BeforeOptions, Report as BeforeReport} from 'previous';

test('0.1.0 and the candidate interoperate on unchanged tests',async({page})=>{
  const legacy:BeforeOptions={name:'Search',rules:[
    previous.neverVisible('#bad',{minFrames:0}),
    previous.always(previous.disabled('button')),
    previous.sequence([previous.attached('main'),previous.attached('output')],{strict:true})
  ]};
  const compatible:next.Options=legacy;
  for(const key of Object.keys(previous))expect(next).toHaveProperty(key);
  await page.setContent('<main><button disabled>Go</button></main>');
  const action=async()=>{
    await page.evaluate(()=>document.querySelector('main')!.insertAdjacentHTML('beforeend','<output id="bad">Empty</output>'));
  };
  const old=await previous.observe(page,legacy,action);
  await page.locator('output').evaluate(e=>e.remove());
  const current:BeforeReport=await next.observe(page,compatible,action);
  expect(current.status).toEqual(old.status);
  expect(current.rules.map(r=>r.violations)).toEqual([1,0,0]);
  expect(next.compareReports(old,current).status).toBe('passed');
  expect(next.parseReport(JSON.stringify(old))).toEqual(old);
  expect(previous.parseReport(JSON.stringify(current))).toEqual(current);
  const extended=await next.observe(page,{...compatible,shadowDom:'open',trace:true},()=>{});
  expect(previous.parseReport(JSON.stringify(extended))).toEqual(extended);
  expect(previous.renderHtml(extended)).toContain('Search');
});`;
  writeFileSync(join(dir, 'legacy.spec.ts'), compatibility);
  writeFileSync(join(dir, 'legacy.spec.cts'), compatibility);
  writeFileSync(join(dir, 'consumer.spec.cts'), code);
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        noEmit: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        target: 'ES2022',
        types: ['node'],
      },
    }),
  );
  const checkTypes = (...options) =>
    run(dir, 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', ...options);
  checkTypes();
  checkTypes('--moduleResolution', 'bundler', '--module', 'preserve');
  if (typescript.startsWith('5.')) {
    checkTypes('--moduleResolution', 'node10', '--module', 'commonjs');
  }
  run(
    dir,
    'node_modules/@playwright/test/cli.js',
    'test',
    '--workers=1',
    '--reporter=list',
    '--trace',
    'on',
  );
  const results = join(dir, 'test-results');
  const folder = readdirSync(results).find((f) => existsSync(join(results, f, 'run.json')));
  assert(folder, 'Missing component report');
  const report = join(results, folder, 'run.json');
  const zip = join(results, folder, 'trace.zip');
  const missingReader = spawnSync(
    process.execPath,
    ['node_modules/pw-between/dist/cli.js', 'trace', report, zip],
    { cwd: dir, encoding: 'utf8' },
  );
  assert.equal(missingReader.status, 2, missingReader.stdout);
  assert.match(missingReader.stderr, /npm install -D yauzl/);
  run(dir, npm, 'install', '--ignore-scripts', '--no-fund', '--no-audit', 'yauzl@3.4.0');
  run(dir, 'node_modules/pw-between/dist/cli.js', 'trace', report, zip, '-o', 'matched.json');
  const matched = JSON.parse(readFileSync(join(dir, 'matched.json'), 'utf8'));
  assert.equal(matched.status, 'matched');
  assert.equal(matched.matches.length, 1);
  run(dir, 'node_modules/pw-between/dist/cli.js', 'compare', report, report, '-o', 'compare.html');
  assert.match(readFileSync(join(dir, 'compare.html'), 'utf8'), /Existing violations/);
  run(
    dir,
    '--input-type=commonjs',
    '-e',
    `const api=require('pw-between'),fs=require('node:fs');api.correlateTrace(api.parseReport(fs.readFileSync(process.argv[1],'utf8')),process.argv[2]).then(r=>require('node:assert/strict').equal(r.status,'matched'))`,
    report,
    zip,
  );
  console.log('Verified a runner-generated trace, the comparison CLI and 0.1.0 interoperability.');
  run(
    dir,
    '--input-type=commonjs',
    '-e',
    "const a=require('pw-between'),b=require('pw-between/test');require('node:assert/strict').equal(a.BetweenError,b.BetweenError)",
  );
  writeFileSync(spec, snippet);
  const repro = spawnSync(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      'readme.spec.ts',
      '--workers=1',
      '--reporter=list',
    ],
    { cwd: dir, encoding: 'utf8' },
  );
  const output = repro.stdout + repro.stderr;
  assert.equal(repro.status, 1, output);
  assert.match(output, /BetweenError/);
  assert.match(output, /No empty state during search/);
  console.log('Confirmed the README fails with BetweenError and passes after the documented fix.');
  console.log(
    'Verified',
    tar.filename,
    tar.integrity,
    'Playwright',
    version,
    'TypeScript',
    typescript,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
