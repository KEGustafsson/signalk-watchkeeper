/**
 * The panel's plain-language helpers: what to say first, how long things
 * lasted, what the watch has learned, and where to draw it. Free of React,
 * so each is tested on its own.
 */
import type { WatchFinding, WatchIncident, WatchStatus } from './watchText.js';

export interface WatchOperating {
  readonly path: string;
  readonly name: string;
  readonly state: string;
}

export interface WatchHabit {
  readonly path: string;
  readonly name?: string;
  readonly key: string;
  readonly count: number;
  readonly peak: number;
  readonly durationMs: number;
  readonly sinceMs: number;
}

export interface WatchRestartRow {
  readonly source: string;
  readonly reacquireMs?: number;
  readonly detourMs?: number;
  readonly restarts?: number;
}

export interface WatchLearnedState {
  readonly driver: string;
  readonly transitions?: number;
  readonly paths: ReadonlyArray<{ readonly path: string; readonly together?: number; readonly lagMs?: number; readonly answerMs?: number }>;
}

export interface WatchUsualBand {
  readonly mean: number;
  readonly low: number;
  readonly high: number;
  readonly warnLow: number;
  readonly warnHigh: number;
  readonly meanText: string;
  readonly lowText: string;
  readonly highText: string;
}

export interface WatchSeries {
  readonly path: string;
  readonly units?: string;
  readonly minutes?: ReadonlyArray<readonly [number, number]>;
  readonly recent?: ReadonlyArray<readonly [number, number]>;
  readonly lastText?: string;
  readonly usual?: WatchUsualBand;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `35 s`, `4 min`, `2.5 h`, `3 d`: how long something lasted, at a glance. */
export function formatSpan(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 59.5 * SECOND) return `${Math.max(1, Math.round(ms / SECOND))} s`;
  if (ms < 90 * MINUTE) return `${Math.round(ms / MINUTE)} min`;
  if (ms < 2 * DAY) {
    const hours = ms / HOUR;
    return `${hours < 10 ? hours.toFixed(1).replace(/\.0$/, '') : Math.round(hours)} h`;
  }
  return `${Math.round(ms / DAY)} d`;
}

function capital(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

/** `prt_engine` → `Port`, `stb_engine` → `Starboard`, `main` → `Main`. */
function engineName(path: string): string {
  const id = path.split('.')[1] ?? '';
  const bare = id.replace(/[_-]?engine$/i, '');
  if (/^(prt|port|p)$/i.test(bare)) return 'Port';
  if (/^(stb|stbd|starboard|s)$/i.test(bare)) return 'Starboard';
  return capital(bare.replace(/[_-]+/g, ' ') || id);
}

/**
 * The operating state as a few words each - `Engines stopped`, `Moored`,
 * `Night`, `Charger off` - rather than the gate paths' names: what every
 * path is being judged against just now.
 */
export function operatingChips(entries: readonly WatchOperating[] | undefined, knownOnly = false): string[] {
  const chips: string[] = [];
  const engines = (entries ?? []).filter((entry) => /^propulsion\.[^.]+\.(revolutions|state)$/.test(entry.path));
  if (engines.length > 0) {
    const states = new Set(engines.map((entry) => entry.state));
    if (states.size === 1) {
      chips.push(`${engines.length > 1 ? 'Engines' : `${engineName(engines[0].path)} engine`} ${engines[0].state}`);
    } else {
      for (const entry of engines) chips.push(`${engineName(entry.path)} engine ${entry.state}`);
    }
  }
  for (const entry of entries ?? []) {
    if (engines.includes(entry)) continue;
    if (entry.path === 'navigation.state') chips.push(capital(entry.state));
    else if (entry.path === 'watchkeeper.daylight') chips.push(capital(entry.state));
    else if (/charg/i.test(entry.path)) chips.push(entry.state === 'off' ? 'Charger off' : `Charger: ${entry.state}`);
    else if (/inverter/i.test(entry.path)) chips.push(entry.state === 'off' ? 'Inverter off' : `Inverter: ${entry.state}`);
    else if (!knownOnly) chips.push(`${entry.name}: ${entry.state}`);
  }
  return chips;
}

const SEVERITY_RANK: Record<string, number> = { warn: 1, alert: 2 };

/** The findings of active incidents still going, worst and earliest first. */
export function ongoingFindings(incidents: readonly WatchIncident[] | undefined): WatchFinding[] {
  const open = (incidents ?? [])
    .filter((incident) => incident.status === 'active')
    .flatMap((incident) => incident.findings.filter((finding) => finding.clearedAt === undefined));
  return open.sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || a.openedAt - b.openedAt);
}

export type Tone = 'ok' | 'warn' | 'alert' | 'idle';

/**
 * The one line the panel leads with: what needs attention now, by name -
 * or that nothing does - and since when.
 */
