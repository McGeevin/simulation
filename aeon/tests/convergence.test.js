'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun, overlayOpen, clickChoice } = require('./helpers/env');

function started(over, options) {
  const env = loadAeon();
  startRun(env, makeConfig(over), options);
  return env;
}

test('the buildup schedule scales with the length of the run', () => {
  let counts = null;
  for (const maxYear of [500, 1000, 2000, 5000, 10000]) {
    const CV = started({ world: { maxYear } }).ConvergenceSystem;
    assert.equal(CV.announceYear, Math.round(maxYear * 0.7));
    assert.equal(CV.warningYears.size, 5);
    const allocs = [...CV.allocYears];
    assert.ok(allocs.length >= 8);
    assert.ok(allocs.every(y => y > CV.announceYear && y < maxYear), 'allocations fall between announcement and the end');
    assert.ok([...CV.warningYears].every(y => y > CV.announceYear && y < maxYear));
    const shape = [CV.warningYears.size, allocs.length].join(',');
    counts = counts || shape;
    assert.equal(shape, counts, 'same number of beats regardless of length');
  }
});

test('announcement → warning → allocation play out in order', () => {
  const env = started();
  const CV = env.ConvergenceSystem;
  assert.equal(CV.active, true);
  assert.equal(CV.checkYear(CV.announceYear - 1), false, 'quiet before the announcement');
  assert.equal(CV.checkYear(CV.announceYear), true);
  assert.equal(CV.announced, true);
  assert.ok(overlayOpen(env));
  clickChoice(env, () => 0);
  assert.ok(!overlayOpen(env));

  const warn = [...CV.warningYears][0];
  assert.equal(CV.checkYear(warn), true);
  const rBefore = CV.readiness, sBefore = CV.stability;
  clickChoice(env, (n) => n - 1);                 // "Accelerate your own war machine"
  assert.ok(CV.readiness > rBefore && CV.stability < sBefore, 'arming trades stability for readiness');
  assert.equal(CV.firedWarnings.has(warn), true);

  // Next allocation after the warning.
  let y = warn, fired = false;
  while (y < env.Game.maxYear && !fired) fired = CV.checkYear(++y);
  assert.ok(fired);
});

test('allocation choices move readiness and stability the way they say', () => {
  const env = started();
  const CV = env.ConvergenceSystem;
  const outcomes = {};
  for (const [label, idx] of [['mil', 0], ['civ', 1], ['bal', 2]]) {
    CV.readiness = 50; CV.stability = 50;
    CV._allocation(800);
    clickChoice(env, () => idx);
    outcomes[label] = { r: CV.readiness - 50, s: CV.stability - 50 };
  }
  assert.ok(outcomes.mil.r > 0 && outcomes.mil.s < 0);
  assert.ok(outcomes.civ.s > 0 && outcomes.civ.r < 0);
  assert.ok(outcomes.bal.r > 0 && outcomes.bal.s > 0);
  CV.readiness = 99; CV.stability = 1;
  CV._allocation(900); clickChoice(env, () => 0);
  assert.ok(CV.readiness <= 100 && CV.stability >= 0, 'meters clamp to 0..100');
});

test('every path through the three-phase final battle completes sanely', () => {
  let paths = 0;
  for (let p1 = 0; p1 < 3; p1++) for (let p2 = 0; p2 < 3; p2++) for (let p3 = 0; p3 < 3; p3++) {
    const env = started({ world: { seed: 100 + p1 * 9 + p2 * 3 + p3 } });
    const CV = env.ConvergenceSystem;
    const player = env.aeonPlayerCiv();
    const armyBefore = player.army;
    let proceeded = 0;
    CV.runFinalBattle(() => { proceeded++; });
    assert.ok(overlayOpen(env), 'phase I opens');
    clickChoice(env, () => p1);
    assert.ok(overlayOpen(env), 'phase II opens');
    clickChoice(env, () => p2);
    assert.ok(overlayOpen(env), 'phase III opens');
    clickChoice(env, () => p3);
    assert.equal(proceeded, 1, 'hands off to the battle exactly once');
    assert.ok(!overlayOpen(env));
    assert.ok(player.army >= 1 && Number.isFinite(player.army), 'army stays positive');
    assert.ok(player.morale >= 0 && player.morale <= 200);
    assert.ok([null, 'merciful', 'brutal', 'pragmatic', 'defiant'].includes(env.Game._convergenceMercy));
    assert.ok(env.Game._convergenceChronicle.phases.length >= 3, 'each phase is chronicled');
    assert.ok(armyBefore > 0);
    paths++;
  }
  assert.equal(paths, 27);
});

test('only the player civ is changed by the final phases', () => {
  const env = started();
  const rival = env.aeonRivals()[0];
  const before = JSON.stringify([rival.population, rival.morale, rival.stability]);
  env.ConvergenceSystem.runFinalBattle(() => {});
  clickChoice(env, () => 0); clickChoice(env, () => 0); clickChoice(env, () => 0);
  assert.equal(JSON.stringify([rival.population, rival.morale, rival.stability]), before);
});

test('disabled or non-interactive runs skip the Convergence entirely', () => {
  const off = started({}, { convergenceEnabled: false });
  assert.equal(off.ConvergenceSystem.active, false);
  for (let y = 1; y <= 1000; y++) assert.equal(off.ConvergenceSystem.checkYear(y), false);

  const mp = started();
  mp.MP.active = true;
  mp.ConvergenceSystem.init();
  assert.equal(mp.ConvergenceSystem.active, false);
});

test('warnings reflect the rivals present', () => {
  const env = started({ players: 3 });
  const CV = env.ConvergenceSystem;
  CV.announced = true;
  CV._warning(800);
  const text = env.document.getElementById('crisis-flavor').textContent;
  for (const r of env.aeonRivals()) assert.ok(text.includes(r.name), `${r.name} mentioned`);
  clickChoice(env, () => 0);
});
