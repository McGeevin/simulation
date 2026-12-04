'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun, overlayOpen, clickChoice } = require('./helpers/env');

function started(over = {}, options = {}) {
  const env = loadAeon();
  startRun(env, makeConfig(over), options);
  return env;
}

// ── applyCrisisEffect ───────────────────────────────────────
const civ = () => ({ population: 1000, army: 500, knowledge: 400, gold: 100, food: 100, metal: 100, wood: 100, wealth: 0, stability: 100, morale: 100 });

test('effects move stats in the direction they name', () => {
  const env = loadAeon({ files: require('./helpers/env').FULL });
  const { applyCrisisEffect } = env;
  const up = civ();
  applyCrisisEffect(up, { population: 0.1, military: 0.1, knowledge: 0.1, resources: 0.1 });
  assert.ok(up.population > 1000 && up.army > 500 && up.knowledge > 400 && up.gold > 100 && up.food > 100);
  const down = civ();
  applyCrisisEffect(down, { population: -0.1, military: -0.1, knowledge: -0.1, resources: -0.1 });
  assert.ok(down.population < 1000 && down.army < 500 && down.knowledge < 400 && down.gold < 100 && down.wood < 100);
  const loyal = civ();
  applyCrisisEffect(loyal, { loyalty: { civilian: -30, military: -30 } });
  assert.ok(loyal.stability < 100 && loyal.morale < 100);
});

test('effects clamp instead of breaking the civ', () => {
  const { applyCrisisEffect } = loadAeon();
  const c = civ();
  applyCrisisEffect(c, { population: -5, military: -5, knowledge: -5, resources: -5, loyalty: { civilian: -999, military: 999 } });
  assert.ok(c.population >= 10, 'population floor');
  assert.ok(c.army >= 0 && c.knowledge >= 0 && c.gold >= 0 && c.food >= 0);
  assert.ok(c.stability >= 0 && c.stability <= 200 && c.morale <= 200);
  assert.doesNotThrow(() => applyCrisisEffect(null, {}));
  assert.doesNotThrow(() => applyCrisisEffect(civ(), null));
  assert.doesNotThrow(() => applyCrisisEffect(civ(), {}));
});

// ── scheduling ──────────────────────────────────────────────
test('a crisis fires on the interval, pauses the sim, and a choice resumes it', () => {
  const env = started();
  const CS = env.CrisisSystem;
  assert.equal(CS.active, true);
  assert.equal(CS.checkYear(10), false, 'too early');
  // Walk forward until something fires.
  let year = 10, opened = false;
  while (year < 400 && !opened) opened = CS.checkYear(++year);
  assert.ok(opened, 'a crisis opened');
  assert.ok(overlayOpen(env));
  assert.equal(CS.checkYear(year + 1), false, 'no second crisis while one is open');
  const before = CS.crisisHistory.length;
  clickChoice(env, () => 0);
  assert.ok(!overlayOpen(env));
  assert.equal(CS.crisisHistory.length, before + 1);
  const last = CS.crisisHistory[CS.crisisHistory.length - 1];
  assert.equal(last.year, year);
  assert.ok(CS.firedEvents.has(last.eventId));
});

test('crises disabled → nothing ever fires', () => {
  const env = started({}, { crisisEnabled: false });
  assert.equal(env.CrisisSystem.active, false);
  for (let y = 1; y <= 1000; y++) assert.equal(env.CrisisSystem.checkYear(y), false);
  assert.equal(env.CrisisSystem.crisisHistory.length, 0);
});

