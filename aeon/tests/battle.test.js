'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, CORE, SIDE_DEFAULTS } = require('./helpers/env');

const env = loadAeon({ files: CORE });
const { RNG, generateMap, createCiv, tickYear, resolveBattle, resolveBattle3, computeBattlePower, battlePowerBreakdown } = env;

const WORLD = { disasterChance: 0.015, startingTech: 'stone', interaction: 'contested', maxYear: 600, players: 2 };

function matured(seed, players = 2, years = 500) {
  const rng = new RNG(seed);
  const map = generateMap(players === 3 ? 90 : 60, players === 3 ? 60 : 40, 'forest', 'mountain', rng, players === 3 ? 'desert' : undefined);
  const sides = ['A', 'B', 'C'].slice(0, players);
  const world = Object.assign({}, WORLD, { players });
  const civs = sides.map(s => createCiv(SIDE_DEFAULTS[s], s, world, rng));
  for (let y = 1; y <= years; y++) for (const c of civs) tickYear(c, y, world, map, civs.filter(o => o !== c), () => {});
  return { rng, civs, world };
}

test('two-way battle: coherent, explainable outcome', () => {
  const { rng, civs: [a, b], world } = matured(11);
  const o = resolveBattle(a, b, world, rng);
  assert.ok([a, b].includes(o.winner) && [a, b].includes(o.loser));
  assert.notEqual(o.winner, o.loser);
  assert.notEqual(o.invader, o.defender);
  assert.ok(o.winner === (o.invRoll > o.defRoll ? o.invader : o.defender), 'higher roll wins');
  assert.ok(o.ratio > 0 && o.ratio <= 1);
  assert.ok(o.winnerCasualtyPct > 0 && o.winnerCasualtyPct < 1);
  assert.ok(o.loserCasualtyPct > 0 && o.loserCasualtyPct <= 1);
  assert.ok(o.loserCasualtyPct > o.winnerCasualtyPct, 'the loser bleeds more');
  for (const bd of [o.invBreakdown, o.defBreakdown]) {
    assert.ok(Number.isFinite(bd.final) && bd.final >= 0);
    assert.ok(bd.factors && bd.factors.length > 0, 'breakdown itemises its factors');
  }
});

test('battle outcome is deterministic for equal inputs', () => {
  const x = matured(11), y = matured(11);
  const ox = resolveBattle(x.civs[0], x.civs[1], x.world, x.rng);
  const oy = resolveBattle(y.civs[0], y.civs[1], y.world, y.rng);
  assert.equal(ox.winner.side, oy.winner.side);
  assert.equal(ox.invPower, oy.invPower);
  assert.equal(ox.defRoll, oy.defRoll);
});

test('luck stays inside its documented band', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const { rng, civs: [a, b], world } = matured(seed, 2, 120);
    const o = resolveBattle(a, b, world, rng);
    for (const luck of [o.invLuck, o.defLuck]) assert.ok(luck >= 0.75 && luck <= 1.25);
  }
});

test('more soldiers never make a civ weaker', () => {
  const { civs: [a] } = matured(3, 2, 300);
  const before = computeBattlePower(a, false);
  const army = a.army;
  a.army = army * 2;
  const after = computeBattlePower(a, false);
  a.army = army;
  assert.ok(after >= before, `${after} >= ${before}`);
  assert.equal(computeBattlePower(a, true), Math.floor(battlePowerBreakdown(a, true).final));
});

test('three-way battle: ranked, consistent, every civ appears once', () => {
  const { rng, civs, world } = matured(21, 3, 400);
  const o = resolveBattle3(civs[0], civs[1], civs[2], world, rng);
  assert.equal(o.threeWay, true);
  assert.equal(o.entries.length, 3);
  assert.deepEqual(new Set(o.entries.map(e => e.civ.side)), new Set(['A', 'B', 'C']));
  for (let i = 1; i < 3; i++) assert.ok(o.entries[i - 1].roll >= o.entries[i].roll, 'sorted by roll');
  assert.equal(o.winner, o.entries[0].civ);
  assert.equal(o.runnerUp, o.entries[1].civ);
  assert.equal(o.third, o.entries[2].civ);
  o.entries.forEach((e, i) => assert.equal(e.rank, i));
  for (const e of o.entries) assert.ok(e.casualtyPct > 0 && e.casualtyPct <= 1);
  assert.ok(o.entries[2].casualtyPct >= o.entries[0].casualtyPct, 'last place loses more than first');
});
