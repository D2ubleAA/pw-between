import type {
  Condition,
  Episode,
  Probe,
  ProbeOptions,
  Report,
  RuleResult,
  Trigger,
} from './types.js';

/**
 * Playwright serializes this function into the target document. All dependencies
 * must live in this closure. Nothing is installed on window or sent over the wire
 * on each frame.
 */
export function install(config: ProbeOptions): Probe {
  const round = (ms: number) => Math.round(ms * 1000) / 1000;
  let started = performance.now();
  const now = () => round(performance.now() - started);
  const matches = new Map<string, Element[]>();
  const rendered = new Map<Element, boolean>();
  // Do not patch attachShadow. A host can gain a root without a document mutation,
  // so discover open roots on frame, mark and boundary samples as well.
  const deep = config.shadowDom === 'open';
  const roots = new Map<ShadowRoot, MutationObserver>();
  const observerOptions = { subtree: true, attributes: true, childList: true, characterData: true };
  function refreshRoots() {
    const connected = new Set<ShadowRoot>();
    const pending: Array<Document | ShadowRoot> = [document];
    for (const scope of pending) {
      for (const node of scope.querySelectorAll('*')) {
        const root = node.shadowRoot;
        if (!(root instanceof ShadowRoot)) continue;
        connected.add(root);
        pending.push(root);
        if (roots.has(root)) continue;
        const listener = new MutationObserver(record);
        listener.observe(root, observerOptions);
        roots.set(root, listener);
        for (const type of events) root.addEventListener(type, localEvent, true);
      }
    }
    for (const root of roots.keys()) if (!connected.has(root)) disconnect(root);
  }
  function disconnect(root: ShadowRoot) {
    roots.get(root)?.disconnect();
    for (const type of events) root.removeEventListener(type, localEvent, true);
    roots.delete(root);
  }
  function parent(el: Element): Element | null {
    if (!deep) return el.parentElement;
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  }
  function isDisabled(el: Element) {
    if (!deep)
      return (
        el.matches(':disabled') ||
        el.closest('[aria-disabled]')?.getAttribute('aria-disabled') === 'true'
      );
    if (el.matches(':disabled')) return true;
    for (let node: Element | null = el; node; node = parent(node)) {
      if (node.hasAttribute('aria-disabled')) return node.getAttribute('aria-disabled') === 'true';
    }
    return false;
  }
  function hasFocus(el: Element) {
    if (!deep) return el.contains(document.activeElement);
    let focus = document.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    for (let node = focus; node; node = parent(node)) if (node === el) return true;
    return false;
  }
  const query = (selector: string) => {
    let elements = matches.get(selector);
    if (!elements) {
      elements = Array.from(document.querySelectorAll(selector));
      for (const root of roots.keys()) {
        for (const el of root.querySelectorAll(selector)) elements.push(el);
      }
      matches.set(selector, elements);
    }
    return elements;
  };
  function visible(el: Element) {
    if (rendered.has(el)) return rendered.get(el)!;
    const rect = el.getBoundingClientRect();
    let yes = rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === 'visible';
    if (config.visibility === 'viewport') {
      yes =
        yes &&
        rect.left < innerWidth &&
        rect.top < innerHeight &&
        rect.right > 0 &&
        rect.bottom > 0;
      for (let current: Element | null = el; yes && current; current = parent(current)) {
        if (Number(getComputedStyle(current).opacity) === 0) yes = false;
      }
    }
    rendered.set(el, yes);
    return yes;
  }
  // Resolve each selector at every sample, even after a framework replaces a node.
  // Eager validation ensures an invalid selector in a guarded branch fails before the action.
  function compile(c: Condition): () => boolean {
    if ('selector' in c) query(c.selector);
    switch (c.kind) {
      case 'visible':
        return () => query(c.selector).some(visible);
      case 'attached':
        return () => query(c.selector).length > 0;
      case 'count':
        return () => {
          const n = query(c.selector).length;
          return n >= c.min && (c.max === null || n <= c.max);
        };
      case 'disabled':
        return () => {
          const nodes = query(c.selector);
          return nodes.length > 0 && nodes.every(isDisabled);
        };
      case 'focus':
        return () => query(c.selector).some(hasFocus);
      case 'attribute':
        return () =>
          query(c.selector).some((el) =>
            c.value === null ? el.hasAttribute(c.name) : el.getAttribute(c.name) === c.value,
          );
      case 'text': {
        const pattern =
          c.flags === null ? null : new RegExp(c.pattern, c.flags.replace(/[gy]/g, ''));
        return () =>
          query(c.selector).some((el) => {
            const value = el.textContent ?? '';
            return pattern ? pattern.test(value) : value.includes(c.pattern);
          });
      }
      case 'not': {
        const condition = compile(c.condition);
        return () => !condition();
      }
      case 'and':
      case 'or': {
        const children = c.conditions.map(compile);
        return c.kind === 'and'
          ? () => children.every((test) => test())
          : () => children.some((test) => test());
      }
    }
  }
  function checksVisibility(c: Condition): boolean {
    if (c.kind === 'visible') return true;
    if (c.kind === 'not') return checksVisibility(c.condition);
    return 'conditions' in c && c.conditions.some(checksVisibility);
  }
  let wake!: (time: number | null) => void;
  const first = new Promise<number | null>((resolve) => {
    wake = resolve;
  });
  const report: Report = {
    schemaVersion: 1,
    name: config.name,
    status: 'passed',
    durationMs: 0,
    stats: {
      samples: 0,
      frames: 0,
      mutationBatches: 0,
      mutations: 0,
      events: 0,
      longestFrameGapMs: 0,
      hidden: document.hidden,
    },
    rules: [],
    marks: [],
    notes: [],
  };
  if (deep) report.shadowDom = 'open';
  if (config.visibility === 'layout') report.visibility = 'layout';
  if (config.traceId) report.trace = { id: config.traceId, emitted: 0, skipped: 0, markers: [] };
  function emit(suffix: string) {
    const trace = report.trace;
    if (!trace) return;
    const marker = 'pw-between:' + trace.id + ':' + suffix;
    try {
      console.debug(marker);
      return marker;
    } catch {
      return;
    }
  }
  const checks = config.rules.map((rule, i) => {
    const ordered = rule.kind === 'sequence';
    const layout =
      !ordered &&
      (checksVisibility(rule.condition) || !!(rule.when && checksVisibility(rule.when)));
    const result: RuleResult = {
      kind: rule.kind,
      label: rule.label ?? 'Rule ' + (i + 1),
      severity: rule.severity ?? 'error',
      minMs: ordered ? 0 : (rule.minMs ?? 0),
      minFrames: ordered ? 0 : (rule.minFrames ?? (layout ? 1 : 0)),
      episodes: [],
      violations: 0,
      observations: 0,
      omitted: 0,
      steps: ordered ? rule.steps.map(() => null) : [],
    };
    report.rules.push(result);
    let active: Episode | undefined;
    function advance(
      time: number,
      src: Trigger,
      bad: boolean,
      reason: Episode['reason'] = 'predicate',
    ) {
      if (!active && bad) {
        active = {
          reason,
          startMs: time,
          endMs: time,
          durationMs: 0,
          startSource: src,
          endSource: src,
          qualified: false,
          frames: 0,
          samples: 0,
        };
        result.observations++;
      }
      if (!active) return;
      active.endSource = src;
      active.endMs = time;
      active.durationMs = round(time - active.startMs);
      if (bad) {
        active.samples++;
        if (src === 'frame') active.frames++;
      }
      if (
        !active.qualified &&
        active.durationMs >= result.minMs &&
        active.frames >= result.minFrames
      ) {
        active.qualified = true;
        result.violations++;
        if (report.trace) {
          const trace = report.trace;
          const marker =
            trace.emitted + trace.skipped < 256
              ? emit('r' + (i + 1) + '-v' + result.violations)
              : undefined;
          if (marker) {
            active.trace = { marker, atMs: time };
            trace.emitted++;
            trace.markers.push({ rule: i + 1, violation: result.violations, atMs: time });
          } else trace.skipped++;
        }
        wake(time);
      }
      if (!bad || src === 'end') {
        // Preserve the first qualifying episode, even when noise filled the budget.
        if (result.episodes.length < config.maxEpisodes) result.episodes.push(active);
        else {
          result.omitted++;
          if (active.qualified) {
            const index = result.episodes.findIndex((e) => !e.qualified);
            if (index !== -1) {
              result.episodes.splice(index, 1);
              result.episodes.push(active);
            }
          }
        }
        active = undefined;
      }
    }
    if (rule.kind === 'sequence') {
      const steps = rule.steps.map(compile);
      let index = 0;
      let invalid = false;
      return (time: number, src: Trigger) => {
        if (index === steps.length || invalid) return;
        if (steps[index]!()) result.steps[index++] = time;
        else if (rule.strict && steps.slice(index + 1).some((test) => test())) {
          invalid = true;
          advance(time, src, true, 'out-of-order');
          advance(time, src, false);
        }
        if (src === 'end' && index < steps.length && !invalid)
          advance(time, src, true, 'missing-step');
      };
    }
    const test = compile(rule.condition);
    const enabled = rule.when ? compile(rule.when) : () => true;
    return (time: number, src: Trigger) =>
      advance(time, src, enabled() && (rule.kind === 'never' ? test() : !test()));
  });

  let stopped = false;
  let lastFrame = 0;
  let raf = 0;
  const stats = report.stats;
  function sample(src: Trigger) {
    if (stopped) return;
    const time = now();
    stats.samples++;
    if (src === 'frame' || src === 'end')
      stats.longestFrameGapMs = Math.max(stats.longestFrameGapMs, round(time - lastFrame));
    if (src === 'frame') {
      stats.frames++;
      lastFrame = time;
    }
    if (src === 'event') stats.events++;
    if (document.hidden) stats.hidden = true;
    matches.clear();
    rendered.clear();
    if (deep) refreshRoots();
    for (const check of checks) check(time, src);
    matches.clear();
    rendered.clear();
  }
  function record(batch: MutationRecord[]) {
    if (!batch.length || stopped) return;
    stats.mutationBatches++;
    stats.mutations += batch.length;
    sample('mutation');
  }
  const observer = new MutationObserver(record);
  const events = ['focusin', 'input', 'change', 'toggle', 'visibilitychange'];
  const event = () => sample('event');
  // Composed events are already captured on document.
  const localEvent = (e: Event) => {
    if (!e.composed) sample('event');
  };
  function tick() {
    if (!stopped) {
      sample('frame');
      raf = requestAnimationFrame(tick);
    }
  }
  started = performance.now();
  emit('start');
  try {
    sample('start');
  } catch (error) {
    for (const root of roots.keys()) disconnect(root);
    throw error;
  }
  observer.observe(document, observerOptions);
  for (const type of events) document.addEventListener(type, event, true);
  raf = requestAnimationFrame(tick);
  return {
    mark(label) {
      if (stopped) throw new Error('Already stopped');
      if (report.marks.length >= 256) throw new Error('Too many marks (maximum 256)');
      report.marks.push({ label, atMs: now() });
      sample('mark');
    },
    wait: () => first,
    now,
    end() {
      if (stopped) return report;
      try {
        record(observer.takeRecords());
        for (const listener of roots.values()) record(listener.takeRecords());
        sample('end');
        emit('end');
        if (report.trace?.skipped)
          report.notes.push(
            'Some trace markers were skipped. Check the console and marker budget.',
          );
        report.durationMs = now();
        if (report.rules.some((r) => r.violations > 0 && r.severity === 'error'))
          report.status = 'failed';
        if (!stats.frames)
          report.notes.push(
            'No animation frame was sampled. Frame-based checks have limited coverage.',
          );
        if (stats.hidden)
          report.notes.push(
            'The document was hidden during observation. Frame callbacks can be throttled.',
          );
        if (report.rules.some((r) => r.omitted))
          report.notes.push('Episode detail was capped. Counts include all observations.');
        if (
          config.maxFrameGapMs !== undefined &&
          (!stats.frames || stats.longestFrameGapMs > config.maxFrameGapMs)
        ) {
          report.status = 'incomplete';
          report.notes.push('The frame coverage budget was not met.');
        }
        return report;
      } finally {
        stopped = true;
        cancelAnimationFrame(raf);
        observer.disconnect();
        for (const root of roots.keys()) disconnect(root);
        for (const type of events) document.removeEventListener(type, event, true);
        wake(null);
      }
    },
  };
}