test('with no player civ crises auto-resolve and the run is reproducible', () => {
  function history(seed) {
    const env = started({ world: { seed } }, { playerSide: 'A' });
    env.gameConfig.playerSide = 'none';      // spectator: no civ is "the player"
    env.CrisisSystem.init();
    for (let y = 1; y <= 1000; y++) assert.equal(env.CrisisSystem.checkYear(y), false, 'never opens a modal');
    return env.CrisisSystem.crisisHistory.map(h => [h.eventId, h.choiceIndex, h.year].join(':')).join('|');
  }
  const a = history(50), b = history(50), c = history(51);
  assert.ok(a.split('|').length > 3, 'several crises fired');
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('events fire at most once, only inside their (scaled) windows', () => {
  for (const maxYear of [500, 1000, 2000]) {
    const env = started({ world: { maxYear, seed: 8 } });
    env.gameConfig.playerSide = 'none';
    env.CrisisSystem.init();
    const scale = maxYear / 1000;
    for (let y = 1; y <= maxYear; y++) env.CrisisSystem.checkYear(y);
    const seen = new Set();
    for (const h of env.CrisisSystem.crisisHistory) {
      assert.ok(!seen.has(h.eventId), `${h.eventId} repeated`);
      seen.add(h.eventId);
      const ev = env.CRISIS_EVENTS.find(e => e.id === h.eventId);
      if (ev) {
        assert.ok(h.year >= ev.minYear * scale && h.year <= ev.maxYear * scale, `${h.eventId} Y${h.year} outside window @${maxYear}`);
      }
    }
  }
});

test('chain follow-ups arm only after their trigger flag is chosen', () => {
  const env = started();
  const CS = env.CrisisSystem;
  const chained = env.CRISIS_EVENTS.find(e => e.triggeredBy);
  assert.equal(CS.armed[chained.id], undefined);
  const trigger = env.CRISIS_EVENTS.find(e => e.choices.some(c => c.effect && c.effect.flag === chained.triggeredBy));
  assert.ok(trigger, 'a trigger event exists for the chain');
  const idx = trigger.choices.findIndex(c => c.effect && c.effect.flag === chained.triggeredBy);
  CS.firedEvents.add(trigger.id);
  CS.resolve(trigger, idx, 300, false);
  assert.ok(CS.armed[chained.id] >= 300 + 100 * env.aeonYearScale() - 1, 'armed 100+ years later');
  assert.equal(CS.crisisHistory[CS.crisisHistory.length - 1].flag, chained.triggeredBy);
});

test('resolving a choice applies it to the player, not the rivals', () => {
  const env = started();
  const player = env.aeonPlayerCiv();
  const rival = env.aeonRivals()[0];
  const ev = { id: 'test_ev', title: 'T', flavor: '', choices: [{ label: 'x', hint: '', effect: { population: 0.5 } }] };
  const p0 = player.population, r0 = rival.population;
  env.CrisisSystem.resolve(ev, 0, 100, false);
  assert.ok(player.population > p0);
  assert.equal(rival.population, r0);
});

test('relationship effects reach Diplomacy', () => {
  const env = started();
  const side = env.Game._antagonistSide;
  const before = env.Diplomacy.rec(side).score;
  const ev = { id: 'rel_ev', title: 'T', flavor: '', choices: [{ label: 'x', hint: '', effect: { relationship: -14 } }] };
  env.CrisisSystem.resolve(ev, 0, 100, false);
  assert.equal(env.Diplomacy.rec(side).score, before - 14);
});

test('injected crises are deduplicated and ignored when crises are off', () => {
  const env = started();
  const ev = { id: 'inj_1', title: 'I', flavor: '', choices: [{ label: 'a', hint: '', effect: {} }, { label: 'b', hint: '', effect: {} }] };
  env.CrisisSystem.inject(ev, 0);
  env.CrisisSystem.inject(ev, 0);
  assert.equal(env.CrisisSystem.injected.filter(i => i.event.id === 'inj_1').length, 1);

  const off = started({}, { crisisEnabled: false });
  off.CrisisSystem.inject(ev, 0);
  assert.equal(off.CrisisSystem.injected.length, 0);
});

test('challenge-link (multiplayer) runs never open decision modals', () => {
  const env = loadAeon();
  env.MP.active = true;
  startRun(env, makeConfig(), {});
  env.MP.active = true;                 // startRun clears it; re-assert for init
  env.CrisisSystem.init();
  assert.equal(env.CrisisSystem.active, false);
});
