'use strict';

/**
 * The quiet that is not news: a path that only speaks when its value
 * changes, a silence a path keeps making and coming back from, one device
 * going quiet with all its readings, a path renamed by its plugin, a sensor
 * that has had no value for days, and an incident that keeps coming back.
 * Each of these was seen on a boat (December 2026), where the server's
 * `providers.<id>.deltaRate` - written only when it changes - was reported
 * "stopped updating" a hundred times a day and pushed every other incident
 * out of the history.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createWatchEngine, normalizeWatchConfig } = require('../lib/watch/engine.cjs');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-06-01T08:00:00Z');

/** Deterministic uniform numbers in [0, 1). */
function uniform(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function newEngine(overrides = {}) {
  return createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20, ...overrides }), { now: T0 });
}

/**
 * Drive the engine: `sample(t)` gives `[path, value, source]` tuples at each
 * step, and the engine ticks every five seconds, as the plugin does.
 */
function run(engine, from, to, stepMs, sample, onTick) {
  let nextTick = from;
  for (let t = from; t < to; t += stepMs) {
    for (const [path, value, source] of sample(t)) engine.ingest(path, value, t, source);
    if (t >= nextTick) {
      engine.tick(t);
      if (onTick) onTick(t);
      nextTick = t + 5 * SECOND;
    }
  }
  engine.tick(to);
  if (onTick) onTick(to);
  return to;
}

/**
 * A Signal K server's connection rates, as `deltastats.js` writes them: the
 * deltas counted over five seconds, divided by five, written only when the
 * figure changed. A steady receiver's rate sits on one figure for minutes.
 */
function serverRates(providers, seed = 3) {
  const rand = uniform(seed);
  const sent = new Map();
  return (t, alive = () => true) => {
    if (t % (5 * SECOND) !== 0) return [];
    const out = [];
    for (const [id, count] of Object.entries(providers)) {
      const rate = alive(id, t) ? count(rand) / 5 : 0;
      if (sent.get(id) === rate) continue;
      sent.set(id, rate);
      out.push([`providers.${id}.deltaRate`, rate, 'signalk-server']);
    }
    return out;
  };
}

// A GNSS that delivers 23 deltas in most five-second windows, now and then
// one more or one fewer: its rate is written every few windows, and
// sometimes not for many minutes.
const steadyGnss = (rand) => {
  const r = rand();
  return r < 0.92 ? 23 : r < 0.96 ? 22 : 24;
};
// AIS comes in bursts: its rate changes almost every window.
const burstyAis = (rand) => Math.floor(rand() * 12);

function opened(engine, predicate) {
  return engine.status().activeFindings.filter(predicate);
}

describe('watch: a path that only reports when it changes', () => {
  it('does not call the server\'s steady connection rate "stopped updating"', () => {
    const engine = newEngine();
    const rates = serverRates({ 'Arabella GNSS': steadyGnss, 'Arabella AIS': burstyAis });
    const dropouts = [];
    run(engine, T0, T0 + 12 * HOUR, SECOND, (t) => rates(t), () => {
      for (const finding of opened(engine, (item) => item.detector === 'dropout')) {
        if (!dropouts.includes(finding.path)) dropouts.push(finding.path);
      }
    });
    assert.deepEqual(dropouts, []);
    const state = engine.inventory().paths.find((row) => row.path === 'providers.Arabella GNSS.deltaRate');
    assert.ok(state, 'the GNSS rate is watched');
  });

  it('still reports a sensor that sends every second and stops, however coarse its readings', () => {
    const engine = newEngine();
    const rand = uniform(11);
    // 0.1 V steps around 12.6 V: many readings repeat the one before.
    const volts = () => Math.round((12.6 + 0.15 * (rand() - 0.5)) * 10) / 10;
    let t = run(engine, T0, T0 + 2 * HOUR, SECOND, () => [
      ['electrical.batteries.house.voltage', volts(), 'venus.1'],
      ['electrical.batteries.house.current', Math.round(rand() * 40) / 10, 'venus.1'],
      ['environment.inside.temperature', 293 + rand(), 'ruuvi.1']
    ]);
    t = run(engine, t, t + 10 * MINUTE, SECOND, () => [
      ['electrical.batteries.house.current', Math.round(rand() * 40) / 10, 'venus.1'],
      ['environment.inside.temperature', 293 + rand(), 'ruuvi.1']
    ]);
    assert.deepEqual(
      opened(engine, (item) => item.detector === 'dropout').map((item) => item.path),
      ['electrical.batteries.house.voltage']
    );
  });
});

