'use strict';

// A finding told after it has eased keeps how far it went (crest.cjs). The
// boat's edge link reached 573 ms for a minute and a half, an alert; told on
// its way back down, its last words were "72, usually 45 – a little outside
// its normal range ... this one is no bigger than those".

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crests = require('../lib/watch/crest.cjs');
const { narrate } = require('../lib/watch/narrate.cjs');
const { plainFinding } = require('../lib/watch/plain.cjs');
const { createWatchEngine, normalizeWatchConfig } = require('../lib/watch/engine.cjs');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-06-01T08:00:00Z');
const KELVIN = 273.15;

function noise(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

function run(engine, from, to, stepMs, sample, each) {
  let nextTick = from;
  for (let t = from; t < to; t += stepMs) {
    for (const [path, value] of sample(t)) engine.ingest(path, value, t);
    if (t >= nextTick) {
      engine.tick(t);
      if (each) each(t);
      nextTick = t + 5 * SECOND;
    }
  }
  engine.tick(to);
  return to;
}

function newEngine(now = T0) {
  return createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now });
}

describe('a finding’s crest', () => {
  it('keeps the furthest moment, and the most extreme reading on its side', () => {
    let crest = crests.climb(undefined, 'shift', { z: 4, delta: 4, value: 60 }, 1);
    crest = crests.climb(crest, 'shift', { z: 9, delta: 9, value: 90 }, 2);
    // The average still climbs a little after the raw readings turned.
    crest = crests.climb(crest, 'shift', { z: 7, delta: 7, value: 95 }, 3);
    crest = crests.climb(crest, 'shift', { z: 2, delta: 2, value: 50 }, 4);
    assert.equal(crest.reach, 9);
    assert.equal(crest.at, 2);
    assert.equal(crest.figures.value, 90);
    assert.equal(crest.extreme, 95, 'the highest reading, not only the one at the crest');
  });

  it('starts again on the other side when that goes further', () => {
    let crest = crests.climb(undefined, 'shift', { z: 5, delta: 5, value: 70 }, 1);
    crest = crests.climb(crest, 'shift', { z: -8, delta: -8, value: 20 }, 2);
    assert.equal(crest.side, -1);
    assert.equal(crest.extreme, 20);
  });

  it('is told only once the reading has eased well back from it', () => {
    const crest = crests.climb(undefined, 'shift', { z: 10, delta: 10, value: 90 }, 1);
    assert.equal(crests.told(crest, 'shift', { z: 9, value: 88 }).crest, undefined, 'near its height: told as it is now');
    assert.equal(crests.told(crest, 'shift', { z: 3, value: 60 }).crest.extreme, 90);
  });

  it('is kept only by detectors whose size can fall back while they are open', () => {
    assert.equal(crests.climb(undefined, 'dropout', { silentFor: 60000 }, 1), undefined);
    assert.equal(crests.climb(undefined, 'rule', { value: 3 }, 1), undefined);
    assert.equal(crests.reachOf('cycling', { lastHour: 12 }), 12);
    assert.equal(crests.reachOf('constructor', { lastHour: 12 }), undefined);
  });

  it('is read back from a save only when it is whole', () => {
    assert.equal(crests.importCrest({ reach: 'far', at: 1, figures: {} }), undefined);
    assert.equal(crests.importCrest(['x']), undefined);
    const crest = crests.importCrest({ reach: 9, at: 2, side: 1, extreme: 95, figures: { z: 9, value: 90, name: 'x' } });
    assert.deepEqual(crest, { reach: 9, at: 2, side: 1, extreme: 95, figures: { z: 9, value: 90 } });
  });
});

