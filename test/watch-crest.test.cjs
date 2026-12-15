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
    let crest = crests.climb(undefined, 'shift', { z: 4, delta: 4, value: 60, baseline: 50 }, 1);
    crest = crests.climb(crest, 'shift', { z: 9, delta: 9, value: 90, baseline: 50 }, 2);
    // The average still climbs a little after the raw readings turned.
    crest = crests.climb(crest, 'shift', { z: 7, delta: 7, value: 95, baseline: 50 }, 3);
    crest = crests.climb(crest, 'shift', { z: 2, delta: 2, value: 50, baseline: 50 }, 4);
    assert.equal(crest.reach, 9);
    assert.equal(crest.at, 2);
    assert.equal(crest.figures.value, 90);
    assert.equal(crest.extreme, 95, 'the highest reading, not only the one at the crest');
  });

  it('starts again on the other side when that goes further', () => {
    let crest = crests.climb(undefined, 'shift', { z: 5, delta: 5, value: 70, baseline: 50 }, 1);
    crest = crests.climb(crest, 'shift', { z: -8, delta: -8, value: 20, baseline: 50 }, 2);
    assert.equal(crest.side, -1);
    assert.equal(crest.extreme, 20);
  });

  it('is told only once the reading has eased well back from it', () => {
    const crest = crests.climb(undefined, 'shift', { z: 10, delta: 10, value: 90, baseline: 50 }, 1);
    assert.equal(crests.told(crest, 'shift', { z: 9, value: 88, baseline: 50 }).crest, undefined, 'near its height: told as it is now');
    assert.equal(crests.told(crest, 'shift', { z: 3, value: 60, baseline: 50 }).crest.extreme, 90);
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
    const crest = crests.importCrest({ reach: 9, at: 2, side: 1, extreme: 95, extremeOffset: 45, figures: { z: 9, value: 90, name: 'x' } });
    assert.deepEqual(crest, { reach: 9, at: 2, side: 1, extreme: 95, extremeOffset: 45, figures: { z: 9, value: 90 } });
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

  it('closes with its height when it drops straight back, not with its last active tick', () => {
    // Its last active tick was still near the top, told as it was; the
    // ticks that follow, below the line it clears at, are told too.
    const engine = newEngine();
    const rand = noise(7);
    let t = run(engine, T0, T0 + 40 * MINUTE, SECOND, () => [[path, 353.15 + 0.2 * rand()]]);
    t = run(engine, t, t + 40 * SECOND, SECOND, () => [[path, 363.15 + 0.2 * rand()]]);
    t = run(engine, t, t + 30 * SECOND, SECOND, () => [[path, 353.15 + 0.2 * rand()]]);
    // Still waiting to clear: the incident the panel reads says so already.
    assert.equal(engine.status().activeFindings.length, 1);
    assert.match(engine.status().incidents[0].findings[0].message, /after reaching 90\.?\d* °C/);
    t = run(engine, t, t + 5 * MINUTE, SECOND, () => [[path, 353.15 + 0.2 * rand()]]);
    assert.equal(engine.status().activeFindings.length, 0);
    const [entry] = engine.status().incidents[0].findings;
    assert.notEqual(entry.clearedAt, undefined);
    assert.match(entry.brief, /^reached 90\.\d °C, usually 80\.\d °C$/);
    assert.match(entry.message, /^80\.?\d* °C now, after reaching 90\.?\d* °C/);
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

describe('the crest, after the review of f7dbcab', () => {
  const DEG = Math.PI / 180;
  const wrap = (angle) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

  it('keeps the reading furthest from usual across north, not the largest number', () => {
    let crest = crests.climb(undefined, 'shift', { z: 6, delta: 6, value: 359 * DEG, offset: 9 * DEG }, 1);
    crest = crests.climb(crest, 'shift', { z: 9, delta: 9, value: 10 * DEG, offset: 20 * DEG }, 2);
    crest = crests.climb(crest, 'shift', { z: 8, delta: 8, value: 358 * DEG, offset: 8 * DEG }, 3);
    assert.equal(crest.extreme, 10 * DEG);
  });

  it('tells a heading that crossed north by where it went', () => {
    const engine = newEngine();
    const rand = noise(3);
    const path = 'sensors.headingHold.fusedHeading';
    let t = run(engine, T0, T0 + 40 * MINUTE, SECOND, () => [[path, wrap((350 + 0.3 * rand()) * DEG)]]);
    t = run(engine, t, t + 20 * SECOND, SECOND, () => [[path, wrap((359 + 0.3 * rand()) * DEG)]]);
    t = run(engine, t, t + 20 * SECOND, SECOND, () => [[path, wrap((10 + 0.3 * rand()) * DEG)]]);
    run(engine, t, t + 30 * SECOND, SECOND, () => [[path, wrap((352 + 0.3 * rand()) * DEG)]]);
    const finding = engine.status().activeFindings.find((item) => item.detector === 'shift');
    assert.match(finding.message, /^352 ° now, after reaching 10 °; usually 350 °/);
  });

  it('keeps the side it was named by when it swings across usual, however far', () => {
    const crest = crests.climb(undefined, 'shift', { z: 12, delta: 12, value: 92, baseline: 80 }, 1);
    const RTT = { path: 'networking.edgeLink.arabella.rtt' };
    for (const z of [-10, -8]) {
      const evidence = crests.told(crest, 'shift', { z, delta: z, value: 80 + z, baseline: 80 });
      assert.ok(evidence.crest, `told with its crest at z ${z}`);
      assert.match(narrate('shift', RTT, evidence).title, /higher than usual$/);
      assert.equal(plainFinding('shift', RTT, evidence).headline, 'Edge link arabella rtt is high');
    }
  });

  it('names the pair a disagreement’s crest was between when another pair disagrees now', () => {
    let crest = crests.climb(undefined, 'disagree', { primary: 'A', source: 'B', diff: 10 }, 1);
    crest = crests.climb(crest, 'disagree', { primary: 'A', source: 'C', diff: 4 }, 2);
    const path = { path: 'navigation.speedOverGround', units: 'm/s' };
    const now = { primary: 'A', source: 'C', primaryValue: 3, value: 3.5, diff: 0.5, usualGap: 0.1 };
    const other = crests.told(crest, 'disagree', now);
    assert.match(narrate('disagree', path, other).message, /; A and B were up to 19\.\d+ kn apart$/);
    assert.match(plainFinding('disagree', path, other).sentence, / A and B were up to 19\.\d+ kn apart\.$/);
    const same = crests.told(crest, 'disagree', { ...now, source: 'B' });
    assert.match(narrate('disagree', path, same).message, /; up to 19\.\d+ kn apart$/);
    assert.match(plainFinding('disagree', path, same).sentence, / They were up to 19\.\d+ kn apart\.$/);
    // And over a restart.
    assert.deepEqual(crests.importCrest(JSON.parse(JSON.stringify(crest))).pair, { primary: 'A', source: 'B' });
  });
});

describe('the crest, after the review of 93159ca', () => {
  const RTT = { path: 'networking.edgeLink.arabella.rtt' };
  const usual = { count: 40, peak: 15, durationMs: 25 * SECOND, sinceMs: 42 * HOUR };

  it('is told across without the other side’s habit', () => {
    // A rise that has swung below usual: the habit and length the path gives
    // now are those of its drops, not of the rise it is named by.
    let crest = crests.climb(undefined, 'shift', { value: 573, baseline: 45, delta: 528, z: 57.5 }, 1);
    const below = { value: 30, baseline: 45, delta: -15, z: -10, usual, lasted: 40 * SECOND };
    crest = crests.climb(crest, 'shift', below, 2);
    const evidence = crests.told(crest, 'shift', below);
    assert.equal(evidence.usual, undefined);
    assert.equal(evidence.lasted, undefined);
    assert.equal(evidence.crest.extreme, 573);
    const text = narrate('shift', RTT, evidence);
    assert.match(text.title, /higher than usual$/);
    assert.doesNotMatch(text.message, /risen like this|dropped like this|bigger|longer/);
    assert.doesNotMatch(plainFinding('shift', RTT, evidence).sentence, /but not/);
  });

  it('keeps its habit when it has only eased on the same side', () => {
    let crest = crests.climb(undefined, 'shift', { value: 573, baseline: 45, delta: 528, z: 57.5 }, 1);
    const eased = { value: 72, baseline: 45, delta: 3.7, z: 2.9, usual, lasted: 40 * SECOND };
    crest = crests.climb(crest, 'shift', eased, 2);
    const evidence = crests.told(crest, 'shift', eased);
    assert.deepEqual(evidence.usual, usual);
    assert.equal(evidence.lasted, 40 * SECOND);
    assert.match(narrate('shift', RTT, evidence).message, /It has risen like this 40 times/);
  });
});