describe('watch: an on-change path whose whole source goes quiet', () => {
  it('is still reported, after an hour, when nothing else of its source is heard', () => {
    const engine = newEngine();
    const rates = serverRates({ 'Arabella GNSS': steadyGnss, 'Arabella AIS': burstyAis });
    let t = run(engine, T0, T0 + 6 * HOUR, SECOND, (now) => rates(now));
    const state = engine.exportState(t).paths.find((item) => item.path === 'providers.Arabella GNSS.deltaRate');
    assert.ok(state.repeatsExpected >= 15 && state.repeats <= 0.1 * state.repeatsExpected, 'taken as reporting on change');
    // The server stops writing rates at all: no witness. Not news at once,
    // as a steady rate may hold while every other is steady too...
    const opens = [];
    const quietFrom = engine.exportState(t).paths.find((item) => item.path === 'providers.Arabella GNSS.deltaRate').lastAt;
    t = run(engine, t, t + 2 * HOUR, SECOND, () => [], (now) => {
      if (opened(engine, (item) => item.path === 'providers.Arabella GNSS.deltaRate').length > 0 && opens.length === 0) opens.push(now - quietFrom);
    });
    // ...but after an hour of it, it is.
    assert.equal(opens.length, 1);
    assert.ok(opens[0] >= HOUR && opens[0] <= 2 * HOUR, `reported after ${opens[0] / MINUTE} min`);
  });
});

describe('watch: a silence a path keeps making and coming back from', () => {
  it('is reported the first times, then taken as routine, and a much longer one is news again', () => {
    const engine = newEngine();
    const rand = uniform(5);
    const path = 'environment.inside.fridge.temperature';
    // A Bluetooth sensor every 10 s, out of range for three minutes every
    // hour, while its source's other reading (the battery) keeps coming in.
    const gap = (t) => (t - T0) % HOUR >= 30 * MINUTE && (t - T0) % HOUR < 33 * MINUTE;
    const sample = (long) => (t) => {
      if (t % (10 * SECOND) !== 0) return [];
      const out = [['electrical.batteries.fridge.voltage', 3 + 0.01 * rand(), 'fridge']];
      if (!gap(t) && !long(t)) out.push([path, 278 + 0.3 * rand(), 'fridge']);
      return out;
    };
    const opensAt = [];
    let open = false;
    const watch = (now) => {
      const isOpen = opened(engine, (item) => item.path === path && item.detector === 'dropout').length > 0;
      if (isOpen && !open) opensAt.push(now);
      open = isOpen;
    };
    let t = run(engine, T0, T0 + 12 * HOUR, SECOND, sample(() => false), watch);
    // Reported at first: three spells in an hour or so are no habit yet...
    assert.ok(opensAt.length >= 3, `${opensAt.length} reported`);
    // ...and not in the last hours, once they were.
    const lately = opensAt.filter((at) => at > T0 + 9 * HOUR);
    assert.deepEqual(lately, []);
    const habit = engine.status().habits.find((item) => item.path === path && item.key === 'dropout');
    assert.ok(habit, 'a habit of going quiet');
    // A silence of an hour is news, however routine three minutes are.
    const from = t;
    t = run(engine, t, t + HOUR, SECOND, sample((now) => now >= from), watch);
    assert.ok(opensAt.some((at) => at > from), 'the long silence is reported');
    const finding = opened(engine, (item) => item.path === path)[0];
    assert.match(finding.message, /gone quiet \d+ times/);
  });
});

