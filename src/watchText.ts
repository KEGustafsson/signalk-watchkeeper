/**
 * Watchkeeper types and the pure helpers behind the panel's Watch card.
 *
 * Kept free of React so they are unit-tested on their own: the incident
 * question in particular is what the operator sends to the model, and it has
 * to stay bounded and say plainly that the numbers in it were measured.
 */

export type WatchSeverity = 'warn' | 'alert';

export interface WatchFinding {
  readonly key: string;
  readonly detector: string;
  readonly path: string;
  readonly severity: WatchSeverity;
  readonly title: string;
  readonly message: string;
  /** The same in everyday words, for the panel. */
  readonly headline?: string;
  readonly sentence?: string;
  readonly openedAt: number;
  readonly clearedAt?: number;
  readonly incidentId?: string;
  /** From an earlier time the incident happened, before it came back. */
  readonly earlier?: boolean;
}

export interface WatchIncident {
  readonly id: string;
  readonly status: 'active' | 'resolved';
  readonly openedAt: number;
  readonly updatedAt: number;
  readonly resolvedAt?: number;
  readonly interrupted?: boolean;
  /** The worst still open while active; once resolved, the worst it reached. */
  readonly severity: WatchSeverity;
  /** The worst it reached (absent from incidents saved by earlier versions). */
  readonly peakSeverity?: WatchSeverity;
  readonly title: string;
  readonly findings: readonly WatchFinding[];
  /** Earlier cleared findings dropped to keep the incident bounded. */
  readonly omitted?: number;
  /** How many times it came back after resolving, within a day of the last. */
  readonly recurrences?: number;
  /** When it first happened; `openedAt` is when it came back this time. */
  readonly firstOpenedAt?: number;
  /** Its earlier times, `[openedAt, resolvedAt]`, oldest first (the last 48). */
  readonly occurrences?: readonly (readonly [number, number])[];
}

/** "3 earlier findings not shown", or '' when none were dropped. */
export function omittedText(incident: WatchIncident): string {
  const omitted = incident.omitted ?? 0;
  return omitted > 0 ? `${omitted} earlier finding${omitted === 1 ? '' : 's'} not shown` : '';
}

export interface WatchRegimeChange {
  readonly at: number;
  readonly label: string;
  readonly affected: number;
  readonly settleMs: number;
}

export interface WatchStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly usesLanguageModel?: boolean;
  readonly subscription?: string;
  readonly restoredBaseline?: boolean;
  readonly startedAt?: string;
  readonly lastError?: string;
  readonly sensitivity?: string;
  readonly learningMinutes?: number;
  readonly paths?: {
    readonly watched: number;
    readonly ready: number;
    readonly learning: number;
    readonly relearning: number;
    readonly excluded: number;
    readonly capped: number;
  };
  readonly sourcesCompared?: number;
  readonly activeFindings?: readonly WatchFinding[];
  readonly incidents?: readonly WatchIncident[];
  readonly regimeChanges?: readonly WatchRegimeChange[];
  readonly gnss?: {
    readonly status: 'ok' | 'degraded' | 'suspect' | 'lost' | 'unavailable';
    readonly indicators: Readonly<Record<string, 'ok' | 'active' | 'unavailable'>>;
  };
  readonly rules?: readonly WatchRuleStatus[];
  readonly lessSensitive?: ReadonlyArray<{ readonly path: string; readonly dismissals: number; readonly factor: number }>;
  readonly mutes?: ReadonlyArray<{ readonly path: string; readonly until: number }>;
  /** The operating state now, as each gate path reads it. */
  readonly operating?: ReadonlyArray<{ readonly path: string; readonly name: string; readonly state: string }>;
  /** What the watch has learned to expect and no longer reports. */
  readonly habits?: ReadonlyArray<{
    readonly path: string;
    readonly name?: string;
    readonly key: string;
    readonly count: number;
    readonly peak: number;
    readonly durationMs: number;
    readonly sinceMs: number;
  }>;
}

export interface WatchInventoryRow {
  readonly path: string;
  readonly role: 'watching' | 'learning' | 'relearning' | 'skipped' | 'gnss-input';
  readonly kind?: string;
  readonly units?: string;
  readonly displayName?: string;
  readonly intervalMs?: number;
  readonly samples?: number;
  readonly excludedBy?: string;
  readonly sources?: ReadonlyArray<{ readonly name: string; readonly primary: boolean; readonly samples: number }>;
}

