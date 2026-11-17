import React from 'react';
import {
  createLatestGate,
  incidentText,
  omittedText,
  reportText,
  unusualText,
  describeCompileEvidence,
  describeDetectorCounts,
  describeInventoryRow,
  formatClockTime,
  storedRule
} from './watchText.js';
import { COPIED_MS, copyText } from './clipboard.js';
import { formatSpan, habitLine, headline, operatingChips, ongoingFindings, pathLabel, restartLine, warnFraction } from './panelText.js';
import type { Tone, WatchSeries } from './panelText.js';
import { Badge, SEVERITY_WORD, Timeline, TrendChart } from './panelParts.js';
import type { SeriesState } from './panelParts.js';
import { PANEL_CSS } from './panelStyles.js';
import type { WatchFinding, WatchIncident, WatchInventory, WatchReplayResult, WatchReport, WatchRuleCompileResult, WatchStatus, WatchUnusualRow } from './watchText.js';

interface WatchPanelProps {
  readonly fetchImpl?: typeof fetch;
  /** `/watch/status` -> the plugin's full URL for it. */
  readonly endpoint: (route: string) => string;
}

type Tab = 'now' | 'history' | 'learned' | 'paths' | 'watches';

const TABS: ReadonlyArray<{ readonly id: Tab; readonly label: string }> = [
  { id: 'now', label: 'Now' },
  { id: 'history', label: 'Last 24 h' },
  { id: 'learned', label: 'What it has learned' },
  { id: 'paths', label: 'Paths' },
  { id: 'watches', label: 'Your watches' }
];

const COPY_REFUSED = 'This browser did not allow copying, so the text is shown below: select it and copy it by hand.';

// The status route reads in-memory state only, so polling it is cheap. The
// trends and the ranking are re-read less often.
const POLL_MS = 10000;
const TREND_MS = 60000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TAB_KEY = 'signalk-watchkeeper.tab';

const GNSS_CHIP: Record<string, { readonly text: string; readonly tone: Tone } | undefined> = {
  ok: { text: 'GNSS corroborated', tone: 'ok' },
  degraded: { text: 'GNSS: one check active', tone: 'warn' },
  suspect: { text: 'GNSS not corroborated', tone: 'alert' },
  lost: { text: 'GNSS: no fix arriving', tone: 'alert' }
};

async function readJson(response: Response): Promise<{ ok: boolean; status: number; body: unknown }> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return { ok: response.ok, status: response.status, body };
}

function errorText(status: number, body: unknown, fallback: string): string {
  const message = (body as { error?: { message?: string } } | undefined)?.error?.message;
  if (status === 401) {
    return message ?? 'This needs a Signal K login with write access.';
  }
  return message ?? fallback;
}

/** Every character of a text box selected; iOS selects nothing on select() alone. */
function selectAll(area: HTMLTextAreaElement): void {
  area.select();
  area.setSelectionRange(0, area.value.length);
}

function readTab(): Tab {
  try {
    const saved = globalThis.localStorage?.getItem(TAB_KEY);
    return TABS.some((tab) => tab.id === saved) ? (saved as Tab) : 'now';
  } catch {
    return 'now';
  }
}

function canTrend(finding: WatchFinding): boolean {
  return !finding.detector.startsWith('gnss.') && finding.detector !== 'feed' && finding.detector !== 'rule';
}

/** The worst severity among an incident's findings that are still going. */
function liveTone(incident: WatchIncident): Tone {
  const open = incident.findings.filter((finding) => finding.clearedAt === undefined);
  if (incident.status !== 'active' || open.length === 0) return 'idle';
  return open.some((finding) => finding.severity === 'alert') ? 'alert' : 'warn';
}

