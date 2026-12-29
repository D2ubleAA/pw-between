#!/usr/bin/env node
import { readFileSync, writeFileSync, lstatSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatReport, parseReport, renderHtml } from './report.js';
declare const __VERSION__: string;

const usage = `pw-between ${__VERSION__}

  pw-between demo [-o demo.html] [--force]
  pw-between report run.json [-o timeline.html] [--force]
  pw-between check run.json [more.json...]
  pw-between --version

"check" returns 0 for passing reports, 1 for a failed or incomplete
observation, and 2 for invalid input. HTML works offline.`;

function main(args: string[]) {
  const cmd = args.shift();
  if (!cmd || ['-h', '--help'].includes(cmd)) return console.log(usage);
  if (['-v', '--version'].includes(cmd)) return console.log(__VERSION__);
  let output: string | undefined;
  let force = false;
  const files: string[] = [];
  while (args.length) {
    const arg = args.shift()!;
    if (arg === '--force') force = true;
    else if (arg === '-o' || arg === '--output') {
      output = args.shift();
      if (!output || output.startsWith('-')) throw new Error('Expected output path');
    } else if (arg.startsWith('-')) throw new Error('Unknown option ' + arg);
    else files.push(arg);
  }
  const read = (file: string) => parseReport(readFileSync(file, 'utf8'));
  if (cmd === 'check' && files.length && !output && !force) {
    for (const file of files) {
      const report = read(file);
      console.log(formatReport(report));
      if (report.status !== 'passed') process.exitCode = 1;
    }
    return;
  }
  let html: string;
  if (cmd === 'report' && files.length === 1) {
    html = renderHtml(read(files[0]!));
    output ??= 'timeline.html';
  } else if (cmd === 'demo' && files.length === 0) {
    html = readFileSync(new URL('./demo.html', import.meta.url), 'utf8');
    output ??= 'demo.html';
  } else throw new Error(usage);
  if (files.some((file) => resolve(file) === resolve(output!)))
    throw new Error('Output must differ from input');
  const existing = force && lstatSync(output, { throwIfNoEntry: false, bigint: true });
  if (existing) {
    if (!existing.isFile() || existing.nlink > 1n)
      throw new Error('Refusing to overwrite a link or non-regular file');
    for (const file of files) {
      const input = statSync(file, { bigint: true });
      if (existing.dev === input.dev && existing.ino === input.ino)
        throw new Error('Output must differ from input');
    }
  }
  writeFileSync(output, html, { flag: existing ? 'w' : 'wx' });
  console.log('Saved ' + output);
}
try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('pw-between: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 2;
}
