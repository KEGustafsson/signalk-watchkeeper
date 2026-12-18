'use strict';

// What two days on the boat showed after #10:
// - "LTE rsrq -11 now, after reaching -11" and "GNSS delta rate 5.8 Hz now,
//   after reaching 5.8 Hz": readings that stayed where they went, told as
//   eased because their baseline crept toward them;
// - "retransmit rate 0.00 now, after reaching 0.00": a burst only the few
//   seconds' average caught, told by a reading that was already back;
// - "LTE rsrq -9.0, usually -9.9 – far outside", an alert for an hour, for
//   one count on a whole-number path that had sat still;
// - one GPS going quiet told as twelve "switched source" warnings.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crests = require('../lib/watch/crest.cjs');
const { narrate } = require('../lib/watch/narrate.cjs');
const { plainFinding } = require('../lib/watch/plain.cjs');
const { createWatchEngine, normalizeWatchConfig, subjectKey } = require('../lib/watch/engine.cjs');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-06-01T08:00:00Z');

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
    for (const [path, value, source] of sample(t)) engine.ingest(path, value, t, source);
    if (t >= nextTick) {
      engine.tick(t);
      if (each) each(t);
      nextTick = t + 5 * SECOND;
    }
  }
  engine.tick(to);
  if (each) each(to);
  return to;
}

function newEngine(overrides = {}) {
  return createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20, ...overrides }), { now: T0 });
}

function told(info, open, now) {
  const crest = crests.climb(crests.climb(undefined, 'shift', open, 1), 'shift', now, 2);
  const evidence = crests.told(crest, 'shift', now);
  return { text: narrate('shift', info, evidence), plain: plainFinding('shift', info, evidence) };
}

describe('a departure still where it went', () => {
  const RSRQ = { path: 'networking.lte.rsrq' };
  const opened = { value: -11, offset: -1.97, average: -11, baseline: -9.03, spread: 0.08, z: -24.2, delta: -1.97 };

  it('is told as it is, at the strength of its height, when only its baseline crept toward it', () => {
    const { text, plain } = told(RSRQ, opened, { value: -11, offset: -1.4, average: -11, baseline: -9.6, spread: 0.2, z: -7, delta: -1.4 });
    assert.equal(text.message, '-11, usually -10 – far outside its normal range');
    assert.equal(text.brief, 'reached -11, usually -10', 'the line of an incident that is over');
    assert.doesNotMatch(plain.sentence, /reached/);
  });

  it('is told by its height once the reading itself has come back', () => {
    const { text } = told(RSRQ, opened, { value: -9, offset: 0.4, average: -9.5, baseline: -9.4, spread: 0.2, z: 2, delta: 0.4 });
    assert.match(text.message, /^-9(?:\.0)? now, after reaching -11(?:\.0)?; usually -9\.4 – far outside its normal range at its height/);
  });

  it('measures a heading coming back across north the short way round', () => {
    const DEG = Math.PI / 180;
    const heading = { path: 'navigation.headingTrue', units: 'rad' };
    // Out to 10° from a usual 350°, back to 352°: 18° of the 20° undone.
    const { text } = told(
      heading,
      { value: 10 * DEG, offset: 20 * DEG, average: 370 * DEG, baseline: 350 * DEG, spread: 1 * DEG, z: 20, delta: 20 * DEG, angle: true },
      { value: 352 * DEG, offset: 2 * DEG, average: 352 * DEG, baseline: 350 * DEG, spread: 1 * DEG, z: 2, delta: 2 * DEG, angle: true }
    );
    assert.match(text.message, /^352 ° now, after reaching 10 °/);
  });
});

describe('a burst only the average caught', () => {
  it('is told by the average it reached, not by a reading that was already back', () => {
    const info = { path: 'networking.edgeLink.arabella.retransmitRate' };
    const { text, plain } = told(
      info,
      { value: 0, offset: -0.0043, average: 0.962, baseline: 0.0043, spread: 0.0107, z: 7.18, delta: 0.958 },
      { value: 0, offset: -0.004, average: 0.2, baseline: 0.004, spread: 0.0107, z: 1.5, delta: 0.196 }
    );
    assert.match(text.message, /^0\.00 now, after reaching 0\.96 on average; usually 0\.00/);
    assert.equal(text.brief, 'reached 0.96 on average, usually 0.00');
    assert.match(plain.sentence, /^It reached 0\.96\d* on average; /);
  });
});

describe('a whole-number path that sat still', () => {
  it('is not far outside for one count', () => {
    const engine = newEngine();
    const path = 'networking.lte.rsrq';
    let t = run(engine, T0, T0 + 60 * MINUTE, 2 * SECOND, () => [[path, -10]]);
    t = run(engine, t, t + 10 * MINUTE, 2 * SECOND, () => [[path, -9]]);
    assert.deepEqual(engine.status().activeFindings.filter((item) => item.path === path), []);
    // A real fall is still one.
    run(engine, t, t + 2 * MINUTE, 2 * SECOND, () => [[path, -20]]);
    assert.ok(engine.status().activeFindings.some((item) => item.path === path && item.detector === 'shift'));
  });
});

