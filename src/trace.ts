import type { Report } from './types.js';
import { esc, safe, renderHtml, validate } from './report.js';

export interface TraceAction {
  callId: string;
  api: string;
  startTime: number;
  endTime: number;
}
export interface TraceMatch {
  marker: string;
  rule: string;
  violation: number;
  /** Monotonic time in the Playwright trace. Null means missing or ambiguous. */
  traceTime: number | null;
  /** Watch-relative qualification time, even if the detailed interval was omitted. */
  atMs: number;
  actions: TraceAction[];
}
export interface TraceCorrelation {
  id: string;
  name: string;
  status: 'matched' | 'partial' | 'unmatched';
  startTime: number | null;
  endTime: number | null;
  skipped: number;
  matches: TraceMatch[];
}

const limit = 128 * 1024 * 1024;
type Event = Record<string, unknown>;
function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function token(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_@.-]{1,128}$/.test(value);
}
function decode(line: string): Event {
  try {
    const data = JSON.parse(line);
    if (data && typeof data.type === 'string') return data;
  } catch {
    /* Do not echo raw trace content in diagnostics. */
  }
  throw new Error('Invalid event in Playwright trace');
}

interface Hit {
  stream: number;
  time: number;
  actions: TraceAction[];
}
/**
 * Read only the trace event streams. Each Playwright context has its own action
 * intervals. Never join actions from another stream or infer missing markers.
 */
async function readArchive(path: string, wanted: Set<string>) {
  const { openPromise } = await import('yauzl').catch(() => {
    throw new Error(
      'ZIP trace correlation requires the optional reader. Run npm install -D yauzl@^3.4.0',
    );
  });
  const zip = await openPromise(path, { autoClose: false, strictFileNames: true });
  const found = new Map<string, Hit | null>();
  let streams = 0;
  let bytes = 0;
  let entries = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      if (++entries > 100000) throw new Error('Too many ZIP entries');
      if (!entry.fileName.endsWith('.trace')) continue;
      streams++;
      if (entry.uncompressedSize > limit - bytes)
        throw new Error('Trace event streams exceed 128 MiB');
      const calls = new Map<string, TraceAction>();
      const hits = new Map<string, Hit>();
      function read(line: string) {
        if (!line.trim()) return;
        const e = decode(line);
        if (
          e.type === 'console' &&
          typeof e.text === 'string' &&
          wanted.has(e.text) &&
          time(e.time)
        ) {
          if (found.has(e.text)) found.set(e.text, null);
          else {
            const hit: Hit = { stream: streams, time: e.time, actions: [] };
            hits.set(e.text, hit);
            found.set(e.text, hit);
          }
        }
        if (!token(e.callId)) return;
        if (e.type === 'before' && time(e.startTime) && token(e.class) && token(e.method)) {
          if (calls.size >= 100000) throw new Error('Too many trace actions');
          calls.set(e.callId, {
            callId: e.callId,
            api: e.class + '.' + e.method,
            startTime: e.startTime,
            endTime: -1,
          });
        } else if (e.type === 'after' && time(e.endTime)) {
          const action = calls.get(e.callId);
          if (action) action.endTime = e.endTime;
        }
      }
      const stream = await zip.openReadStreamPromise(entry);
      stream.setEncoding('utf8');
      let tail = '';
      for await (const chunk of stream) {
        bytes += Buffer.byteLength(chunk);
        if (bytes > limit) throw new Error('Trace event streams exceed 128 MiB');
        const lines = (tail + chunk).split('\n');
        tail = lines.pop()!;
        for (const line of lines) read(line);
      }
      read(tail);
      for (const hit of hits.values()) {
        for (const action of calls.values()) {
          if (action.startTime <= hit.time && hit.time <= action.endTime) {
            hit.actions.push(action);
            if (hit.actions.length > 128) throw new Error('Too many overlapping trace actions');
          }
        }
        hit.actions.sort((a, b) => b.startTime - a.startTime);
      }
    }
  } finally {
    zip.close();
  }
  if (!streams) throw new Error('No Playwright .trace event streams in the ZIP');
  return found;
}