export interface WatchInventory {
  readonly totals: {
    readonly seen: number;
    readonly watched: number;
    readonly skipped: number;
    readonly capped: number;
    readonly gnssInputs: number;
    readonly multiSource: number;
  };
  readonly branches: ReadonlyArray<{ readonly branch: string; readonly watched: number; readonly excluded: number }>;
  readonly capabilities: ReadonlyArray<{ readonly id: string; readonly label: string; readonly available: boolean; readonly detail: string }>;
  readonly paths: readonly WatchInventoryRow[];
  readonly truncated?: number;
  /** State changes found to bring departures of other paths with them. */
  readonly learnedStates?: ReadonlyArray<{
    readonly driver: string;
    readonly transitions?: number;
    readonly paths: ReadonlyArray<{ readonly path: string; readonly together?: number; readonly lagMs?: number; readonly answerMs?: number }>;
  }>;
  /** How each source has come back after restarts. */
  readonly restarts?: ReadonlyArray<{ readonly source: string; readonly reacquireMs?: number; readonly detourMs?: number; readonly restarts?: number }>;
}

/** One inventory row in words: `watching · continuous · every 1 s · 2 sources (n2k.10 primary)`. */
export function describeInventoryRow(row: WatchInventoryRow): string {
  const parts: string[] = [];
  if (row.role === 'skipped') {
    parts.push(`skipped (${row.excludedBy ?? 'excluded'})`);
  } else if (row.role === 'gnss-input') {
    parts.push('read by the GNSS check');
  } else {
    parts.push(row.role === 'relearning' ? 're-learning' : row.role);
  }
  if (row.kind && row.kind !== 'unknown') parts.push(row.kind);
  if (typeof row.intervalMs === 'number') {
    parts.push(row.intervalMs < 1500 ? 'every 1 s' : row.intervalMs < 90000 ? `every ${Math.round(row.intervalMs / 1000)} s` : `every ${Math.round(row.intervalMs / 60000)} min`);
  }
  if (row.units) parts.push(row.units);
  const sources = row.sources ?? [];
  if (sources.length > 1) {
    const primary = sources.find((source) => source.primary);
    parts.push(`${sources.length} sources${primary ? ` (${primary.name} primary)` : ''}`);
  } else if (sources.length === 1 && sources[0].name !== 'default') {
    parts.push(sources[0].name);
  }
  return parts.join(' · ');
}

export interface WatchRuleCondition {
  readonly path: string;
  readonly op: 'above' | 'below' | 'atLeast' | 'atMost' | 'equals' | 'notEquals' | 'changes';
  readonly value?: number | string | boolean | null;
}

export interface WatchRule extends WatchRuleCondition {
  readonly id: string;
  readonly text: string;
  readonly forSeconds: number;
  readonly when?: WatchRuleCondition;
  readonly severity: WatchSeverity;
  readonly createdAt: number;
  readonly source: 'parser' | 'model' | 'manual';
}

export interface WatchRuleStatus extends WatchRule {
  readonly description: string;
  readonly firing: boolean;
  readonly current?: string;
}

export interface WatchRuleCompileResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly source?: 'parser' | 'model';
  readonly model?: string;
  readonly assist?: string;
  readonly assistNote?: string;
  readonly rule?: WatchRule;
  readonly description?: string;
  /** How the parser read a request that says what is normal, not when to alert. */
  readonly reading?: string;
  readonly current?: { readonly text: string };
  readonly wouldFireNow?: boolean | null;
  readonly recent?: { readonly minutes: number; readonly share: number };
  readonly alternatives?: ReadonlyArray<{ readonly path: string; readonly name: string }>;
}

/** A rule as stored: the status decorations stripped off. */
export function storedRule(rule: WatchRule): WatchRule {
  const { id, text, path, op, value, forSeconds, when, severity, createdAt, source } = rule;
  return { id, text, path, op, value, forSeconds, ...(when ? { when } : {}), severity, createdAt, source };
}

/** What the compile result means for the operator, in one line. */
export function describeCompileEvidence(result: WatchRuleCompileResult): string {
  const parts: string[] = [];
  if (result.current) {
    parts.push(`Now ${result.current.text}`);
  }
  if (result.wouldFireNow === true) {
    // The live watch also waits out the rule's duration, so "holds now" is
    // the honest reading; the description already says how long.
    parts.push('the condition holds now');
  } else if (result.wouldFireNow === false) {
    parts.push('the condition does not hold now');
  }
  if (result.recent && result.recent.minutes > 0) {
    parts.push(
      `true for ${Math.round(result.recent.share * 100)} % of the last ${result.recent.minutes} min the watch has recorded`
    );
  }
  return parts.length > 0 ? `${parts.join('; ')}.` : 'No data for this path has arrived yet.';
}

export interface WatchReport {
  readonly hours: number;
  readonly incidents: number;
  readonly findings: number;
  readonly lines: readonly string[];
}