describe('watch: a device going quiet', () => {
  it('is one finding and one notification, not one per reading', () => {
    const engine = newEngine();
    const rand = uniform(9);
    const hh = Array.from({ length: 8 }, (_, index) => `sensors.headingHold.p${index}`);
    // The rest of the boat reports on: not a silent feed.
    const rest = Array.from({ length: 12 }, (_, index) => `environment.inside.t${index}.temperature`);
    const sample = (alive) => (t) => [
      ...(alive(t) ? hh.map((path) => [path, 10 + rand(), 'sensesp-heading-hold.XX']) : []),
      ...rest.map((path, index) => [path, 290 + rand(), `ruuvi.${index}`])
    ];
    let t = run(engine, T0, T0 + HOUR, SECOND, sample(() => true));
    t = run(engine, t, t + 3 * MINUTE, SECOND, sample(() => false));
    assert.deepEqual(
      engine.status().activeFindings.map((item) => `${item.detector}:${item.path}`),
      ['device:device.sensesp-heading-hold.XX']
    );
    const states = [...engine.notificationStates().keys()];
    assert.deepEqual(states, ['device.sensesp-heading-hold_XX']);
    const finding = engine.status().activeFindings[0];
    assert.match(finding.title, /sensesp-heading-hold\.XX went quiet/);
    assert.match(finding.message, /8 of its readings stopped together: .*and 2 more/);
    // The incident is named by it, and the board shows it with its system.
    assert.equal(engine.status().incidents[0].title, finding.title);
    const sensors = engine.board().systems.find((system) => system.id === 'sensors');
    assert.ok(sensors.rows.some((row) => row.findings.some((item) => item.detector === 'device')));
    // It comes back: cleared.
    run(engine, t, t + 30 * SECOND, SECOND, sample(() => true));
    assert.deepEqual(engine.status().activeFindings, []);
  });

  it('tells how long it has been quiet from its last reading, not from the last restart', () => {
    // The boat's heading controller, silent since the evening before: after
    // each restart its notification said "went quiet for 70 s".
    const engine = newEngine();
    const rand = uniform(19);
    const hh = Array.from({ length: 8 }, (_, index) => `sensors.headingHold.p${index}`);
    const rest = Array.from({ length: 12 }, (_, index) => `environment.inside.t${index}.temperature`);
    const sample = (alive) => (t) => [
      ...(alive ? hh.map((path) => [path, 10 + rand(), 'sensesp-heading-hold.XX']) : []),
      ...rest.map((path, index) => [path, 290 + rand(), `ruuvi.${index}`])
    ];
    let t = run(engine, T0, T0 + HOUR, SECOND, sample(true));
    const quietFrom = t;
    t = run(engine, t, t + 2 * HOUR, SECOND, sample(false));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    t = run(restarted, later, later + 20 * MINUTE, SECOND, sample(false));
    const finding = restarted.status().activeFindings.find((item) => item.detector === 'device');
    assert.ok(finding, 'still quiet, still reported');
    assert.equal(finding.since, quietFrom - SECOND, 'quiet since its last reading, before the restart');
    assert.match(restarted.notificationStates().get('device.sensesp-heading-hold_XX').message, /went quiet for 2(?:\.\d)? h:/);
    assert.match(finding.detail, /^Nothing from it for 2(?:\.\d)? h;/);
  });

  it('tells the silence from the last thing heard from it, on a path not watched too', () => {
    // Its readings stop at 08:00 but its status line, a path not watched,
    // goes on until 08:05: after a restart it has been silent since 08:05.
    const options = { watchEnabled: true, watchLearningMinutes: 20, watchExcludePaths: ['sensors.headingHold.status'] };
    const engine = createWatchEngine(normalizeWatchConfig(options), { now: T0 });
    const rand = uniform(23);
    const hh = Array.from({ length: 8 }, (_, index) => `sensors.headingHold.p${index}`);
    const rest = Array.from({ length: 12 }, (_, index) => `environment.inside.t${index}.temperature`);
    const sample = (readings, status) => () => [
      ...(readings ? hh.map((path) => [path, 10 + rand(), 'sensesp-heading-hold.XX']) : []),
      ...(status ? [['sensors.headingHold.status', 1, 'sensesp-heading-hold.XX']] : []),
      ...rest.map((path, index) => [path, 290 + rand(), `ruuvi.${index}`])
    ];
    let t = run(engine, T0, T0 + HOUR, SECOND, sample(true, true));
    t = run(engine, t, t + 5 * MINUTE, SECOND, sample(false, true));
    const heardFrom = t;
    t = run(engine, t, t + HOUR, SECOND, sample(false, false));
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    const later = t + MINUTE;
    const restarted = createWatchEngine(normalizeWatchConfig(options), { now: later });
    assert.equal(restarted.importState(saved, later), true);
    run(restarted, later, later + 20 * MINUTE, SECOND, sample(false, false));
    const finding = restarted.status().activeFindings.find((item) => item.detector === 'device');
    assert.ok(finding, 'still quiet, reported as the device');
    assert.equal(finding.since, heardFrom - SECOND, 'quiet since its status line stopped, not since its readings did');
  });

  it('mutes the one device named, not another whose name starts the same (review of fc477e6)', () => {
    const engine = newEngine();
    const rand = uniform(24);
    const hh = Array.from({ length: 6 }, (_, index) => `sensors.headingHold.p${index}`);
    const aux = Array.from({ length: 6 }, (_, index) => `sensors.headingHoldAux.p${index}`);
    const rest = Array.from({ length: 24 }, (_, index) => `environment.inside.t${index}.temperature`);
    const sample = (talking) => () => [
      ...(talking ? hh.map((path) => [path, 10 + rand(), 'hh']) : []),
      ...(talking ? aux.map((path) => [path, 10 + rand(), 'hh.aux']) : []),
      ...rest.map((path, index) => [path, 290 + rand(), `ruuvi.${index}`])
    ];
    let t = run(engine, T0, T0 + HOUR, SECOND, sample(true));
    engine.mute('device.hh', t + HOUR, t);
    run(engine, t, t + 5 * MINUTE, SECOND, sample(false));
    assert.deepEqual(
      engine.status().activeFindings.filter((item) => item.detector === 'device').map((item) => item.path),
      ['device.hh.aux']
    );
  });

  it('reports the readings that stop while the device still talks as their own', () => {
    const engine = newEngine();
    const rand = uniform(10);
    const paths = Array.from({ length: 6 }, (_, index) => `sensors.headingHold.p${index}`);
    const sample = (count) => () => paths.slice(0, count).map((path) => [path, 10 + rand(), 'sensesp-heading-hold.XX']);
    let t = run(engine, T0, T0 + HOUR, SECOND, sample(6));
    run(engine, t, t + 3 * MINUTE, SECOND, sample(2));
    assert.deepEqual(
      engine.status().activeFindings.map((item) => item.detector).sort(),
      ['dropout', 'dropout', 'dropout', 'dropout']
    );
  });
});

