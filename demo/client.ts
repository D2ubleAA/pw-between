import { renderHtml } from '../src/report.js';
import { install } from '../src/probe.js';
import { attribute, neverVisible } from '../src/rules.js';
import type { Report } from '../src/types.js';
const app = document.getElementById('app')!;
const toggle = document.getElementById('shadow') as HTMLInputElement;
const $ = (id: string) => document.getElementById(id) ?? tree.getElementById(id)!;
const delay = $('delay') as HTMLSelectElement;
const controls = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
let mode = 'bug';
let latest: Report | undefined;
const args = new URLSearchParams(location.search);
const content = Array.from(app.childNodes);
const host = document.createElement('archive-search');
host.style.display = 'contents';
const tree = host.attachShadow({ mode: 'open' });
tree.append(document.querySelector('style')!.cloneNode(true));
function mount() {
  if (toggle.checked) {
    tree.append(...content);
    app.replaceChildren(host);
  } else app.replaceChildren(...content);
}
toggle.checked = args.has('shadow');
toggle.onchange = () => {
  mount();
  reset();
};
mount();
const network = location.hostname === 'archive.test' && args.has('network');
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function display(view: string) {
  for (const state of ['empty', 'results', 'loading']) $(state).hidden = state !== view;
}
function badge(id: string, value: string) {
  const el = $(id);
  el.textContent = value;
  el.className = 'result ' + value.toLowerCase();
}
function reset() {
  $('app').dataset.done = 'false';
  $('query').textContent = mode === 'empty' ? 'lunar violin' : 'solar';
  $('expected').textContent = mode === 'empty' ? 'No results returned' : '32 results returned';
  display('results');
  $('live').textContent = 'READY';
  badge('final', 'READY');
  badge('transition', 'READY');
  for (const id of ['duration', 'frames', 'samples']) $(id).textContent = '—';
  $('end').textContent = 'Response';
  $('interval').style.width = '0';
  $('explain').textContent = 'Run the search to record a transition in this browser.';
  $('explain').className = 'note';
  ($('save') as HTMLButtonElement).disabled = true;
  ($('save-html') as HTMLButtonElement).disabled = true;
}
for (const button of controls)
  button.onclick = () => {
    mode = button.dataset.mode!;
    for (const b of controls) b.setAttribute('aria-pressed', String(b === button));
    reset();
  };
delay.onchange = reset;
async function run() {
  reset();
  const buttons = document.querySelectorAll<HTMLButtonElement>('button:not(#save):not(#save-html)');
  buttons.forEach((b) => (b.disabled = true));
  toggle.disabled = true;
  delay.disabled = true;
  const probe = install({
    name: 'Archive search · ' + mode,
    visibility: 'viewport',
    ...(toggle.checked ? { shadowDom: 'open' as const } : {}),
    maxEpisodes: 30,
    rules: [
      neverVisible('#empty', {
        when: attribute('#app', 'aria-busy', 'true'),
        label: 'No empty state while loading',
      }),
    ],
  });
  try {
    $('app').setAttribute('aria-busy', 'true');
    $('live').textContent = 'BUSY';
    display('loading');
    badge('final', 'WAIT');
    badge('transition', 'WAIT');
    $('explain').textContent = 'Waiting for the search response…';
    probe.mark('Start search');
    const pending = network
      ? fetch('/api/search').then((r) => r.json() as Promise<{ total: number }>)
      : wait(Number(delay.value)).then(() => ({ total: mode === 'empty' ? 0 : 32 }));
    // The defect clears the old data before the response is ready.
    if (mode === 'bug') {
      await nextFrame();
      if (!network) await wait(Number(delay.value) * 0.16);
      display('empty');
    }
    const data = await pending;
    if (!network && mode === 'bug' && Number(delay.value) >= 120) await nextFrame();
    $('app').setAttribute('aria-busy', 'false');
    display(data.total ? 'results' : 'empty');
    probe.mark('Response received');
    $('live').textContent = 'DONE';
    await nextFrame();
    const report = probe.end();
    const rule = report.rules[0]!;
    const hit = rule.episodes[0];
    latest = report;
    const bad = rule.violations > 0;
    badge('final', data.total === (mode === 'empty' ? 0 : 32) ? 'PASS' : 'FAIL');
    badge('transition', bad ? 'FAIL' : 'PASS');
    $('duration').textContent = Math.round(hit?.durationMs ?? 0) + ' ms';
    $('frames').textContent = String(hit?.frames ?? 0);
    $('samples').textContent = String(report.stats.samples);
    $('end').textContent = Math.round(report.durationMs) + ' ms · End';
    $('interval').style.left = ((hit?.startMs ?? 0) / report.durationMs) * 100 + '%';
    $('interval').style.width = ((hit?.durationMs ?? 0) / report.durationMs) * 100 + '%';
    $('explain').className = 'note ' + (bad ? 'fail' : 'pass');
    $('explain').textContent = bad
      ? 'The search finished correctly, but “No results found” appeared while the request was pending.'
      : mode === 'empty'
        ? 'The empty state appeared after the response. That is a valid result.'
        : hit
          ? 'The DOM changed between frame samples. There was no frame evidence.'
          : 'No empty state was sampled during the request.';
    ($('save') as HTMLButtonElement).disabled = false;
    ($('save-html') as HTMLButtonElement).disabled = false;
    $('app').dataset.done = 'true';
  } catch {
    $('explain').textContent = 'Search failed. Run it again to collect a complete observation.';
    $('app').setAttribute('aria-busy', 'false');
  } finally {
    probe.end();
    buttons.forEach((b) => (b.disabled = false));
    toggle.disabled = false;
    delay.disabled = false;
  }
}
$('run').onclick = run;
function download(html: boolean) {
  if (!latest) return;
  const url = URL.createObjectURL(
    new Blob([html ? renderHtml(latest) : JSON.stringify(latest, null, 2)], {
      type: html ? 'text/html' : 'application/json',
    }),
  );
  const link = document.createElement('a');
  link.download = html ? 'pw-between-search.html' : 'pw-between-search.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('save').onclick = () => download(false);
$('save-html').onclick = () => download(true);
reset();
if (!network && !args.has('manual')) void run();
