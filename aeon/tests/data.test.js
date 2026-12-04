'use strict';
// Structural integrity of the game data. These catch typos and dangling
// references when balance data is edited — they never assert a number's value.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon } = require('./helpers/env');

const env = loadAeon();
const { RACES, FOCUSES, GOVERNMENTS, WEAPONS, BIOMES, TECH_AGES, EVENTS, CRISIS_EVENTS, DOCTRINES } = env;

test('every catalogue is non-empty and every entry is named', () => {
  for (const [label, cat] of Object.entries({ RACES, FOCUSES, GOVERNMENTS, WEAPONS, BIOMES, EVENTS })) {
    assert.ok(Object.keys(cat).length > 0, label);
    for (const [k, v] of Object.entries(cat)) assert.ok(typeof v.name === 'string' && v.name.length, `${label}.${k} has a name`);
  }
});

test('requirement lists only reference things that exist', () => {
  for (const [k, f] of Object.entries(FOCUSES)) {
    for (const r of f.requires || []) assert.ok(RACES[r], `focus ${k} requires unknown race ${r}`);
  }
  for (const [k, g] of Object.entries(GOVERNMENTS)) {
    for (const r of (g.requires && g.requires.race) || []) assert.ok(RACES[r], `government ${k} requires unknown race ${r}`);
  }
  for (const [k, w] of Object.entries(WEAPONS)) {
    const req = w.requires || {};
    for (const r of req.race || []) assert.ok(RACES[r], `weapon ${k} requires unknown race ${r}`);
    for (const f of req.focus || []) assert.ok(FOCUSES[f], `weapon ${k} requires unknown focus ${f}`);
    for (const f of req.focusOr || []) assert.ok(FOCUSES[f], `weapon ${k} requires unknown focus ${f}`);
  }
});

test('tech ages ascend and weapons unlock at a real age', () => {
  assert.ok(TECH_AGES.length >= 2);
  for (let i = 1; i < TECH_AGES.length; i++) {
    assert.ok(TECH_AGES[i].knowledgeRequired > TECH_AGES[i - 1].knowledgeRequired, `age ${i} needs more knowledge than ${i - 1}`);
  }
  for (const [k, w] of Object.entries(WEAPONS)) {
    if (w.unlockAge !== undefined) {
      assert.ok(Number.isInteger(w.unlockAge) && w.unlockAge >= 0 && w.unlockAge < TECH_AGES.length, `weapon ${k} unlockAge`);
    }
  }
});

test('every race has at least one fully valid build', () => {
  // Uses the game's own validateConfig so the rules can't drift from the test.
  const keys = (o) => Object.keys(o);
  for (const race of keys(RACES)) {
    let found = false;
    outer: for (const focus of keys(FOCUSES)) for (const government of keys(GOVERNMENTS)) for (const weapon of keys(WEAPONS)) {
      env.ctx.__alerts.length = 0;
      if (env.validateConfig({ race, focus, government, weapon, biome: keys(BIOMES)[0] })) { found = true; break outer; }
    }
    assert.ok(found, `race ${race} has no valid build`);
  }
});

test('random events are well-formed', () => {
  for (const [k, e] of Object.entries(EVENTS)) {
    assert.ok(e.effect && typeof e.effect === 'object', `${k} effect`);
    assert.ok(e.weight > 0, `${k} weight`);
    assert.ok(typeof e.tag === 'string', `${k} tag`);
  }
});

// ── Crisis library ──────────────────────────────────────────
const EFFECT_KEYS = new Set(['population', 'resources', 'military', 'knowledge', 'loyalty', 'relationship', 'flag', 'morale', 'stability']);

test('crisis events: unique ids, valid windows, 2+ labelled choices', () => {
  const ids = new Set();
  for (const ev of CRISIS_EVENTS) {
    assert.ok(!ids.has(ev.id), `duplicate id ${ev.id}`);
    ids.add(ev.id);
    assert.ok(ev.title && ev.flavor, `${ev.id} has text`);
    assert.ok(ev.minYear <= ev.maxYear, `${ev.id} window`);
    assert.ok(ev.choices.length >= 2, `${ev.id} choices`);
    for (const c of ev.choices) {
      assert.ok(c.label && c.hint, `${ev.id} choice text`);
      for (const k of Object.keys(c.effect || {})) assert.ok(EFFECT_KEYS.has(k), `${ev.id} unknown effect key ${k}`);
      const rel = c.effect && c.effect.relationship;
      if (rel && typeof rel === 'object') for (const s of Object.keys(rel)) assert.ok(['A', 'B', 'C'].includes(s), `${ev.id} relationship side`);
    }
  }
});

test('crisis chains: every follow-up is armed by some choice flag', () => {
  const flags = new Set();
  for (const ev of CRISIS_EVENTS) for (const c of ev.choices) if (c.effect && c.effect.flag) flags.add(c.effect.flag);
  const alias = env.CrisisSystem._chainAlias || {};
  const chained = CRISIS_EVENTS.filter(e => e.triggeredBy);
  assert.ok(chained.length >= 1, 'at least one chain exists');
  for (const ev of chained) {
    const armers = [ev.triggeredBy].concat(alias[ev.id] || []);
    assert.ok(armers.some(f => flags.has(f)), `${ev.id} can never be armed (flag ${ev.triggeredBy})`);
  }
});

test('AI doctrines are complete', () => {
  assert.ok(Object.keys(DOCTRINES).length >= 2);
  for (const [k, d] of Object.entries(DOCTRINES)) {
    assert.ok(d.name && d.desc, k);
    assert.ok(d.aggression >= 0 && d.aggression <= 1, `${k} aggression`);
    assert.ok(d.battle.atk > 0 && d.battle.def > 0, `${k} battle mods`);
    assert.ok(d.honors >= 0 && d.honors <= 1, `${k} honors`);
  }
  assert.ok(DOCTRINES[env.gameConfig.antagonistDoctrine], 'default antagonist doctrine exists');
});
