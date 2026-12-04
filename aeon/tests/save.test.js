'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun, playTo, overlayOpen } = require('./helpers/env');

// A deterministic "player": picks by year/ordinal so two runs agree.
const chooser = (y, n, ord) => (y * 7 + ord * 3) % n;
// Dawdle 0–3 years under each open modal, like a human at 1× speed.
const think = (y) => y % 4;

function freshRun(config, options) {
  const env = loadAeon();
  startRun(env, config, options);
  return env;
}

// Copy persisted storage from one env to another (a "page reload").
function reload(from) {
  const env = loadAeon();
  for (const [k, v] of from.localStorage._map) env.localStorage.setItem(k, v);
  return env;
}

test('save → load reproduces the exact world and the same future', () => {
  const cfg = makeConfig({ world: { maxYear: 1000, seed: 777 } });
  const a = freshRun(cfg);
  playTo(a, 760, chooser, think);          // past the Convergence announcement
  assert.ok(a.SaveSystem.decisions.length > 0, 'some decisions were recorded');
  assert.ok(!overlayOpen(a));
  const saved = a.SaveSystem.save('1');
  assert.equal(saved.ok, true, saved.error);
  const yearAtSave = a.Game.year;
  const digestAtSave = a.SaveSystem.digest();

  playTo(a, yearAtSave + 60, chooser, think);
  const futureDigest = a.SaveSystem.digest();
  const futureYear = a.Game.year;

  const b = reload(a);
  assert.equal(b.SaveSystem.hasSaves(), true);
  const r = b.SaveSystem.load('1');
  assert.equal(r.ok, true, r.error);
  b.flushRaf(1);
  assert.equal(b.Game.year, yearAtSave);
  assert.equal(b.SaveSystem.digest(), digestAtSave, 'replay matches the saved world');
  assert.ok(!b.toasts.some(t => t.includes('plays differently')), 'no drift warning');
  assert.equal(b.Game.speed, 0, 'loads paused');

  playTo(b, futureYear, chooser, think);
  assert.equal(b.Game.year, futureYear);
  assert.equal(b.SaveSystem.digest(), futureDigest, 'the loaded run diverges from nothing');
});

test('3-player runs save and load too', () => {
  const cfg = makeConfig({ players: 3, world: { maxYear: 500, seed: 31337 } });
  const a = freshRun(cfg);
  playTo(a, 300, chooser, think);
  assert.equal(a.SaveSystem.save('2').ok, true);
  const d = a.SaveSystem.digest(), y = a.Game.year;
  const b = reload(a);
  assert.equal(b.SaveSystem.load('2').ok, true);
  b.flushRaf(1);
  assert.equal(b.Game.civs.length, 3);
  assert.equal(b.Game.year, y);
  assert.equal(b.SaveSystem.digest(), d);
});

test('a run with crises and convergence off round-trips (no decisions)', () => {
  const a = freshRun(makeConfig({ world: { maxYear: 500 } }), { crisisEnabled: false, convergenceEnabled: false });
  playTo(a, 250, chooser);
  assert.equal(a.SaveSystem.decisions.length, 0);
  assert.equal(a.SaveSystem.save('3').ok, true);
  const d = a.SaveSystem.digest();
  const b = reload(a);
  assert.equal(b.SaveSystem.load('3').ok, true);
  b.flushRaf(1);
  assert.equal(b.SaveSystem.digest(), d);
  assert.equal(b.gameConfig.crisisEnabled, false, 'option flags travel with the save');
});

test('decisions are autosaved and the autosave loads', () => {
  const a = freshRun(makeConfig({ world: { seed: 99 } }));
  playTo(a, 400, chooser, think);
  const list = a.SaveSystem.list();
  const auto = list.find(e => e.slot === 'auto');
  assert.ok(auto.save, 'autosave exists after decisions');
  const b = reload(a);
  assert.equal(b.SaveSystem.load('auto').ok, true);
  b.flushRaf(1);
  assert.equal(b.Game.year, auto.save.year);
});

test('saving is refused while a decision is open, outside a run, and in ironman', () => {
  const env = loadAeon();
  assert.equal(env.SaveSystem.save('1').ok, false, 'no run yet');
  startRun(env, makeConfig({ world: { seed: 5 } }));
  // run until a modal opens
  let guard = 0;
  while (!overlayOpen(env) && guard++ < 2000) { env.Game.speed = 100; env.simStep(1000); }
  assert.ok(overlayOpen(env), 'a crisis eventually opens');
  const r = env.SaveSystem.save('1');
  assert.equal(r.ok, false);
  assert.match(r.error, /decision/i);

  const iron = loadAeon();
  startRun(iron, makeConfig(), { ironman: true });
  iron.Game.year = 50;
  assert.equal(iron.SaveSystem.save('1').ok, false, 'no manual slot in ironman');
  assert.equal(iron.SaveSystem.save('auto').ok, true, 'autosave still allowed');
});