describe('watch: a path its plugin renamed', () => {
  it('stops watching the old name, and says where it went', () => {
    const engine = newEngine();
    const rand = uniform(12);
    const before = 'sensors.Arabella_main_charge-C6-06-F4-36-0A-7C.RSSI';
    const after = 'sensors.Arabella_main_charge_C6_06_F4_36_0A_7C.RSSI';
    const other = ['electrical.batteries.house.voltage', 12.8, 'vedirect.0'];
    let t = run(engine, T0, T0 + HOUR, 10 * SECOND, () => [[before, -70 - Math.round(5 * rand()), 'Arabella main charge'], other]);
    // The plugin is being updated: the sensor is quiet for a while, and
    // reported...
    t = run(engine, t, t + 5 * MINUTE, 10 * SECOND, () => [other]);
    assert.equal(opened(engine, (item) => item.path === before).length, 1);
    // ...then back under its new name.
    let farewell;
    t = run(engine, t, t + 10 * MINUTE, 10 * SECOND, () => [[after, -70 - Math.round(5 * rand()), 'Arabella main charge'], other], () => {
      farewell = farewell || engine.farewellFor(before);
    });
    assert.deepEqual(opened(engine, (item) => item.path === before), []);
    assert.ok(!engine.exportState(t).paths.some((item) => item.path === before), 'the old name is no longer watched');
    assert.deepEqual(engine.inventory(t).renamed.map((item) => [item.from, item.to]), [[before, after]]);
    // It closed saying where it went, not "back to normal".
    assert.match(farewell || '', /published as sensors\.Arabella_main_charge_C6_06_F4_36_0A_7C\.RSSI now/);
    assert.ok(engine.status().incidents[0].findings.every((entry) => entry.clearedAt !== undefined));
  });

  it('says where it went for the warning the server shows, though another closed with it (review of e221dc9)', () => {
    const engine = newEngine();
    const rand = uniform(12);
    const before = 'sensors.Arabella_main_charge-C6-06-F4-36-0A-7C.RSSI';
    const after = 'sensors.Arabella_main_charge_C6_06_F4_36_0A_7C.RSSI';
    const other = ['electrical.batteries.house.voltage', 12.8, 'vedirect.0'];
    let t = run(engine, T0, T0 + HOUR, 10 * SECOND, () => [[before, -70 - Math.round(5 * rand()), 'Arabella main charge'], other]);
    // Far stronger than usual - an alert - and then quiet: a dropout too,
    // under the alert on the same notification.
    t = run(engine, t, t + 10 * MINUTE, 10 * SECOND, () => [[before, -40 - Math.round(5 * rand()), 'Arabella main charge'], other]);
    t = run(engine, t, t + 5 * MINUTE, 10 * SECOND, () => [other]);
    const shown = engine.notificationStates().get(before);
    assert.equal(shown.findingKey, `shift:${before}`);
    assert.equal(engine.status().activeFindings.filter((item) => item.path === before).length, 2);
    let farewell;
    run(engine, t, t + 10 * MINUTE, 10 * SECOND, () => [[after, -40 - Math.round(5 * rand()), 'Arabella main charge'], other], () => {
      if (farewell === undefined && !engine.notificationStates().has(before)) farewell = engine.farewellFor(before, shown.openedAt, shown.findingKey) || '';
    });
    assert.match(farewell, /higher than usual: it is published as sensors\.Arabella_main_charge_C6_06_F4_36_0A_7C\.RSSI now/);
  });

  it('is never reported when the new name is heard before the old one is missed', () => {
    const engine = newEngine();
    const rand = uniform(14);
    const before = 'sensors.cabin-D2-3E.temperature';
    const after = 'sensors.cabin_D2_3E.temperature';
    let t = run(engine, T0, T0 + HOUR, 10 * SECOND, () => [[before, 293 + rand(), 'cabin']]);
    t = run(engine, t, t + 10 * MINUTE, 10 * SECOND, () => [[after, 293 + rand(), 'cabin']]);
    assert.deepEqual(engine.status().incidents, []);
    assert.deepEqual(engine.inventory(t).renamed.map((item) => item.from), [before]);
  });
});