describe('a departure told from its height', () => {
  const RTT = { path: 'networking.edgeLink.arabella.rtt' };
  const eased = {
    value: 72,
    baseline: 45.2,
    delta: 3.7,
    z: 2.9,
    usual: { count: 40, peak: 15, durationMs: 25 * SECOND, sinceMs: 42 * HOUR },
    crest: { z: 57.5, value: 520, extreme: 573, delta: 528, at: 1 }
  };

  it('says how far it went, where it is now, and how it compares with its usual spikes', () => {
    const text = narrate('shift', RTT, eased);
    assert.equal(text.title, 'Networking edge link arabella rtt higher than usual');
    assert.equal(
      text.message,
      '72 now, after reaching 573; usually 45 – far outside its normal range at its height. ' +
        'It has risen like this 40 times in the past 42 h, for up to 25 s each; this one is clearly bigger'
    );
    assert.equal(text.brief, 'reached 573, usually 45', 'the line of an incident that is over');
    assert.match(text.detail, /; it reached 573\.0+, 57\.5× its normal variation/);
  });

  it('keeps its side when the average overshoots back past normal', () => {
    const text = narrate('shift', RTT, { ...eased, value: 44, delta: -0.5, z: -0.2 });
    assert.match(text.title, /higher than usual$/);
  });

  it('in the panel’s words too, without a rate that still has the climb in it', () => {
    const plain = plainFinding('shift', RTT, { ...eased, slopePerMinute: 40 });
    assert.equal(plain.headline, 'Edge link arabella rtt is high');
    assert.match(plain.sentence, /^It reached 573(?:\.0+)?; 72(?:\.0+)? now\. /);
    assert.doesNotMatch(plain.sentence, /Rising/);
    assert.match(plain.sentence, /but not this far\.$/);
  });

  it('says a departure no bigger than its usual ones was reported for lasting longer', () => {
    const cpu = { path: 'environment.nano.cpuTemperature', units: 'K' };
    const evidence = {
      value: KELVIN + 53.4,
      baseline: KELVIN + 50.7,
      delta: 2.7,
      z: 3.6,
      lasted: 20 * MINUTE,
      usual: { count: 8, peak: 4.0, durationMs: 11 * MINUTE, sinceMs: 14.9 * HOUR }
    };
    assert.match(narrate('shift', cpu, evidence).message, /this one is no bigger than those, but longer$/);
    assert.match(plainFinding('shift', cpu, evidence).sentence, /but not for this long\.$/);
    // Neither further nor longer: no "but".
    assert.match(plainFinding('shift', cpu, { ...evidence, lasted: MINUTE }).sentence, /\(8 times in 14\.9 h\)\.$/);
  });

  it('tells switching, two sources apart and a counter’s rate by their height as well', () => {
    assert.equal(
      narrate('cycling', { path: 'control.pump.running' }, { lastHour: 3, baselinePerHour: 0.3, crest: { lastHour: 14 } }).message,
      'Up to 14 switches an hour, 3 in the last hour now, normally under 1 an hour'
    );
    assert.match(
      narrate('disagree', { path: 'navigation.speedOverGround', units: 'm/s' }, { primary: 'a', source: 'b', primaryValue: 3, value: 3.2, diff: 0.2, usualGap: 0.1, crest: { diff: -1.5 } }).message,
      /; up to 2\.9\d? kn apart$/
    );
    assert.match(
      narrate('rate', { path: 'x.count' }, { ratePerMinute: 5, windowMs: 10 * MINUTE, factor: 2, recordPerMinute: 2.5, crest: { ratePerMinute: 20 } }).message,
      /; at its fastest \+20(?:\.0+)?\/min$/
    );
  });
});

describe('the engine tells an eased finding by its crest', () => {
  const path = 'propulsion.main.temperature';

  function spike(engine, rand) {
    let t = run(engine, T0, T0 + 40 * MINUTE, SECOND, () => [[path, 353.15 + 0.2 * rand()]]);
    t = run(engine, t, t + 40 * SECOND, SECOND, () => [[path, 363.15 + 0.2 * rand()]]);
    return run(engine, t, t + 30 * SECOND, SECOND, () => [[path, 355.15 + 0.2 * rand()]]);
  }

  it('while it eases, and in the words it is left with once it is over', () => {
    const engine = newEngine();
    const rand = noise(7);
    let t = spike(engine, rand);
    const open = engine.status().activeFindings.find((item) => item.detector === 'shift');
    assert.equal(open.severity, 'alert');
    assert.match(open.message, /^82 °C now, after reaching 90 °C; usually 80 °C – far outside its normal range at its height$/);
    assert.match(engine.notificationStates().get(path).message, /after reaching 90 °C/);

    t = run(engine, t, t + 5 * MINUTE, SECOND, () => [[path, 353.15 + 0.2 * rand()]]);
    assert.equal(engine.status().activeFindings.length, 0);
    const [entry] = engine.status().incidents[0].findings;
    assert.notEqual(entry.clearedAt, undefined);
    assert.match(entry.brief, /^reached 90\.\d °C, usually 80\.\d °C$/);
  });

  it('remembers its crest over a restart', () => {
    const rand = noise(7);
    const engine = newEngine();
    let t = spike(engine, rand);
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    const later = t + MINUTE;
    const restarted = newEngine(later);
    assert.equal(restarted.importState(saved, later), true);
    t = run(restarted, later, later + MINUTE, SECOND, () => [[path, 355.15 + 0.2 * rand()]]);
    const resumed = restarted.status().activeFindings.find((item) => item.detector === 'shift');
    assert.ok(resumed, 'still out, still reported');
    assert.match(resumed.message, /after reaching 90 °C/);
  });
});
