'use strict';

const {
  describePathParts,
  formatDelta: formatDeltaIn,
  formatDuration,
  formatPlain,
  formatPlainDelta,
  formatValue: formatValueIn,
  plainDecimals,
  plainDuration
} = require('./format.cjs');
const rules = require('./rules.cjs');
const { peakOf } = require('./crest.cjs');

/**
 * Finding text, from templates.
 *
 * Deliberately not a language model. Every number below is one the detector
 * measured, rendered in the operator's units, so the text cannot drift from
 * the data and needs no verification - and it costs nothing to produce.
 *
 * Each finding has two texts. `title` and `message` are for the owner - the
 * panel, the copied incident and the Signal K notification: numbers rounded
 * to what matters (13.3 V, 87 %), "usually X", and how far out it is in
 * words. `detail` keeps the exact figures (the measured value to the
 * detector's precision, how many normal variations it is out, the rate of
 * change) for the panel's tooltip and the API. A level's `brief` is its
 * value and usual alone, for a line about a departure that is already over.
 */

const GNSS_TITLES = {
  jump: 'GNSS position jumped',
  deadReckoning: 'GNSS fix disagrees with dead reckoning',
  sourcesDisagree: 'GNSS receivers disagree',
  quality: 'GNSS fix quality dropped',
  frozen: 'GNSS fix stopped moving',
  clock: 'GNSS clock jumped',
  lost: 'GNSS position lost'
};

function displayValue(value) {
  if (value === 'true' || value === true) return 'on (true)';
  if (value === 'false' || value === false) return 'off (false)';
  return `"${value}"`;
}

/** `"alarm" or "off"`, `"a", "b" or "c"`. */
function orList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

/** "; it has had 6 such rises in the past 3 days, up to 8.1×, lasting up to 2 min" */
function habitClause(usual, noun, size) {
  if (!usual || !Number.isFinite(usual.count)) return '';
  const days = usual.sinceMs >= 2 * 24 * 60 * 60 * 1000 ? `${Math.round(usual.sinceMs / (24 * 60 * 60 * 1000))} days` : formatDuration(usual.sinceMs);
  return `; it has had ${usual.count} such ${noun} in the past ${days}, usually up to ${size(usual.peak)}, lasting up to ${formatDuration(usual.durationMs)}`;
}

/**
 * A departure judged by how far the path's average usually strays, when
 * that is much less than its readings' scatter: a small change in readings
 * that scatter widely, but one their average never makes.
 */
function straysClause(path, evidence, units) {
  const { z, departure, strays } = evidence;
  if (![z, departure, strays].every(Number.isFinite) || Math.abs(departure) < 1.5 * Math.abs(z)) return '';
  // First, and with its own multiple: it is what the departure was judged
  // by, and the readings' spread after it is what the habits are told in.
  return `its average usually stays within ±${formatDelta(path, strays, units, { signed: false })}, ${Math.abs(departure).toFixed(1)}× that now; `;
}

/**
 * Whether a disagreement's crest was between the sources it is between now:
 * with three, the worst pair can change while the finding is open, and a
 * gap one pair reached is not told as another's.
 */
function samePair(evidence) {
  const crest = evidence.crest || {};
  return (crest.primary === undefined && crest.source === undefined) || (crest.primary === evidence.primary && crest.source === evidence.source);
}

/**
 * How long a silence has lasted, as told: since the last reading ever
 * heard (`heardFor`) when a restart started the dropout's own clock
 * (`silentFor`) again since.
 */
function quietFor(evidence) {
  return Math.max(evidence.silentFor || 0, Number.isFinite(evidence.heardFor) ? evidence.heardFor : 0);
}

/** `the past 15 h`, `the past 3 days`. */
function plainSince(sinceMs) {
  return sinceMs >= 2 * 24 * 60 * 60 * 1000 ? `${Math.round(sinceMs / (24 * 60 * 60 * 1000))} days` : plainDuration(sinceMs);
}

// How far outside its normal variation a level is, in words: under 5 of its
// normal variations "a little", under 10 "clearly", beyond that "far".
function strengthWords(z) {
  const size = Math.abs(z);
  if (!Number.isFinite(size)) return '';
  if (size < 5) return 'a little';
  if (size < 10) return 'clearly';
  return 'far';
}