describe('watch: a state its plugin now sends with its code', () => {
  const state = 'electrical.victron.dcdc.state';
  const charger = 'Victron Orion Smart 12V/12V-30A Buck-Boost Converter';

  it('is the same state, still heard, not a path gone quiet', () => {
    const engine = newEngine();
    // The plugin sent the state as words, then - updated - as
    // `{ code, message }`, every 9 s as before.
    let t = run(engine, T0, T0 + HOUR, 9 * SECOND, () => [[state, 'FLOAT', charger]]);
    t = run(engine, t, t + 30 * MINUTE, 9 * SECOND, () => [[state, { code: 5, message: 'FLOAT' }, charger]]);
    assert.deepEqual(opened(engine, () => true), []);
    const watched = engine.exportState(t).paths;
    assert.equal(watched.find((item) => item.path === state).lastValue, 'FLOAT');
    assert.ok(!watched.some((item) => item.path.startsWith(`${state}.`)), 'not watched as two readings');
    // A code the plugin has no word for is still a state.
    t = run(engine, t, t + MINUTE, 9 * SECOND, () => [[state, { code: 252 }, charger]]);
    assert.equal(engine.exportState(t).paths.find((item) => item.path === state).lastValue, 'code 252');
  });

  it('takes back what was watched as its parts, and says so', () => {
    const engine = newEngine();
    // Read in parts by an earlier version: `state.code` and `state.message`.
    let t = run(engine, T0, T0 + HOUR, 9 * SECOND, () => [
      [`${state}.code`, 5, charger],
      [`${state}.message`, 'FLOAT', charger]
    ]);
    t = run(engine, t, t + 10 * MINUTE, 9 * SECOND, () => [[state, { code: 5, message: 'FLOAT' }, charger]]);
    assert.deepEqual(opened(engine, () => true), []);
    assert.ok(!engine.exportState(t).paths.some((item) => item.path.startsWith(`${state}.`)));
    assert.deepEqual(
      engine.inventory(t).renamed.map((item) => [item.from, item.to]),
      [[`${state}.code`, state], [`${state}.message`, state]]
    );
  });

  it('takes its parts back even when the table of watched paths is full', () => {
    // Ten is the smallest table there is; eight other readings and the two
    // parts fill it.
    const engine = newEngine({ watchMaxPaths: 10 });
    const others = Array.from({ length: 8 }, (_, index) => [`electrical.batteries.bank${index}.voltage`, 12.5 + index / 10, 'vedirect.0']);
    let t = run(engine, T0, T0 + HOUR, 9 * SECOND, () => [
      ...others,
      [`${state}.code`, 5, charger],
      [`${state}.message`, 'FLOAT', charger]
    ]);
    assert.equal(engine.exportState(t).paths.length, 10, 'the table is full');
    t = run(engine, t, t + 10 * MINUTE, 9 * SECOND, () => [...others, [state, { code: 5, message: 'FLOAT' }, charger]]);
    const watched = engine.exportState(t).paths.map((item) => item.path);
    assert.ok(watched.includes(state), 'the whole state took the parts\' place');
    assert.ok(!watched.some((path) => path.startsWith(`${state}.`)));
    assert.equal(watched.length, 9);
    assert.deepEqual(opened(engine, (item) => item.path.startsWith(state)), []);
  });

  it('still gives a rule on its code the code', () => {
    const engine = newEngine();
    engine.setRules([{ id: 'r-fault', path: `${state}.code`, op: 'equals', value: 2, forSeconds: 0, severity: 'warn', source: 'manual' }]);
    let t = run(engine, T0, T0 + 10 * MINUTE, 9 * SECOND, () => [[state, { code: 5, message: 'FLOAT' }, charger]]);
    assert.deepEqual(opened(engine, (item) => item.detector === 'rule'), []);
    t = run(engine, t, t + MINUTE, 9 * SECOND, () => [[state, { code: 2, message: 'FAULT' }, charger]]);
    assert.equal(opened(engine, (item) => item.detector === 'rule').length, 1);
  });
});

