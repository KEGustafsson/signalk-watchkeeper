/**
 * The panel's stylesheet, scoped under `.wk`. One place for its colours, so
 * a severity looks the same in the headline, a card, a chart and the
 * timeline.
 */
export const PANEL_CSS = `
.wk {
  --wk-ink: #0f172a;
  --wk-muted: #334155;
  --wk-faint: #94a3b8;
  --wk-line: #e2e8f0;
  --wk-surface: #ffffff;
  --wk-sunken: #f8fafc;
  --wk-ok: #15803d;
  --wk-ok-soft: #f0fdf4;
  --wk-ok-line: #bbf7d0;
  --wk-warn: #b45309;
  --wk-warn-soft: #fffbeb;
  --wk-warn-line: #fcd34d;
  --wk-alert: #b91c1c;
  --wk-alert-soft: #fef2f2;
  --wk-alert-line: #fca5a5;
  --wk-accent: #1d4ed8;
  --wk-band: rgba(21, 128, 61, 0.12);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  color: var(--wk-ink);
  font-size: 16px;
  line-height: 1.5;
  max-width: 1280px;
}
.wk * { box-sizing: border-box; }
/* The Signal K admin's own stylesheet (Bootstrap) styles bare elements: keep
   its widths, margins and fonts off the panel's. */
.wk button { width: auto; margin: 0; line-height: 1.3; text-transform: none; }
.wk h2, .wk h3, .wk h4 { font-family: inherit; color: inherit; }
.wk table { margin: 0; }
.wk ul, .wk ol { margin-bottom: 0; }
.wk p { margin: 0; }
.wk h2, .wk h3, .wk h4 { margin: 0; line-height: 1.25; }
.wk .wk-muted { color: var(--wk-muted); }
.wk .wk-small { font-size: 0.9rem; }
.wk .wk-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; overflow-wrap: anywhere; }
.wk .wk-row { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
.wk .wk-stack { display: grid; gap: 0.75rem; }
.wk .wk-between { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; flex-wrap: wrap; }

.wk-top { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.75rem; }
.wk-top h2 { font-size: 1.35rem; }

.wk-hero { border-radius: 12px; padding: 1rem 1.1rem; border: 1px solid var(--wk-line); background: var(--wk-surface); display: grid; gap: 0.6rem; }
.wk-hero[data-tone='ok'] { background: var(--wk-ok-soft); border-color: var(--wk-ok-line); }
.wk-hero[data-tone='warn'] { background: var(--wk-warn-soft); border-color: var(--wk-warn-line); }
.wk-hero[data-tone='alert'] { background: var(--wk-alert-soft); border-color: var(--wk-alert-line); }
.wk-hero-line { display: flex; gap: 0.7rem; align-items: center; }
.wk-hero-text { font-size: 1.3rem; font-weight: 700; }
.wk-dot { width: 0.85rem; height: 0.85rem; border-radius: 50%; flex: none; background: var(--wk-faint); }
.wk-dot[data-tone='ok'] { background: var(--wk-ok); }
.wk-dot[data-tone='warn'] { background: var(--wk-warn); }
.wk-dot[data-tone='alert'] { background: var(--wk-alert); box-shadow: 0 0 0 4px rgba(185, 28, 28, 0.15); }

.wk-chips { display: flex; gap: 0.4rem; flex-wrap: wrap; }
.wk-chip { display: inline-flex; gap: 0.3rem; align-items: center; padding: 0.15rem 0.6rem; border-radius: 999px; background: var(--wk-surface); border: 1px solid var(--wk-line); font-size: 0.82rem; color: var(--wk-muted); white-space: nowrap; }
.wk-chip strong { color: var(--wk-ink); font-weight: 600; }
.wk-chip[data-tone='warn'] { color: var(--wk-warn); border-color: var(--wk-warn-line); }
.wk-chip[data-tone='alert'] { color: var(--wk-alert); border-color: var(--wk-alert-line); }
.wk-chip[data-tone='ok'] { color: var(--wk-ok); border-color: var(--wk-ok-line); }

.wk-tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--wk-line); margin: 1rem 0 0.9rem 0; overflow-x: auto; }
.wk-tab { appearance: none; border: none; background: none; padding: 0.55rem 0.85rem; font: inherit; color: var(--wk-muted); cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
.wk-tab:hover { color: var(--wk-ink); }
.wk-tab[aria-selected='true'] { color: var(--wk-ink); font-weight: 600; border-bottom-color: var(--wk-accent); }
.wk-tab .wk-count { display: inline-block; min-width: 1.3rem; padding: 0 0.35rem; margin-left: 0.3rem; border-radius: 999px; background: var(--wk-alert); color: #fff; font-size: 0.72rem; font-weight: 700; text-align: center; }

.wk-card { border: 1px solid var(--wk-line); border-radius: 10px; background: var(--wk-surface); padding: 0.85rem 1rem; display: grid; gap: 0.6rem; }
.wk-card[data-tone='warn'] { border-left: 4px solid var(--wk-warn); }
.wk-card[data-tone='alert'] { border-left: 4px solid var(--wk-alert); }
.wk-card h3 { font-size: 1.05rem; }
.wk-section-title { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--wk-muted); font-weight: 700; margin: 0.3rem 0 0.1rem 0; }

.wk-badge { display: inline-block; padding: 0.05rem 0.45rem; border-radius: 4px; font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
.wk-badge[data-tone='warn'] { background: var(--wk-warn-soft); color: var(--wk-warn); border: 1px solid var(--wk-warn-line); }
.wk-badge[data-tone='alert'] { background: var(--wk-alert-soft); color: var(--wk-alert); border: 1px solid var(--wk-alert-line); }
.wk-badge[data-tone='ok'] { background: var(--wk-ok-soft); color: var(--wk-ok); border: 1px solid var(--wk-ok-line); }
.wk-badge[data-tone='idle'] { background: var(--wk-sunken); color: var(--wk-muted); border: 1px solid var(--wk-line); }

.wk-finding { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 300px); gap: 0.4rem 1rem; padding-top: 0.6rem; border-top: 1px solid var(--wk-line); }
.wk-finding:first-of-type { border-top: none; padding-top: 0; }
.wk-finding-title { font-weight: 600; }
.wk-finding-message { color: var(--wk-muted); font-size: 0.88rem; overflow-wrap: anywhere; }
@media (max-width: 640px) { .wk-finding { grid-template-columns: minmax(0, 1fr); } }

.wk-btn { appearance: none; font: inherit; font-size: 0.85rem; padding: 0.3rem 0.7rem; border-radius: 6px; border: 1px solid #cbd5e1; background: var(--wk-surface); color: var(--wk-ink); cursor: pointer; }
.wk-btn:hover { border-color: var(--wk-muted); }
.wk-btn:disabled { opacity: 0.55; cursor: default; }
.wk-btn[data-kind='primary'] { background: var(--wk-accent); border-color: var(--wk-accent); color: #fff; }
.wk-btn[data-kind='quiet'] { border-color: transparent; color: var(--wk-accent); padding-left: 0.3rem; padding-right: 0.3rem; }

.wk-chart { display: block; width: 100%; height: 76px; }
.wk-chart-legend { display: flex; justify-content: space-between; gap: 0.5rem; font-size: 0.75rem; color: var(--wk-muted); }

.wk details > summary { cursor: pointer; color: var(--wk-muted); font-size: 0.88rem; }
.wk details[open] > summary { margin-bottom: 0.4rem; }
.wk ul.wk-plain { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.35rem; }

.wk-meter { position: relative; height: 6px; border-radius: 3px; background: var(--wk-line); overflow: hidden; width: 100%; }
.wk-meter > span { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; background: var(--wk-ok); }
.wk-meter[data-tone='warn'] > span { background: var(--wk-warn); }
.wk-meter[data-tone='alert'] > span { background: var(--wk-alert); }

.wk-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
.wk-table th { text-align: left; font-weight: 600; color: var(--wk-muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--wk-line); }
.wk-table td { padding: 0.45rem 0.5rem; border-bottom: 1px solid var(--wk-line); vertical-align: top; }
.wk-table tr[data-clickable='true'] { cursor: pointer; }
.wk-plain-btn { font: inherit; color: inherit; text-align: left; background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; text-decoration-color: var(--wk-faint); text-underline-offset: 2px; }
.wk-plain-btn:focus-visible, .wk-timeline rect[role='button']:focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
.wk-table tr[data-clickable='true']:hover td { background: var(--wk-sunken); }

.wk-input { font: inherit; padding: 0.4rem 0.6rem; border-radius: 6px; border: 1px solid #cbd5e1; min-width: 0; background: var(--wk-surface); color: var(--wk-ink); }
.wk-notice { padding: 0.5rem 0.75rem; border-radius: 8px; background: var(--wk-sunken); border: 1px solid var(--wk-line); color: var(--wk-muted); }
.wk-notice[data-tone='warn'] { background: var(--wk-warn-soft); border-color: var(--wk-warn-line); color: var(--wk-warn); }

.wk-timeline { display: block; width: 100%; }
.wk-timeline rect[data-bar] { cursor: pointer; }
.wk-empty { padding: 1.2rem; text-align: center; color: var(--wk-muted); border: 1px dashed var(--wk-line); border-radius: 10px; }

.wk-board { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 0.9rem; align-items: start; }
@media (max-width: 420px) { .wk-board { grid-template-columns: minmax(0, 1fr); } }
.wk-tile { border: 1px solid var(--wk-line); border-radius: 12px; background: var(--wk-surface); overflow: hidden; }
.wk-tile[data-tone='warn'] { border-color: var(--wk-warn-line); }
.wk-tile[data-tone='alert'] { border-color: var(--wk-alert-line); }
.wk-tile-head { display: flex; align-items: center; gap: 0.6rem; padding: 0.7rem 0.9rem; background: var(--wk-sunken); border-bottom: 1px solid var(--wk-line); }
.wk-tile[data-tone='warn'] .wk-tile-head { background: var(--wk-warn-soft); }
.wk-tile[data-tone='alert'] .wk-tile-head { background: var(--wk-alert-soft); }
.wk-tile-name { font-size: 1.1rem; font-weight: 700; }
.wk-tile-summary { margin-left: auto; font-size: 0.88rem; color: var(--wk-muted); text-align: right; }
.wk-tile-body { display: grid; }
.wk-vrow { display: grid; grid-template-columns: minmax(0, 1fr) auto 120px; gap: 0.2rem 0.75rem; align-items: center; padding: 0.5rem 0.9rem; border-top: 1px solid var(--wk-line); }
.wk-vrow:first-child { border-top: none; }
.wk-vrow[data-tone='near'] { box-shadow: inset 3px 0 0 var(--wk-warn-line); }
.wk-vrow[data-tone='learning'], .wk-vrow[data-tone='muted'] { color: var(--wk-muted); }
.wk-vname { font-weight: 500; overflow-wrap: anywhere; }
.wk-vnorm { font-size: 0.84rem; color: var(--wk-muted); }
.wk-vvalue { font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; font-size: 1.02rem; }
.wk-spark { display: block; width: 120px; height: 28px; }
.wk-spark-big { width: 100%; height: 64px; }
.wk-spark-empty { font-size: 0.8rem; color: var(--wk-faint); }
.wk-problem { padding: 0.8rem 0.9rem; border-top: 1px solid var(--wk-line); display: grid; gap: 0.35rem 1rem; grid-template-columns: minmax(0, 1fr) auto; }
.wk-problem > * { grid-column: 1; }
.wk-problem > .wk-actions { grid-column: 2; grid-row: 1 / span 2; align-self: start; justify-content: flex-end; }
@media (max-width: 700px) { .wk-problem { grid-template-columns: minmax(0, 1fr); } .wk-problem > .wk-actions { grid-column: 1; grid-row: auto; justify-content: flex-start; } }
.wk-problem:first-child { border-top: none; }
.wk-problem[data-tone='warn'] { background: #fffdf5; box-shadow: inset 4px 0 0 var(--wk-warn); }
.wk-problem[data-tone='alert'] { background: #fff8f8; box-shadow: inset 4px 0 0 var(--wk-alert); }
.wk-problem-head { display: flex; justify-content: space-between; align-items: baseline; gap: 0.6rem; flex-wrap: wrap; }
.wk-problem-title { font-size: 1.08rem; font-weight: 700; }
.wk-problem[data-tone='warn'] .wk-problem-title { color: #92400e; }
.wk-problem[data-tone='alert'] .wk-problem-title { color: #991b1b; }
.wk-problem-sentence { font-size: 1rem; }
.wk-also { font-size: 0.9rem; color: var(--wk-muted); }
.wk-more { appearance: none; border: none; background: none; font: inherit; font-size: 0.9rem; color: var(--wk-accent); cursor: pointer; padding: 0.55rem 0.9rem; text-align: left; border-top: 1px solid var(--wk-line); width: 100%; }
.wk-more:hover { background: var(--wk-sunken); }
.wk-heading { font-size: 1.15rem; font-weight: 700; margin: 0.4rem 0 0 0; }
.wk-allgood { padding: 1.1rem 1.2rem; border-radius: 12px; background: var(--wk-ok-soft); border: 1px solid var(--wk-ok-line); color: #14532d; font-size: 1.05rem; font-weight: 600; }
.wk-problems { display: grid; gap: 0.7rem; }
.wk-problem-card { border: 1px solid var(--wk-line); border-radius: 12px; background: var(--wk-surface); overflow: hidden; }
.wk-problem-system { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; color: var(--wk-muted); padding: 0.55rem 0.9rem 0 0.9rem; }
.wk-problem-card .wk-problem { border-top: none; }
.wk-systems { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.wk-system { appearance: none; font: inherit; display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.45rem 0.8rem; border-radius: 999px; border: 1px solid var(--wk-line); background: var(--wk-surface); color: var(--wk-ink); cursor: pointer; }
.wk-system:hover { border-color: var(--wk-muted); }
.wk-system[aria-pressed='true'] { border-color: var(--wk-accent); box-shadow: 0 0 0 2px rgba(29, 78, 216, 0.15); }
.wk-system[data-tone='warn'] { border-color: var(--wk-warn-line); background: var(--wk-warn-soft); }
.wk-system[data-tone='alert'] { border-color: var(--wk-alert-line); background: var(--wk-alert-soft); }
`;