export default function WatchPanel(props: WatchPanelProps) {
  const [status, setStatus] = React.useState<WatchStatus | null>(null);
  const [unreachable, setUnreachable] = React.useState<boolean>(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [tab, setTabState] = React.useState<Tab>(readTab());
  const [trends, setTrends] = React.useState<Record<string, { readonly at: number; readonly series: SeriesState }>>({});
  const [replay, setReplay] = React.useState<WatchReplayResult | 'running' | null>(null);
  const [refresh, setRefresh] = React.useState<number>(0);
  const [now, setNow] = React.useState<number>(Date.now());
  const [updatedAt, setUpdatedAt] = React.useState<number | null>(null);
  const [inventory, setInventory] = React.useState<WatchInventory | 'loading' | { error: string } | null>(null);
  const [inventoryFilter, setInventoryFilter] = React.useState<string>('');
  const [openPath, setOpenPath] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<WatchReport | 'loading' | { error: string } | null>(null);
  const [selectedIncident, setSelectedIncident] = React.useState<string | null>(null);
  const [ruleText, setRuleText] = React.useState<string>('');
  // Which compile request is current. A reply for text the operator has since
  // changed, or one overtaken by a later request, must not put its read-back
  // (and its "Add this watch") beside different text.
  const [compileGeneration] = React.useState<{ current: number }>({ current: 0 });
  const [compiled, setCompiled] = React.useState<WatchRuleCompileResult | 'working' | null>(null);
  const [unusual, setUnusual] = React.useState<readonly WatchUnusualRow[] | 'loading' | { error: string } | null>(null);
  // What was last copied: 'report', 'unusual' or an incident id. It reads
  // "Copied" for a moment, then as a button again.
  const [copied, setCopied] = React.useState<string | null>(null);
  // Text the browser would not copy by either means, shown for copying by hand.
  const [manualCopy, setManualCopy] = React.useState<string | null>(null);
  // Bumped on every refused copy, so the box is built again and its new text
  // is selected, even when the text is the same.
  const [manualCopyKey, setManualCopyKey] = React.useState<number>(0);
  // `latest` numbers each copy, so an older copy that settles late cannot
  // undo a newer one.
  const [copiedTimer] = React.useState<{ current: ReturnType<typeof setTimeout> | undefined; alive: boolean; latest: number }>({
    current: undefined,
    alive: true,
    latest: 0
  });
  // Which trends are being fetched, so a poll does not ask twice.
  const [inFlight] = React.useState<{ paths: Set<string> }>({ paths: new Set() });

  const setTab = React.useCallback((next: Tab) => {
    setTabState(next);
    try {
      globalThis.localStorage?.setItem(TAB_KEY, next);
    } catch {
      // A private window: the tab is simply not remembered.
    }
  }, []);

  React.useEffect(() => {
    copiedTimer.alive = true;
    return () => {
      copiedTimer.alive = false;
      clearTimeout(copiedTimer.current);
    };
  }, [copiedTimer]);
  // The box goes, and the notice that pointed at it goes with it.
  const closeManualCopy = React.useCallback(() => {
    setManualCopy(null);
    setNotice((current) => (current === COPY_REFUSED ? null : current));
  }, []);
  const copyFor = React.useCallback((key: string, text: string) => {
    copiedTimer.latest += 1;
    const turn = copiedTimer.latest;
    void copyText(text).then((outcome) => {
      if (!copiedTimer.alive || turn !== copiedTimer.latest) return;
      if (outcome === 'refused') {
        setCopied(null);
        setManualCopy(text);
        setManualCopyKey((count) => count + 1);
        setNotice(COPY_REFUSED);
        return;
      }
      closeManualCopy();
      setCopied(key);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied((current) => (current === key ? null : current)), COPIED_MS);
    });
  }, [copiedTimer, closeManualCopy]);

  const fetchImpl = props.fetchImpl ?? globalThis.fetch;
  const statusUrl = props.endpoint('/watch/status');

  React.useEffect(() => {
    if (typeof fetchImpl !== 'function') {
      return;
    }
    let active = true;
    // A slow poll must not put an older snapshot back over a newer one.
    const gate = createLatestGate();
    const load = () => {
      const turn = gate.begin();
      fetchImpl(statusUrl, { method: 'GET', credentials: 'include' })
        .then(readJson)
        .then(({ ok, body }) => {
          if (!active || !gate.accept(turn)) return;
          setUnreachable(!ok);
          if (ok) {
            setStatus(body as WatchStatus);
            setUpdatedAt(Date.now());
          }
          setNow(Date.now());
        })
        .catch(() => {
          if (active && gate.accept(turn)) setUnreachable(true);
        });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [fetchImpl, statusUrl, refresh]);

  const getJson = React.useCallback(
    async (route: string) => {
      if (typeof fetchImpl !== 'function') throw new Error('This browser cannot reach the plugin.');
      const response = await fetchImpl(props.endpoint(route), { method: 'GET', credentials: 'include' });
      return readJson(response);
    },
    [fetchImpl, props.endpoint]
  );

  const post = React.useCallback(
    async (route: string, body: unknown) => {
      if (typeof fetchImpl !== 'function') {
        throw new Error('This browser cannot reach the plugin.');
      }
      const response = await fetchImpl(props.endpoint(route), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      return readJson(response);
    },
    [fetchImpl, props.endpoint]
  );

  const loadTrend = React.useCallback(
    async (path: string) => {
      if (inFlight.paths.has(path)) return;
      inFlight.paths.add(path);
      setTrends((previous) => (previous[path] ? previous : { ...previous, [path]: { at: Date.now(), series: 'loading' } }));
      try {
        const { ok, body } = await getJson(`/watch/series?path=${encodeURIComponent(path)}`);
        const series = ok ? (body as WatchSeries) : undefined;
        const enough = series && ((series.minutes?.length ?? 0) >= 2 || (series.recent?.length ?? 0) >= 2);
        setTrends((previous) => ({ ...previous, [path]: { at: Date.now(), series: enough ? series : 'none' } }));
      } catch {
        setTrends((previous) => ({ ...previous, [path]: { at: Date.now(), series: 'none' } }));
      } finally {
        inFlight.paths.delete(path);
      }
    },
    [getJson, inFlight]
  );

  // What is going on now is drawn without being asked for: the trend of
  // each finding still open, refreshed every minute.
  const ongoing = ongoingFindings(status?.incidents);
  const ongoingPaths = ongoing.filter(canTrend).map((finding) => finding.path).slice(0, 12);
  const ongoingKey = ongoingPaths.join('|');
  React.useEffect(() => {
    for (const path of ongoingPaths) {
      const known = trends[path];
      if (!known || (known.series !== 'loading' && now - known.at >= TREND_MS)) void loadTrend(path);
    }
    // `trends` is read, not watched: the poll (`now`) is the clock.
  }, [ongoingKey, now, loadTrend]);

  const loadUnusual = React.useCallback(async () => {
    setUnusual((current) => (Array.isArray(current) ? current : 'loading'));
    try {
      const { ok, status: code, body } = await getJson('/watch/unusual');
      setUnusual(ok ? ((body as { rows?: readonly WatchUnusualRow[] }).rows ?? []) : { error: errorText(code, body, 'Could not rank paths.') });
    } catch (error) {
      setUnusual({ error: error instanceof Error ? error.message : 'Could not rank paths.' });
    }
  }, [getJson]);

  const loadReport = React.useCallback(async () => {
    setReport((current) => (current && current !== 'loading' && !('error' in current) ? current : 'loading'));
    try {
      const { ok, status: code, body } = await getJson('/watch/report?hours=24');
      setReport(ok ? (body as WatchReport) : { error: errorText(code, body, 'Could not build the report.') });
    } catch (error) {
      setReport({ error: error instanceof Error ? error.message : 'Could not build the report.' });
    }
  }, [getJson]);

  const loadInventory = React.useCallback(async () => {
    setInventory((current) => (current && current !== 'loading' && !('error' in current) ? current : 'loading'));
    try {
      const { ok, status: code, body } = await getJson('/watch/inventory');
      setInventory(ok ? (body as WatchInventory) : { error: errorText(code, body, 'Could not read the inventory.') });
    } catch (error) {
      setInventory({ error: error instanceof Error ? error.message : 'Could not read the inventory.' });
    }
  }, [getJson]);

  // Each tab reads what it shows when it is opened, and again every minute
  // while it stays open.
  const minute = Math.floor(now / TREND_MS);
  const enabled = Boolean(status?.enabled);
  React.useEffect(() => {
    if (!enabled) return;
    if (tab === 'now') void loadUnusual();
    if (tab === 'history') void loadReport();
    if (tab === 'learned' || tab === 'paths') void loadInventory();
  }, [tab, minute, enabled, loadUnusual, loadReport, loadInventory]);

  const onMute = React.useCallback(
    async (path: string, minutes: number) => {
      setNotice(null);
      try {
        const result = await post('/watch/mute', { path, minutes });
        setNotice(result.ok ? `Muted ${path} for ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}.` : errorText(result.status, result.body, 'Could not mute.'));
        setRefresh((value) => value + 1);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not mute.');
      }
    },
    [post]
  );

  const onFeedback = React.useCallback(
    async (path: string, useful: boolean | 'reset') => {
      setNotice(null);
      try {
        const result = await post('/watch/feedback', { path, useful });
        const factor = (result.body as { factor?: number } | undefined)?.factor;
        setNotice(
          result.ok
            ? useful === false
              ? `Noted. ${path} now needs a ${factor && factor > 1 ? `${Math.round((factor - 1) * 100)} % ` : ''}bigger change before it is reported again.`
              : `${path} is back to normal sensitivity${factor && factor > 1 ? ` (still ${Math.round((factor - 1) * 100)} % less sensitive)` : ''}.`
            : errorText(result.status, result.body, 'Could not record that.')
        );
        setRefresh((value) => value + 1);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not record that.');
      }
    },
    [post]
  );

  const onUnmute = React.useCallback(
    async (path: string) => {
      setNotice(null);
      try {
        const result = await post('/watch/unmute', { path });
        setNotice(result.ok ? `Watching ${path} again.` : errorText(result.status, result.body, 'Could not unmute.'));
        setRefresh((value) => value + 1);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not unmute.');
      }
    },
    [post]
  );

  const onReplay = React.useCallback(async () => {
    setReplay('running');
    try {
      const result = await post('/watch/replay', { duration: 'PT24H' });
      setReplay(
        result.ok
          ? (result.body as WatchReplayResult)
          : { ok: false, message: errorText(result.status, result.body, 'The replay failed.') }
      );
    } catch (error) {
      setReplay({ ok: false, message: error instanceof Error ? error.message : 'The replay failed.' });
    }
  }, [post]);

  const onCompile = React.useCallback(
    async (path?: string) => {
      if (!ruleText.trim()) return;
      compileGeneration.current += 1;
      const generation = compileGeneration.current;
      setCompiled('working');
      try {
        const result = await post('/watch/rules/compile', { text: ruleText, ...(path ? { path } : {}) });
        if (generation !== compileGeneration.current) return;
        setCompiled(
          result.ok
            ? (result.body as WatchRuleCompileResult)
            : { ok: false, reason: errorText(result.status, result.body, 'Could not read that.') }
        );
      } catch (error) {
        if (generation !== compileGeneration.current) return;
        setCompiled({ ok: false, reason: error instanceof Error ? error.message : 'Could not read that.' });
      }
    },
    [compileGeneration, post, ruleText]
  );

  // One rule per request, applied on the server to the rules as they are
  // stored now. Sending the whole list from this panel's last poll could undo
  // an edit made elsewhere in the ten seconds since, or bring back a rule a
  // quick second click had just removed.
  const changeRule = React.useCallback(
    async (
      route: '/watch/rules/add' | '/watch/rules/remove',
      body: unknown,
      done: string,
      submitted?: { readonly generation: number }
    ) => {
      setNotice(null);
      try {
        const result = await post(route, body);
        // A remove that finds nothing - a quick second click, another panel
        // got there first, or an id that is no longer the watch's. Which one
        // is not known here, so the notice says only what is: the list is
        // read again below, and shows whether the watch is still there.
        const notStored = route === '/watch/rules/remove' && result.status === 404;
        setNotice(
          result.ok
            ? done
            : notStored
              ? 'No watch is stored under that id any more; the list has been read again.'
              : errorText(result.status, result.body, 'Could not save the watch rules.')
        );
        // Only the draft that was added is cleared, text and read-back
        // together - not when the editor changed or a new read-back started
        // while the request was pending (each bumps the draft generation),
        // and not at all when a stored watch was removed.
        if (result.ok && submitted && submitted.generation === compileGeneration.current) {
          setCompiled(null);
          setRuleText('');
        }
        setRefresh((value) => value + 1);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not save the watch rules.');
      }
    },
    [compileGeneration, post]
  );

  const onAddRule = React.useCallback(async () => {
    if (!compiled || compiled === 'working' || !compiled.ok || !compiled.rule) return;
    await changeRule('/watch/rules/add', { rule: storedRule(compiled.rule) }, 'Watch added.', {
      generation: compileGeneration.current
    });
  }, [changeRule, compileGeneration, compiled]);

  const onDeleteRule = React.useCallback(
    async (id: string) => {
      await changeRule('/watch/rules/remove', { id }, 'Watch removed.');
    },
    [changeRule]
  );

  const onOpenPath = React.useCallback(
    (path: string) => {
      setOpenPath((current) => (current === path ? null : path));
      const known = trends[path];
      if (!known || (known.series !== 'loading' && Date.now() - known.at >= TREND_MS)) void loadTrend(path);
    },
    [loadTrend, trends]
  );

  const incidents = status?.incidents ?? [];
  const activeIncidents = incidents.filter((incident) => incident.status === 'active' && incident.findings.some((finding) => finding.clearedAt === undefined));
  const lead = headline(unreachable && !status ? null : status, now);

  // ---- pieces ---------------------------------------------------------------

  const findingActions = (finding: WatchFinding) =>
    finding.detector === 'feed' ? null : (
      <div className="row">
        <button type="button" className="wk-btn" title="No notification from this path for an hour." onClick={() => onMute(finding.path, 60)}>
          Mute 1 h
        </button>
        <button
          type="button"
          className="wk-btn"
          title="No notification from this path for a day - for something you know about, such as a plugin with nothing to read while moored."
          onClick={() => onMute(finding.path, 24 * 60)}
        >
          Mute 1 day
        </button>
        {finding.detector !== 'rule' ? (
          <button
            type="button"
            className="wk-btn"
            title="This path then needs a bigger change before it is reported again. Wears off over a few weeks."
            onClick={() => onFeedback(finding.path, false)}
          >
            Not useful
          </button>
        ) : null}
      </div>
    );

  const renderFinding = (finding: WatchFinding, live: boolean) => (
    <div className="wk-finding" key={`${finding.key}-${finding.openedAt}`}>
      <div className="stack" style={{ gap: '0.3rem' }}>
        <div className="row" style={{ gap: '0.4rem' }}>
          <Badge tone={finding.severity}>{SEVERITY_WORD[finding.severity] ?? finding.severity}</Badge>
          <span className="wk-finding-title">{finding.title}</span>
        </div>
        <p className="wk-finding-message">{finding.message}</p>
        <p className="muted small">
          Since {formatClockTime(finding.openedAt)} ({formatSpan(now - finding.openedAt)})
        </p>
        {live ? findingActions(finding) : null}
      </div>
      <div>{canTrend(finding) ? <TrendChart series={trends[finding.path]?.series} tone={finding.severity} label={pathLabel(finding.path, finding.title)} /> : null}</div>
    </div>
  );

  const renderIncident = (incident: WatchIncident, live: boolean) => {
    const open = incident.findings.filter((finding) => finding.clearedAt === undefined);
    const cleared = incident.findings.filter((finding) => finding.clearedAt !== undefined);
    const tone = live ? liveTone(incident) : incident.severity;
    const until = incident.status === 'active' ? now : incident.resolvedAt ?? incident.updatedAt;
    return (
      <article className="wk-card" data-tone={tone} key={incident.id}>
        <div className="between">
          <h3>{incident.title}</h3>
          <span className="muted small">
            {formatClockTime(incident.openedAt)}
            {incident.status === 'active' ? '' : `–${formatClockTime(incident.resolvedAt)}`} · {formatSpan(until - incident.openedAt)}
            {incident.interrupted ? ' · plugin restarted' : ''}
          </span>
        </div>
        {live ? open.map((finding) => renderFinding(finding, true)) : null}
        {(live ? cleared : incident.findings).length > 0 ? (
          <details open={!live}>
            <summary>
              {live
                ? `${cleared.length} earlier sign${cleared.length === 1 ? '' : 's'} in this incident, now cleared`
                : `${incident.findings.length} finding${incident.findings.length === 1 ? '' : 's'}`}
            </summary>
            <ul className="wk-plain">
              {(live ? cleared : incident.findings).map((finding) => (
                <li key={`${finding.key}-${finding.openedAt}`}>
                  <span className="small muted">
                    {formatClockTime(finding.openedAt)}
                    {finding.clearedAt !== undefined ? `–${formatClockTime(finding.clearedAt)}` : ''}
                  </span>{' '}
                  <strong>{finding.title}</strong>
                  <br />
                  <span className="wk-finding-message">{finding.message}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {omittedText(incident) ? <p className="muted small">{omittedText(incident)}, to keep the incident short.</p> : null}
        <div className="row">
          <button type="button" className="wk-btn" data-kind="quiet" title="Copies this incident as plain text, for the log or a message." onClick={() => copyFor(incident.id, incidentText(incident))}>
            {copied === incident.id ? 'Copied' : 'Copy as text'}
          </button>
        </div>
      </article>
    );
  };

  const chips: Array<{ text: string; tone?: Tone; title?: string }> = [];
  for (const chip of operatingChips(status?.operating)) chips.push({ text: chip, title: 'The operating state now: each path is judged against what it normally reads in it.' });
  if (status?.paths) {
    const { watched, learning, relearning } = status.paths;
    chips.push({
      text: `${watched} paths watched${learning + relearning > 0 ? ` · ${learning + relearning} still learning` : ''}`,
      title: `${status.paths.ready} ready, ${learning} learning, ${relearning} re-learning after a change of operating state`
    });
  }
  const gnssChip = status?.gnss ? GNSS_CHIP[status.gnss.status] : undefined;
  if (gnssChip) chips.push(gnssChip);
  if (status?.sourcesCompared) chips.push({ text: `${status.sourcesCompared} cross-checked between sources` });
  if (status?.mutes && status.mutes.length > 0) chips.push({ text: `${status.mutes.length} muted`, tone: 'warn' });

  // ---- tabs -----------------------------------------------------------------

  const nowTab = (
    <div className="stack">
      {activeIncidents.length > 0 ? (
        activeIncidents.map((incident) => renderIncident(incident, true))
      ) : (
        <div className="wk-empty">Nothing needs attention right now.</div>
      )}

      <section className="stack" style={{ gap: '0.5rem' }}>
        <div className="between">
          <h4 className="wk-section-title">Closest to their limits</h4>
          {Array.isArray(unusual) && unusual.length > 0 ? (
            <button type="button" className="wk-btn" data-kind="quiet" onClick={() => copyFor('unusual', unusualText(unusual))}>
              {copied === 'unusual' ? 'Copied' : 'Copy as text'}
            </button>
          ) : null}
        </div>
        <p className="muted small">
          The paths furthest from their own normal just now. None of these is reported until it reaches its warning level (the full bar).
        </p>
        {unusual === 'loading' || unusual === null ? <p className="muted small">Ranking…</p> : null}
        {unusual && unusual !== 'loading' && 'error' in unusual ? <p className="wk-notice" data-tone="warn">{unusual.error}</p> : null}
        {Array.isArray(unusual) ? (
          unusual.length === 0 ? (
            <p className="muted">Everything is within its usual range for the current operating state.</p>
          ) : (
            <table className="wk-table">
              <tbody>
                {unusual.slice(0, 8).map((row) => {
                  const fraction = warnFraction(row.score, status?.sensitivity);
                  const tone: Tone = fraction >= 1 ? 'alert' : fraction >= 0.6 ? 'warn' : 'ok';
                  return (
                    <tr key={row.path}>
                      <td style={{ width: '38%' }}>
                        <strong>{pathLabel(row.path, row.title)}</strong>
                        <div className="wk-meter" data-tone={tone} style={{ marginTop: '0.35rem' }} title={`${Math.round(fraction * 100)} % of the way to a warning`}>
                          <span style={{ width: `${Math.max(3, fraction * 100)}%` }} />
                        </div>
                      </td>
                      <td className="wk-finding-message">{row.message}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : null}
      </section>

      {(status?.mutes?.length ?? 0) > 0 || (status?.lessSensitive?.length ?? 0) > 0 ? (
        <section className="stack" style={{ gap: '0.4rem' }}>
          <h4 className="wk-section-title">Quietened by you</h4>
          <ul className="wk-plain">
            {(status?.mutes ?? []).map((mute) => (
              <li key={`mute-${mute.path}`} className="row">
                <span className="mono">{mute.path}</span>
                <span className="muted small">muted until {formatClockTime(mute.until)}</span>
                <button type="button" className="wk-btn" data-kind="quiet" onClick={() => onUnmute(mute.path)}>
                  Unmute
                </button>
              </li>
            ))}
            {(status?.lessSensitive ?? []).map((item) => (
              <li key={`less-${item.path}`} className="row">
                <span className="mono">{item.path}</span>
                <span className="muted small">needs a {Math.round((item.factor - 1) * 100)} % bigger change after your feedback</span>
                <button type="button" className="wk-btn" data-kind="quiet" onClick={() => onFeedback(item.path, 'reset')}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );

  const dayIncidents = incidents.filter((incident) => incident.status === 'active' || (incident.resolvedAt ?? incident.updatedAt) >= now - DAY_MS);
  const chosen = incidents.find((incident) => incident.id === selectedIncident);
  const historyTab = (
    <div className="stack">
      <section className="wk-card">
        <div className="between">
          <h3>Incidents in the last 24 hours</h3>
          <span className="muted small">{dayIncidents.length} · tap a bar for its details</span>
        </div>
        {dayIncidents.length === 0 ? <p className="muted">None.</p> : <Timeline incidents={dayIncidents} from={now - DAY_MS} to={now} selected={selectedIncident} onSelect={setSelectedIncident} />}
      </section>

      {chosen ? renderIncident(chosen, false) : null}

      <section className="wk-card">
        <div className="between">
          <h3>Summary</h3>
          {report && report !== 'loading' && !('error' in report) ? (
            <button type="button" className="wk-btn" data-kind="quiet" onClick={() => copyFor('report', reportText(report))}>
              {copied === 'report' ? 'Copied' : 'Copy for the log'}
            </button>
          ) : null}
        </div>
        {report === 'loading' || report === null ? <p className="muted small">Writing the summary…</p> : null}
        {report && report !== 'loading' && 'error' in report ? <p className="wk-notice" data-tone="warn">{report.error}</p> : null}
        {report && report !== 'loading' && !('error' in report) ? (
          <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'grid', gap: '0.25rem' }}>
            {report.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="wk-card">
        <h3>Every incident kept</h3>
        {incidents.length === 0 ? (
          <p className="muted">No incidents yet.</p>
        ) : (
          <table className="wk-table">
            <thead>
              <tr>
                <th>When</th>
                <th>How long</th>
                <th>What</th>
              </tr>
            </thead>
            <tbody>
              {incidents.map((incident) => (
                <tr key={incident.id} data-clickable="true" onClick={() => setSelectedIncident(incident.id === selectedIncident ? null : incident.id)}>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>
                    {new Date(incident.openedAt).toLocaleDateString(undefined, { weekday: 'short' })} {formatClockTime(incident.openedAt)}
                  </td>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>
                    {incident.status === 'active' ? <Badge tone={liveTone(incident) === 'idle' ? 'warn' : liveTone(incident)}>going on</Badge> : formatSpan((incident.resolvedAt ?? incident.updatedAt) - incident.openedAt)}
                  </td>
                  <td>
                    <Badge tone={incident.severity}>{SEVERITY_WORD[incident.severity] ?? incident.severity}</Badge> {incident.title}
                    {incident.interrupted ? <span className="muted small"> · plugin restarted</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="wk-card">
        <div className="between">
          <h3>Replay the last 24 hours</h3>
          <button type="button" className="wk-btn" onClick={onReplay} disabled={replay === 'running'}>
            {replay === 'running' ? 'Replaying…' : 'Replay'}
          </button>
        </div>
        <p className="muted small">
          Runs a fresh watch over the recorded history, to see what it would have reported - useful after changing the sensitivity or exclusions.
          Needs a history provider (such as InfluxDB) on the server.
        </p>
        {replay && replay !== 'running' ? (
          replay.ok ? (
            <div className="stack" style={{ gap: '0.4rem' }}>
              <p>
                Over {typeof replay.pathsEvaluated === 'number' && replay.pathsEvaluated !== replay.pathsReplayed ? `${replay.pathsEvaluated} of ${replay.pathsReplayed} paths with data` : `${replay.pathsReplayed} paths`}
                {replay.pathsSkipped ? `, ${replay.pathsSkipped} more not replayed` : ''}
                {replay.pathsFailed ? `, ${replay.pathsFailed} could not be read` : ''}
                {replay.truncated ? ', some rows left out' : ''}, it would have opened <strong>{replay.incidentsOpened ?? 0}</strong> incident
                {replay.incidentsOpened === 1 ? '' : 's'} from {replay.findingsOpened ?? 0} finding{replay.findingsOpened === 1 ? '' : 's'}: {describeDetectorCounts(replay.byDetector)}.
              </p>
              {replay.incidents && replay.incidents.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
                  {replay.incidents.slice(0, 8).map((incident) => (
                    <li key={incident.id}>
                      {new Date(incident.openedAt).toLocaleString()} {incident.title}
                    </li>
                  ))}
                </ul>
              ) : null}
              {replay.note ? <p className="muted small">{replay.note}</p> : null}
            </div>
          ) : (
            <p className="wk-notice" data-tone="warn">{replay.message}</p>
          )
        ) : null}
      </section>
    </div>
  );

  const inventoryReady = inventory && inventory !== 'loading' && !('error' in inventory) ? inventory : null;
  const habits = status?.habits ?? [];
  const learnedTab = (
    <div className="stack">
      <p className="muted">
        Nothing here was configured: the watch found it in this boat’s own data. It is why some things that look unusual are not reported - and
        a departure bigger or longer than any of these still is.
      </p>

      <section className="wk-card">
        <h3>Routine it no longer reports</h3>
        <p className="muted small">Departures a path keeps making and coming back from on its own, over the last two weeks.</p>
        {habits.length === 0 ? (
          <p className="muted">Nothing yet: a habit needs at least three such episodes over six hours.</p>
        ) : (
          <table className="wk-table">
            <tbody>
              {habits.map((habit) => (
                <tr key={`${habit.path}-${habit.key}`}>
                  <td style={{ width: '38%' }}>
                    <strong>{habit.name ?? habit.path}</strong>
                  </td>
                  <td>{habitLine(habit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="wk-card">
        <h3>Operating states</h3>
        <p className="muted small">
          Each path keeps a separate normal for each state the boat is in, so a running engine’s temperature is not compared with a cold one.
        </p>
        <div className="wk-chips">
          {operatingChips(status?.operating).map((chip) => (
            <span className="wk-chip" key={chip}>
              <strong>{chip}</strong>
            </span>
          ))}
          {(status?.operating?.length ?? 0) === 0 ? <span className="muted small">No operating state seen yet (engines, navigation state, charger…).</span> : null}
        </div>
        {(status?.regimeChanges ?? []).length > 0 ? (
          <ul className="wk-plain">
            {(status?.regimeChanges ?? []).slice(0, 8).map((change) => (
              <li key={`${change.at}-${change.label}`} className="small">
                <span className="muted">{formatClockTime(change.at)}</span> {change.label} · {change.affected} paths switched to their normal for it
              </li>
            ))}
          </ul>
        ) : null}
        {inventoryReady && (inventoryReady.learnedStates ?? []).length > 0 ? (
          <>
            <h4 className="wk-section-title">States found to move other paths</h4>
            <ul className="wk-plain">
              {(inventoryReady.learnedStates ?? []).map((learned) => (
                <li key={learned.driver} className="small">
                  When <span className="mono">{learned.driver}</span> changes:{' '}
                  {learned.paths.map((item) => `${item.path.split('.').slice(-2).join(' ')}${item.lagMs ? ` (about ${formatSpan(item.lagMs)} later)` : ''}`).join(', ')}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className="wk-card">
        <h3>After a restart</h3>
        <p className="muted small">
          How long each source takes to come back when the server or plugin restarts - so its reconnecting is not reported, and a source that does
          not come back is.
        </p>
        {inventory === 'loading' || inventory === null ? <p className="muted small">Reading…</p> : null}
        {inventory && inventory !== 'loading' && 'error' in inventory ? <p className="wk-notice" data-tone="warn">{inventory.error}</p> : null}
        {inventoryReady ? (
          (inventoryReady.restarts ?? []).length === 0 ? (
            <p className="muted">No restart seen yet.</p>
          ) : (
            <table className="wk-table">
              <tbody>
                {(inventoryReady.restarts ?? []).map((row) => (
                  <tr key={row.source}>
                    <td style={{ width: '38%' }}>
                      <strong>{row.source}</strong>
                    </td>
                    <td>{restartLine(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}
      </section>
    </div>
  );

  const filter = inventoryFilter.trim().toLowerCase();
  const pathsTab = (
    <div className="stack">
      {inventory === 'loading' || inventory === null ? <p className="muted">Reading the inventory…</p> : null}
      {inventory && inventory !== 'loading' && 'error' in inventory ? <p className="wk-notice" data-tone="warn">{inventory.error}</p> : null}
      {inventoryReady ? (
        <>
          <section className="wk-card">
            <h3>
              {inventoryReady.totals.seen} paths found: {inventoryReady.totals.watched} watched
              {inventoryReady.totals.skipped > 0 ? `, ${inventoryReady.totals.skipped} skipped by design` : ''}
              {inventoryReady.totals.capped > 0 ? `, ${inventoryReady.totals.capped} over the path limit` : ''}
            </h3>
            <p className="muted small">Nothing is configured per boat: paths are picked up as they are published.</p>
            <ul className="wk-plain">
              {inventoryReady.capabilities.map((capability) => (
                <li key={capability.id} className="small">
                  <Badge tone={capability.available ? 'ok' : 'idle'}>{capability.available ? 'On' : 'Off'}</Badge> <strong>{capability.label}</strong>
                  <span className="muted">: {capability.available ? capability.detail : `not available - ${capability.detail}`}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="wk-card">
            <div className="between">
              <input
                type="search"
                className="wk-input"
                aria-label="Filter paths"
                placeholder="Filter paths, e.g. battery or engine"
                value={inventoryFilter}
                onChange={(event: { target: { value: string } }) => setInventoryFilter(event.target.value)}
                style={{ flex: '1 1 16rem' }}
              />
              <span className="muted small">
                {inventoryReady.branches.map((branch) => `${branch.branch} ${branch.watched}`).join(' · ')}
              </span>
            </div>
            <table className="wk-table">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>State</th>
                  <th>How it reports</th>
                </tr>
              </thead>
              <tbody>
                {inventoryReady.paths
                  .filter((row) => !filter || row.path.toLowerCase().includes(filter) || (row.displayName ?? '').toLowerCase().includes(filter))
                  .slice(0, 300)
                  .flatMap((row) => {
                    const role = row.role === 'relearning' ? 're-learning' : row.role === 'gnss-input' ? 'GNSS input' : row.role;
                    const tone: Tone = row.role === 'watching' ? 'ok' : row.role === 'skipped' ? 'idle' : 'warn';
                    const lines = [
                      <tr key={row.path} data-clickable={row.role === 'skipped' ? 'false' : 'true'} onClick={() => (row.role === 'skipped' ? undefined : onOpenPath(row.path))}>
                        <td>
                          {row.displayName ? <strong>{row.displayName} </strong> : null}
                          <span className="mono">{row.path}</span>
                        </td>
                        <td>
                          <Badge tone={tone}>{role}</Badge>
                        </td>
                        <td className="muted small">{describeInventoryRow(row).split(' · ').slice(1).join(' · ')}</td>
                      </tr>
                    ];
                    if (openPath === row.path) {
                      lines.push(
                        <tr key={`${row.path}-trend`}>
                          <td colSpan={3}>
                            <TrendChart series={trends[row.path]?.series} tone="ok" label={row.displayName ?? row.path} />
                          </td>
                        </tr>
                      );
                    }
                    return lines;
                  })}
              </tbody>
            </table>
          </section>
        </>
      ) : null}
    </div>
  );

  const watchesTab = (
    <div className="stack">
      <p className="muted">
        Every path is already watched for unusual values without any of these. Add a limit of your own in plain words when you know one that matters -
        it is read back to you before it is added.
      </p>
      <section className="wk-card">
        <div className="row">
          <input
            type="text"
            className="wk-input"
            aria-label="New watch in plain words"
            placeholder="Tell me if the coolant goes above 95 for 2 minutes"
            value={ruleText}
            maxLength={300}
            onChange={(event: { target: { value: string } }) => {
              compileGeneration.current += 1;
              setRuleText(event.target.value);
              setCompiled(null);
            }}
            onKeyDown={(event: { key: string }) => {
              if (event.key === 'Enter') void onCompile();
            }}
            style={{ flex: '1 1 16rem' }}
          />
          <button type="button" className="wk-btn" data-kind="primary" onClick={() => onCompile()} disabled={!ruleText.trim() || compiled === 'working'}>
            {compiled === 'working' ? 'Reading…' : 'Read it back'}
          </button>
        </div>
        {compiled && compiled !== 'working' ? (
          compiled.ok ? (
            <div className="stack" style={{ gap: '0.3rem' }}>
              <p>
                <strong>{compiled.description}</strong>
              </p>
              {compiled.reading ? <p className="small" style={{ color: 'var(--wk-warn)' }}>{compiled.reading}</p> : null}
              <p className="small" style={{ color: compiled.source === 'model' ? 'var(--wk-warn)' : 'var(--wk-muted)' }}>
                {compiled.source === 'model'
                  ? `Interpreted by ${compiled.model ?? 'the model'}: check the reading above before adding it.`
                  : 'Read by the built-in reader, without a model.'}{' '}
                {describeCompileEvidence(compiled)}
              </p>
              <div className="row">
                <button type="button" className="wk-btn" data-kind="primary" onClick={onAddRule}>
                  Add this watch
                </button>
                <button type="button" className="wk-btn" onClick={() => setCompiled(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: '0.3rem' }}>
              <p className="wk-notice" data-tone="warn">{compiled.reason}</p>
              {compiled.assistNote ? (
                <p className="muted small">
                  {compiled.model ? `Also asked ${compiled.model}: ` : ''}
                  {compiled.assistNote}
                </p>
              ) : null}
              {compiled.alternatives && compiled.alternatives.length > 0 ? (
                <div className="row">
                  {compiled.alternatives.map((alternative) => (
                    <button key={alternative.path} type="button" className="wk-btn" title={alternative.path} onClick={() => onCompile(alternative.path)}>
                      {alternative.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </section>
      <section className="wk-card">
        <h3>Your watches</h3>
        {(status?.rules ?? []).length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul className="wk-plain">
            {(status?.rules ?? []).map((rule) => (
              <li key={rule.id} className="row">
                {rule.firing ? <Badge tone="alert">Firing</Badge> : <Badge tone="ok">Quiet</Badge>}
                <span style={{ fontWeight: rule.firing ? 700 : 400 }}>{rule.description}</span>
                {rule.current ? <span className="muted small">now {rule.current}</span> : null}
                <button type="button" className="wk-btn" data-kind="quiet" onClick={() => onDeleteRule(rule.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );

  const firing = (status?.rules ?? []).filter((rule) => rule.firing).length;
  const counts: Partial<Record<Tab, number>> = { now: ongoing.length, watches: firing };

  return (
    <section className="wk">
      <style>{PANEL_CSS}</style>
      <div className="wk-top">
        <h2>Watchkeeper</h2>
        <span className="muted small">
          {unreachable && status
            ? `Not refreshed since ${formatClockTime(updatedAt ?? undefined)}: what is shown may be out of date`
            : updatedAt
              ? `Learns this boat’s normal from its own data · updated ${formatClockTime(updatedAt)}`
              : 'Learns this boat’s normal from its own data'}
        </span>
      </div>

      <div className="wk-hero" data-tone={unreachable ? 'idle' : lead.tone}>
        <div className="wk-hero-line">
          <span className="wk-dot" data-tone={unreachable ? 'idle' : lead.tone} />
          <span className="wk-hero-text">{unreachable && !status ? 'Watch status unavailable' : lead.text}</span>
        </div>
        {lead.detail ? <p className="muted">{lead.detail}</p> : null}
        {status?.enabled && chips.length > 0 ? (
          <div className="wk-chips">
            {chips.map((chip) => (
              <span className="wk-chip" data-tone={chip.tone} key={chip.text} title={chip.title}>
                {chip.text}
              </span>
            ))}
          </div>
        ) : null}
        {status?.lastError ? <p className="wk-notice" data-tone="warn">{status.lastError}</p> : null}
      </div>

      {notice ? (
        <p className="wk-notice" style={{ marginTop: '0.75rem' }} role="status">
          {notice}
        </p>
      ) : null}
      {manualCopy !== null ? (
        <div style={{ marginTop: '0.5rem' }}>
          <textarea
            key={manualCopyKey}
            readOnly
            autoFocus
            aria-label="Text to copy"
            value={manualCopy}
            rows={Math.min(12, manualCopy.split('\n').length + 1)}
            style={{ width: '100%', boxSizing: 'border-box', fontFamily: 'ui-monospace, monospace', fontSize: '0.85rem' }}
            onFocus={(event: { currentTarget: HTMLTextAreaElement }) => selectAll(event.currentTarget)}
            // The tap that follows focus on iOS (and a mouseup elsewhere)
            // moves the caret and undoes the selection: select again.
            onClick={(event: { currentTarget: HTMLTextAreaElement }) => selectAll(event.currentTarget)}
          />
          <button type="button" className="wk-btn" onClick={closeManualCopy}>
            Done
          </button>
        </div>
      ) : null}

      {status?.enabled ? (
        <>
          <nav className="wk-tabs" role="tablist">
            {TABS.map((item) => (
              <button key={item.id} type="button" role="tab" className="wk-tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
                {item.label}
                {counts[item.id] ? <span className="wk-count">{counts[item.id]}</span> : null}
              </button>
            ))}
          </nav>
          <div role="tabpanel">
            {tab === 'now' ? nowTab : null}
            {tab === 'history' ? historyTab : null}
            {tab === 'learned' ? learnedTab : null}
            {tab === 'paths' ? pathsTab : null}
            {tab === 'watches' ? watchesTab : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