// A leaf that names a share - `memoryUtilisation`, `fillRatio` - is a ratio
// when its source published no units, but only if the numbers are one (0..1):
// a CPU load sent as 0..100 under the same name stays a plain number.
const RATIO_LEAF = /(?:Utili[sz]ation|Ratio|Fraction)$/i;

function plainUnits(path, units, values) {
  if (typeof units === 'string') return units;
  const leaf = String(path || '').slice(String(path || '').lastIndexOf('.') + 1);
  if (!RATIO_LEAF.test(leaf)) return undefined;
  const finite = values.filter((value) => typeof value === 'number');
  return finite.length > 0 && finite.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) ? 'ratio' : undefined;
}

function narrate(detector, info, evidence = {}, cond = {}) {
  const path = info && info.path;
  const names = describePathParts(path, info && info.displayName);
  // The path's own precision (format.cjs displayDecimals()), for the exact
  // figures below.
  decimals = info && Number.isInteger(info.decimals) ? info.decimals : undefined;
  try {
    return { ...narrateText(detector, info, evidence, cond, names.name), name: names.name, system: names.system, part: names.part };
  } finally {
    decimals = undefined;
  }
}

let decimals;
function formatValue(path, value, units) {
  return formatValueIn(path, value, units, decimals);
}
function formatDelta(path, delta, units, options = {}) {
  return formatDeltaIn(path, delta, units, { decimals, ...options });
}