describe('a source whose readings all switched at once', () => {
  const gnss = [
    'navigation.courseOverGroundTrue',
    'navigation.speedOverGround',
    'navigation.headingTrue',
    'navigation.gnss.satellites',
    'navigation.gnss.horizontalDilution'
  ];

  function feed(rand, primary) {
    return () =>
      gnss.flatMap((path, index) => [
        ...(primary ? [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']] : []),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
  }

  it('is one finding for the source, not one for each reading', () => {
    const engine = newEngine();
    const rand = noise(41);
    const notified = new Set();
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    t = run(engine, t, t + 2 * MINUTE, SECOND, feed(rand, false), () => {
      for (const [key, state] of engine.notificationStates()) if (state.state !== 'normal') notified.add(key);
    });
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.equal(found.length, 1, JSON.stringify(found.map((item) => item.title)));
    assert.equal(found[0].title, 'SatHead.GN went quiet');
    assert.match(found[0].message, /^5 of its readings switched to Arabella AIS\.GN: /);
    assert.deepEqual([...notified], ['switched.SatHead_GN_0ayswgs']);
    // Over once their switches are old news, all together.
    run(engine, t, t + 12 * MINUTE, SECOND, feed(rand, false));
    assert.deepEqual(engine.status().activeFindings.filter((item) => item.detector === 'failover'), []);
  });

  it('is muted as the source it is told as (review of c120d64)', () => {
    const engine = newEngine();
    const rand = noise(43);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    engine.mute('source.SatHead.GN', t + 60 * MINUTE, t);
    run(engine, t, t + 2 * MINUTE, SECOND, feed(rand, false));
    assert.deepEqual(engine.status().activeFindings.filter((item) => item.detector === 'failover'), [], 'neither the source nor its readings one by one');
  });

  it('closes a reading told alone a moment before the rest into the source, not as back to normal (review of c120d64)', () => {
    const engine = newEngine();
    const rand = noise(44);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    // Two readings lose the primary first, the rest half a minute later.
    const early = gnss.slice(0, 2);
    t = run(engine, t, t + 30 * SECOND, SECOND, () =>
      gnss.flatMap((path, index) => [
        ...(early.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ])
    );
    assert.equal(engine.status().activeFindings.filter((item) => item.detector === 'failover').length, 2, 'told alone at first');
    run(engine, t, t + MINUTE, SECOND, feed(rand, false));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.deepEqual(found.map((item) => item.title), ['SatHead.GN went quiet']);
    for (const path of early) assert.match(engine.farewellFor(path) || '', /told with the rest as "SatHead\.GN went quiet"$/);
  });

  it('waits out its readings’ own start-up hold after a restart (review of c120d64)', () => {
    // Watched paths, whose sources are kept over a restart (the GNSS ones
    // above are rebuilt from live fixes).
    const battery = ['house.voltage', 'house.current', 'house.temperature', 'start.voltage', 'start.current'].map((name) => `electrical.batteries.${name}`);
    const both = (rand, primary) => () =>
      battery.flatMap((path, index) => [...(primary ? [[path, 10 + index + 0.01 * rand(), 'bmv']] : []), [path, 10 + index + 0.01 * rand(), 'shunt']]);
    const engine = newEngine();
    const rand = noise(45);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, both(rand, true));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    // The bmv takes a quarter of an hour to come back after a restart; the
    // shunt a second, which keeps the start-up of the rest short.
    saved.restarts = {
      sources: {
        bmv: { reacquire: Array(8).fill(15 * MINUTE), detour: [] },
        shunt: { reacquire: Array(8).fill(SECOND), detour: [] }
      }
    };
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    const told = new Set();
    run(restarted, later, later + 12 * MINUTE, SECOND, both(rand, false), () => {
      for (const item of restarted.status().activeFindings) if (item.detector === 'failover') told.add(item.title);
    });
    assert.deepEqual([...told], [], 'still coming back, as far as its readings know');
  });

  it('is told once its readings’ own start-up holds are over, not after the watch’s (review of fc477e6)', () => {
    const battery = ['house.voltage', 'house.current', 'house.temperature', 'start.voltage', 'start.current'].map((name) => `electrical.batteries.${name}`);
    const both = (rand, primary) => () =>
      battery.flatMap((path, index) => [...(primary ? [[path, 10 + index + 0.01 * rand(), 'bmv']] : []), [path, 10 + index + 0.01 * rand(), 'shunt']]);
    const engine = newEngine();
    const rand = noise(46);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, both(rand, true));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    // The bmv is back within a second of a restart; most of the boat's
    // sources take ten minutes, which holds what is no one path's for five.
    saved.restarts = {
      sources: {
        bmv: { reacquire: Array(8).fill(SECOND), detour: [] },
        ...Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [name, { reacquire: Array(8).fill(10 * MINUTE), detour: [] }]))
      }
    };
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    let toldAt;
    run(restarted, later, later + 6 * MINUTE, SECOND, both(rand, false), (now) => {
      if (toldAt === undefined && restarted.status().activeFindings.some((item) => item.title === 'bmv went quiet')) toldAt = now;
    });
    assert.ok(toldAt !== undefined && toldAt - later < 4 * MINUTE, `told ${toldAt === undefined ? 'never' : `after ${(toldAt - later) / SECOND} s`}`);
  });

  it('keeps its readings while muted, though most of their switches are old news (review of fc477e6)', () => {
    const engine = newEngine();
    const rand = noise(47);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    // Three readings switch, then two more six minutes later.
    const first = gnss.slice(0, 3);
    t = run(engine, t, t + 6 * MINUTE, SECOND, () =>
      gnss.flatMap((path, index) => [
        ...(first.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ])
    );
    t = run(engine, t, t + 6 * MINUTE, SECOND, feed(rand, false));
    assert.deepEqual(
      engine.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['SatHead.GN went quiet']
    );
    // Only the last two are still news; the operator mutes the source.
    engine.mute('source.SatHead.GN', t + 60 * MINUTE, t);
    const told = new Set();
    run(engine, t, t + 3 * MINUTE, SECOND, feed(rand, false), () => {
      for (const item of engine.status().activeFindings) if (item.detector === 'failover') told.add(item.title);
    });
    assert.deepEqual([...told], [], 'not handed back one by one');
  });

  it('mutes the one source named, not another whose name starts the same (review of fc477e6)', () => {
    const engine = newEngine();
    const rand = noise(48);
    const aux = ['environment.wind.speedApparent', 'environment.wind.angleApparent', 'environment.depth.belowTransducer'];
    const sample = (primary) => () => [
      ...feed(rand, primary)(),
      ...aux.flatMap((path, index) => [...(primary ? [[path, 5 + index + 0.01 * rand(), 'SatHead.GN.aux']] : []), [path, 5 + index + 0.01 * rand(), 'Arabella AIS.GN']])
    ];
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(true));
    engine.mute('source.SatHead.GN', t + 60 * MINUTE, t);
    run(engine, t, t + 2 * MINUTE, SECOND, sample(false));
    assert.deepEqual(
      engine.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['SatHead.GN.aux went quiet']
    );
  });

  it('tells a new switch after the last it took as its own (review of ec03e83)', () => {
    const engine = newEngine();
    const rand = noise(49);
    const [late, ...first] = gnss.slice(0, 4);
    const sample = (quiet) => () =>
      [late, ...first].flatMap((path, index) => [
        ...(quiet.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample([]));
    t = run(engine, t, t + 9 * MINUTE + 50 * SECOND, SECOND, sample(first));
    assert.deepEqual(
      engine.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['SatHead.GN went quiet']
    );
    // Between two ticks the three switches become old news and then the
    // fourth reading loses the source too.
    for (let at = t; at < t + 70 * SECOND; at += SECOND) for (const [path, value, source] of sample(at < t + 30 * SECOND ? first : gnss)(at)) engine.ingest(path, value, at, source);
    run(engine, t + 70 * SECOND, t + 2 * MINUTE, SECOND, sample(gnss));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.deepEqual(
      found.map((item) => item.path),
      [late],
      JSON.stringify(found.map((item) => item.title))
    );
  });

  it('takes in a switch made before its last was old news, though seen only after (review of 86c3594)', () => {
    const engine = newEngine();
    const rand = noise(54);
    const [late, ...first] = gnss.slice(0, 4);
    const sample = (quiet) => () =>
      [late, ...first].flatMap((path, index) => [
        ...(quiet.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample([]));
    t = run(engine, t, t + 9 * MINUTE + 50 * SECOND, SECOND, sample(first));
    // The fourth switches just before the three are old news; the next tick
    // comes just after.
    for (let at = t; at < t + 40 * SECOND; at += SECOND) for (const [path, value, source] of sample(at < t + 5 * SECOND ? first : gnss)(at)) engine.ingest(path, value, at, source);
    run(engine, t + 40 * SECOND, t + 2 * MINUTE, SECOND, sample(gnss));
    assert.deepEqual(
      engine.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['SatHead.GN went quiet']
    );
  });

  it('is a new finding when three new switches come after the last it took was old news (review of 86c3594)', () => {
    const engine = newEngine();
    const rand = noise(55);
    const first = gnss.slice(0, 3);
    const next = ['environment.wind.speedApparent', 'environment.wind.angleApparent', 'environment.depth.belowTransducer'];
    const all = [...first, ...next];
    const sample = (quiet) => () =>
      all.flatMap((path, index) => [
        ...(quiet.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample([]));
    t = run(engine, t, t + 9 * MINUTE + 50 * SECOND, SECOND, sample(first));
    const old = engine.status().activeFindings.find((item) => item.detector === 'failover');
    assert.equal(old.title, 'SatHead.GN went quiet');
    for (let at = t; at < t + 70 * SECOND; at += SECOND) for (const [path, value, source] of sample(at < t + 30 * SECOND ? first : all)(at)) engine.ingest(path, value, at, source);
    t = run(engine, t + 70 * SECOND, t + 2 * MINUTE, SECOND, sample(all));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.equal(found.length, 1, JSON.stringify(found.map((item) => item.title)));
    assert.ok(found[0].openedAt > old.openedAt, 'opened anew, not the old finding');
    assert.match(found[0].message, /^3 of its readings/);
  });

  it('tells the readings of a source too long a name to mute one by one (review of 86c3594)', () => {
    const engine = newEngine();
    const rand = noise(56);
    const name = `gateway.${'x'.repeat(200)}`;
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, () => gnss.flatMap((path, index) => [[path, 1 + index + 0.01 * rand(), name], [path, 1 + index + 0.01 * rand(), 'backup']]));
    run(engine, t, t + 2 * MINUTE, SECOND, () => gnss.map((path, index) => [path, 1 + index + 0.01 * rand(), 'backup']));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.equal(found.length, gnss.length);
    assert.ok(found.every((item) => item.path.length <= 200));
  });

  for (const [name, why] of [['SatHead.GN ', 'a mute trims'], ['SatHead*', 'a mute reads as a pattern']]) {
    it(`tells the readings of a source whose name ${why} one by one (review of 9327a68)`, () => {
      const engine = newEngine();
      const rand = noise(57);
      let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, () => gnss.flatMap((path, index) => [[path, 1 + index + 0.01 * rand(), name], [path, 1 + index + 0.01 * rand(), 'backup']]));
      run(engine, t, t + 2 * MINUTE, SECOND, () => gnss.map((path, index) => [path, 1 + index + 0.01 * rand(), 'backup']));
      const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
      assert.equal(found.length, gnss.length, JSON.stringify(found.map((item) => item.title)));
      assert.ok(found.every((item) => / switched source$/.test(item.title)));
    });
  }

  it('keeps a newer held-back switch saved ahead of a clock set back (review of 9327a68)', () => {
    const engine = newEngine();
    const rand = noise(58);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    saved.switchedSources = [['SatHead.GN', gnss.slice(0, 3).map((path) => ({ path, to: 'Arabella AIS.GN', at: t - 5 * MINUTE, name: path, ...(path === gnss[0] ? { later: { at: t + MINUTE, to: 'Arabella AIS.GN' } } : {}) }))]];
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: t });
    assert.equal(restarted.importState(saved, t), true);
    const held = restarted.exportState(t).switchedSources[0][1].find((item) => item.path === gnss[0]);
    assert.deepEqual(held.later, { at: t, to: 'Arabella AIS.GN' });
  });

  it('keeps the switches it took saved ahead of a clock set back (review of f3143d0)', () => {
    const engine = newEngine();
    const rand = noise(59);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    saved.switchedSources = [['SatHead.GN', gnss.slice(0, 3).map((path) => ({ path, to: 'Arabella AIS.GN', at: t + 2 * MINUTE, name: path }))]];
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: t });
    assert.equal(restarted.importState(saved, t), true);
    const [[from, held]] = restarted.exportState(t).switchedSources;
    assert.equal(from, 'SatHead.GN');
    assert.deepEqual(held.map((item) => item.at), [t, t, t]);
  });

  it('keeps a reading it took while still in its start-up hold through a mute (review of ec03e83)', () => {
    const battery = ['house.voltage', 'house.current', 'house.temperature', 'start.voltage'].map((name) => `electrical.batteries.${name}`);
    const slow = battery[3];
    const sample = (rand, quiet) => () =>
      battery.flatMap((path, index) => [...(quiet.includes(path) ? [] : [[path, 10 + index + 0.01 * rand(), 'bmv']]), [path, 10 + index + 0.01 * rand(), 'shunt']]);
    const engine = newEngine();
    const rand = noise(50);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(rand, []));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
    // One reading takes ten minutes to settle after a restart.
    saved.paths.find((item) => item.path === slow).restartSettles = Array(8).fill(10 * MINUTE);
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    const first = battery.slice(0, 3);
    let at = run(restarted, later, later + 30 * SECOND, SECOND, sample(rand, []));
    at = run(restarted, at, later + 200 * SECOND, SECOND, sample(rand, first));
    assert.deepEqual(
      restarted.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['bmv went quiet']
    );
    at = run(restarted, at, later + 240 * SECOND, SECOND, sample(rand, battery));
    restarted.mute('source.bmv', at + HOUR, at);
    const told = new Set();
    run(restarted, at, later + 15 * MINUTE, SECOND, sample(rand, battery), () => {
      for (const item of restarted.status().activeFindings) if (item.detector === 'failover') told.add(item.title);
    });
    assert.deepEqual([...told], [], 'the source is muted, and all four went with it');
  });

  it('does not wait on the start-up of readings it takes over from findings already told (review of ec03e83)', () => {
    const battery = ['house.voltage', 'house.current', 'house.temperature'].map((name) => `electrical.batteries.${name}`);
    // Each reading has its own sender, and D as a backup; E joins after the restart.
    const sample = (rand, { own, d, e }) => () =>
      battery.flatMap((path, index) => [
        ...(own ? [[path, 10 + index + 0.01 * rand(), `x${index}`]] : []),
        ...(d ? [[path, 10 + index + 0.01 * rand(), 'D']] : []),
        ...(e ? [[path, 10 + index + 0.01 * rand(), 'E']] : [])
      ]);
    const engine = newEngine();
    const rand = noise(53);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(rand, { own: true, d: true }));
    t = run(engine, t, t + MINUTE, SECOND, sample(rand, { d: true }));
    assert.equal(engine.status().activeFindings.filter((item) => item.detector === 'failover').length, 3, 'three switches, from three senders');
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    saved.restarts = { sources: Object.fromEntries(['x0', 'x1', 'x2', 'D', 'E'].map((name) => [name, { reacquire: Array(8).fill(SECOND), detour: [] }])) };
    // The readings take a quarter of an hour to settle after a restart.
    for (const item of saved.paths) if (battery.includes(item.path)) item.restartSettles = Array(8).fill(15 * MINUTE);
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    let at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, { d: true, e: true }));
    // D stops: the three readings' findings resume, and are taken over.
    const gaps = [];
    let seen = false;
    run(restarted, at, later + 9 * MINUTE, SECOND, sample(rand, { e: true }), (now) => {
      const told = restarted.status().activeFindings.some((item) => item.detector === 'failover');
      seen = seen || told;
      if (seen && !told) gaps.push((now - later) / SECOND);
    });
    assert.ok(seen);
    assert.deepEqual(gaps, [], 'told all along once told, alone or as D');
    assert.deepEqual(
      restarted.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title),
      ['D went quiet']
    );
  });

  it('gives sources whose names differ only in their punctuation notifications of their own (review of ec03e83)', () => {
    const engine = newEngine();
    const rand = noise(51);
    const other = ['environment.wind.speedApparent', 'environment.wind.angleApparent', 'environment.depth.belowTransducer'];
    const sample = (primary) => () => [
      ...gnss.slice(0, 3).flatMap((path, index) => [...(primary ? [[path, 1 + index + 0.01 * rand(), 'n2k.1']] : []), [path, 1 + index + 0.01 * rand(), 'backup']]),
      ...other.flatMap((path, index) => [...(primary ? [[path, 5 + index + 0.01 * rand(), 'n2k_1']] : []), [path, 5 + index + 0.01 * rand(), 'backup']])
    ];
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(true));
    run(engine, t, t + 2 * MINUTE, SECOND, sample(false));
    const keys = [...engine.notificationStates()].filter(([, state]) => state.state !== 'normal').map(([key]) => key);
    assert.equal(keys.length, 2, JSON.stringify(keys));
    assert.ok(keys.includes('switched.n2k_1'), JSON.stringify(keys));
  });

  it('does not mute a reading whose path a source mute starts (review of ec03e83)', () => {
    const engine = newEngine();
    const rand = noise(52);
    const path = 'source.SatHead.GN.level';
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, () => [[path, 5 + 0.01 * rand(), 'tank']]);
    engine.mute('source.SatHead.GN', t + HOUR, t);
    t = run(engine, t, t + MINUTE, SECOND, () => [[path, 5 + 0.01 * rand(), 'tank']]);
    const row = engine.board(t).systems.flatMap((system) => system.rows).find((item) => item.path === path);
    assert.ok(row, 'watched');
    assert.equal(row.muted, undefined);
  });

  it('closes a reading told alone into a muted source as muted, not as told (review of b88d145)', () => {
    const engine = newEngine();
    const rand = noise(64);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const early = gnss.slice(0, 2);
    t = run(engine, t, t + 30 * SECOND, SECOND, () =>
      gnss.flatMap((path, index) => [
        ...(early.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ])
    );
    engine.mute('source.SatHead.GN', t + HOUR, t);
    run(engine, t, t + MINUTE, SECOND, feed(rand, false));
    for (const path of early) assert.match(engine.farewellFor(path) || '', /: muted with its source, SatHead\.GN$/);
  });

  it('still mutes a reading by its own exact path, even one under source. (review of 9b4844a)', () => {
    const engine = newEngine();
    const rand = noise(57);
    const path = 'source.SatHead.GN.level';
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, () => [[path, 5 + 0.01 * rand(), 'tank']]);
    engine.mute(path, t + HOUR, t);
    t = run(engine, t, t + MINUTE, SECOND, () => [[path, 5 + 0.01 * rand(), 'tank']]);
    const row = engine.board(t).systems.flatMap((system) => system.rows).find((item) => item.path === path);
    assert.equal(row.muted, true);
  });

  it('keeps naming the readings it took until the last switch is old news (review of 9b4844a)', () => {
    const engine = newEngine();
    const rand = noise(58);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const first = gnss.slice(0, 3);
    t = run(engine, t, t + 6 * MINUTE, SECOND, () =>
      gnss.flatMap((path, index) => [
        ...(first.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ])
    );
    // The first three's switches are old news; the last two's are not.
    run(engine, t, t + 6 * MINUTE, SECOND, feed(rand, false));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.deepEqual(found.map((item) => item.title), ['SatHead.GN went quiet']);
    assert.match(found[0].message, /^5 of its readings/);
  });

  it('does not give a restart\u2019s open switch to a different set of readings (review of 9b4844a)', () => {
    const battery = ['house.voltage', 'house.current', 'house.temperature', 'start.voltage', 'start.current', 'start.temperature'].map((name) => `electrical.batteries.${name}`);
    const first = battery.slice(0, 3);
    const sample = (rand, quiet) => () =>
      battery.flatMap((path, index) => [...(quiet.includes(path) ? [] : [[path, 10 + index + 0.01 * rand(), 'bmv']]), [path, 10 + index + 0.01 * rand(), 'shunt']]);
    const engine = newEngine();
    const rand = noise(59);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(rand, []));
    t = run(engine, t, t + 9 * MINUTE + 30 * SECOND, SECOND, sample(rand, first));
    const old = engine.status().activeFindings.find((item) => item.detector === 'failover');
    assert.equal(old.title, 'bmv went quiet');
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    // A slow source keeps what was open before the restart waiting a while.
    saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] }, slow: { reacquire: Array(8).fill(20 * MINUTE), detour: [] } } };
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    // The first three's switches are old news now; the other three switch.
    const at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, first));
    run(restarted, at, at + 2 * MINUTE, SECOND, sample(rand, battery));
    const found = restarted.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
    assert.ok(found[0].openedAt >= later, 'a finding of its own, not the one from before the restart');
    assert.match(found[0].message, /^3 of its readings switched to shunt: /);
    assert.ok(!found[0].message.includes('House battery'), found[0].message);
  });

  describe('over a restart (review of 43d3ae2)', () => {
    const battery = ['house.voltage', 'house.current', 'house.temperature', 'start.voltage', 'start.current'].map((name) => `electrical.batteries.${name}`);
    const first = battery.slice(0, 3);
    const sample = (rand, quiet) => () =>
      battery.flatMap((path, index) => [...(quiet.includes(path) ? [] : [[path, 10 + index + 0.01 * rand(), 'bmv']]), [path, 10 + index + 0.01 * rand(), 'shunt']]);
    // Three readings lose the bmv; two minutes later the watch restarts.
    function restartAfterThree(seed, { mute = false, settles, settleMs = 5 * MINUTE } = {}) {
      const engine = newEngine();
      const rand = noise(seed);
      let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(rand, []));
      t = run(engine, t, t + 2 * MINUTE, SECOND, sample(rand, first));
      if (mute) engine.mute('source.bmv', t + 2 * HOUR, t);
      const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
      saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
      if (settles) for (const item of saved.paths) if (settles.includes(item.path)) item.restartSettles = Array(8).fill(settleMs);
      const later = t + MINUTE;
      const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
      assert.equal(restarted.importState(saved, later), true);
      return { restarted, rand, later };
    }
    const failovers = (engine) => engine.status().activeFindings.filter((item) => item.detector === 'failover');

    it('takes in a reading that switches afterwards while it lasts, keeping those it took before', () => {
      const { restarted, rand, later } = restartAfterThree(60);
      // The fourth reading loses the bmv three minutes after the restart.
      const at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, first));
      run(restarted, at, at + MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      const found = failovers(restarted);
      assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
      assert.match(found[0].message, /^4 of its readings/);
      assert.ok(found[0].openedAt < later, 'the finding from before the restart');
    });

    it('keeps a muted source muted', () => {
      const { restarted, rand, later } = restartAfterThree(61, { mute: true });
      const told = new Set();
      const at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, first));
      run(restarted, at, at + 3 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)), () => {
        for (const item of failovers(restarted)) told.add(item.title);
      });
      assert.deepEqual([...told], []);
    });

    it('keeps a switch still in its start-up hold over another restart (review of b88d145)', () => {
      const fourth = battery[3];
      const { restarted, rand, later } = restartAfterThree(63);
      // The first restart: the fourth reading takes ten minutes to settle,
      // and loses the bmv three minutes in.
      const again = (engine, at) => {
        const saved = JSON.parse(JSON.stringify(engine.exportState(at)));
        saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
        for (const item of saved.paths) if (item.path === fourth) item.restartSettles = Array(8).fill(10 * MINUTE);
        const next = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: at + MINUTE });
        assert.equal(next.importState(saved, at + MINUTE), true);
        return next;
      };
      const first = again(restarted, later);
      const L = later + MINUTE;
      let at = run(first, L, L + 3 * MINUTE, SECOND, sample(rand, battery.slice(0, 3)));
      // Past the last counted switch's ten minutes; the fourth's is not.
      at = run(first, at, L + 9 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      assert.deepEqual(failovers(first).map((item) => item.title), ['bmv went quiet']);
      const second = again(first, at);
      const L2 = at + MINUTE;
      // The fifth loses the bmv while the fourth's switch is still news.
      at = run(second, L2, L2 + 2 * MINUTE + 10 * SECOND, SECOND, sample(rand, battery.slice(0, 4)));
      const told = new Set();
      run(second, at, at + MINUTE, SECOND, sample(rand, battery), () => {
        for (const item of failovers(second)) told.add(item.title);
      });
      assert.deepEqual([...told], ['bmv went quiet']);
    });

    it('lets one held-back switch last the finding for the next seen in the same tick (review of 15d1173)', () => {
      const [fourth, fifth] = battery.slice(3);
      const { restarted, rand, later } = restartAfterThree(64, { settles: [fourth, fifth], settleMs: 10 * MINUTE });
      const lasts = Math.max(...restarted.exportState(later).switchedSources[0][1].map((item) => item.at)) + 10 * MINUTE;
      run(restarted, later, lasts - 30 * SECOND, SECOND, sample(rand, first));
      // No tick between: the fourth loses the bmv before the last switch it
      // took is old news, the fifth just after - while the fourth's is not.
      for (let at = lasts - 29 * SECOND; at < lasts + 40 * SECOND; at += SECOND) {
        const quiet = [...first, ...(at >= lasts - 20 * SECOND ? [fourth] : []), ...(at >= lasts - 5 * SECOND ? [fifth] : [])];
        for (const [path, value, source] of sample(rand, quiet)()) restarted.ingest(path, value, at, source);
      }
      restarted.tick(lasts + 40 * SECOND);
      const [[from, held]] = restarted.exportState(lasts + 40 * SECOND).switchedSources;
      assert.equal(from, 'bmv');
      assert.deepEqual(held.filter((item) => item.waiting).map((item) => item.path).sort(), [fifth, fourth].sort());
    });

    it('takes up a held-back switch seen in the same tick as the three that start it (review of e221dc9)', () => {
      const fourth = battery[3];
      const engine = newEngine();
      const rand = noise(65);
      const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(rand, []));
      const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
      saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
      for (const item of saved.paths) if (item.path === fourth) item.restartSettles = Array(8).fill(10 * MINUTE);
      const later = t + MINUTE;
      const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
      assert.equal(restarted.importState(saved, later), true);
      let at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, []));
      // Four lose the bmv with no tick between: the fourth is still in its
      // own start-up hold.
      for (const end = at + 30 * SECOND; at < end; at += SECOND) {
        for (const [path, value, source] of sample(rand, battery.slice(0, 4))()) restarted.ingest(path, value, at, source);
      }
      restarted.tick(at);
      assert.match(failovers(restarted)[0].message, /^3 of its readings/);
      const [[from, held]] = restarted.exportState(at).switchedSources;
      assert.equal(from, 'bmv');
      assert.deepEqual(held.filter((item) => item.waiting).map((item) => item.path), [fourth]);
    });

    it('counts a held-back switch once its reading\u2019s start-up hold is over, though its switch is old news by then (review of e221dc9)', () => {
      const [fourth, fifth] = battery.slice(3);
      const { restarted, rand, later } = restartAfterThree(66, { settles: [fourth], settleMs: 10 * MINUTE });
      // The fourth switches a minute in, its hold nearly twelve minutes; the
      // fifth, eight minutes in, keeps the source's finding going past it.
      let at = run(restarted, later, later + MINUTE, SECOND, sample(rand, first));
      at = run(restarted, at, later + 8 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      at = run(restarted, at, later + 10 * MINUTE, SECOND, sample(rand, battery));
      assert.match(failovers(restarted)[0].message, /^4 of its readings/);
      run(restarted, at, later + 13 * MINUTE, SECOND, sample(rand, battery));
      const found = failovers(restarted);
      assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
      assert.match(found[0].message, /^5 of its readings/);
    });

    it('counts a held-back switch saved with it once its hold is over, though nothing switched since (review of 3531fce)', () => {
      const fourth = battery[3];
      const reload = (engine, at, settleMs) => {
        const saved = JSON.parse(JSON.stringify(engine.exportState(at)));
        saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
        for (const item of saved.paths) if (item.path === fourth) item.restartSettles = Array(8).fill(settleMs);
        const next = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: at + MINUTE });
        assert.equal(next.importState(saved, at + MINUTE), true);
        return next;
      };
      const { restarted, rand, later } = restartAfterThree(67, { settles: [fourth], settleMs: 10 * MINUTE });
      // The fourth switches while in its hold, and is saved held back.
      let at = run(restarted, later, later + MINUTE, SECOND, sample(rand, first));
      at = run(restarted, at, at + 2 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      assert.ok(restarted.exportState(at).switchedSources[0][1].some((item) => item.path === fourth && item.waiting));
      // Restarted again, its hold now two minutes; nothing switches since.
      const again = reload(restarted, at, 2 * MINUTE);
      const L = at + MINUTE;
      run(again, L, L + 4 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      const found = failovers(again);
      assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
      assert.match(found[0].message, /^4 of its readings/);
    });

    it('is told once unmuted, though its held-back switch was counted while muted (review of eb40da4)', () => {
      const fourth = battery[3];
      const reload = (engine, at, settleMs) => {
        const saved = JSON.parse(JSON.stringify(engine.exportState(at)));
        saved.restarts = { sources: { bmv: { reacquire: Array(8).fill(SECOND), detour: [] }, shunt: { reacquire: Array(8).fill(SECOND), detour: [] } } };
        for (const item of saved.paths) if (item.path === fourth) item.restartSettles = Array(8).fill(settleMs);
        const next = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: at + MINUTE });
        assert.equal(next.importState(saved, at + MINUTE), true);
        return next;
      };
      const { restarted, rand, later } = restartAfterThree(68, { settles: [fourth], settleMs: 10 * MINUTE });
      let at = run(restarted, later, later + MINUTE, SECOND, sample(rand, first));
      at = run(restarted, at, at + 2 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      // Muted, and restarted with the fourth's hold now two minutes.
      restarted.mute('source.bmv', at + HOUR, at);
      const again = reload(restarted, at, 2 * MINUTE);
      const L = at + MINUTE;
      at = run(again, L, L + 3 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      assert.deepEqual(failovers(again), []);
      assert.ok(again.exportState(at).switchedSources[0][1].every((item) => !item.waiting), 'counted while muted');
      // Unmuted while its switches are still news.
      again.unmute('source.bmv', at);
      run(again, at, at + 30 * SECOND, SECOND, sample(rand, battery.slice(0, 4)));
      const found = failovers(again);
      assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
      assert.match(found[0].message, /^4 of its readings/);
    });

    it('keeps a counted reading\u2019s newer held-back switch, lasting it longer (review of d01468c)', () => {
      const [one] = first;
      const { restarted, rand, later } = restartAfterThree(69, { settles: [one], settleMs: 10 * MINUTE });
      // The first reading, counted before the restart and in its own hold
      // now, goes back to the bmv, and loses it again.
      const own = (quiet) => () => battery.flatMap((path, index) => [
        ...(quiet.includes(`${path}:bmv`) ? [] : [[path, 10 + index + 0.01 * rand(), 'bmv']]),
        ...(quiet.includes(`${path}:shunt`) ? [] : [[path, 10 + index + 0.01 * rand(), 'shunt']])
      ]);
      const gone = first.slice(1).map((path) => `${path}:bmv`);
      let at = run(restarted, later, later + 2 * MINUTE, SECOND, own([...gone, `${one}:shunt`]));
      at = run(restarted, at, at + MINUTE, SECOND, own([...gone, `${one}:bmv`]));
      const held = restarted.exportState(at).switchedSources[0][1].find((item) => item.path === one);
      assert.ok(held.later && held.later.at > held.at, JSON.stringify(held));
      // Past the ten minutes of the switches it counted, not of the newer.
      run(restarted, at, held.at + 10 * MINUTE + MINUTE, SECOND, own([...gone, `${one}:bmv`]));
      assert.deepEqual(failovers(restarted).map((item) => item.title), ['bmv went quiet']);
    });

    it('does not count a reading in its own start-up hold until the hold is over', () => {
      const fourth = battery[3];
      const { restarted, rand, later } = restartAfterThree(62, { settles: [fourth] });
      let at = run(restarted, later, later + 3 * MINUTE, SECOND, sample(rand, first));
      at = run(restarted, at, later + 5 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      assert.match(failovers(restarted)[0].message, /^3 of its readings/);
      // Its hold, nearly six minutes, is over.
      run(restarted, at, later + 8 * MINUTE, SECOND, sample(rand, battery.slice(0, 4)));
      const found = failovers(restarted);
      assert.deepEqual(found.map((item) => item.title), ['bmv went quiet']);
      assert.match(found[0].message, /^4 of its readings/);
    });
  });

  it('does not take readings with no source named as one source (review of 15d1173)', () => {
    const engine = newEngine();
    const rand = noise(45);
    const sample = (primary) => () =>
      gnss.flatMap((path, index) => [...(primary ? [[path, 1 + index + 0.01 * rand(), undefined]] : []), [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(true));
    t = run(engine, t, t + 2 * MINUTE, SECOND, sample(false));
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.equal(found.length, gnss.length, JSON.stringify(found.map((item) => item.title)));
    assert.ok(found.every((item) => / switched source$/.test(item.title)));
  });

  it('saves every source it took switches from, however many (review of 15d1173)', () => {
    const engine = newEngine();
    const rand = noise(46);
    const t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    saved.switchedSources = Array.from({ length: 2500 }, (_, index) => [`gps${index}`, [{ path: `navigation.gps${index}.speed`, to: 'backup', at: t - MINUTE, name: 'speed' }]]);
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: t });
    assert.equal(restarted.importState(saved, t), true);
    restarted.tick(t + SECOND);
    assert.equal(restarted.exportState(t + SECOND).switchedSources.length, 2500);
  });

  it('closes into the source only the warning it was said of (review of 15d1173)', () => {
    const engine = newEngine();
    const rand = noise(47);
    const path = gnss[0];
    // The first reading has the chartplotter too, ahead of SatHead.GN.
    const sample = (plotter, quiet) => () =>
      gnss.flatMap((name, index) => [
        ...(plotter && name === path ? [[name, 1 + index + 0.01 * rand(), 'chartplotter']] : []),
        ...(quiet.includes(name) ? [] : [[name, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [name, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(true, []));
    // The chartplotter goes quiet: this is the warning the server shows.
    t = run(engine, t, t + MINUTE, SECOND, sample(false, []));
    const shown = engine.notificationStates().get(path);
    assert.match(shown.message, /chartplotter went quiet/);
    // Old news, and then SatHead.GN goes quiet for it alone: a second
    // warning on the same notification - say the server refused it.
    t = run(engine, t, t + 12 * MINUTE, SECOND, sample(false, []));
    t = run(engine, t, t + MINUTE, SECOND, sample(false, [path]));
    const second = engine.notificationStates().get(path);
    assert.match(second.message, /SatHead\.GN went quiet/);
    // The rest switch: the second folds into the source.
    run(engine, t, t + MINUTE, SECOND, sample(false, gnss));
    assert.match(engine.farewellFor(path, second.openedAt) || '', /told with the rest as "SatHead\.GN went quiet"$/);
    assert.equal(engine.farewellFor(path, shown.openedAt), undefined);
  });

  it('names the finding a closing message was said of, not only when it opened (review of e221dc9)', () => {
    const engine = newEngine();
    const rand = noise(48);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const path = gnss[0];
    t = run(engine, t, t + 30 * SECOND, SECOND, () => gnss.flatMap((name, index) => [...(name === path ? [] : [[name, 1 + index + 0.01 * rand(), 'SatHead.GN']]), [name, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']]));
    const shown = engine.notificationStates().get(path);
    assert.equal(shown.findingKey, `failover:${path}`);
    run(engine, t, t + MINUTE, SECOND, feed(rand, false));
    assert.match(engine.farewellFor(path, shown.openedAt, shown.findingKey) || '', /told with the rest/);
    // Another finding on the same reading, opened in the same tick.
    assert.equal(engine.farewellFor(path, shown.openedAt, `shift:${path}`), undefined);
  });

  it('does not point to the source\u2019s finding once it is over (review of e221dc9)', () => {
    const engine = newEngine();
    const rand = noise(49);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, feed(rand, true));
    const path = gnss[0];
    t = run(engine, t, t + 30 * SECOND, SECOND, () => gnss.flatMap((name, index) => [...(name === path ? [] : [[name, 1 + index + 0.01 * rand(), 'SatHead.GN']]), [name, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']]));
    const shown = engine.notificationStates().get(path);
    t = run(engine, t, t + MINUTE, SECOND, feed(rand, false));
    assert.match(engine.farewellFor(path, shown.openedAt, shown.findingKey) || '', /told with the rest/);
    // The server refused every batch until the source's finding was over:
    // the reading's clearance must not say it was told with it.
    run(engine, t, t + 12 * MINUTE, SECOND, feed(rand, false));
    assert.deepEqual(engine.status().activeFindings.filter((item) => item.detector === 'failover'), []);
    assert.equal(engine.farewellFor(path, shown.openedAt, shown.findingKey), undefined);
  });

  it('lasts its time though its readings switch on from the backup to a third (review of e221dc9)', () => {
    const engine = newEngine();
    const rand = noise(50);
    const sample = (quiet) => () =>
      gnss.flatMap((path, index) =>
        ['SatHead.GN', 'Arabella AIS.GN', 'Spare.GN'].filter((source) => !quiet.includes(source)).map((source) => [path, 1 + index + 0.01 * rand(), source])
      );
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample([]));
    t = run(engine, t, t + 3 * MINUTE, SECOND, sample(['SatHead.GN']));
    assert.ok(engine.status().activeFindings.some((item) => item.title === 'SatHead.GN went quiet'));
    // The backup goes quiet too: every reading switches on to the third.
    t = run(engine, t, t + 2 * MINUTE, SECOND, sample(['SatHead.GN', 'Arabella AIS.GN']));
    const titles = () => engine.status().activeFindings.filter((item) => item.detector === 'failover').map((item) => item.title).sort();
    assert.deepEqual(titles(), ['Arabella AIS.GN went quiet', 'SatHead.GN went quiet']);
    // Over once its switches are old news.
    run(engine, t, t + 6 * MINUTE, SECOND, sample(['SatHead.GN', 'Arabella AIS.GN']));
    assert.deepEqual(titles(), ['Arabella AIS.GN went quiet']);
  });

  it('gives no two source names one notification (review of 3531fce)', () => {
    assert.notEqual(subjectKey(subjectKey('n2k.1')), subjectKey('n2k.1'));
    assert.notEqual(subjectKey('n2k_1'), subjectKey('n2k.1'));
    assert.equal(subjectKey('venus_0'), 'venus_0');
    assert.equal(subjectKey('bmv'), 'bmv');
  });

  it('does not point to a later finding of the source than the one it was told with (review of 3531fce)', () => {
    const engine = newEngine();
    const rand = noise(51);
    const more = ['environment.outside.pressure', 'environment.outside.temperature', 'environment.wind.speedApparent'];
    // The gnss readings lose SatHead.GN; later, three others do.
    const sample = (quiet) => () =>
      [...gnss, ...more].flatMap((path, index) => [
        ...(quiet.includes(path) ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    const path = gnss[0];
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample([]));
    t = run(engine, t, t + 30 * SECOND, SECOND, sample([path]));
    const shown = engine.notificationStates().get(path);
    t = run(engine, t, t + MINUTE, SECOND, sample(gnss));
    assert.match(engine.farewellFor(path, shown.openedAt, shown.findingKey) || '', /told with the rest/);
    t = run(engine, t, t + 12 * MINUTE, SECOND, sample(gnss));
    run(engine, t, t + MINUTE, SECOND, sample([...gnss, ...more]));
    assert.match(engine.status().activeFindings.find((item) => item.detector === 'failover').message, /^3 of its readings/);
    assert.equal(engine.farewellFor(path, shown.openedAt, shown.findingKey), undefined);
  });

  it('is not closed by a reading of its own name being renamed (review of 3531fce)', () => {
    const engine = newEngine();
    const rand = noise(52);
    const odd = 'source.SatHead.GN';
    const sample = (quiet, name) => () => [
      ...gnss.flatMap((path, index) => [...(quiet ? [] : [[path, 1 + index + 0.01 * rand(), 'SatHead.GN']]), [path, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']]),
      ...(name ? [[name, 50 + rand(), 'vedirect.0']] : [])
    ];
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(false, odd));
    // The gnss readings lose SatHead.GN, and the reading of that odd name
    // goes quiet; then it is back, renamed.
    t = run(engine, t, t + MINUTE, SECOND, sample(true));
    const group = () => engine.status().activeFindings.find((item) => item.title === 'SatHead.GN went quiet');
    const opened = group().openedAt;
    run(engine, t, t + 3 * MINUTE, SECOND, sample(true, 'source.SatHead_GN'));
    assert.deepEqual(engine.inventory(t + 3 * MINUTE).renamed.map((item) => [item.from, item.to]), [[odd, 'source.SatHead_GN']]);
    assert.equal(group() && group().openedAt, opened);
  });

  it('does not say a reading\u2019s earlier switch, from another source, was told with it (review of d01468c)', () => {
    const engine = newEngine();
    const rand = noise(53);
    const path = gnss[0];
    const sample = (plotter, quiet) => () =>
      gnss.flatMap((name, index) => [
        ...(plotter && name === path ? [[name, 1 + index + 0.01 * rand(), 'chartplotter']] : []),
        ...(quiet ? [] : [[name, 1 + index + 0.01 * rand(), 'SatHead.GN']]),
        [name, 1 + index + 0.01 * rand(), 'Arabella AIS.GN']
      ]);
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, sample(true, false));
    // The chartplotter goes quiet: told alone. Then SatHead.GN, for all.
    t = run(engine, t, t + MINUTE, SECOND, sample(false, false));
    const shown = engine.notificationStates().get(path);
    assert.match(shown.message, /chartplotter went quiet/);
    run(engine, t, t + MINUTE, SECOND, sample(false, true));
    assert.ok(engine.status().activeFindings.some((item) => item.title === 'SatHead.GN went quiet'));
    assert.match(engine.farewellFor(path, shown.openedAt, shown.findingKey) || '', /: since then SatHead\.GN went quiet too, told with the rest$/);
  });

  it('still tells a single reading that switched as its own', () => {
    const engine = newEngine();
    const rand = noise(42);
    const path = gnss[0];
    let t = run(engine, T0, T0 + 30 * MINUTE, SECOND, () => [[path, 1 + 0.01 * rand(), 'SatHead.GN'], [path, 1 + 0.01 * rand(), 'Arabella AIS.GN']]);
    run(engine, t, t + MINUTE, SECOND, () => [[path, 1 + 0.01 * rand(), 'Arabella AIS.GN']]);
    const found = engine.status().activeFindings.filter((item) => item.detector === 'failover');
    assert.equal(found.length, 1);
    assert.match(found[0].title, /switched source$/);
  });
});
