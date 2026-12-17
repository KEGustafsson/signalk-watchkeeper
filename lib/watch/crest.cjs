'use strict';

/**
 * How far an open finding went, so it can say so after it has eased.
 *
 * A finding's words are rewritten from each new reading while it is open,
 * and its severity keeps the worst it reached. Without a memory of that
 * worst, a spike told as it fades reads like a small one under an alert: a
 * link's round-trip time that reached 570 ms for a minute and a half, told
 * on its way back down, said "72, usually 45 – a little outside its normal
 * range; this one is no bigger than those". Its last words are the ones
 * that stay, in the notification and in the incident.
 *
 * The crest is the finding's furthest reading, by the measure its detector
 * reports in (how many spreads from normal, switches an hour, how far apart
 * two sources read, how fast a counter climbs), with that moment's figures.
 * A departure also keeps its most extreme reading on the side it went:
 * the number an owner understands ("it reached 570 ms"). Once the finding
 * has eased well back from it, the narration is handed the crest beside the
 * reading now, and tells both.
 *
 * Plain JSON on the finding (`finding.crest`), carried with it over a
 * restart.
 */

// What each detector's size is read from. Detectors whose size only grows
// while they are open (a silence, a value stuck) or that have none (a new
// state, a rule) keep no crest: their reading now is their worst.
const REACH = {
  shift: (evidence) => Math.abs(evidence.z),
  cycling: (evidence) => evidence.lastHour,
  disagree: (evidence) => Math.abs(evidence.diff),
  rate: (evidence) => Math.abs(evidence.ratePerMinute)
};

// The crest is told once the reading has eased this far back from it: a
// finding still near its height is told by its reading now, which is then
// as big, and fresher.
const EASED = 0.75;

/** How far `evidence` reaches, in its detector's measure, or undefined. */
function reachOf(detector, evidence) {
  const measure = Object.hasOwn(REACH, detector) ? REACH[detector] : undefined;
  if (!measure || !evidence || typeof evidence !== 'object') return undefined;
  const reach = measure(evidence);
  return Number.isFinite(reach) ? reach : undefined;
}

