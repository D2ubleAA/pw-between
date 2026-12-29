import type { Episode, Report, RuleResult } from './types.js';

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}
function integer(n: unknown): boolean {
  return finite(n) && Number.isSafeInteger(n);
}
function string(s: unknown): s is string {
  return typeof s === 'string' && !!s.trim();
}
function validEpisode(e: Episode, duration: number) {
  const sources = ['start', 'mutation', 'event', 'frame', 'mark', 'end'];
  return (
    e &&
    finite(e.startMs) &&
    finite(e.endMs) &&
    finite(e.durationMs) &&
    e.endMs <= duration &&
    e.endMs >= e.startMs &&
    Math.abs(e.endMs - e.startMs - e.durationMs) < 0.002 &&
    integer(e.samples) &&
    e.samples >= 1 &&
    integer(e.frames) &&
    e.frames <= e.samples &&
    typeof e.qualified === 'boolean' &&
    sources.includes(e.startSource) &&
    sources.includes(e.endSource) &&
    ['predicate', 'out-of-order', 'missing-step'].includes(e.reason)
  );
}
function validRule(r: RuleResult, duration: number) {
  return (
    r &&
    string(r.label) &&
    ['never', 'always', 'sequence'].includes(r.kind) &&
    ['error', 'warning'].includes(r.severity) &&
    integer(r.minFrames) &&
    finite(r.minMs) &&
    integer(r.violations) &&
    integer(r.observations) &&
    r.violations <= r.observations &&
    integer(r.omitted) &&
    Array.isArray(r.episodes) &&
    r.observations === r.episodes.length + r.omitted &&
    r.episodes.every(
      (e) =>
        validEpisode(e, duration) &&
        e.qualified === (e.frames >= r.minFrames && e.durationMs >= r.minMs),
    ) &&
    r.episodes.filter((e) => e.qualified).length <= r.violations &&
    r.episodes.filter((e) => e.qualified).length + r.omitted >= r.violations &&
    Array.isArray(r.steps) &&
    r.steps.every((t) => t === null || (finite(t) && t <= duration))
  );
}
function validTrace(r: Report) {
  const id = r.trace?.id;
  if (
    r.trace !== undefined &&
    (!r.trace ||
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
      !integer(r.trace.emitted) ||
      r.trace.emitted > 256 ||
      !integer(r.trace.skipped))
  )
    return false;
  const markers = new Map<string, number>();
  if (r.trace) {
    if (!Array.isArray(r.trace.markers) || r.trace.markers.length !== r.trace.emitted) return false;
    for (const m of r.trace.markers) {
      if (
        !m ||
        !integer(m.rule) ||
        m.rule < 1 ||
        m.rule > r.rules.length ||
        !integer(m.violation) ||
        m.violation < 1 ||
        m.violation > r.rules[m.rule - 1]!.violations ||
        !finite(m.atMs) ||
        m.atMs > r.durationMs
      )
        return false;
      const key = 'pw-between:' + id + ':r' + m.rule + '-v' + m.violation;
      if (markers.has(key)) return false;
      markers.set(key, m.atMs);
    }
  }
  const seen = new Set<string>();
  let total = 0;
  for (const [index, rule] of r.rules.entries()) {
    total += rule.violations;
    for (const e of rule.episodes) {
      if (e.trace === undefined) continue;
      if (
        !id ||
        !e.qualified ||
        !e.trace ||
        !finite(e.trace.atMs) ||
        e.trace.atMs < e.startMs ||
        e.trace.atMs > e.endMs
      )
        return false;
      const key = e.trace.marker;
      const prefix = 'pw-between:' + id + ':r' + (index + 1) + '-v';
      if (
        typeof key !== 'string' ||
        !key.startsWith(prefix) ||
        seen.has(key) ||
        markers.get(key) !== e.trace.atMs
      )
        return false;
      const n = key.slice(prefix.length);
      if (!/^[1-9]\d*$/.test(n) || Number(n) > rule.violations) return false;
      seen.add(key);
    }
  }
  return !r.trace || (seen.size <= r.trace.emitted && r.trace.emitted + r.trace.skipped === total);
}
export function validate(r: Report) {
  const s = r?.stats;
  if (
    !r ||
    r.schemaVersion !== 1 ||
    !string(r.name) ||
    !['passed', 'failed', 'incomplete'].includes(r.status) ||
    !finite(r.durationMs) ||
    !s ||
    ![s.samples, s.frames, s.mutations, s.mutationBatches, s.events].every(integer) ||
    !finite(s.longestFrameGapMs) ||
    typeof s.hidden !== 'boolean' ||
    !Array.isArray(r.notes) ||
    !r.notes.every(string) ||
    !Array.isArray(r.marks) ||
    !r.marks.every((m) => m && string(m.label) && finite(m.atMs) && m.atMs <= r.durationMs) ||
    !Array.isArray(r.rules) ||
    !r.rules.every((rule) => validRule(rule, r.durationMs)) ||
    !validTrace(r) ||
    (r.visibility !== undefined && r.visibility !== 'layout') ||
    (r.shadowDom !== undefined && r.shadowDom !== 'open') ||
    (r.status !== 'incomplete' &&
      (!r.rules.length ||
        s.samples < 2 ||
        (r.status === 'failed') !==
          r.rules.some((rule) => rule.violations && rule.severity === 'error'))) ||
    (r.capture !== undefined &&
      (!r.capture ||
        !['saved', 'unavailable'].includes(r.capture.outcome) ||
        !finite(r.capture.requestedAtMs) ||
        (r.capture.completedAtMs !== null && !finite(r.capture.completedAtMs))))
  ) {
    throw new Error('Invalid or inconsistent pw-between report (expected schema version 1)');
  }
  return r;
}