export function headline(status: WatchStatus | null, now: number): { tone: Tone; text: string; detail: string; sentence?: string } {
  if (!status) return { tone: 'idle', text: 'Reading the watch…', detail: '' };
  if (!status.enabled) return { tone: 'idle', text: 'The watch is off', detail: 'Switch on “Turn on Watchkeeper” in the plugin settings.' };
  const open = ongoingFindings(status.incidents);
  if (open.length === 0) {
    const learning = status.paths?.learning ?? 0;
    const lastResolved = (status.incidents ?? [])
      .filter((incident) => incident.status === 'resolved' && typeof incident.resolvedAt === 'number')
      .reduce((latest, incident) => Math.max(latest, incident.resolvedAt ?? 0), 0);
    const parts = [lastResolved > 0 ? `Last problem cleared ${formatSpan(now - lastResolved)} ago.` : 'Nothing has needed attention yet.'];
    if (learning > 0) parts.push(`Still learning ${learning} path${learning === 1 ? '' : 's'}.`);
    return { tone: 'ok', text: 'All normal', detail: parts.join(' ') };
  }
  const first = open[0];
  const tone: Tone = open.some((finding) => finding.severity === 'alert') ? 'alert' : 'warn';
  const more = open.length - 1;
  return {
    tone,
    text: first.headline ?? first.title,
    detail: `For ${formatSpan(now - first.openedAt)}${more > 0 ? ` · ${more} more thing${more === 1 ? '' : 's'} need${more === 1 ? 's' : ''} attention` : ''}`,
    ...(first.sentence ? { sentence: first.sentence } : {})
  };
}

const HABIT_NOUNS: Record<string, string> = {
  'shift+': 'rises',
  'shift-': 'drops',
  unavailable: 'spells of no value',
  cycling: 'busy spells of switching',
  level: 'steps to a new level'
};

/** `30 rises in 22 h, up to 8.0× its normal variation, lasting up to 35 s`. */
export function habitLine(habit: WatchHabit): string {
  const noun = HABIT_NOUNS[habit.key] ?? habit.key;
  const size = habit.key === 'shift+' || habit.key === 'shift-' || habit.key === 'level' ? `, up to ${habit.peak.toFixed(1)}× its normal variation` : habit.key === 'cycling' ? `, up to ${Math.round(habit.peak)} changes an hour` : '';
  return `${habit.count} ${noun} in ${formatSpan(habit.sinceMs)}${size}, lasting up to ${formatSpan(habit.durationMs)}`;
}

/** `heard again within 1 min of a restart, its states back within 15 min (8 restarts)`. */
export function restartLine(row: WatchRestartRow): string {
  const parts: string[] = [];
  if (typeof row.reacquireMs === 'number') parts.push(`heard again within ${formatSpan(row.reacquireMs)} of a restart`);
  if (typeof row.detourMs === 'number') parts.push(`its states back within ${formatSpan(row.detourMs)}`);
  const count = typeof row.restarts === 'number' ? ` (${row.restarts} restart${row.restarts === 1 ? '' : 's'} seen)` : '';
  return `${parts.join(', ') || 'no restart seen yet'}${count}`;
}

export interface TimelineBar {
  readonly incident: WatchIncident;
  /** When this time of it started: an incident that keeps coming back has a bar for each. */
  readonly openedAt: number;
  /** Start and end across the window, 0..1. */
  readonly x0: number;
  readonly x1: number;
  readonly lane: number;
}

/**
 * Incidents overlapping `[from, to]` as bars across it, each in the first
 * lane where it does not overlap another, so a long one and the short ones
 * during it are all visible. An incident that keeps coming back is a bar
 * for each time it happened, not one across the hours between.
 */
export function timelineBars(incidents: readonly WatchIncident[] | undefined, from: number, to: number): { bars: TimelineBar[]; lanes: number } {
  const span = Math.max(1, to - from);
  const ends: number[] = [];
  const bars: TimelineBar[] = [];
  const spans: { incident: WatchIncident; openedAt: number; endAt: number }[] = [];
  for (const incident of incidents ?? []) {
    for (const [openedAt, resolvedAt] of incident.occurrences ?? []) spans.push({ incident, openedAt, endAt: resolvedAt });
    spans.push({ incident, openedAt: incident.openedAt, endAt: incident.status === 'active' ? to : incident.resolvedAt ?? incident.updatedAt });
  }
  const list = spans.filter((item) => item.openedAt <= to && item.endAt >= from).sort((a, b) => a.openedAt - b.openedAt);
  for (const { incident, openedAt, endAt } of list) {
    const start = Math.max(from, openedAt);
    const end = Math.min(to, endAt);
    // Never thinner than a few minutes, so a brief one can still be seen and tapped.
    const x0 = (start - from) / span;
    const x1 = Math.max(x0 + 0.006, (end - from) / span);
    let lane = ends.findIndex((laneEnd) => laneEnd <= x0);
    if (lane < 0) {
      lane = ends.length;
      ends.push(x1);
    } else {
      ends[lane] = x1;
    }
    bars.push({ incident, openedAt, x0, x1: Math.min(1, x1), lane });
  }
  return { bars, lanes: Math.max(1, ends.length) };
}

export interface TrendGeometry {
  readonly line: string;
  readonly band?: { readonly y0: number; readonly y1: number };
  readonly mean?: number;
  readonly warn: readonly number[];
  readonly last?: { readonly x: number; readonly y: number };
}

