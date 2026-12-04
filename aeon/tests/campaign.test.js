'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAeon, makeConfig, startRun } = require('./helpers/env');

const env0 = loadAeon();
const { CAMPAIGN_ARC, CAMPAIGN_LADDERS, RACES, FOCUSES, GOVERNMENTS, WEAPONS, BIOMES, DOCTRINES } = env0;

test('the story arc has ten beats, each complete and with a real doctrine', () => {
  assert.equal(CAMPAIGN_ARC.length, 10);
  for (const [i, b] of CAMPAIGN_ARC.entries()) {
    for (const k of ['act', 'title', 'bio', 'taunt', 'defeat', 'victory']) assert.ok(b[k], `beat ${i + 1} has ${k}`);
    assert.ok(DOCTRINES[b.doctrine], `beat ${i + 1} doctrine ${b.doctrine} exists`);
  }
});

test('every horizon has a full ladder of valid, legal builds', () => {
  const horizons = Object.keys(CAMPAIGN_LADDERS);
  assert.ok(horizons.length >= 1);
  for (const h of horizons) {
    const ladder = CAMPAIGN_LADDERS[h];
    assert.equal(ladder.length, CAMPAIGN_ARC.length, `horizon ${h} has one rival per round`);
    for (const [i, e] of ladder.entries()) {
      const where = `horizon ${h} round ${i + 1}`;
      assert.ok(RACES[e.race] && FOCUSES[e.focus] && GOVERNMENTS[e.gov] && WEAPONS[e.weapon] && BIOMES[e.biome], `${where}: references exist`);
      env0.ctx.__alerts.length = 0;
      assert.ok(env0.validateConfig({ race: e.race, focus: e.focus, government: e.gov, weapon: e.weapon, biome: e.biome }),
        `${where}: build is legal (${env0.ctx.__alerts.join('; ')})`);
      assert.ok(e.power > 0, `${where}: has a power rating`);
    }
  }
});

test('ladder is ordered by difficulty (final rung is the strongest)', () => {
  for (const [h, ladder] of Object.entries(CAMPAIGN_LADDERS)) {
    const top = Math.max(...ladder.map(e => e.power));
    assert.equal(ladder[ladder.length - 1].power, top, `horizon ${h}`);
  }
});

function campaignEnv(round = 1) {
  const env = loadAeon();
  const horizon = Number(Object.keys(env.CAMPAIGN_LADDERS)[0]);
  env.CampaignSystem.state = {
    horizon, round, wins: round - 1, inProgress: true, playerPower: 1,
    player: { name: 'You', color: '#4a90e2', race: 'humans', focus: 'science', government: 'republic', weapon: 'gunpowder', biome: 'forest' },
  };
  return env;
}

test('winning a round climbs; losing leaves the rung unchanged', () => {
  for (const won of [true, false]) {
    const env = campaignEnv(3);
    env.gameConfig.mode = 'campaign';
    startRun(env, makeConfig({ world: { maxYear: 500 } }), { mode: 'campaign', crisisEnabled: false, convergenceEnabled: false });
    env.gameConfig.mode = 'campaign';
    const CS = env.CampaignSystem;
    assert.equal(CS.isActive(), true);
    const outcome = { winner: won ? env.Game.civA : env.Game.civB };
    CS.onRoundEnd(outcome);
    assert.deepEqual(JSON.parse(JSON.stringify(CS._pending)), { round: 3, won });
    CS._applyPending();
    assert.equal(CS.state.round, won ? 4 : 3);
    assert.equal(CS.state.wins, won ? 3 : 2);
    assert.equal(CS.state.inProgress, true);
  }
});

test('clearing the final round completes the campaign', () => {
  const env = campaignEnv(10);
  const CS = env.CampaignSystem;
  CS._pending = { round: 10, won: true };
  CS._applyPending();
  assert.equal(CS.state.inProgress, false);
});

test('campaign progress persists across a reload and can be cleared', () => {
  const env = campaignEnv(4);
  env.CampaignSystem.save();
  const b = loadAeon();
  for (const [k, v] of env.localStorage._map) b.localStorage.setItem(k, v);
  b.CampaignSystem.load();
  assert.equal(b.CampaignSystem.state.round, 4);
  assert.equal(b.CampaignSystem.inProgress(), true);
  b.CampaignSystem.clearProgress();
  assert.equal(b.CampaignSystem.state, null);
  assert.equal(b.localStorage.getItem('aeon_campaign'), null);
});

test('onRoundEnd ignores non-campaign runs', () => {
  const env = campaignEnv(1);
  env.gameConfig.mode = 'sandbox';
  env.CampaignSystem.onRoundEnd({ winner: {} });
  assert.equal(env.CampaignSystem._pending, null);
});

test('campaign power forecast is positive, deterministic and leaves the engine untouched', () => {
  const env = loadAeon();
  const cfg = { name: 'You', color: '#fff', race: 'humans', focus: 'science', government: 'republic', biome: 'forest' };
  const before = env.ctx.expandTerritory;
  const p1 = env.CampaignSystem.measurePower(cfg, 200);
  const p2 = env.CampaignSystem.measurePower(cfg, 200);
  assert.ok(p1 > 0);
  assert.equal(p1, p2);
  assert.equal(env.ctx.expandTerritory, before, 'real expandTerritory restored');
});

test('campaign rounds can be launched from a ladder build', () => {
  // Every rung must be launchable through the unchanged startSim path.
  const env = campaignEnv(1);
  const e = env.CampaignSystem.enemy(1);
  const cfg = makeConfig({ B: { race: e.race, focus: e.focus, government: e.gov, weapon: e.weapon, biome: e.biome }, world: { maxYear: env.CampaignSystem.state.horizon } });
  startRun(env, cfg, { mode: 'campaign', crisisEnabled: false, convergenceEnabled: false, antagonistDoctrine: env.CampaignSystem.beat(1).doctrine });
  assert.equal(env.Game.civB.race, e.race);
  assert.equal(env.Game._antagonistSide, 'B');
  assert.equal(env.Game.civB.doctrine, env.CampaignSystem.beat(1).doctrine);
});