function narrateText(detector, info, evidence, cond, name) {
  const path = info && info.path;
  const units = info && info.units;

  switch (detector) {
    case 'shift': {
      // Eased well back from its height (crest.cjs), a departure is told by
      // how far it went - what its severity was set by - with where it is
      // now beside it: a spike on its way back down is still the spike it
      // was, and its last words are the ones that stay.
      const crest = evidence.crest && Number.isFinite(evidence.crest.z) ? evidence.crest : undefined;
      const height = crest || evidence;
      const high = height.z > 0;
      const peak = crest ? peakOf(crest) : undefined;
      const reached = peak ? peak.value : undefined;
      // Caught by the few seconds' average only, its readings already back.
      const onAverage = peak && peak.averaged ? ' on average' : '';
      // Still out where it went, only its baseline having crept toward it.
      const still = Boolean(crest && crest.still);
      const slope =
        typeof evidence.slopePerMinute === 'number' && Math.abs(evidence.slopePerMinute) > 0
          ? `, changing ${formatDelta(path, evidence.slopePerMinute, units)}/min`
          : '';
      const detail =
        `${formatValue(path, evidence.value, units)}, ${formatDelta(path, evidence.delta, units)} from its usual ` +
        `${formatValue(path, evidence.baseline, units)} (${straysClause(path, evidence, units)}${Math.abs(evidence.z).toFixed(1)}× its normal variation)${slope}` +
        (Number.isFinite(reached) ? `; it reached ${formatValue(path, reached, units)}${onAverage}, ${Math.abs(crest.z).toFixed(1)}× its normal variation` : '') +
        habitClause(evidence.usual, high ? 'rises' : 'drops', (peak) => `${peak.toFixed(1)}×`);
      const figures = [evidence.value, evidence.baseline, ...(Number.isFinite(reached) ? [reached] : [])];
      const plain = plainUnits(path, units, figures);
      const gaps = [evidence.delta, evidence.value - evidence.baseline, Number.isFinite(reached) ? reached - evidence.baseline : NaN]
        .filter((gap) => Number.isFinite(gap) && gap !== 0)
        .map(Math.abs);
      const decimals = plainDecimals(path, plain, gaps.length > 0 ? Math.min(...gaps) : 0, figures);
      const strength = strengthWords(height.z);
      // The rate is worth saying only while the reading itself is still
      // moving away from normal: still beyond the average that tripped the
      // check, and heading further out. A spike already on its way back has
      // a steep slope too, and saying so only adds a number to read.
      const moving =
        !crest &&
        slope &&
        Number.isFinite(evidence.delta) &&
        Math.sign(evidence.slopePerMinute) === Math.sign(evidence.delta) &&
        Math.abs(evidence.value - evidence.baseline) >= Math.abs(evidence.delta);
      let habit = '';
      if (evidence.usual && Number.isFinite(evidence.usual.count)) {
        const size = Math.abs(height.z);
        const peak = evidence.usual.peak;
        // One no bigger than its usual spikes was reported for lasting
        // longer than they do (habits.judge()): said, or "no bigger" reads
        // as a reason it should not have been.
        const longer = Number.isFinite(evidence.lasted) && Number.isFinite(evidence.usual.durationMs) && evidence.lasted > evidence.usual.durationMs;
        const compared = size > peak
          ? size <= 1.5 * peak ? 'a little bigger' : 'clearly bigger'
          : longer ? 'no bigger than those, but longer' : 'no bigger than those';
        habit =
          `. It has ${high ? 'risen' : 'dropped'} like this ${evidence.usual.count} times in the past ${plainSince(evidence.usual.sinceMs)}, ` +
          `for up to ${plainDuration(evidence.usual.durationMs)} each; this one is ${compared}`;
      }
      const usually = `usually ${formatPlain(path, evidence.baseline, plain, decimals)}`;
      const current = `${formatPlain(path, evidence.value, plain, decimals)}, ${usually}`;
      const brief = Number.isFinite(reached) ? `reached ${formatPlain(path, reached, plain, decimals)}${onAverage}, ${usually}` : current;
      const now = Number.isFinite(reached) && !still
        ? `${formatPlain(path, evidence.value, plain, decimals)} now, after reaching ${formatPlain(path, reached, plain, decimals)}${onAverage}; ${usually}`
        : current;
      // A rate that rounds to nothing in the units shown ("+0.0 °C/min") is
      // not said: "still changing" by zero reads as a contradiction.
      const rate = moving ? formatPlainDelta(path, evidence.slopePerMinute, plain) : '';
      return {
        title: `${name} ${high ? 'higher' : 'lower'} than usual`,
        // The value and its usual, without how far out or how often: what
        // a line about a departure that is already over needs.
        brief,
        message:
          now +
          (strength ? ` – ${strength} outside its normal range${crest && !still ? ' at its height' : ''}` : '') +
          (moving && /[1-9]/.test(rate) ? `, still changing ${rate}/min` : '') +
          habit,
        detail
      };
    }
    case 'dropout': {
      const usual = `it normally updates every ${formatDuration(evidence.intervalMean)}${evidence.source ? ` (source ${evidence.source})` : ''}`;
      const plainUsual = `It normally updates every ${plainDuration(evidence.intervalMean)}${evidence.source ? ` (source ${evidence.source})` : ''}`;
      if (Number.isFinite(evidence.unavailableSince)) {
        const silent = Math.max(evidence.silentFor || 0, evidence.unavailableFor || 0);
        const spells = evidence.usual && Number.isFinite(evidence.usual.count)
          ? `. It has had ${evidence.usual.count} spells of no value in the past ${plainSince(evidence.usual.sinceMs)}, lasting up to ${plainDuration(evidence.usual.durationMs)}`
          : '';
        return {
          title: `${name} sending no data`,
          message: plainUsual + spells,
          detail:
            `No reading for ${formatDuration(silent)}: the sensor is sending "no value" (null); ${usual}` +
            habitClause(evidence.usual, 'spells of no value', () => 'none').replace(/, usually up to none/, ''),
          kind: 'noData',
          // How long it has been without data: the finding may have opened
          // later (after a restart), and "since" is when the data stopped.
          ago: silent
        };
      }
      // Stopping again and again, soon after each time it came back: one
      // finding, held open while it does (the engine's followStops()).
      if (Number.isFinite(evidence.stops) && evidence.stops >= 2) {
        return {
          title: `${name} keeps stopping`,
          message: `It has stopped ${evidence.stops} times in the past ${plainDuration(evidence.stopsFor)}, for up to ${plainDuration(evidence.longestMs)}. ${plainUsual}`,
          detail:
            `No update for ${formatDuration(quietFor(evidence))}; stopped ${evidence.stops} times in the past ${formatDuration(evidence.stopsFor)}, ` +
            `for up to ${formatDuration(evidence.longestMs)} each; ${usual}`,
          kind: 'stopped',
          // Since it first stopped.
          ago: Math.max(quietFor(evidence), evidence.stopsFor)
        };
      }
      // A silence of a kind it keeps making and coming back from, this one
      // longer than they last (evaluateDropout()).
      const routine = evidence.usual && Number.isFinite(evidence.usual.count);
      return {
        title: `${name} stopped updating`,
        message:
          plainUsual +
          (routine
            ? `. It has gone quiet ${evidence.usual.count} times in the past ${plainSince(evidence.usual.sinceMs)}, for up to ${plainDuration(evidence.usual.durationMs + evidence.limit)} each; this one is longer`
            : ''),
        detail:
          `No update for ${formatDuration(quietFor(evidence))}; ${usual}` +
          (routine
            ? `; it has gone quiet ${evidence.usual.count} times in the past ${formatDuration(evidence.usual.sinceMs)}, usually for up to ${formatDuration(evidence.usual.durationMs + evidence.limit)}`
            : ''),
        kind: 'stopped',
        ago: quietFor(evidence)
      };
    }
    case 'frozen': {
      const usualRun = Number.isFinite(evidence.usualRunMs);
      return {
        title: `${name} looks stuck`,
        message:
          `Showing ${formatValue(path, evidence.value, units)} unchanged for ${plainDuration(evidence.frozenFor)} ` +
          `(${evidence.repeats} updates)` +
          (usualRun ? `; normally it changes within ${plainDuration(evidence.usualRunMs)}` : '; normally it changes on most updates'),
        detail:
          `Repeating exactly ${formatValue(path, evidence.value, units)} for ${formatDuration(evidence.frozenFor)} ` +
          `(${evidence.repeats} updates)` +
          (usualRun ? `; it normally holds a value for ${formatDuration(evidence.usualRunMs)} at most` : '; it normally changes on most updates')
      };
    }
    case 'newState': {
      const known = Array.isArray(evidence.known) ? evidence.known.map(displayValue) : [];
      const before =
        known.length === 0
          ? 'A value it has not had before'
          : known.length <= 5
            ? `Before only ${orList(known)}`
            : `A value it has not had before (it has read ${known.slice(0, 5).join(', ')} and ${known.length - 5} more)`;
      return {
        title: `${name} now reads ${displayValue(evidence.value)}`,
        message: before,
        detail: `A value this path has not taken before${known.length > 0 ? ` (seen before: ${known.slice(0, 5).join(', ')})` : ''}`
      };
    }
    case 'cycling': {
      const crest = evidence.crest;
      const perHour = Number(evidence.baselinePerHour || 0);
      const habitual = evidence.usual && Number.isFinite(evidence.usual.count)
        ? `. It has had ${evidence.usual.count} such spells in the past ${plainSince(evidence.usual.sinceMs)}, up to ${Math.round(evidence.usual.peak)} switches an hour`
        : '';
      return {
        title: `${name} switching unusually often`,
        message:
          (crest && Number.isFinite(crest.lastHour)
            ? `Up to ${crest.lastHour} switches an hour, ${evidence.lastHour} in the last hour now`
            : `${evidence.lastHour} switches in the last hour`) +
          `, normally ${perHour < 1 ? 'under 1' : `about ${Math.round(perHour)}`} an hour` +
          habitual,
        detail:
          `${evidence.lastHour} changes in the last hour, against about ` +
          `${perHour.toFixed(1)} per hour normally` +
          habitClause(evidence.usual, 'spells', (peak) => `${Math.round(peak)} changes an hour`),
        kind: 'switching'
      };
    }
    case 'rate':
      return {
        title: `${name} counting unusually fast`,
        message:
          `${formatDelta(path, evidence.ratePerMinute, units)}/min over the last ${formatDuration(evidence.windowMs)}, ` +
          (Number.isFinite(evidence.factor)
            ? `${evidence.factor.toFixed(1)}× the fastest it counted in the past week ` +
              `(${formatDelta(path, evidence.recordPerMinute, units)}/min)`
            : 'after not counting at all in the past week') +
          (evidence.crest && Number.isFinite(evidence.crest.ratePerMinute)
            ? `; at its fastest ${formatDelta(path, evidence.crest.ratePerMinute, units)}/min`
            : '')
      };
    case 'forecast': {
      const limit = evidence.label ? `${evidence.zone} limit (${evidence.label})` : `${evidence.zone} zone (${formatValue(path, evidence.limit, units)})`;
      return {
        title: `${name} heading for its ${evidence.zone === 'low' ? 'limit' : `${evidence.zone} zone`}`,
        message:
          `${formatValue(path, evidence.value, units)} now, changing ${formatDelta(path, evidence.slopePerMinute, units)}/min: ` +
          `reaches the ${limit} in about ${formatDuration(evidence.etaMs)} if the trend holds`
      };
    }
    case 'disagree': {
      const gap = formatDelta(path, Math.abs(evidence.diff), units, { signed: false });
      const usual = formatDelta(path, evidence.usualGap || 0, units, { signed: false });
      const offset = evidence.usualOffset;
      // A gap on the other side of the usual offset, or narrower than it, is
      // news for its side, not its size: say which side is usual.
      const sided =
        Number.isFinite(offset) &&
        offset !== 0 &&
        Number.isFinite(evidence.diff) &&
        (offset * evidence.diff < 0 || Math.abs(evidence.diff) < Math.abs(offset));
      const usually = sided
        ? `where ${evidence.source} usually reads ${usual} ${offset > 0 ? 'above' : 'below'} ${evidence.primary}`
        : `where they are usually within ${usual}`;
      return {
        title: `${name}: sources disagree`,
        message:
          `${evidence.primary} reads ${formatValue(path, evidence.primaryValue, units)}, ${evidence.source} reads ` +
          `${formatValue(path, evidence.value, units)}: ${gap} apart, ${usually}` +
          (evidence.crest && Number.isFinite(evidence.crest.diff)
            ? `; ${samePair(evidence) ? 'up to' : `${evidence.crest.primary} and ${evidence.crest.source} were up to`} ` +
              `${formatDelta(path, Math.abs(evidence.crest.diff), units, { signed: false })} apart`
            : '')
      };
    }
    case 'failover':
      // A source whose paths all switched at once (the engine's
      // sourceSwitches()): told as the source.
      if (Array.isArray(evidence.members)) {
        const named = Array.isArray(evidence.names) ? evidence.names : [];
        const more = evidence.switched > named.length ? ` and ${evidence.switched - named.length} more` : '';
        const to = Array.isArray(evidence.to) ? evidence.to.join(' and ') : String(evidence.to);
        return {
          title: `${evidence.from} went quiet`,
          message: `${evidence.switched} of its readings switched to ${to}: ${named.join(', ')}${more}`
        };
      }
      return {
        title: `${name} switched source`,
        message: `${evidence.from} went quiet; now reading ${evidence.to}`
      };
    case 'rule': {
      const rule = evidence.rule;
      if (!rule) return { title: 'Watch rule', message: '' };
      const infoFor = (info && info.infoFor) || (() => undefined);
      const now = rules.describeValue(rule.path, evidence.value, infoFor(rule.path) || { units });
      const changed = rule.op === 'changes' && evidence.from !== undefined
        ? `Changed from ${rules.describeValue(rule.path, evidence.from, infoFor(rule.path) || { units })} to ${now}`
        : `Now ${now}`;
      return {
        title: rules.describeRule(rule, infoFor).replace(/^(?:Warn|Alert) when /, ''),
        message: `${changed}. Your watch: "${rule.text || rules.describeRule(rule, infoFor)}"`
      };
    }
    case 'device': {
      const named = Array.isArray(evidence.names) ? evidence.names : [];
      const more = evidence.silent > named.length ? ` and ${evidence.silent - named.length} more` : '';
      return {
        title: `${evidence.source} went quiet`,
        message: `${evidence.silent} of its readings stopped together: ${named.join(', ')}${more}`,
        detail: `Nothing from it for ${formatDuration(quietFor(evidence))}; ${evidence.silent} of its readings stopped together: ${named.join(', ')}${more}`,
        kind: 'stopped',
        ago: quietFor(evidence)
      };
    }
    case 'feed':
      return {
        title: 'Signal K data stopped arriving',
        message:
          `${evidence.silent} of ${evidence.regular} regularly updating paths have gone quiet` +
          (Array.isArray(evidence.sources) && evidence.sources.length > 0 ? ` (sources: ${evidence.sources.slice(0, 5).join(', ')})` : '')
      };
    default:
      if (detector && detector.startsWith('gnss.')) {
        const indicator = detector.slice(5);
        return { title: GNSS_TITLES[indicator] || 'GNSS integrity', message: cond.message || '' };
      }
      return { title: `${name}: ${detector}`, message: cond.message || '' };
  }
}

module.exports = { narrate, samePair };
