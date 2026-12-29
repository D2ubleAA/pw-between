#!/usr/bin/env node
import { readFileSync, writeFileSync, readdirSync, lstatSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { formatReport, parseReport, renderHtml, safe } from './report.js';
import { compareReports, formatComparison, renderComparisonHtml } from './compare.js';
import { correlateTrace, formatTrace, renderTraceHtml } from './trace.js';
declare const __VERSION__: string;

const usage = `pw-between ${__VERSION__}

  pw-between demo [-o demo.html] [--force]
  pw-between report run.json [-o timeline.html] [--force]
  pw-between check run.json [more.json...]
  pw-between trace run.json trace.zip [--format text|json|html] [-o file] [--force]
  pw-between compare baseline current [--fail-on-warning] [--max-duration-increase-ms N]
                     [--format text|json|html] [-o file] [--force]
  pw-between --version

compare accepts two JSON files or directories of JSON reports.
trace and compare default to text on stdout. An output extension of .html
or .json selects the format unless --format is specified.
Exit 0 for success, 1 for a failed check, regression, missing evidence or
incomplete comparison, and 2 for invalid input. HTML works offline.`;

function reports(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  const result: string[] = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Links are not supported in report directories');
    const file = join(path, entry.name);
    if (entry.isDirectory()) result.push(...reports(file));
    else if (entry.isFile() && /\.json$/i.test(entry.name)) result.push(file);
  }
  return result.sort();
}

function save(output: string, data: string, force: boolean, files: string[]) {
  if (files.some((file) => resolve(file) === resolve(output)))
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
  writeFileSync(output, data, { flag: existing ? 'w' : 'wx' });
  console.log('Saved ' + safe(output));
}

async function main(args: string[]) {
  const cmd = args.shift();
  if (!cmd || ['-h', '--help'].includes(cmd)) return console.log(usage);
  if (['-v', '--version'].includes(cmd)) return console.log(__VERSION__);
  let output: string | undefined, format: string | undefined;
  let force = false,
    failOnWarning = false;
  let maxDurationIncreaseMs: number | undefined;
  const files: string[] = [];
  const next = (option: string) => {
    const value = args.shift();
    if (!value || value.startsWith('-')) throw new Error('Missing value for ' + option);
    return value;
  };
  while (args.length) {
    const arg = args.shift()!;
    if (arg === '--force') force = true;
    else if (arg === '-o' || arg === '--output') output = next(arg);
    else if (arg === '--format' && (cmd === 'trace' || cmd === 'compare')) format = next(arg);
    else if (arg === '--fail-on-warning' && cmd === 'compare') failOnWarning = true;
    else if (arg === '--max-duration-increase-ms' && cmd === 'compare') {
      const value = next(arg);
      if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) throw new Error('Invalid duration budget');
      maxDurationIncreaseMs = Number(value);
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
  if (cmd === 'report' && files.length === 1)
    return save(output ?? 'timeline.html', renderHtml(read(files[0]!)), force, files);
  if (cmd === 'demo' && !files.length)
    return save(
      output ?? 'demo.html',
      readFileSync(new URL('./demo.html', import.meta.url), 'utf8'),
      force,
      files,
    );
  if (files.length !== 2 || (force && !output)) throw new Error(usage);
  format ??= output?.toLowerCase().endsWith('.html')
    ? 'html'
    : output?.toLowerCase().endsWith('.json')
      ? 'json'
      : 'text';
  if (!['json', 'text', 'html'].includes(format)) throw new Error('Expected text, json or html');
  const emit = (
    result: unknown,
    html: () => string,
    summary: () => string,
    ok: boolean,
    inputs: string[],
  ) => {
    const value =
      format === 'html' ? html() : format === 'json' ? JSON.stringify(result, null, 2) : summary();
    if (output) save(output, value + '\n', force, inputs);
    else console.log(value);
    if (!ok) process.exitCode = 1;
  };
  if (cmd === 'trace') {
    const report = read(files[0]!);
    const result = await correlateTrace(report, files[1]!);
    return emit(
      result,
      () => renderTraceHtml(report, result),
      () => formatTrace(result),
      result.status === 'matched',
      files,
    );
  }
  if (cmd === 'compare') {
    const left = reports(files[0]!),
      right = reports(files[1]!);
    const result = compareReports(left.map(read), right.map(read), {
      failOnWarning,
      ...(maxDurationIncreaseMs === undefined ? {} : { maxDurationIncreaseMs }),
    });
    return emit(
      result,
      () => renderComparisonHtml(result),
      () => formatComparison(result),
      result.status === 'passed',
      [...left, ...right],
    );
  }
  throw new Error(usage);
}
main(process.argv.slice(2)).catch((error) => {
  const message =
    error instanceof SyntaxError
      ? 'Invalid JSON input'
      : error instanceof Error
        ? error.message
        : String(error);
  console.error('pw-between: ' + (message === usage ? usage : safe(message)));
  process.exitCode = 2;
});
