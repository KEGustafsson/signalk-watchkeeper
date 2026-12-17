'use strict';

const { describePath, formatDelta, formatDuration, formatValue } = require('./format.cjs');
const { samePair } = require('./narrate.cjs');
const { peakOf } = require('./crest.cjs');

/**
 * What a finding says in everyday words, for the panel: a headline and a
 * sentence or two - what, how much, what is normal here, which way it is
 * going. The measured statement (narrate.cjs) stays beside it as the
 * details. Every number is one the detector measured.
 */

// The boat's systems, by the Signal K branch a path is in: what the panel
// groups its paths under.
const SYSTEMS = [
  [/^electrical\./, 'electrical', 'Electrical'],
  [/^propulsion\./, 'engines', 'Engines'],
  [/^tanks\./, 'tanks', 'Tanks'],
  [/^navigation\./, 'navigation', 'Navigation'],
  [/^steering\./, 'navigation', 'Navigation'],
  [/^environment\.(?:inside|nano|cpu)/, 'onboard', 'On board'],
  [/^environment\./, 'environment', 'Weather and water'],
  [/^networking\./, 'network', 'Network'],
  [/^communication\./, 'network', 'Network'],
  [/^(?:sensors|sensorDevice)\./, 'sensors', 'Sensors'],
  [/^control\./, 'controls', 'Controls'],
  [/^vision\./, 'vision', 'Vision'],
  [/^gnss$/, 'navigation', 'Navigation'],
  [/^feed$/, 'feed', 'Data feed']
];

