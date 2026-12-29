import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('docs', { recursive: true });
await copyFile('dist/demo.html', 'docs/index.html');
for (const [source, dest] of [
  ['bug.png', 'demo.png'],
  ['bug-pending.png', 'pending.png'],
  ['bug.html', 'example.html'],
  ['timeline.png', 'timeline.png'],
  ['bug.json', 'example.json'],
])
  await copyFile('artifacts/demo/' + source, 'docs/' + dest);
