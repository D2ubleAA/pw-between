import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], {
  stdio: 'inherit',
});
for (const name of readdirSync('dist').filter((name) => name.endsWith('.d.ts'))) {
  const dts = readFileSync('dist/' + name, 'utf8');
  writeFileSync(
    'dist/' + name.replace('.d.ts', '.d.cts'),
    dts.replaceAll(".js'", ".cjs'").replaceAll('.js"', '.cjs"'),
  );
}
// Load the ZIP reader only for correlateTrace. Bundle its MIT notices alongside it.
await build({
  entryPoints: ['yauzl'],
  outfile: 'dist/zip.cjs',
  format: 'cjs',
  platform: 'node',
  bundle: true,
  target: 'node20',
});
writeFileSync(
  'dist/THIRD-PARTY-NOTICES.txt',
  ['yauzl', 'pend']
    .map((name) => name + '\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8'))
    .join('\n\n'),
);
for (const format of ['esm', 'cjs']) {
  await build({
    entryPoints:
      format === 'esm'
        ? ['src/index.ts', 'src/test.ts', 'src/cli.ts']
        : ['src/index.ts', 'src/test.ts'],
    bundle: true,
    platform: 'node',
    format,
    target: 'node20',
    outdir: 'dist',
    packages: 'external',
    outExtension: { '.js': format === 'esm' ? '.js' : '.cjs' },
    plugins: [
      {
        name: 'share-entry',
        setup(builder) {
          builder.onResolve({ filter: /^yauzl$/ }, () => ({ path: './zip.cjs', external: true }));
          builder.onResolve({ filter: /^\.\/index\.js$/ }, () => ({
            path: format === 'esm' ? './index.js' : './index.cjs',
            external: true,
          }));
        },
      },
    ],
    define: {
      __VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
    },
  });
}
chmodSync('dist/cli.js', 0o755);
const client = await build({
  entryPoints: ['demo/client.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  write: false,
  target: 'es2022',
  minify: true,
});
writeFileSync(
  'dist/demo.html',
  readFileSync('demo/index.html', 'utf8').replace('/*CLIENT*/', () =>
    client.outputFiles[0].text.replaceAll('</script', '<\\/script'),
  ),
);
