import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatSpan, habitLine, headline, operatingChips, ongoingFindings, pathLabel, restartLine, systemSummary, timelineBars, trendGeometry, visibleRows, warnFraction } from './panelText.js';
import type { BoardRow, BoardSystem } from './panelText.js';
import type { WatchIncident, WatchStatus } from './watchText.js';

const T = Date.UTC(2026, 10, 17, 12, 0);
const MIN = 60000;
const HOUR = 60 * MIN;

function finding(path: string, title: string, severity: 'warn' | 'alert', openedAt: number, clearedAt?: number) {
  return { key: `x:${path}`, detector: 'shift', path, severity, title, message: '', openedAt, ...(clearedAt === undefined ? {} : { clearedAt }) };
}

const longOne: WatchIncident = {
  id: 'inc-a',
  status: 'active',
  openedAt: T - 22 * HOUR,
  updatedAt: T,
  severity: 'alert',
  title: 'Navigation under keel clearance has no value (+2 related)',
  findings: [
    finding('navigation.underKeel.state', 'Navigation under keel state switching unusually often', 'alert', T - 22 * HOUR, T - 20 * HOUR),
    finding('navigation.underKeel.clearance', 'Navigation under keel clearance has no value', 'warn', T - 21 * HOUR),
    finding('vision.system.inferenceFps', 'Vision system inference fps unusually low', 'warn', T - 21 * HOUR, T - 20 * HOUR)
  ]
};

describe('panel text: what it leads with', () => {
  it('names what is still going, not a first sign that cleared, and says for how long', () => {
    const status = { enabled: true, running: true, incidents: [longOne], paths: { watched: 10, ready: 10, learning: 0, relearning: 0, excluded: 0, capped: 0 } } as WatchStatus;
    const line = headline(status, T);
    assert.equal(line.tone, 'warn', 'the alert that started it has cleared');
    assert.equal(line.text, 'Navigation under keel clearance has no value');
    assert.equal(line.detail, 'For 21 h');
    assert.deepEqual(ongoingFindings([longOne]).map((item) => item.path), ['navigation.underKeel.clearance']);
  });

  it('says all is normal, when the last problem cleared, and what is still learning', () => {
    const resolved = { ...longOne, status: 'resolved' as const, resolvedAt: T - 3 * HOUR };
    const status = { enabled: true, running: true, incidents: [resolved], paths: { watched: 10, ready: 8, learning: 2, relearning: 0, excluded: 0, capped: 0 } } as WatchStatus;
    assert.deepEqual(headline(status, T), { tone: 'ok', text: 'All normal', detail: 'Last problem cleared 3 h ago. Still learning 2 paths.' });
  });

  it('puts an alert before an earlier warning', () => {
    const both: WatchIncident = {
      ...longOne,
      findings: [finding('a.b.c', 'A warning', 'warn', T - HOUR), finding('d.e.f', 'An alert', 'alert', T - MIN)]
    };
    const line = headline({ enabled: true, running: true, incidents: [both] } as WatchStatus, T);
    assert.equal(line.tone, 'alert');
    assert.equal(line.text, 'An alert');
    assert.equal(line.detail, 'For 1 min · 1 more thing needs attention');
  });
});

describe('panel text: spans and learned things', () => {
  it('writes spans as a navigator would', () => {
    assert.equal(formatSpan(35000), '35 s');
    assert.equal(formatSpan(4 * MIN), '4 min');
    assert.equal(formatSpan(2.5 * HOUR), '2.5 h');
    assert.equal(formatSpan(2 * HOUR), '2 h');
    assert.equal(formatSpan(20.5 * HOUR), '21 h');
    assert.equal(formatSpan(3 * 24 * HOUR), '3 d');
    assert.equal(formatSpan(undefined), '—');
  });

  it('turns the operating state into a few words', () => {
    assert.deepEqual(
      operatingChips([
        { path: 'propulsion.stb_engine.revolutions', name: 'Stb_engine engine revolutions', state: 'stopped' },
        { path: 'propulsion.prt_engine.revolutions', name: 'Prt_engine engine revolutions', state: 'stopped' },
        { path: 'navigation.state', name: 'Navigation state', state: 'moored' },
        { path: 'watchkeeper.daylight', name: 'Watchkeeper daylight', state: 'night' },
        { path: 'electrical.charger.house.chargingMode', name: 'Electrical charger house charging mode', state: 'off' }
      ]),
      ['Engines stopped', 'Moored', 'Night', 'Charger off']
    );
    assert.deepEqual(
      operatingChips([
        { path: 'propulsion.prt_engine.revolutions', name: '', state: 'running' },
        { path: 'propulsion.stb_engine.revolutions', name: '', state: 'stopped' }
      ]),
      ['Port engine running', 'Starboard engine stopped']
    );
  });

  it('says what a habit is in words', () => {
    assert.equal(
      habitLine({ path: 'x', key: 'shift+', count: 30, peak: 8.017, durationMs: 35000, sinceMs: 21.7 * HOUR }),
      '30 rises in 22 h, up to 8.0× its normal variation, lasting up to 35 s'
    );
    assert.equal(habitLine({ path: 'x', key: 'unavailable', count: 12, peak: 1, durationMs: 51 * MIN, sinceMs: 21 * HOUR }), '12 spells of no value in 21 h, lasting up to 51 min');
    assert.equal(restartLine({ source: 'a', reacquireMs: MIN, detourMs: 15 * MIN, restarts: 8 }), 'heard again within 1 min of a restart, its states back within 15 min (8 restarts seen)');
  });

  it('finds the name in a finding title', () => {
    assert.equal(pathLabel('electrical.batteries.house.voltage', 'House battery voltage unusually low'), 'House battery voltage');
    assert.equal(pathLabel('navigation.underKeel.clearance', 'Navigation under keel clearance has no value'), 'Navigation under keel clearance');
    assert.equal(pathLabel('a.b.c'), 'b c');
  });
});