test('ironman autosave is consumed when loaded', () => {
  const a = freshRun(makeConfig({ world: { seed: 12 } }), { ironman: true });
  playTo(a, 300, chooser, think);
  assert.ok(a.SaveSystem.list().find(e => e.slot === 'auto').save);
  const b = reload(a);
  assert.equal(b.SaveSystem.load('auto').ok, true);
  assert.equal(b.SaveSystem.list().find(e => e.slot === 'auto').save, null);
  assert.equal(b.gameConfig.ironman, true);
});

test('corrupt or foreign saves are rejected, not loaded', () => {
  const env = loadAeon();
  const good = (() => {
    const a = freshRun(makeConfig());
    playTo(a, 200, chooser);
    return JSON.parse(JSON.stringify(a.SaveSystem.save('1').save));
  })();
  const cases = {
    'wrong version': Object.assign({}, good, { v: 99 }),
    'no config': Object.assign({}, good, { config: null }),
    'year past the end': Object.assign({}, good, { year: 5000 }),
    'unknown race': Object.assign({}, good, { config: Object.assign({}, good.config, { A: Object.assign({}, good.config.A, { race: 'nope' }) }) }),
    'bad decision log': Object.assign({}, good, { decisions: [{ y: 9999, k: 'c', i: 0 }] }),
    'not an object': 'garbage',
  };
  for (const [name, save] of Object.entries(cases)) {
    assert.notEqual(env.SaveSystem.validate(save), null, name);
  }
  assert.equal(env.SaveSystem.validate(good), null);

  env.localStorage.setItem('aeon_saves', '{not json');
  assert.equal(env.SaveSystem.hasSaves(), false);
  assert.equal(env.SaveSystem.load('1').ok, false);
});

test('a save from different balance loads with a drift warning instead of failing', () => {
  const a = freshRun(makeConfig({ world: { seed: 8 } }));
  playTo(a, 300, chooser, think);
  assert.equal(a.SaveSystem.save('1').ok, true);
  const b = reload(a);
  const all = JSON.parse(b.localStorage.getItem('aeon_saves'));
  all['1'].digest = 'deadbeef';          // as if the sim were rebalanced since
  b.localStorage.setItem('aeon_saves', JSON.stringify(all));
  assert.equal(b.SaveSystem.load('1').ok, true);
  b.flushRaf(1);
  assert.ok(b.toasts.some(t => t.includes('plays differently')));
  assert.equal(b.Game.year, all['1'].year);
});

test('slots can be deleted and unknown slots are refused', () => {
  const a = freshRun(makeConfig());
  playTo(a, 100, chooser);
  assert.equal(a.SaveSystem.save('9').ok, false);
  assert.equal(a.SaveSystem.save('1').ok, true);
  a.SaveSystem.remove('1');
  assert.equal(a.SaveSystem.list().find(e => e.slot === '1').save, null);
});

test('legacy chronicles at run start are what a loaded run replays against', () => {
  const chron = [{ date: 'x', seed: 1, years: 1000, playerSide: 'A', playerName: 'Old', race: 'humans', raceName: 'Humans',
                   focus: 'Science', outcome: 'victory', mercy: 'merciful', ironman: false, keyChoices: [],
                   rivals: [{ name: 'Beta', race: 'orcs', fate: 'defeated' }], convergence: [], epitaph: 'e' }];
  const a = loadAeon();
  a.localStorage.setItem('aeon_chronicles', JSON.stringify(chron));
  startRun(a, makeConfig({ world: { seed: 21 } }));
  playTo(a, 300, chooser, think);
  assert.equal(a.SaveSystem.save('1').ok, true);
  const d = a.SaveSystem.digest();
  const b = reload(a);
  // History changes between saving and loading (another run finished).
  b.localStorage.setItem('aeon_chronicles', '[]');
  assert.equal(b.SaveSystem.load('1').ok, true);
  b.flushRaf(1);
  assert.equal(b.SaveSystem.digest(), d);
  assert.equal(b.LegacySystem.getChronicles().length, 0, 'real history restored after the load');
});
