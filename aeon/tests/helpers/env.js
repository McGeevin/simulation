// ============================================================
// Test harness: loads AEON's real browser scripts into a Node `vm` context
// with a tiny stub DOM, so the actual game code (sim, crisis, convergence,
// diplomacy, campaign, save/load…) can be driven headlessly.
//
// Nothing here knows about balance numbers. Tests built on it should assert
// invariants (determinism, bounds, round-trips, structure) rather than
// specific outcomes.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS_DIR = path.join(__dirname, '..', '..', 'js');

// Same order as index.html (rendering + audio + Babylon are not loaded).
const CORE = ['data.js', 'rng.js', 'map.js', 'sim.js', 'battle.js'];
const FULL = CORE.concat([
  'ui.js', 'main.js',
  'gameConfig.js', 'crisisEventLibrary.js', 'crisisEvents.js', 'aiDoctrines.js',
  'diplomacyMemory.js', 'convergenceSystem.js', 'legacySystem.js',
  'campaignLibrary.js', 'campaignSystem.js', 'saveSystem.js',
]);

// ── stub DOM ────────────────────────────────────────────────
function makeDom() {
  const byId = new Map();
  const bySel = new Map();

  function makeEl(id) {
    const el = {
      id: id || '', children: [], style: {}, dataset: {}, value: '', textContent: '',
      _html: '', _listeners: {}, _classes: new Set(), disabled: false, parentNode: null,
      classList: {
        add: (...c) => c.forEach(x => el._classes.add(x)),
        remove: (...c) => c.forEach(x => el._classes.delete(x)),
        contains: (c) => el._classes.has(c),
        toggle: (c, on) => { const want = on === undefined ? !el._classes.has(c) : !!on; want ? el._classes.add(c) : el._classes.delete(c); return want; },
      },
      addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
      removeEventListener() {},
      appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
      insertBefore(c) { c.parentNode = el; el.children.unshift(c); return c; },
      removeChild(c) { el.children = el.children.filter(x => x !== c); return c; },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
      querySelector(sel) { return sel.startsWith('#') ? getById(sel.slice(1)) : getBySel(sel); },
      querySelectorAll() { return []; },
      closest() { return null; },
      setAttribute() {}, getAttribute() { return null; },
      getContext() { return new Proxy({}, { get: () => () => ({}) }); },
      getBoundingClientRect() { return { width: 800, height: 600, left: 0, top: 0 }; },
      focus() {}, blur() {},
      get firstChild() { return el.children[0] || null; },
      get lastChild() { return el.children[el.children.length - 1] || null; },
      get innerHTML() { return el._html; },
      set innerHTML(v) { el._html = String(v); el.children = []; },
      // Test helper: fire a registered listener (e.g. a modal choice button).
      click() { (el._listeners.click || []).forEach(f => f({ target: el, stopPropagation() {}, preventDefault() {} })); },
    };
    return el;
  }
  function getById(id) { if (!byId.has(id)) byId.set(id, makeEl(id)); return byId.get(id); }
  function getBySel(sel) { if (!bySel.has(sel)) bySel.set(sel, makeEl()); return bySel.get(sel); }

  const doc = {
    body: makeEl('body'),
    head: makeEl('head'),
    documentElement: makeEl('html'),
    getElementById: getById,
    querySelector: getBySel,
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    addEventListener() {},
    removeEventListener() {},
  };
  return doc;
}

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
    _map: m,
  };
}

// Stand-ins for the renderers that main.js constructs when a run starts.
const STUBS = `
class Renderer { constructor(c, map) { this.map = map; } resize() {} render() {} dispose() {} }
class TimelineRenderer { constructor(c, maxYear) { this.events = []; } addEvent(y, tag, side) { this.events.push([y, tag, side]); } render() {} resize() {} }
`;

// The globals tests want to poke at, bridged out of the context's lexical scope.
const BRIDGE = [
  'Game', 'gameConfig', 'RNG', 'RACES', 'FOCUSES', 'GOVERNMENTS', 'WEAPONS', 'BIOMES', 'TECH_AGES', 'EVENTS',
  'MAP_SIZES', 'generateMap', 'createCiv', 'tickYear', 'tickAll', 'resolveBattle', 'resolveBattle3',
  'computeBattlePower', 'battlePowerBreakdown', 'startSim', 'simStep', 'aeonYearHook', 'aeonInitRun',
  'aeonPlayerCiv', 'aeonRivals', 'aeonYearScale', 'MP', 'readConfig', 'validateConfig', 'weaponUnlockMet', 'weaponPowerFactor',
  'CrisisSystem', 'CRISIS_EVENTS', 'applyCrisisEffect', 'Diplomacy', 'ConvergenceSystem',
  'AiDoctrines', 'DOCTRINES', 'LegacySystem', 'CampaignSystem', 'CAMPAIGN_ARC', 'CAMPAIGN_LADDERS',
  'SaveSystem',
];