describe('panel text: drawing', () => {
  it('lays incidents out in lanes so overlapping ones are all seen', () => {
    const short = { ...longOne, id: 'inc-b', status: 'resolved' as const, openedAt: T - 10 * HOUR, resolvedAt: T - 9 * HOUR };
    const old = { ...longOne, id: 'inc-c', status: 'resolved' as const, openedAt: T - 30 * HOUR, resolvedAt: T - 29 * HOUR };
    const { bars, lanes } = timelineBars([longOne, short, old], T - 24 * HOUR, T);
    const early = timelineBars([{ ...longOne, openedAt: T - 30 * HOUR }], T - 24 * HOUR, T);
    assert.equal(early.bars[0].x0, 0, 'begun before the window: drawn from its start');
    assert.equal(lanes, 2);
    assert.deepEqual(bars.map((bar) => [bar.incident.id, bar.lane]), [['inc-a', 0], ['inc-b', 1]]);
    assert.ok(Math.abs(bars[0].x0 - 2 / 24) < 1e-9, 'opened 22 h ago: two hours into the window');
    assert.equal(bars[0].x1, 1, 'still going: drawn to now');
  });

  it('draws an incident that keeps coming back as a bar each time, not one across the hours between', () => {
    const back = {
      ...longOne,
      id: 'inc-r',
      status: 'resolved' as const,
      openedAt: T - 2 * HOUR,
      resolvedAt: T - 2 * HOUR + 5 * 60 * 1000,
      recurrences: 2,
      occurrences: [[T - 30 * HOUR, T - 29 * HOUR], [T - 12 * HOUR, T - 11 * HOUR]] as const
    };
    const { bars, lanes } = timelineBars([back], T - 24 * HOUR, T);
    assert.equal(new Set(bars.map((bar) => bar.openedAt)).size, bars.length, 'each bar has its own start');
    assert.equal(lanes, 1);
    assert.equal(bars.length, 2, 'the time before the window is not drawn');
    assert.ok(bars.every((bar) => bar.incident.id === 'inc-r'));
    assert.ok(bars[0].x1 < 0.6 && bars[1].x0 > 0.9);
  });

  it('draws the line and the usual band on one scale', () => {
    const series: Array<[number, number]> = [[0, 10], [1, 10], [2, 20]];
    const geometry = trendGeometry(series, { mean: 10, low: 9, high: 11, warnLow: 7, warnHigh: 13, meanText: '', lowText: '', highText: '' }, 100, 50);
    assert.ok(geometry.band && geometry.band.y0 < geometry.band.y1, 'high above low');
    assert.ok(geometry.last && geometry.band && geometry.last.y < geometry.band.y0, 'the last reading is above the band');
    assert.equal(geometry.warn.length, 1, 'only the upper warning level is within what is shown');
    assert.equal(trendGeometry([[0, 1]], undefined, 10, 10).line, '');
  });

  it('measures how close a path is to a warning by the sensitivity', () => {
    assert.equal(warnFraction(3, 'normal'), 0.5);
    assert.equal(warnFraction(9, 'normal'), 1);
    assert.equal(warnFraction(4, 'low'), 0.5);
  });
});

describe('panel text: the board', () => {
  const row = (name: string, tone: BoardRow['tone'], findings = 0): BoardRow => ({
    path: `x.${name}`,
    name,
    kind: 'continuous',
    value: '1',
    tone,
    findings: Array.from({ length: findings }, (_, index) => ({ key: `k${index}`, detector: 'shift', path: `x.${name}`, severity: 'warn' as const, headline: 'h', sentence: 's', details: 'd', openedAt: 0 }))
  });

  it('shows every problem in a tile, then the closest few', () => {
    const rows = [row('a', 'warn', 1), row('b', 'near'), row('c', 'ok'), row('d', 'ok')];
    assert.deepEqual(visibleRows(rows, false, 2).map((item) => item.name), ['a', 'b']);
    assert.deepEqual(visibleRows(rows, true, 2).map((item) => item.name), ['a', 'b', 'c', 'd']);
    const many = [row('a', 'warn', 1), row('b', 'warn', 1), row('c', 'warn', 1)];
    assert.equal(visibleRows(many, false, 2).length, 3, 'a problem is never hidden');
  });

  it('sums a tile up in a few words', () => {
    const system = (rows: BoardRow[], open: number, learning = 0): BoardSystem => ({ id: 's', name: 'S', tone: 'ok', open, learning, rows });
    assert.equal(systemSummary(system([row('a', 'ok'), row('b', 'ok')], 0)), 'all 2 normal');
    assert.equal(systemSummary(system([row('a', 'warn', 1), row('b', 'near'), row('c', 'learning')], 1, 1)), '1 needs attention · 1 near its limit · 1 still learning · 3 values');
  });

  it('leads with a finding\'s plain words when it has them', () => {
    const plain: WatchIncident = {
      ...longOne,
      findings: [{ ...finding('electrical.batteries.house.voltage', 'House battery voltage unusually low', 'alert', T - 4 * MIN), headline: 'House battery voltage is low', sentence: '12.49 V. Normally 13.8 – 14.0 V.' }]
    };
    const line = headline({ enabled: true, running: true, incidents: [plain] } as WatchStatus, T);
    assert.equal(line.text, 'House battery voltage is low');
    assert.equal(line.sentence, '12.49 V. Normally 13.8 – 14.0 V.');
  });
});