function systemOf(path) {
  for (const [pattern, id, name] of SYSTEMS) if (pattern.test(String(path || ''))) return { id, name };
  const first = String(path || 'other').split('.')[0] || 'other';
  return { id: first, name: first[0].toUpperCase() + first.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2') };
}

function engineName(path) {
  const id = String(path).split('.')[1] || '';
  const bare = id.replace(/[_-]?engine$/i, '');
  if (/^(prt|port|p)$/i.test(bare)) return 'port engine';
  if (/^(stb|stbd|starboard|s)$/i.test(bare)) return 'starboard engine';
  return `${bare.replace(/[_-]+/g, ' ') || id} engine`;
}

/**
 * An operating state key (`navigation.state=moored;propulsion.prt_engine.revolutions=stopped`)
 * as a phrase: `moored, engines stopped`.
 */
function regimePhrase(key) {
  if (!key) return '';
  const parts = String(key)
    .split(';')
    .map((part) => part.split('='))
    .filter((pair) => pair.length === 2);
  const words = [];
  const engines = parts.filter(([path]) => /^propulsion\.[^.]+\.(revolutions|state)$/.test(path));
  if (engines.length > 0) {
    const states = new Set(engines.map(([, state]) => state));
    if (states.size === 1) words.push(`${engines.length > 1 ? 'engines' : engineName(engines[0][0])} ${engines[0][1]}`);
    else for (const [path, state] of engines) words.push(`${engineName(path)} ${state}`);
  }
  for (const [path, state] of parts) {
    if (engines.some(([enginePath]) => enginePath === path)) continue;
    if (path === 'navigation.state') words.push(state);
    else if (path === 'watchkeeper.daylight') words.push(state === 'night' ? 'at night' : state === 'day' ? 'by day' : `at ${state}`);
    else if (/charg/i.test(path)) words.push(state === 'off' ? 'charger off' : `charger ${state}`);
    else if (/inverter/i.test(path)) words.push(state === 'off' ? 'inverter off' : `inverter ${state}`);
    else words.push(`${describePath(path.split('.').slice(-1)[0]).toLowerCase()} ${displayValue(state)}`);
  }
  return words.join(', ');
}

function displayValue(value) {
  if (value === 'true' || value === true) return 'on';
  if (value === 'false' || value === false) return 'off';
  return String(value);
}

/**
 * `{ headline, sentence }` for a finding. `extra`: `decimals` (the path's
 * precision), `band` (`lowText`/`highText`, its usual range now) and
 * `regime` (the operating state it is judged in, as a phrase).
 */
function plainFinding(detector, info, evidence = {}, cond = {}, extra = {}) {
  const path = info && info.path;
  const units = info && info.units;
  const decimals = extra.decimals;
  const name = shortName(describePath(path, info && info.displayName));
  const value = (v) => formatValue(path, v, units, decimals);
  const delta = (v, options = {}) => formatDelta(path, v, units, { decimals, ...options });
  const normally = (band) => (band ? `Normally ${band.lowText} – ${band.highText}${extra.regime ? ` (${extra.regime})` : ''}.` : '');
  // Eased well back from how far it went (crest.cjs): that height, told first.
  const crest = evidence.crest && typeof evidence.crest === 'object' ? evidence.crest : undefined;
  // A silence since its last reading ever heard, which a restart does not move.
  const quietFor = Math.max(evidence.silentFor || 0, Number.isFinite(evidence.heardFor) ? evidence.heardFor : 0);

  switch (detector) {
    case 'shift': {
      const height = crest && Number.isFinite(crest.z) ? crest : undefined;
      const high = height
        ? (Number.isFinite(height.delta) && height.delta !== 0 ? height.delta : height.z) > 0
        : Number.isFinite(evidence.delta) ? evidence.delta > 0 : evidence.z > 0;
      const { value: last, average, baseline } = evidence;
      const peak = height ? peakOf(height) : undefined;
      // Still out where it went: told as it is (crest.cjs).
      const reached = peak && !height.still ? peak.value : undefined;
      const back = [last, average, baseline].every(Number.isFinite) && Math.sign(last - baseline) !== Math.sign(evidence.delta);
      const now = Number.isFinite(reached)
        ? `It reached ${value(reached)}${peak.averaged ? ' on average' : ''}; ${value(last)} now`
        : back
          ? `${value(average)} on average over the last few seconds (last reading ${value(last)})`
          : value(last);
      const band = extra.band || (Number.isFinite(baseline) ? { lowText: value(baseline), highText: value(baseline) } : undefined);
      // Not once it is told by its height: the slope still has the climb in
      // it, and "rising" beside a reading on its way down is a contradiction.
      const slope = !Number.isFinite(reached) && Number.isFinite(evidence.slopePerMinute) && Math.abs(evidence.slopePerMinute) > 0
        ? ` ${evidence.slopePerMinute > 0 ? 'Rising' : 'Falling'} ${delta(Math.abs(evidence.slopePerMinute), { signed: false })} a minute.`
        : '';
      // Reported despite the habit for going further than it usually does,
      // or for lasting longer (habits.judge()): which of the two, said.
      const size = Math.abs((height || evidence).z);
      const longer = evidence.usual && Number.isFinite(evidence.lasted) && evidence.lasted > evidence.usual.durationMs;
      const why = evidence.usual && size > evidence.usual.peak ? ', but not this far' : longer ? ', but not for this long' : '';
      const usual = evidence.usual && Number.isFinite(evidence.usual.count)
        ? ` It does this now and then (${evidence.usual.count} times in ${formatDuration(evidence.usual.sinceMs)})${why}.`
        : '';
      return {
        headline: `${name} is ${high ? 'high' : 'low'}`,
        sentence: `${now}. ${extra.band ? normally(band) : `Usually ${value(baseline)}.`}${slope}${usual}`
      };
    }
    case 'dropout': {
      const every = Number.isFinite(evidence.intervalMean) ? `it normally reports every ${formatDuration(evidence.intervalMean)}` : '';
      if (Number.isFinite(evidence.unavailableSince)) {
        // The "no value" spell itself, not the silence before it began.
        const span = Number.isFinite(evidence.unavailableFor) ? evidence.unavailableFor : evidence.silentFor || 0;
        return {
          headline: `${name} has no value`,
          sentence: `Its sensor has sent “no value” for ${formatDuration(span)}${every ? `; ${every}` : ''}.${evidence.source ? ` Source: ${evidence.source}.` : ''}`
        };
      }
      if (Number.isFinite(evidence.stops) && evidence.stops >= 2) {
        return {
          headline: `${name} keeps stopping`,
          sentence:
            `Stopped ${evidence.stops} times in ${formatDuration(evidence.stopsFor)}, for up to ${formatDuration(evidence.longestMs)}` +
            `${every ? `; ${every}` : ''}.${evidence.source ? ` Source: ${evidence.source}.` : ''}`
        };
      }
      const routine = evidence.usual && Number.isFinite(evidence.usual.count)
        ? ` It goes quiet now and then (${evidence.usual.count} times in ${formatDuration(evidence.usual.sinceMs)}), but not this long.`
        : '';
      return {
        headline: `${name} has stopped updating`,
        sentence: `Nothing for ${formatDuration(quietFor)}${every ? `; ${every}` : ''}.${evidence.source ? ` Source: ${evidence.source}.` : ''}${routine}`
      };
    }
    case 'frozen':
      return {
        headline: `${name} looks stuck`,
        sentence:
          `Exactly ${value(evidence.value)} for ${formatDuration(evidence.frozenFor)} (${evidence.repeats} updates). ` +
          (Number.isFinite(evidence.usualRunMs) ? `It normally changes within ${formatDuration(evidence.usualRunMs)}.` : 'It normally changes on most updates.')
      };
    case 'newState': {
      const known = Array.isArray(evidence.known) && evidence.known.length > 0 ? ` Before, it was: ${evidence.known.slice(0, 5).map(displayValue).join(', ')}.` : '';
      return { headline: `${name} is ${displayValue(evidence.value)}`, sentence: `A value it has not had before.${known}` };
    }
    case 'cycling':
      return {
        headline: `${name} keeps switching`,
        sentence:
          (crest && Number.isFinite(crest.lastHour) ? `Up to ${crest.lastHour} changes an hour; ${evidence.lastHour} in the last hour now` : `${evidence.lastHour} changes in the last hour`) +
          `; normally about ${Number(evidence.baselinePerHour || 0).toFixed(1)} an hour.`
      };
    case 'rate':
      return {
        headline: `${name} is counting fast`,
        sentence: (Number.isFinite(evidence.factor)
          ? `${delta(evidence.ratePerMinute, { signed: false })} a minute over the last ${formatDuration(evidence.windowMs)}: ${evidence.factor.toFixed(1)} times its fastest in the past week.`
          : `${delta(evidence.ratePerMinute, { signed: false })} a minute, after not counting at all in the past week.`) +
          (crest && Number.isFinite(crest.ratePerMinute) ? ` At its fastest, ${delta(Math.abs(crest.ratePerMinute), { signed: false })} a minute.` : '')
      };
    case 'forecast': {
      const limit = evidence.label ? `its ${evidence.zone} limit (${evidence.label})` : `its ${evidence.zone} zone at ${value(evidence.limit)}`;
      return {
        headline: `${name} is heading for ${evidence.zone === 'low' ? 'its limit' : `its ${evidence.zone} zone`}`,
        sentence: `${value(evidence.value)} now, ${evidence.slopePerMinute > 0 ? 'rising' : 'falling'} ${delta(Math.abs(evidence.slopePerMinute), { signed: false })} a minute: it reaches ${limit} in about ${formatDuration(evidence.etaMs)} if that goes on.`
      };
    }
    case 'disagree':
      return {
        headline: `${name}: two sources disagree`,
        sentence: `${evidence.primary} reads ${value(evidence.primaryValue)}, ${evidence.source} reads ${value(evidence.value)}: ${delta(Math.abs(evidence.diff), { signed: false })} apart; normally within ${delta(evidence.usualGap || 0, { signed: false })}.` +
          (crest && Number.isFinite(crest.diff)
            ? ` ${samePair(evidence) ? 'They were' : `${crest.primary} and ${crest.source} were`} up to ${delta(Math.abs(crest.diff), { signed: false })} apart.`
            : '')
      };
    case 'failover':
      if (Array.isArray(evidence.members)) {
        const named = Array.isArray(evidence.names) ? evidence.names : [];
        const more = evidence.switched > named.length ? ` and ${evidence.switched - named.length} more` : '';
        const to = Array.isArray(evidence.to) ? evidence.to.join(' and ') : String(evidence.to);
        return { headline: `${evidence.from} has gone quiet`, sentence: `${evidence.switched} of its readings are read from ${to} now: ${named.join(', ')}${more}.` };
      }
      return { headline: `${name} switched source`, sentence: `${evidence.from} went quiet; it is read from ${evidence.to} now.` };
    case 'device': {
      const named = Array.isArray(evidence.names) ? evidence.names : [];
      const more = evidence.silent > named.length ? ` and ${evidence.silent - named.length} more` : '';
      return {
        headline: `${evidence.source} has gone quiet`,
        sentence: `Nothing heard from it for ${formatDuration(quietFor)}. ${evidence.silent} of its readings stopped together: ${named.join(', ')}${more}.`
      };
    }
    case 'feed':
      return {
        headline: 'Signal K data stopped arriving',
        sentence: `${evidence.silent} of ${evidence.regular} regularly updating paths have gone quiet${Array.isArray(evidence.sources) && evidence.sources.length > 0 ? ` (sources: ${evidence.sources.slice(0, 5).join(', ')})` : ''}.`
      };
    default:
      return undefined;
  }
}

// The words a system's paths start with, which its tile already says.
const SYSTEM_WORDS = /^(?:Networking|Communication|Control|Electrical|Vision|Sensors?(?: device)?|Navigation|Environment|Steering)\s+/;

/** A path's name inside its system's tile: `Edge link arabella jitter` under Network. */
function shortName(name) {
  const short = String(name || '').replace(SYSTEM_WORDS, '');
  return short ? short[0].toUpperCase() + short.slice(1) : String(name || '');
}

module.exports = { SYSTEMS, plainFinding, regimePhrase, shortName, systemOf };