/**
 * Where to draw a trend in a width×height box: the readings as a line, and
 * behind it the usual band and level - on one scale, so how far the line
 * left the band is what it looks like. Warning levels are drawn when they
 * fall within what is shown.
 */
export function trendGeometry(
  series: ReadonlyArray<readonly [number, number]>,
  usual: WatchUsualBand | undefined,
  width: number,
  height: number
): TrendGeometry {
  const points = series.filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
  if (points.length < 2) return { line: '', warn: [] };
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
  if (usual) {
    minV = Math.min(minV, usual.low);
    maxV = Math.max(maxV, usual.high);
  }
  const pad = (maxV - minV || Math.abs(maxV) || 1) * 0.08;
  minV -= pad;
  maxV += pad;
  const spanT = maxT - minT || 1;
  const spanV = maxV - minV || 1;
  const y = (value: number) => Number((height - ((value - minV) / spanV) * height).toFixed(1));
  const x = (time: number) => Number((((time - minT) / spanT) * width).toFixed(1));
  const line = points.map(([t, v]) => `${x(t)},${y(v)}`).join(' ');
  const [lastT, lastV] = points[points.length - 1];
  if (!usual) return { line, warn: [], last: { x: x(lastT), y: y(lastV) } };
  const warn = [usual.warnLow, usual.warnHigh].filter((level) => level > minV && level < maxV).map(y);
  return { line, band: { y0: y(usual.high), y1: y(usual.low) }, mean: y(usual.mean), warn, last: { x: x(lastT), y: y(lastV) } };
}

/** How far toward a warning a path's score is, 0..1, by the watch's sensitivity. */
export function warnFraction(score: number, sensitivity: string | undefined): number {
  const zWarn = sensitivity === 'low' ? 8 : sensitivity === 'high' ? 4.5 : 6;
  return Math.max(0, Math.min(1, score / zWarn));
}

/** A path's name the way the watch writes it in its titles: `House battery voltage`. */
export function pathLabel(path: string, title?: string): string {
  if (title) {
    const match = /^(.*?) (unusually|somewhat|has no value|stopped updating|looks stuck|switching|changed to|counting|heading for|switched source|: sources disagree)/.exec(title);
    if (match) return match[1];
  }
  const parts = path.split('.');
  return parts.slice(-2).join(' ');
}

export interface BoardFinding {
  readonly key: string;
  readonly detector: string;
  readonly path: string;
  readonly severity: 'warn' | 'alert';
  readonly headline: string;
  readonly sentence: string;
  readonly details: string;
  readonly openedAt: number;
  readonly incidentId?: string;
}

export interface BoardRow {
  readonly path: string;
  readonly name: string;
  readonly kind: string;
  readonly value: string;
  readonly tone: 'alert' | 'warn' | 'near' | 'ok' | 'learning' | 'muted';
  readonly findings: readonly BoardFinding[];
  readonly closeness?: number;
  readonly direction?: 'high' | 'low';
  readonly usual?: { readonly low: number; readonly high: number; readonly lowText: string; readonly highText: string };
  readonly spark?: ReadonlyArray<readonly [number, number]>;
  readonly learning?: number;
  readonly regime?: string;
  readonly muted?: boolean;
  /** Quiet, or without a value, for a day past its limit: known, no longer reported, not fine either. */
  readonly standingSince?: number;
  /** What stands is "no value", not silence. */
  readonly standingNoValue?: boolean;
}

export interface BoardSystem {
  readonly id: string;
  readonly name: string;
  readonly tone: 'alert' | 'warn' | 'near' | 'ok';
  readonly open: number;
  readonly learning: number;
  readonly rows: readonly BoardRow[];
}

export interface WatchBoard {
  readonly at: number;
  readonly systems: readonly BoardSystem[];
}

/** How many of a tile's rows it shows before "show all": every problem, and the closest few. */
export function visibleRows(rows: readonly BoardRow[], expanded: boolean, base = 6): BoardRow[] {
  if (expanded) return rows.slice();
  const problems = rows.filter((row) => row.findings.length > 0);
  const rest = rows.filter((row) => row.findings.length === 0);
  return [...problems, ...rest.slice(0, Math.max(0, base - problems.length))];
}

/** A tile's summary: `2 need attention · 23 values`, `all 23 normal`, `4 still learning`. */
export function systemSummary(system: BoardSystem): string {
  const count = system.rows.length;
  const parts: string[] = [];
  if (system.open > 0) parts.push(`${system.open} need${system.open === 1 ? 's' : ''} attention`);
  const near = system.rows.filter((row) => row.tone === 'near').length;
  if (near > 0) parts.push(`${near} near ${near === 1 ? 'its' : 'their'} limit`);
  if (system.learning > 0) parts.push(`${system.learning} still learning`);
  if (parts.length === 0) return count === 1 ? 'normal' : `all ${count} normal`;
  return `${parts.join(' · ')} · ${count} value${count === 1 ? '' : 's'}`;
}