export function parseReport(json: string): Report {
  return validate(JSON.parse(json.replace(/^\uFEFF/, '')) as Report);
}
function quantity(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}
const ms = (n: number) => n.toFixed(1) + ' ms';
export function safe(value: string) {
  return value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ');
}
export function formatReport(report: Report) {
  const r = validate(report);
  const summary = [
    `[pw-between] ${r.status.toUpperCase()}  ${safe(r.name)}  ·  ${ms(r.durationMs)}  ·  ${quantity(r.stats.frames, 'frame')}`,
  ];
  for (const rule of r.rules) {
    if (!rule.violations) continue;
    const first = rule.episodes.find((e) => e.qualified);
    summary.push(
      `  ${rule.severity}  ${safe(rule.label)}  ×${rule.violations}` +
        (first
          ? `  at +${ms(first.startMs)} for ~${ms(first.durationMs)} (${quantity(first.frames, 'frame')}, ${first.reason})`
          : ''),
    );
  }
  if (r.trace)
    summary.push(
      '  Trace  pw-between:' + r.trace.id + '  ·  ' + quantity(r.trace.emitted, 'marker'),
    );
  return [...summary, ...r.notes.map((n) => '  ' + safe(n))].join('\n');
}

export function esc(value: string) {
  return safe(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

/** Render a portable, script-free timeline. Reports never embed screenshots. */
export function renderHtml(report: Report) {
  const r = validate(report);
  const pct = (n: number) => ((100 * n) / Math.max(r.durationMs, 0.001)).toFixed(4) + '%';
  const total = r.rules.reduce((sum, rule) => sum + rule.violations, 0);
  const marks = r.marks
    .map((m) => `<i class="marker" style="left:${pct(m.atMs)}" title="${esc(m.label)}"></i>`)
    .join('');
  const rows = r.rules
    .map((rule, index) => {
      const bars = rule.episodes
        .map(
          (e) =>
            `<i class="bar ${e.qualified ? rule.severity : 'ignored'}" style="left:${pct(e.startMs)};width:${pct(e.durationMs)}" title="+${ms(e.startMs)} · ${ms(e.durationMs)}"></i>`,
        )
        .join('');
      const stepDots = rule.steps
        .map((t, i) =>
          t === null ? '' : `<i class="step" style="left:${pct(t)}" title="Step ${i + 1}"></i>`,
        )
        .join('');
      const color = rule.violations ? rule.severity : 'ok';
      const details = rule.episodes
        .map(
          (e) =>
            `<tr><td>+${ms(e.startMs)} → +${ms(e.endMs)}</td><td>${ms(e.durationMs)}</td><td>${e.samples} / ${e.frames}</td><td>${e.startSource} → ${e.endSource}</td><td>${e.qualified ? e.reason : 'below threshold'}${e.trace ? `<br><code>${esc(e.trace.marker)} · +${ms(e.trace.atMs)}</code>` : ''}</td></tr>`,
        )
        .join('');
      return `<details ${rule.violations ? 'open' : ''}><summary><span class="num">${(index + 1).toString().padStart(2, '0')}</span>
   <b>${esc(rule.label)}</b><span class="result ${color}">${rule.violations ? rule.violations + ' ' + rule.severity + (rule.violations === 1 ? '' : 's') : r.status === 'incomplete' ? 'partial' : 'clear'} </span>
   <span class="track">${marks}${bars}${stepDots}</span></summary>
   <div class="detail">${rule.kind === 'sequence' ? 'Sequence · ' + rule.steps.map((t, i) => 'Step ' + (i + 1) + ' ' + (t === null ? 'unreached' : '+' + ms(t))).join(' / ') : `${rule.kind} · threshold ${rule.minFrames} frame${rule.minFrames === 1 ? '' : 's'} and ${ms(rule.minMs)}`}
   ${rule.omitted ? ' · ' + rule.omitted + ' more observations omitted' : ''}
   ${details ? `<div class="scroll"><table><thead><tr><th>Interval</th><th>Duration</th><th>Samples / frames</th><th>Boundaries</th><th>Evidence</th></tr></thead><tbody>${details}</tbody></table></div>` : ''}</div></details>`;
    })
    .join('');
  const metrics = [
    ['Window', ms(r.durationMs)],
    ['Animation frames', r.stats.frames],
    ['DOM batches', r.stats.mutationBatches],
    ['Longest frame gap', ms(r.stats.longestFrameGapMs)],
  ];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<title>${esc(r.name)} · pw-between</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f7f5;color:#182722;font:15px/1.5 system-ui,sans-serif}
main{width:min(1080px,94%);margin:auto;padding:36px 0}header,section,.metrics,summary,.legend{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header{justify-content:space-between;font:600 16px monospace} .logo{color:#176857}.logo strong{display:inline-block;background:#153e34;border-radius:6px;color:#75efbe;padding:4px 8px}
.status,.result{font:600 12px monospace;border-radius:6px;padding:6px 10px;text-transform:uppercase}
.error,.failed{color:#a12720;background:#ffe4dd}.ok,.passed{background:#d6f5e9;color:#115743}.warning,.incomplete{color:#804608;background:#fff0c8}
h1{font-size:clamp(28px,5vw,56px);letter-spacing:-.04em;margin:28px 0 0;overflow-wrap:anywhere;line-height:1.13}
code,.note{overflow-wrap:anywhere}p,.num,.detail,footer{color:#4b625b}h2{font-size:20px;margin:0}section{justify-content:space-between;margin:32px 0 14px}
.metrics,article{background:white;border:1px solid #dce5df;border-radius:14px;overflow:hidden}.metrics{margin-top:24px;padding:22px;gap:18px}
.metrics div{flex:1 1 155px;font-size:13px;color:#526960}.metrics strong{color:#1c342d;display:block;font:600 26px monospace;letter-spacing:-.04em}
summary{cursor:pointer;padding:18px 22px;list-style:none}summary b{flex:1;overflow-wrap:anywhere}
summary::after{content:'+';font:20px monospace}details[open] summary::after{content:'−'}details+details{border-top:1px solid #e1e9e5}
.track{order:1;flex:1 0 100%;height:28px;position:relative;background:repeating-linear-gradient(90deg,#d9e3dd 0 1px,transparent 1px 10%),#f0f4f2;border-radius:5px;overflow:hidden}
.track i{position:absolute;height:100%}.track .marker{border-left:1px dashed #647d75}.track .bar{top:5px;height:18px;min-width:3px;border-radius:3px;transform:translateX(-1px)}
.bar.error{background:#d94336}.bar.warning{background:#d9951f}.ignored{background:#869b94}.step{background:#16715b;width:5px;transform:translateX(-4px)}
.legend,.num,.detail,.marks{font:12px/1.6 monospace}.legend{gap:10px}.legend i{width:9px;height:9px;border-radius:2px;display:inline-block}.detail{padding:0 22px 18px}
.scroll{overflow:auto}table{width:100%;margin-top:12px;text-align:left;border-collapse:collapse;white-space:nowrap}th,td{padding:8px 14px 8px 0;border-top:1px solid #edf0ed}
.marks{list-style:none;padding:0;display:flex;gap:10px;flex-wrap:wrap}.marks li{padding:6px 10px;background:#e4ece8;border-radius:5px;overflow-wrap:anywhere}
footer{font-size:13px;margin:26px 0}footer p{margin:6px 0}.note{border-left:3px solid #d9951f;padding:4px 12px}
@media(max-width:580px){main{padding-top:18px}.metrics div{flex-basis:40%}.metrics strong{font-size:20px}summary{gap:8px;padding:14px}.detail{padding:0 14px 14px}.num{display:none}}
</style></head>
<body><main>
<header><span class="logo"><strong>[·]</strong> pw-between</span><span class="status ${r.status}">${r.status}</span></header>
<h1>${esc(r.name)}</h1>
<p>${quantity(r.rules.length, 'rule')} · ${quantity(total, 'violation')} · ${quantity(r.stats.samples, 'sample')} · ${quantity(r.stats.mutations, 'DOM mutation')}</p>
${r.trace ? `<p class="note">Trace Viewer · Console <code>pw-between:${esc(r.trace.id)}</code> · ${quantity(r.trace.emitted, 'marker')} · ${r.trace.skipped} skipped</p>` : ''}
${r.shadowDom ? '<p>Includes open shadow roots</p>' : ''}
${r.visibility ? '<p>Layout visibility mode</p>' : ''}
<div class="metrics">${metrics.map(([label, value]) => `<div>${label}<strong>${value}</strong></div>`).join('')}</div>
<section><h2>Transition timeline</h2><div class="legend"><i style="background:#d94336"></i>Error <i style="background:#d9951f"></i>Warning <i class="ignored"></i>Below threshold <i style="background:#16715b"></i>Step</div></section>
<p class="num">0 ms <span style="float:right">${ms(r.durationMs)}</span></p>
<article>${rows || '<p class="detail">No rule data was recovered.</p>'}</article>
<ul class="marks">${r.marks.map((m) => `<li>+${ms(m.atMs)} · ${esc(m.label)}</li>`).join('')}</ul>
${r.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
<footer>${r.capture ? `<p>Screenshot ${r.capture.outcome} · requested at +${ms(r.capture.requestedAtMs)}${r.capture.completedAtMs === null ? '' : ' · completed at +' + ms(r.capture.completedAtMs)}. A later capture may show a different state.</p>` : ''}
<p>Expand a row to inspect the evidence. Times are observations relative to the start of the watch.</p>
<p>Animation frames are sampled before paint. Neither a DOM mutation nor a frame sample proves a pixel was displayed.</p></footer>
</main></body></html>`.replace(/[ \t]+$/gm, '');
}