/** The finite numbers among `evidence`'s own fields: the moment's figures. */
function figures(evidence) {
  const out = {};
  for (const [key, value] of Object.entries(evidence)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

/**
 * How far a departure's reading is from its usual, signed: the producer's
 * `offset` (wrapped across north for a heading, whose readings are wrapped
 * and whose baseline is not), else the plain difference.
 */
function offsetOf(evidence) {
  if (Number.isFinite(evidence.offset)) return evidence.offset;
  return Number.isFinite(evidence.value) && Number.isFinite(evidence.baseline) ? evidence.value - evidence.baseline : undefined;
}

// Who a disagreement is between: a crest from one pair is not told as
// another's (told()).
function pairOf(evidence) {
  return typeof evidence.primary === 'string' && typeof evidence.source === 'string' ? { primary: evidence.primary, source: evidence.source } : undefined;
}

/** Which way a departure went: +1, -1, or 0 for a detector without sides. */
function sideOf(detector, evidence) {
  if (detector !== 'shift') return 0;
  const toward = Number.isFinite(evidence.delta) && evidence.delta !== 0 ? evidence.delta : evidence.z;
  return Math.sign(toward) || 0;
}

/**
 * The finding's crest after `evidence` at `t`: the old one, or this moment
 * if it reaches at least as far. A departure's most extreme reading on its
 * side is kept throughout; a crest on the other side starts it again.
 */
function climb(crest, detector, evidence, t) {
  const reach = reachOf(detector, evidence);
  if (reach === undefined) return crest;
  const side = sideOf(detector, evidence);
  let next = crest;
  if (!next || reach >= next.reach) {
    const pair = pairOf(evidence);
    next = {
      reach,
      at: t,
      side,
      figures: figures(evidence),
      ...(pair ? { pair } : {}),
      ...(next && next.side === side && Number.isFinite(next.extreme) ? { extreme: next.extreme, extremeOffset: next.extremeOffset } : {})
    };
  } else {
    next = { ...next };
  }
  // The most extreme reading on its side, by how far it is from usual - not
  // by its number, which for a heading wraps (359° is not past 10°).
  const offset = offsetOf(evidence);
  if (next.side !== 0 && Number.isFinite(evidence.value) && Number.isFinite(offset) && Math.sign(offset) === next.side) {
    if (!Number.isFinite(next.extremeOffset) || Math.abs(offset) > Math.abs(next.extremeOffset)) {
      next.extreme = evidence.value;
      next.extremeOffset = offset;
    }
  }
  return next;
}

/**
 * `evidence` as the narration is to tell it: with `crest` (the crest's
 * figures, its `extreme`, `at`, and for a disagreement the `primary` and
 * `source` it was between) once the reading has eased well back from it,
 * otherwise as it is. A departure now on the other side of usual from its
 * crest is told with it whatever its size: it went there by way of the
 * crest, and is named by the side its severity was set on - not "higher"
 * one tick and "lower" the next as it swings across - and without its
 * habit then, which is the other side's.
 */
function told(crest, detector, evidence) {
  if (!crest || !evidence || typeof evidence !== 'object') return evidence;
  const reach = reachOf(detector, evidence);
  if (reach === undefined) return evidence;
  const crossed = crest.side !== 0 && sideOf(detector, evidence) === -crest.side;
  if (!crossed && reach > EASED * crest.reach) return evidence;
  // Across, the path's habit and how long the departure has lasted are those
  // of the other side (path-monitor.cjs): a rise is not to be measured
  // against its drops, so it is told without them.
  // Eased by its measure only - the baseline creeping toward a reading that
  // stays where it went (a signal level held a step lower for an hour) -
  // it is still at its height: told as it is, at the strength of its height,
  // not as "-11 now, after reaching -11".
  // How far the reading itself has come back from its extreme - not how
  // far it is from a baseline that has moved since. Across north the short
  // way round, for a heading.
  const turn = Number.isFinite(crest.extreme) && Number.isFinite(evidence.value) ? crest.extreme - evidence.value : NaN;
  const movedBack = crest.side * (evidence.angle ? Math.atan2(Math.sin(turn), Math.cos(turn)) : turn);
  const still = !crossed && Number.isFinite(movedBack) && Number.isFinite(crest.extremeOffset) && movedBack < (1 - EASED) * Math.abs(crest.extremeOffset);
  const own = { ...evidence };
  if (crossed) {
    delete own.usual;
    delete own.lasted;
  }
  return {
    ...own,
    crest: {
      ...crest.figures,
      ...(crest.pair ? crest.pair : {}),
      ...(Number.isFinite(crest.extreme) ? { extreme: crest.extreme } : {}),
      ...(still ? { still: true } : {}),
      at: crest.at
    }
  };
}

/**
 * The figure a told crest (`evidence.crest`) is to be named by: its most
 * extreme reading on the side it went, else its reading then if that was
 * on that side, else - a burst its readings were already back from, which
 * only the few seconds' average caught - that average, `averaged`.
 * Undefined without one.
 */
function peakOf(crest) {
  if (!crest || typeof crest !== 'object') return undefined;
  if (Number.isFinite(crest.extreme)) return { value: crest.extreme, averaged: false };
  const side = Math.sign(Number.isFinite(crest.delta) && crest.delta !== 0 ? crest.delta : crest.z) || 0;
  const offset = offsetOf(crest);
  if (Number.isFinite(crest.value) && (side === 0 || Math.sign(offset) === side)) return { value: crest.value, averaged: false };
  if (Number.isFinite(crest.average)) return { value: crest.average, averaged: true };
  return Number.isFinite(crest.value) ? { value: crest.value, averaged: false } : undefined;
}

/** A saved crest, cleaned of anything malformed, or undefined. */
function importCrest(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return undefined;
  if (!Number.isFinite(saved.reach) || !Number.isFinite(saved.at) || !saved.figures || typeof saved.figures !== 'object') return undefined;
  const side = [1, -1, 0].includes(saved.side) ? saved.side : 0;
  const pair = saved.pair && typeof saved.pair === 'object' ? pairOf(saved.pair) : undefined;
  return {
    reach: saved.reach,
    at: saved.at,
    side,
    figures: figures(saved.figures),
    ...(pair ? { pair } : {}),
    ...(side !== 0 && Number.isFinite(saved.extreme) && Number.isFinite(saved.extremeOffset) ? { extreme: saved.extreme, extremeOffset: saved.extremeOffset } : {})
  };
}

module.exports = { EASED, climb, importCrest, peakOf, reachOf, told };