describe('watch: the board', () => {
  it('draws the last hour by the clock, and no line for a path quiet longer', () => {
    const engine = newEngine();
    const rand = uniform(31);
    const path = 'electrical.batteries.house.voltage';
    const other = ['environment.inside.temperature', 293, 'cabin'];
    let t = run(engine, T0, T0 + 2 * HOUR, 10 * SECOND, () => [[path, 13 + 0.1 * rand(), 'vedirect.0'], other]);
    const row = () => engine.board(t).systems.flatMap((system) => system.rows).find((item) => item.path === path);
    assert.ok(row().spark.length >= 2);
    assert.ok(row().spark.every(([at]) => at >= t - HOUR));
    t = run(engine, t, t + 3 * HOUR, 10 * SECOND, () => [other]);
    assert.ok(!(row().spark && row().spark.length > 0), 'nothing in the last hour: no line');
  });
});

describe('watch: a condition that has stood for a day', () => {
  it('stops being reported, says so, and stays known across a restart until it reads again', () => {
    const engine = newEngine();
    const rand = uniform(13);
    const path = 'navigation.underKeel.clearance';
    const other = (t) => ['electrical.batteries.house.voltage', 12.8 + 0.01 * rand(), 'vedirect.0'];
    let t = run(engine, T0, T0 + HOUR, 10 * SECOND, (now) => [[path, 2 + 0.1 * rand(), 'signalk-underkeel'], other(now)]);
    // On the hard: "no value" from now on.
    t = run(engine, t, t + 2 * HOUR, 10 * SECOND, (now) => [[path, null, 'signalk-underkeel'], other(now)]);
    assert.equal(opened(engine, (item) => item.path === path).length, 1, 'reported');
    let farewell;
    t = run(engine, t, t + 24 * HOUR, MINUTE, (now) => [[path, null, 'signalk-underkeel'], other(now)], () => {
      farewell = farewell || engine.farewellFor(path);
    });
    assert.deepEqual(opened(engine, (item) => item.path === path), [], 'known now');
    assert.match(farewell || '', /No value for (?:1 d|2\d h).*reported again once it reads/);
    assert.equal(engine.board().systems.flatMap((system) => system.rows).find((row) => row.path === path).tone, 'near');
    // A restart, as the server does three times a day: still known.
    const saved = JSON.parse(JSON.stringify(engine.exportState(t)));
    const restarted = createWatchEngine(normalizeWatchConfig({ watchEnabled: true, watchLearningMinutes: 20 }), { now: t });
    restarted.importState(saved, t);
    t = run(restarted, t, t + HOUR, MINUTE, (now) => [[path, null, 'signalk-underkeel'], other(now)]);
    assert.deepEqual(opened(restarted, (item) => item.path === path), []);
    // Afloat again: it reads, and the next spell of no value is news.
    t = run(restarted, t, t + HOUR, 10 * SECOND, (now) => [[path, 2 + 0.1 * rand(), 'signalk-underkeel'], other(now)]);
    run(restarted, t, t + 2 * HOUR, 10 * SECOND, (now) => [[path, null, 'signalk-underkeel'], other(now)]);
    assert.equal(opened(restarted, (item) => item.path === path).length, 1);
  });
});

