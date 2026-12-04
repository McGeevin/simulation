'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun } = require('./helpers/env');

function started(over, options) {
  const env = loadAeon();
  startRun(env, makeConfig(over), options);
  return env;
}

function finish(env, playerWins, mercy) {
  const player = env.aeonPlayerCiv();
  const rival = env.aeonRivals()[0];
  env.Game._convergenceMercy = mercy || null;
  return env.LegacySystem.finalize({ winner: playerWins ? player : rival });
}

test('finishing a run writes a chronicle that survives a reload', () => {
  const env = started();
  assert.equal(env.LegacySystem.getChronicles().length, 0);
  const c = finish(env, true, 'merciful');
  assert.equal(c.outcome, 'victory');
  assert.equal(c.mercy, 'merciful');
  assert.ok(c.epitaph && c.epitaph.length > 5);
  assert.equal(env.LegacySystem.getChronicles().length, 1);
  const b = loadAeon();
  b.localStorage.setItem('aeon_chronicles', env.localStorage.getItem('aeon_chronicles'));
  assert.equal(b.LegacySystem.getChronicles().length, 1);
});

test('defeat is recorded as defeat, with the rivals\' fates', () => {
  const env = started();
  const c = finish(env, false, 'defiant');
  assert.equal(c.outcome, 'defeat');
  assert.ok(c.rivals.length >= 1 && c.rivals.every(r => ['survived', 'defeated', 'conqueror', 'allied'].includes(r.fate)));
  assert.ok(c.rivals.some(r => r.fate === 'conqueror'));
});

test('chronicles are capped so storage cannot grow forever', () => {
  const env = started();
  for (let i = 0; i < 60; i++) finish(env, i % 2 === 0, null);
  assert.ok(env.LegacySystem.getChronicles().length <= 50);
});

test('corrupt chronicle storage is ignored, not fatal', () => {
  const env = started();
  env.localStorage.setItem('aeon_chronicles', '{{{');
  assert.deepEqual(JSON.parse(JSON.stringify(env.LegacySystem.getChronicles())), []);
  assert.equal(env.LegacySystem.deriveLegacyWorld(), null);
  assert.doesNotThrow(() => finish(env, true, null));
});

test('defeated races become Remnants and start weaker', () => {
  const first = started();
  finish(first, false, null);                               // the player (humans) lost
  const env = loadAeon();
  env.localStorage.setItem('aeon_chronicles', first.localStorage.getItem('aeon_chronicles'));
  startRun(env, makeConfig());                               // humans again
  const lw = env.LegacySystem.legacyWorld;
  assert.ok(lw.remnant.has('humans'));
  const human = env.Game.civA;
  assert.equal(human.isRemnant, true);
  const fresh = loadAeon();
  startRun(fresh, makeConfig());
  assert.ok(human.population <= fresh.Game.civA.population, 'remnants never start stronger');
  assert.ok(!fresh.Game.civA.isRemnant);
});

test('cultural memory: mercy builds goodwill, brutality builds fear', () => {
  const bias = (mercy, runs) => {
    const env = started();
    for (let i = 0; i < runs; i++) finish(env, true, mercy);
    env.LegacySystem.init();
    return env.LegacySystem.culturalOpeningBias();
  };
  assert.ok(bias('merciful', 1) > 0);
  assert.ok(bias('brutal', 1) < 0);
  assert.equal(bias(null, 1), 0);
  assert.ok(Math.abs(bias('merciful', 3)) > Math.abs(bias('merciful', 1)), 'streaks intensify');
  assert.ok(Math.abs(bias('merciful', 12)) <= Math.abs(bias('merciful', 4)), 'but are capped');
});

test('a carried-over bias shifts rivals\' opening stance', () => {
  const first = started();
  finish(first, true, 'merciful');
  const env = loadAeon();
  env.localStorage.setItem('aeon_chronicles', first.localStorage.getItem('aeon_chronicles'));
  startRun(env, makeConfig());
  assert.ok(env.Diplomacy.rec('B').score > 0);
});

test('clearing history removes the past', () => {
  const env = started();
  finish(env, true, null);
  env.LegacySystem.clearHistory();
  assert.equal(env.LegacySystem.getChronicles().length, 0);
  assert.equal(env.LegacySystem.legacyWorld, null);
});

test('ironman hides the way back to setup; leaving ironman restores it', () => {
  const env = started({}, { ironman: true });
  assert.equal(env.document.getElementById('back-to-setup').style.display, 'none');
  startRun(env, makeConfig(), { ironman: false });
  assert.equal(env.document.getElementById('back-to-setup').style.display, '');
});
