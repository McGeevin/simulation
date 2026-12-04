'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun } = require('./helpers/env');

function started(over, options) {
  const env = loadAeon();
  startRun(env, makeConfig(over), options);
  return env;
}

test('every rival (and only rivals) gets a record', () => {
  const env = started({ players: 3 });
  const sides = Object.keys(env.Diplomacy.records).sort();
  assert.deepEqual(sides, ['B', 'C']);
  for (const r of Object.values(env.Diplomacy.records)) {
    assert.equal(r.alliance, null);
    assert.deepEqual(r.grievances.length + r.debts.length, 0);
    assert.ok(r.loyaltyMeter >= 0 && r.loyaltyMeter <= 100);
  }
});

test('score is clamped; big insults become grievances, big favours debts', () => {
  const D = started().Diplomacy;
  D.adjust('B', -5, 'a slight', 10);
  assert.equal(D.rec('B').grievances.length, 0, 'small offences leave no grievance');
  D.adjust('B', -25, 'an insult', 20);
  const g = D.rec('B').grievances[0];
  assert.ok(g && g.year === 20 && g.resolved === false && g.severity >= 1 && g.severity <= 3);
  D.adjust('B', 30, 'a gift', 30);
  assert.equal(D.rec('B').debts.length, 1);
  D.adjust('B', 1000, 'x', 40);
  assert.equal(D.rec('B').score, 100);
  D.adjust('B', -1000, 'x', 50);
  assert.equal(D.rec('B').score, -100);
  assert.doesNotThrow(() => D.adjust('Z', 5, 'nobody', 1), 'unknown side is ignored');
});

test('relationship specs: number → antagonist, object → named sides', () => {
  const env = started({ players: 3 });
  const D = env.Diplomacy;
  const antag = env.Game._antagonistSide;
  const before = D.rec(antag).score;
  D.applyCrisisRelationship(-10, { title: 'T' }, 100);
  assert.equal(D.rec(antag).score, before - 10);
  const b = D.rec('B').score, c = D.rec('C').score;
  D.applyCrisisRelationship({ B: 7, C: -7 }, { title: 'T' }, 100);
  assert.equal(D.rec('B').score, Math.max(-100, Math.min(100, b + 7)));
  assert.equal(D.rec('C').score, Math.max(-100, Math.min(100, c - 7)));
});

test('warm relations form a trade pact, then an alliance; allies/enemies are listed', () => {
  const D = started().Diplomacy;
  const r = D.rec('B');
  r.score = 20; D.tickYear(10);
  assert.ok(r.tradeDeal, 'trade pact at moderate warmth');
  assert.equal(r.alliance, null);
  r.score = 40; D.tickYear(20);
  assert.ok(r.alliance, 'alliance at high warmth');
  assert.ok(D.alliesOf().includes(r));
  r.score = -50; r.alliance = null;
  assert.ok(D.enemiesOf().includes(r));
  assert.ok(!D.alliesOf().includes(r));
});

test('simple depth tracks relations but never forms ties or injects crises', () => {
  const env = started({}, { diplomacyDepth: 'simple' });
  const D = env.Diplomacy, r = D.rec('B');
  r.score = 90;
  D.tickYear(10);
  assert.equal(r.alliance, null);
  assert.equal(r.tradeDeal, null);
  assert.equal(env.CrisisSystem.injected.length, 0);
});

test('an old unresolved grievance festers into a grudge-war crisis', () => {
  const env = started();
  const D = env.Diplomacy, r = D.rec('B');
  D.adjust('B', -30, 'the burning of a border town', 10);
  D.tickYear(50);
  assert.equal(env.CrisisSystem.injected.length, 0, 'too soon');
  D.tickYear(10 + 200);
  const inj = env.CrisisSystem.injected.find(i => i.event.id.startsWith('grudge_B'));
  assert.ok(inj, 'grudge war was injected');
  assert.equal(r.grudgeWarred, true);
  // …and settling it clears the grievance.
  const settle = inj.event.choices.findIndex(c => c.effect.flag === 'grudge_settled');
  env.CrisisSystem.firedEvents.add(inj.event.id);
  env.CrisisSystem.resolve(inj.event, settle, 215, false);
  assert.ok(r.grievances.every(g => g.resolved));
  assert.equal(r.grudgeWarred, false);
});

test('a collapsing alliance warns, then betrays', () => {
  const env = started();
  const D = env.Diplomacy, r = D.rec('B');
  r.alliance = { type: 'Mutual Defense', terms: 'aid in war', expiresYear: 0 };
  r.loyaltyMeter = 10;
  D.tickYear(100);
  assert.ok(env.CrisisSystem.injected.some(i => i.event.id.startsWith('betraywarn_B')));
  r.loyaltyMeter = 0;
  D.tickYear(200);
  assert.ok(env.CrisisSystem.injected.some(i => i.event.id.startsWith('betray_B')));
});

test('an expiring trade pact asks to be renegotiated; ending it clears the deal', () => {
  const env = started();
  const D = env.Diplomacy, r = D.rec('B');
  r.score = 20; D.tickYear(10);
  const expires = r.tradeDeal.expiresYear;
  assert.ok(expires > 10);
  D.tickYear(expires + 1);
  const inj = env.CrisisSystem.injected.find(i => i.event.id.startsWith('renego_B'));
  assert.ok(inj, 'renegotiation injected');
  const end = inj.event.choices.findIndex(c => c.effect.flag === 'deal_ended');
  env.CrisisSystem.firedEvents.add(inj.event.id);
  env.CrisisSystem.resolve(inj.event, end, expires + 1, false);
  assert.equal(r.tradeDeal, null);
});

test('diplomacy is inert in a multiplayer replay', () => {
  const env = loadAeon();
  startRun(env, makeConfig());
  env.MP.active = true;
  env.Diplomacy.rec('B').score = 90;
  env.Diplomacy.rec('B').grievances.push({ event: 'x', year: 0, severity: 3, resolved: false });
  env.Diplomacy.tickYear(500);
  assert.equal(env.CrisisSystem.injected.length, 0, 'no interactive crises when MP is active');
});
