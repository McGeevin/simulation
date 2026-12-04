'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, SIDE_DEFAULTS } = require('./helpers/env');

const env = loadAeon({ files: require('./helpers/env').CORE });
const { RNG, RACES, FOCUSES, GOVERNMENTS, BIOMES, TECH_AGES, generateMap, createCiv, tickYear } = env;

const WORLD = { disasterChance: 0.015, startingTech: 'stone', interaction: 'contested', maxYear: 1000, players: 2 };

function simulate(a, b, years, seed) {
  const rng = new RNG(seed);
  const map = generateMap(60, 40, a.biome, b.biome, rng);
  const civA = createCiv(a, 'A', WORLD, rng);
  const civB = createCiv(b, 'B', WORLD, rng);
  let events = 0;
  const log = () => { events++; };
  for (let y = 1; y <= years; y++) {
    tickYear(civA, y, WORLD, map, [civB], log);
    tickYear(civB, y, WORLD, map, [civA], log);
  }
  return { civA, civB, map, events };
}

const snapshot = (c) => JSON.stringify([c.population, c.army, c.knowledge, c.gold, c.techAge, c.territory, c.morale, c.stability]);

function assertHealthy(civ, label) {
  for (const k of ['population', 'army', 'food', 'metal', 'wood', 'gold', 'knowledge', 'faith', 'magic', 'morale', 'stability', 'territory']) {
    assert.ok(Number.isFinite(civ[k]), `${label}: ${k} is finite (${civ[k]})`);
  }
  assert.ok(civ.population >= 0 && civ.army >= 0 && civ.territory >= 0, `${label}: non-negative`);
  assert.ok(Number.isInteger(civ.techAge) && civ.techAge >= 0 && civ.techAge < TECH_AGES.length, `${label}: tech age in range`);
}

test('RNG is deterministic per seed and stays in [0,1)', () => {
  const a = new RNG(5), b = new RNG(5), c = new RNG(6);
  const xs = [], ys = [], zs = [];
  for (let i = 0; i < 200; i++) { xs.push(a.next()); ys.push(b.next()); zs.push(c.next()); }
  assert.deepEqual(xs, ys);
  assert.notDeepEqual(xs, zs);
  assert.ok(xs.every(v => v >= 0 && v < 1));
  const r = new RNG(1);
  for (let i = 0; i < 200; i++) { const n = r.int(3, 7); assert.ok(n >= 3 && n <= 7); }
  assert.equal(new RNG(9).fork(1).seed, new RNG(9).fork(1).seed);
  assert.notEqual(new RNG(9).fork(1).seed, new RNG(9).fork(2).seed);
});

test('a run is a pure function of its seed', () => {
  const x = simulate(SIDE_DEFAULTS.A, SIDE_DEFAULTS.B, 400, 123);
  const y = simulate(SIDE_DEFAULTS.A, SIDE_DEFAULTS.B, 400, 123);
  const z = simulate(SIDE_DEFAULTS.A, SIDE_DEFAULTS.B, 400, 124);
  assert.equal(snapshot(x.civA), snapshot(y.civA));
  assert.equal(snapshot(x.civB), snapshot(y.civB));
  assert.notEqual(snapshot(x.civA) + snapshot(x.civB), snapshot(z.civA) + snapshot(z.civB));
});

test('civilizations actually develop over 1000 years', () => {
  const { civA, civB, events } = simulate(SIDE_DEFAULTS.A, SIDE_DEFAULTS.B, 1000, 42);
  for (const c of [civA, civB]) {
    assertHealthy(c, c.name);
    assert.ok(c.population > 50, 'grew past the starting population');
    assert.ok(c.techAge > 0, 'advanced beyond the Stone Age');
    assert.ok(c.territory > 1, 'expanded');
  }
  assert.ok(events > 0, 'events were logged');
});

test('every race stays numerically healthy', () => {
  for (const race of Object.keys(RACES)) {
    const { civA } = simulate(Object.assign({}, SIDE_DEFAULTS.A, { race }), SIDE_DEFAULTS.B, 300, 7);
    assertHealthy(civA, race);
  }
});

test('every focus, government and biome stays numerically healthy', () => {
  for (const focus of Object.keys(FOCUSES)) assertHealthy(simulate(Object.assign({}, SIDE_DEFAULTS.A, { focus }), SIDE_DEFAULTS.B, 250, 3).civA, focus);
  for (const government of Object.keys(GOVERNMENTS)) assertHealthy(simulate(Object.assign({}, SIDE_DEFAULTS.A, { government }), SIDE_DEFAULTS.B, 250, 3).civA, government);
  for (const biome of Object.keys(BIOMES)) assertHealthy(simulate(Object.assign({}, SIDE_DEFAULTS.A, { biome }), SIDE_DEFAULTS.B, 250, 3).civA, biome);
});

test('starting tech sets the opening age', () => {
  const rng = new RNG(1);
  const cfg = SIDE_DEFAULTS.A;
  const stone = createCiv(cfg, 'A', Object.assign({}, WORLD, { startingTech: 'stone' }), rng);
  const bronze = createCiv(cfg, 'A', Object.assign({}, WORLD, { startingTech: 'bronze' }), rng);
  const iron = createCiv(cfg, 'A', Object.assign({}, WORLD, { startingTech: 'iron' }), rng);
  assert.ok(stone.techAge < bronze.techAge && bronze.techAge < iron.techAge);
});

test('map generation: dimensions, capitals, determinism', () => {
  const rng = () => new RNG(77);
  const m1 = generateMap(60, 40, 'forest', 'mountain', rng());
  const m2 = generateMap(60, 40, 'forest', 'mountain', rng());
  assert.equal(m1.width, 60); assert.equal(m1.height, 40);
  assert.equal(m1.tiles.length, 40); assert.equal(m1.tiles[0].length, 60);
  for (const cap of [m1.capitalA, m1.capitalB]) {
    assert.ok(cap && cap.x >= 0 && cap.x < 60 && cap.y >= 0 && cap.y < 40);
  }
  assert.notDeepEqual({ x: m1.capitalA.x, y: m1.capitalA.y }, { x: m1.capitalB.x, y: m1.capitalB.y });
  assert.equal(m1.tiles[m1.capitalA.y][m1.capitalA.x].owner, 'A');
  assert.equal(JSON.stringify(m1.tiles), JSON.stringify(m2.tiles));
  assert.equal(m1.capitalC, null);

  const m3 = generateMap(90, 60, 'forest', 'mountain', rng(), 'desert');
  assert.ok(m3.capitalC && m3.tiles[m3.capitalC.y][m3.capitalC.x].owner === 'C', 'three-way map has a third capital');
});

test('three civilizations can run side by side', () => {
  const rng = new RNG(5);
  const map = generateMap(90, 60, 'forest', 'mountain', rng, 'desert');
  const world = Object.assign({}, WORLD, { players: 3 });
  const civs = ['A', 'B', 'C'].map(s => createCiv(SIDE_DEFAULTS[s], s, world, rng));
  for (let y = 1; y <= 300; y++) for (const c of civs) tickYear(c, y, world, map, civs.filter(o => o !== c), () => {});
  civs.forEach(c => assertHealthy(c, c.side));
});