/** The report as plain text, for the log or a message. */
export function reportText(report: WatchReport): string {
  return [`Watch report for the last ${report.hours} h:`, ...report.lines.map((line) => `- ${line}`)].join('\n');
}

export interface WatchUnusualRow {
  readonly path: string;
  readonly score: number;
  readonly title: string;
  readonly message: string;
}

/** The most unusual paths right now as plain text, most unusual first. */
export function unusualText(rows: readonly WatchUnusualRow[]): string {
  return [
    'Furthest from their own normal right now, most unusual first (they need not have raised an alarm):',
    ...rows.slice(0, 8).map((row) => `- ${row.title}: ${row.message}`)
  ].join('\n');
}

export interface WatchReplayResult {
  readonly ok: boolean;
  readonly message?: string;
  readonly from?: string;
  readonly to?: string;
  readonly pathsReplayed?: number;
  readonly pathsEvaluated?: number;
  readonly pathsFailed?: number;
  readonly pathsSkipped?: number;
  readonly truncated?: boolean;
  readonly failures?: readonly string[];
  readonly findingsOpened?: number;
  readonly incidentsOpened?: number;
  readonly byDetector?: Readonly<Record<string, number>>;
  readonly incidents?: readonly WatchIncident[];
  readonly note?: string;
}

const MAX_TEXT_CHARS = 1800;

/** `14:05`, in the browser's local time. */
export function formatClockTime(at: number | undefined): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) {
    return '—';
  }
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** `3 min ago`, `2 h ago`. */
export function formatAgo(at: number | undefined, now: number = Date.now()): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) {
    return '';
  }
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * An incident as plain text, for the log or a message: its findings as
 * measured, earliest first - the first sign is the likeliest cause - and
 * bounded however many findings it has.
 */
export function incidentText(incident: WatchIncident): string {
  const header = 'The watch reported this incident; the first line is the earliest sign.';
  const lines: string[] = [];
  let used = header.length;
  for (const finding of incident.findings) {
    const state = finding.clearedAt === undefined ? '' : ' (since cleared)';
    const line = `- ${formatClockTime(finding.openedAt)} ${finding.title}: ${finding.message}${state}`;
    if (used + line.length > MAX_TEXT_CHARS) {
      lines.push(`- …and ${incident.findings.length - lines.length} more`);
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  // Findings dropped to keep the incident bounded still happened: said, after
  // the first sign they followed.
  const omitted = omittedText(incident);
  if (omitted) lines.splice(Math.min(1, lines.length), 0, `- (${omitted})`);
  return [header, ...lines].join('\n');
}

/** SVG polyline points for a sparkline of `[t, v]` pairs in a width×height box. */
export function sparklinePoints(series: ReadonlyArray<readonly [number, number]>, width: number, height: number): string {
  const points = series.filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
  if (points.length < 2) {
    return '';
  }
  let minT = Infinity;
  let maxT = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [t, v] of points) {
    minT = Math.min(minT, t);
    maxT = Math.max(maxT, t);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const spanT = maxT - minT || 1;
  const spanV = maxV - minV || 1;
  return points
    .map(([t, v]) => {
      const x = ((t - minT) / spanT) * width;
      const y = height - ((v - minV) / spanV) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** `shift 3, dropout 1`: a replay's findings by detector, in plain words. */
export function describeDetectorCounts(byDetector: Readonly<Record<string, number>> | undefined): string {
  const labels: Record<string, string> = {
    shift: 'unusual level',
    rate: 'counting fast',
    dropout: 'stopped updating',
    frozen: 'stuck sensor',
    newState: 'new state',
    cycling: 'cycling',
    forecast: 'trend toward a limit',
    feed: 'data feed silent',
    disagree: 'sources disagree',
    failover: 'source failover'
  };
  const entries = Object.entries(byDetector ?? {}).filter(([, count]) => count > 0);
  if (entries.length === 0) {
    return 'nothing';
  }
  return entries
    .sort((a, b) => b[1] - a[1])
    .map(([detector, count]) => `${count} ${labels[detector] ?? (detector.startsWith('gnss.') ? `GNSS ${detector.slice(5)}` : detector)}`)
    .join(', ');
}

/**
 * Orders overlapping requests: `begin()` numbers each one as it is sent,
 * `accept(turn)` says whether its answer is newer than every answer already
 * taken. A poll that took longer than the next one cannot put an older
 * snapshot back over a newer one.
 */
export function createLatestGate(): { begin(): number; accept(turn: number): boolean } {
  let sent = 0;
  let accepted = 0;
  return {
    begin: () => {
      sent += 1;
      return sent;
    },
    accept: (turn: number) => {
      if (turn <= accepted) return false;
      accepted = turn;
      return true;
    }
  };
}