describe('watch: an incident that keeps coming back', () => {
  it('is one entry in the history, counting the times, not fifty', () => {
    const engine = newEngine();
    engine.setRules([{ id: 'r-cpu', path: 'environment.nano.cpu.temperature', op: 'above', value: 350, forSeconds: 0, severity: 'warn', source: 'manual' }]);
    const hot = (t) => (t - T0) % HOUR < 2 * MINUTE;
    run(engine, T0, T0 + 30 * HOUR, 10 * SECOND, (t) => [['environment.nano.cpu.temperature', hot(t) ? 355 : 330, 'nano']]);
    const incidents = engine.status().incidents;
    const cpu = incidents.filter((incident) => incident.findings.some((entry) => entry.key === 'rule:r-cpu'));
    // A new one at most once a day: one long run of returns, then another.
    assert.ok(cpu.length <= 2, `${cpu.length} incidents`);
    assert.ok(cpu[0].recurrences >= 20, `${cpu[0].recurrences} recurrences`);
    assert.match(cpu[0].title, /\(\d+ times\)$/);
    assert.ok(cpu[0].occurrences.every(([from, to]) => to >= from));
    assert.ok(cpu[0].findings.length <= 50);
  });
});

describe('watch: a link that drops in and out', () => {
  // The boat's AIS over UDP, 10:30-10:41: its one path stopped four times
  // in eleven minutes, back for a minute or two between, and was reported
  // stopped and back again four times.
  const path = 'sensors.ais.class';
  const others = Array.from({ length: 6 }, (_, index) => `environment.inside.t${index}.temperature`);

  function drive(engine, rand, from, plan, onTick) {
    let t = from;
    for (const [ms, sending] of plan) {
      t = run(
        engine,
        t,
        t + ms,
        SECOND,
        (now) => [
          // `unusable`: heard, but with nothing it can read (an array).
          ...(sending && Math.round(now / SECOND) % 2 === 0 ? [[path, sending === 'unusable' ? [1, 2] : 'B', 'Arabella AIS.AI']] : []),
          ...others.map((other, index) => [other, 290 + rand(), `ruuvi.${index}`])
        ],
        onTick
      );
    }
    return t;
  }

  it('is one finding while it keeps stopping, told as stopping again and again', () => {
    const engine = newEngine();
    const rand = uniform(31);
    let t = drive(engine, rand, T0, [[HOUR, true]]);
    const opens = [];
    let wasOpen = false;
    const watch = (now) => {
      const open = engine.status().activeFindings.some((item) => item.path === path);
      if (open && !wasOpen) opens.push(now);
      wasOpen = open;
    };
    const flapStart = t;
    t = drive(engine, rand, t, [
      [40 * SECOND, false],
      [70 * SECOND, true],
      [210 * SECOND, false],
      [100 * SECOND, true],
      [70 * SECOND, false],
      [30 * SECOND, true],
      [150 * SECOND, false],
      [60 * SECOND, true]
    ], watch);
    const finding = engine.status().activeFindings.find((item) => item.path === path);
    assert.ok(finding, 'back for a minute after its fourth stop, it is still not over');
    assert.equal(finding.title, 'AIS class keeps stopping');
    assert.match(finding.message, /^It has stopped 4 times in the past 1\d min, for up to (?:3\.\d|4) min\. It normally updates every 2 s/);
    assert.ok(Math.abs(finding.since - flapStart) <= 2 * SECOND, 'since it first stopped');
    t = drive(engine, rand, t, [[5 * MINUTE, true]], watch);
    assert.equal(engine.status().activeFindings.some((item) => item.path === path), false, 'back for twice as long as between its stops: over');
    assert.equal(opens.length, 2, 'once alone, then once for the rest - not four times');
    assert.equal(engine.notificationStates().get(path)?.state ?? 'normal', 'normal');
  });

  it('counts the time it was back by what it sent, readable or not (review of 81e5acc)', () => {
    // Back for four minutes with readings it could not use: back all the
    // same, so it is held for twice that, not for the least hold.
    const engine = newEngine();
    const rand = uniform(33);
    let t = drive(engine, rand, T0, [[HOUR, true], [40 * SECOND, false], [4 * MINUTE, 'unusable'], [40 * SECOND, false], [3 * MINUTE, true]]);
    const finding = engine.status().activeFindings.find((item) => item.path === path);
    assert.ok(finding, 'three minutes back is not yet twice the four it was back before');
    assert.equal(finding.title, 'AIS class keeps stopping');
    t = drive(engine, rand, t, [[6 * MINUTE, true]]);
    assert.equal(engine.status().activeFindings.some((item) => item.path === path), false);
  });

  it('keeps a stop that comes just inside the window while it waits for its limit (review of 81e5acc)', () => {
    // Stopped again 9 min 45 s after it came back: its silence passes its
    // limit after the ten minutes, but it began inside them.
    const engine = newEngine();
    const rand = uniform(34);
    drive(engine, rand, T0, [[HOUR, true], [40 * SECOND, false], [9 * MINUTE + 45 * SECOND, true], [60 * SECOND, false], [MINUTE, true]]);
    const finding = engine.status().activeFindings.find((item) => item.path === path);
    assert.ok(finding, 'back a minute, held: it kept stopping');
    assert.equal(finding.title, 'AIS class keeps stopping');
  });

  it('is reported once more if it stops again long after it settled', () => {
    const engine = newEngine();
    const rand = uniform(32);
    let t = drive(engine, rand, T0, [[HOUR, true], [40 * SECOND, false], [30 * MINUTE, true], [40 * SECOND, false]]);
    const finding = engine.status().activeFindings.find((item) => item.path === path);
    assert.ok(finding);
    assert.equal(finding.title, 'AIS class stopped updating', 'a new silence, not the old one again');
    drive(engine, rand, t, [[10 * SECOND, true]]);
    assert.equal(engine.status().activeFindings.some((item) => item.path === path), false, 'and back at once');
  });
});
