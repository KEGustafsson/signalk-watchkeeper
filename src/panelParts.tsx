import React from 'react';
import { formatSpan, timelineBars, trendGeometry } from './panelText.js';
import type { Tone, WatchSeries } from './panelText.js';
import { formatClockTime } from './watchText.js';
import type { WatchIncident } from './watchText.js';

const TONE_COLOUR: Record<string, string> = { ok: '#15803d', warn: '#b45309', alert: '#b91c1c', idle: '#475569' };

export type SeriesState = WatchSeries | 'loading' | 'none' | undefined;

/**
 * A path's last hour or so, drawn over what it normally reads: the usual
 * band shaded, its level dashed, a warning level dotted, the line in the
 * finding's colour. Below it, the same in words.
 */
export function TrendChart(props: { readonly series: SeriesState; readonly tone: Tone; readonly label: string }) {
  const { series, tone } = props;
  if (series === 'loading' || series === undefined) return <p className="wk-muted wk-small">Loading its trend…</p>;
  if (series === 'none') return <p className="wk-muted wk-small">No trend recorded yet.</p>;
  const points = series.minutes && series.minutes.length >= 5 ? series.minutes : series.recent ?? [];
  const width = 300;
  const height = 76;
  const geometry = trendGeometry(points, series.usual, width, height);
  if (!geometry.line) return <p className="wk-muted wk-small">No trend recorded yet.</p>;
  const spanMs = points.length > 1 ? points[points.length - 1][0] - points[0][0] : 0;
  const colour = TONE_COLOUR[tone] ?? TONE_COLOUR.idle;
  return (
    <div>
      <svg
        className="wk-chart"
        role="img"
        aria-label={`${props.label} over the last ${formatSpan(spanMs)}${series.usual ? `, normally ${series.usual.lowText} to ${series.usual.highText}` : ''}`}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
      >
        <rect x="0" y="0" width={width} height={height} fill="#f8fafc" />
        {geometry.band ? <rect x="0" y={geometry.band.y0} width={width} height={Math.max(1, geometry.band.y1 - geometry.band.y0)} fill="rgba(21,128,61,0.13)" /> : null}
        {geometry.mean !== undefined ? <line x1="0" x2={width} y1={geometry.mean} y2={geometry.mean} stroke="#15803d" strokeOpacity="0.55" strokeDasharray="4 3" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null}
        {geometry.warn.map((y) => (
          <line key={y} x1="0" x2={width} y1={y} y2={y} stroke="#b45309" strokeOpacity="0.6" strokeDasharray="1 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        <polyline fill="none" stroke={colour} strokeWidth="1.8" strokeLinejoin="round" points={geometry.line} vectorEffect="non-scaling-stroke" />
        {geometry.last ? <circle cx={geometry.last.x} cy={geometry.last.y} r="2.6" fill={colour} /> : null}
      </svg>
      <div className="wk-chart-legend">
        <span>{formatSpan(spanMs)} ago</span>
        <span>{series.usual ? `normally ${series.usual.lowText} – ${series.usual.highText}` : ''}</span>
        <span>{series.lastText ? `now ${series.lastText}` : 'now'}</span>
      </div>
    </div>
  );
}

/**
 * The last day's incidents along a time axis, one bar each from when it
 * opened to when it cleared (or now), in lanes so overlapping ones all
 * show. A tap picks one.
 */
export function Timeline(props: {
  readonly incidents: readonly WatchIncident[];
  readonly from: number;
  readonly to: number;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const { from, to } = props;
  const { bars, lanes } = timelineBars(props.incidents, from, to);
  const width = 1000;
  const laneHeight = 16;
  const top = 6;
  const axis = 20;
  const height = top + lanes * laneHeight + axis;
  const ticks: number[] = [];
  const firstTick = Math.ceil(from / 3600000 / 3) * 3 * 3600000;
  for (let tick = firstTick; tick <= to; tick += 3 * 3600000) ticks.push(tick);
  const x = (time: number) => ((time - from) / Math.max(1, to - from)) * width;
  return (
    <svg className="wk-timeline" viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${bars.length} incidents in the last ${formatSpan(to - from)}`}>
      <rect x="0" y="0" width={width} height={top + lanes * laneHeight} fill="#f8fafc" rx="6" />
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={x(tick)} x2={x(tick)} y1="0" y2={top + lanes * laneHeight} stroke="#e2e8f0" />
          <text x={x(tick)} y={height - 5} fontSize="12" textAnchor="middle" fill="#64748b">
            {formatClockTime(tick)}
          </text>
        </g>
      ))}
      {bars.map((bar) => {
        const colour = TONE_COLOUR[bar.incident.severity] ?? TONE_COLOUR.warn;
        const chosen = props.selected === bar.incident.id;
        return (
          <rect
            key={`${bar.incident.id}-${bar.openedAt}`}
            data-bar="true"
            x={bar.x0 * width}
            y={top + bar.lane * laneHeight + 2}
            width={Math.max(5, (bar.x1 - bar.x0) * width)}
            height={laneHeight - 4}
            rx="3"
            fill={colour}
            fillOpacity={bar.incident.status === 'active' ? 0.95 : chosen ? 0.85 : 0.5}
            stroke={chosen ? '#0f172a' : 'none'}
            strokeWidth="1.5"
            role="button"
            tabIndex={0}
            aria-label={`${formatClockTime(bar.openedAt)} ${bar.incident.title}`}
            aria-pressed={chosen}
            onClick={() => props.onSelect(bar.incident.id)}
            onKeyDown={(event: { key: string; preventDefault(): void }) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                props.onSelect(bar.incident.id);
              }
            }}
          >
            <title>{`${formatClockTime(bar.openedAt)} ${bar.incident.title}`}</title>
          </rect>
        );
      })}
      <line x1={width - 1} x2={width - 1} y1="0" y2={top + lanes * laneHeight} stroke="#1d4ed8" strokeWidth="2" />
    </svg>
  );
}

/** Severity in a word, coloured. */
export function Badge(props: { readonly tone: Tone; readonly children: string }) {
  return (
    <span className="wk-badge" data-tone={props.tone}>
      {props.children}
    </span>
  );
}

export const SEVERITY_WORD: Record<string, string> = { alert: 'Alert', warn: 'Warning' };


/**
 * A path's last hour, small, over its usual band: for a board row (`big`
 * false) or a problem (`big` true, taller, with its band in words below).
 */
export function SparkLine(props: {
  readonly points: ReadonlyArray<readonly [number, number]> | undefined;
  readonly usual?: { readonly low: number; readonly high: number; readonly lowText: string; readonly highText: string };
  readonly tone: string;
  readonly big?: boolean;
  readonly label: string;
}) {
  const points = props.points ?? [];
  const width = props.big ? 320 : 120;
  const height = props.big ? 64 : 28;
  const band = props.usual
    ? { mean: (props.usual.low + props.usual.high) / 2, low: props.usual.low, high: props.usual.high, warnLow: Number.NaN, warnHigh: Number.NaN, meanText: '', lowText: props.usual.lowText, highText: props.usual.highText }
    : undefined;
  const geometry = trendGeometry(points, band, width, height);
  if (!geometry.line) return <span className="wk-spark-empty">{props.big ? 'No trend yet' : ''}</span>;
  const colour = TONE_COLOUR[props.tone] ?? (props.tone === 'near' ? TONE_COLOUR.warn : '#334155');
  const spanMs = points.length > 1 ? points[points.length - 1][0] - points[0][0] : 0;
  return (
    <svg
      className={props.big ? 'wk-spark wk-spark-big' : 'wk-spark'}
      role="img"
      aria-label={`${props.label}, last ${formatSpan(spanMs)}${props.usual ? `, normally ${props.usual.lowText} to ${props.usual.highText}` : ''}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
    >
      {geometry.band ? <rect x="0" y={geometry.band.y0} width={width} height={Math.max(1, geometry.band.y1 - geometry.band.y0)} fill="rgba(21,128,61,0.14)" /> : null}
      <polyline fill="none" stroke={colour} strokeWidth={props.big ? 2 : 1.6} strokeLinejoin="round" points={geometry.line} vectorEffect="non-scaling-stroke" />
      {geometry.last ? <circle cx={geometry.last.x} cy={geometry.last.y} r={props.big ? 3 : 2.2} fill={colour} /> : null}
    </svg>
  );
}
