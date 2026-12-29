import type { Frame, Locator, Page, TestInfo } from '@playwright/test';

export type Target = Page | Frame;
export type Condition =
  | { kind: 'visible' | 'attached' | 'disabled' | 'focus'; selector: string }
  | { kind: 'text'; selector: string; pattern: string; flags: string | null }
  | { kind: 'attribute'; selector: string; name: string; value: string | null }
  | { kind: 'count'; selector: string; min: number; max: number | null }
  | { kind: 'and' | 'or'; conditions: Condition[] }
  | { kind: 'not'; condition: Condition };

export interface RuleOptions {
  /** Stable display name. Selectors and element content are omitted from reports. */
  label?: string;
  /** A guard restricts the interval in which this rule can be violated. */
  when?: Condition;
  severity?: 'error' | 'warning';
  /** Require both the duration and frame thresholds to be reached. */
  minMs?: number;
  minFrames?: number;
}

export type Rule =
  | (RuleOptions & {
      kind: 'always' | 'never';
      condition: Condition;
    })
  | (Pick<RuleOptions, 'label' | 'severity'> & {
      kind: 'sequence';
      steps: Condition[];
      strict?: boolean;
    });
export type Trigger = 'start' | 'mutation' | 'event' | 'frame' | 'mark' | 'end';
export type Severity = 'error' | 'warning';
export type Status = 'passed' | 'failed' | 'incomplete';
export interface Episode {
  startMs: number;
  endMs: number;
  durationMs: number;
  startSource: Trigger;
  endSource: Trigger;
  frames: number;
  samples: number;
  /** Opaque console marker at the instant both thresholds were satisfied. */
  trace?: { marker: string; atMs: number };
  /** True when both thresholds were reached. */
  qualified: boolean;
  reason: 'predicate' | 'out-of-order' | 'missing-step';
}
export interface RuleResult {
  label: string;
  kind: Rule['kind'];
  severity: Severity;
  minMs: number;
  minFrames: number;
  episodes: Episode[];
  omitted: number;
  violations: number;
  observations: number;
  /** First observed time for each expected step. Unreached steps are null. */
  steps: Array<number | null>;
}
export interface Stats {
  samples: number;
  frames: number;
  mutationBatches: number;
  mutations: number;
  events: number;
  longestFrameGapMs: number;
  hidden: boolean;
}
export interface Report {
  schemaVersion: 1;
  name: string;
  status: Status;
  durationMs: number;
  stats: Stats;
  rules: RuleResult[];
  marks: Array<{ label: string; atMs: number }>;
  notes: string[];
  trace?: {
    id: string;
    emitted: number;
    skipped: number;
    markers: Array<{ rule: number; violation: number; atMs: number }>;
  };
  shadowDom?: 'open';
  visibility?: 'layout';
  capture?: {
    requestedAtMs: number;
    completedAtMs: number | null;
    outcome: 'saved' | 'unavailable';
  };
}
export interface Observation {
  report: Report;
  /** Only present when capture was explicitly requested and succeeded. */
  screenshot?: Buffer;
}
export interface Options {
  name: string;
  rules: readonly Rule[];
  /** Search and watch nested open shadow roots in the target document. */
  shadowDom?: 'off' | 'open';
  /** Emit opaque console markers into an existing Playwright recording. */
  trace?: boolean;
  /** A visibility sample uses viewport intersection by default. */
  visibility?: 'viewport' | 'layout';
  maxEpisodes?: number;
  /** Reject a run with no animation frames, or a gap longer than this budget. */
  maxFrameGapMs?: number;
  capture?: 'off' | 'on-violation';
  /** Mask every match in the optional viewport PNG. A missing target cancels capture. */
  mask?: readonly Locator[];
  testInfo?: Pick<TestInfo, 'attach'>;
  attach?: 'always' | 'failure' | 'never';
  onReport?: (observation: Observation) => void | Promise<void>;
}
export interface Controls {
  mark(label: string): Promise<void>;
}
export type Action = (controls: Controls) => Promise<unknown> | unknown;
export interface Watch extends Controls {
  /** Stop once and return the same observation on subsequent calls. */
  stop(): Promise<Observation>;
}

export interface ProbeOptions {
  shadowDom?: 'open';
  traceId?: string;
  name: string;
  rules: readonly Rule[];
  visibility: 'viewport' | 'layout';
  maxEpisodes: number;
  maxFrameGapMs?: number;
}

export interface Probe {
  mark: (label: string) => void;
  wait: () => Promise<number | null>;
  now: () => number;
  end: () => Report;
}