/** Match a saved observation to an existing Playwright trace without modifying either. */
export async function correlateTrace(report: Report, path: string): Promise<TraceCorrelation> {
  const r = validate(report);
  const trace = r.trace;
  if (!trace)
    throw new Error('This report has no trace markers. Record a new observation with trace: true.');
  const prefix = 'pw-between:' + trace.id + ':';
  const matches: TraceMatch[] = trace.markers.map((m) => ({
    marker: prefix + 'r' + m.rule + '-v' + m.violation,
    rule: r.rules[m.rule - 1]!.label,
    violation: m.violation,
    atMs: m.atMs,
    traceTime: null,
    actions: [],
  }));
  const start = prefix + 'start',
    end = prefix + 'end';
  const hits = await readArchive(path, new Set([start, end, ...matches.map((m) => m.marker)]));
  const startTime = hits.get(start)?.time ?? null,
    endTime = hits.get(end)?.time ?? null;
  let count = 0;
  for (const match of matches) {
    const hit = hits.get(match.marker);
    const stream = hits.get(start)?.stream ?? hits.get(end)?.stream;
    if (
      !hit ||
      (stream !== undefined && hit.stream !== stream) ||
      (startTime !== null && hit.time < startTime) ||
      (endTime !== null && hit.time > endTime)
    )
      continue;
    match.traceTime = hit.time;
    match.actions = hit.actions;
    count++;
  }
  const complete =
    startTime !== null &&
    endTime !== null &&
    startTime <= endTime &&
    hits.get(start)?.stream === hits.get(end)?.stream &&
    count === trace.emitted &&
    trace.skipped === 0 &&
    count === matches.length;
  const status = complete
    ? 'matched'
    : count || startTime !== null || endTime !== null
      ? 'partial'
      : 'unmatched';
  return {
    id: trace.id,
    name: r.name,
    status,
    startTime,
    endTime,
    skipped: trace.skipped,
    matches,
  };
}

export function formatTrace(result: TraceCorrelation): string {
  return [
    '[pw-between] ' +
      result.status.toUpperCase() +
      '  ' +
      safe(result.name) +
      '  ·  ' +
      safe(result.id),
    ...result.matches.map(
      (m) =>
        '  ' +
        safe(m.marker) +
        '  ' +
        safe(m.rule) +
        '  ' +
        (m.traceTime === null
          ? 'missing or ambiguous'
          : m.traceTime.toFixed(1) +
            ' ms  ' +
            (m.actions.map((a) => safe(a.api) + ' ' + safe(a.callId)).join(', ') ||
              'between recorded calls')),
    ),
    ...(result.skipped ? ['  Skipped markers: ' + result.skipped] : []),
  ].join('\n');
}
export function renderTraceHtml(report: Report, result: TraceCorrelation): string {
  if (!report.trace || report.trace.id !== result.id)
    throw new Error('Correlation belongs to another observation');
  const rows = result.matches
    .map(
      (m) =>
        `<tr><td>${esc(m.rule)} · #${esc(String(m.violation))}<br><code>${esc(m.marker)}</code></td><td>${'+' + m.atMs.toFixed(1) + ' ms'}</td><td>${m.traceTime === null ? 'Missing or ambiguous' : m.traceTime.toFixed(1) + ' ms'}</td><td>${m.actions.map((a) => esc(a.api) + ' · ' + esc(a.callId)).join('<br>') || (m.traceTime === null ? '—' : 'Between recorded calls')}</td></tr>`,
    )
    .join('');
  const panel = `<section><h2>Playwright trace · ${esc(result.status)}</h2></section>
  <div class="scroll"><table><thead><tr><th>Rule and console marker</th><th>Watch</th><th>Trace</th><th>Overlapping actions</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p>Watch times are relative to observation start. Trace times use the recording clock. Overlap in one trace stream shows when calls were active. Concurrent pages can share a stream.</p>`;
  return renderHtml(report).replace('<footer>', () => panel + '<footer>');
}
