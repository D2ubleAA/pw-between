import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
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
    /^(dist\/|package\.json$|CHANGELOG\.md$|LICENSE$|README\.md$|docs\/(API|EVIDENCE)\.md$)/.test(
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
]) {
  assert(names.includes(required), 'Missing ' + required);
}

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
  run(
    dir,
    npm,
    'install',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    install,
    '@playwright/test@' + version,
    '@types/node@22',
    'typescript@' + typescript,
  );
  assert.equal(
    JSON.parse(readFileSync(join(dir, 'node_modules/pw-between/package.json'), 'utf8')).version,
    tar.version,
  );
  run(dir, npm, 'run', 'try');
  assert(existsSync(join(dir, 'demo.html')));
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
  writeFileSync(join(dir, 'consumer.spec.ts'), code);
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
  run(dir, 'node_modules/@playwright/test/cli.js', 'test', '--workers=1', '--reporter=list');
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