function loadAeon(opts = {}) {
  const files = opts.files || FULL;
  const document = makeDom();
  const localStorage = makeStorage();
  const toasts = [];
  const rafQueue = [];
  const sandbox = {
    document, localStorage, console: opts.console || { log() {}, warn() {}, error() {}, info() {} },
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    cancelAnimationFrame() {},
    performance: { now: () => 0 },
    navigator: { userAgent: 'node-test', maxTouchPoints: 0 },
    history: { replaceState() {} },
    location: { href: 'http://localhost/', search: '', hash: '' },
    alert(msg) { sandbox.__alerts.push(String(msg)); },
    __alerts: [],
    setTimeout, clearTimeout, setInterval, clearInterval,
    Math, Date, JSON,
  };
  sandbox.window = sandbox;
  sandbox.isSecureContext = false;
  vm.createContext(sandbox);

  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(JS_DIR, f), 'utf8'), sandbox, { filename: f });
  }
  vm.runInContext(STUBS, sandbox);

  // Capture toasts (SaveSystem reports drift through them).
  vm.runInContext(`showToast = function (msg) { __toasts.push(String(msg)); };`, Object.assign(sandbox, { __toasts: toasts }));

  const names = BRIDGE.map(n => `${JSON.stringify(n)}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(',\n');
  const api = vm.runInContext(`({ ${names} })`, sandbox);

  api.ctx = sandbox;
  api.document = document;
  api.localStorage = localStorage;
  api.toasts = toasts;
  api.eval = (code) => vm.runInContext(code, sandbox);
  // Run the first queued animation-frame callback(s) — i.e. the part of
  // startSim() that builds the renderer and finishes a pending load.
  api.flushRaf = (n = 1) => { for (let i = 0; i < n && rafQueue.length; i++) rafQueue.shift()(0); };
  return api;
}

// ── helpers for building runs ────────────────────────────────
const SIDE_DEFAULTS = {
  A: { name: 'Alpha', color: '#4a90e2', race: 'humans', focus: 'science',  government: 'republic', weapon: 'gunpowder', biome: 'forest' },
  B: { name: 'Beta',  color: '#e74c3c', race: 'orcs',   focus: 'military', government: 'tribal',   weapon: 'siege',     biome: 'mountain' },
  C: { name: 'Gamma', color: '#2ecc71', race: 'elves',  focus: 'naturalism', government: 'monarchy', weapon: 'chariots', biome: 'plains' },
};

function makeConfig(over = {}) {
  const players = over.players || 2;
  const cfg = {
    A: Object.assign({}, SIDE_DEFAULTS.A, over.A),
    B: Object.assign({}, SIDE_DEFAULTS.B, over.B),
    world: Object.assign({
      players, mapSize: 'small', disasters: 'normal', disasterChance: 0.015,
      startingTech: 'stone', interaction: 'contested', maxYear: 1000, seed: 4242,
    }, over.world),
  };
  if (players === 3) cfg.C = Object.assign({}, SIDE_DEFAULTS.C, over.C);
  return cfg;
}

// Start a run the way the Start button does, and let the first frame build the
// renderer. `options` are gameConfig overrides (crisisEnabled, ironman…).
function startRun(env, config, options = {}) {
  env.MP.active = false;
  Object.assign(env.gameConfig, { mode: 'sandbox', ironman: false, crisisEnabled: true, crisisInterval: 50,
    convergenceEnabled: true, diplomacyDepth: 'full', antagonistDoctrine: 'expansionist', playerSide: 'A' }, options);
  env.startSim(config);
  env.flushRaf(1);
  return env.Game;
}

function overlayOpen(env) {
  return env.document.getElementById('crisis-overlay').classList.contains('show');
}

// Click choice `idx` (modulo the count) on whichever modal is currently open.
function clickChoice(env, pick) {
  const buttons = env.document.getElementById('crisis-choices').children;
  const idx = pick(buttons.length);
  buttons[idx].click();
  return idx;
}

// Play the live game loop to (at least) `target`, answering every decision with
// `chooser(year, nChoices, ordinal)` after letting `think(year)` years elapse
// underneath the open modal — exactly like a human dawdling at 1× speed.
function playTo(env, target, chooser, think = () => 0) {
  const G = env.Game;
  let ordinal = 0, guard = 0;
  while ((G.year < target || overlayOpen(env)) && guard++ < 100000) {
    if (overlayOpen(env)) {
      const t = think(G.year);
      if (t > 0) env.simStep(t * 1000);       // years pass at the throttled speed
      if (!overlayOpen(env)) continue;
      const y = G.year;
      clickChoice(env, (n) => chooser(y, n, ordinal++));
      continue;
    }
    if (G.year >= target) break;
    G.speed = 100; G.running = true;
    env.simStep(1000);
  }
  return ordinal;
}

module.exports = { loadAeon, makeConfig, startRun, playTo, overlayOpen, clickChoice, SIDE_DEFAULTS, CORE, FULL };
