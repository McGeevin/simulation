// ============================================================
// AEON :: SAVE / LOAD
// A run is fully determined by (config + seed + the player's decisions), so a
// save is tiny: the setup config, the run's option flags, the current year and
// an ordered log of every crisis / convergence choice made so far (with the year
// each was made). Loading rebuilds the run from the seed and fast-forwards it
// to the saved year, feeding the recorded choices back in at the same years.
//
// Slots live in localStorage under `aeon_saves`: an autosave (written after
// every decision) plus three manual slots. Ironman keeps only the autosave and
// consumes it on load, so a loss can't be undone by reloading.
//
// A checksum of the world (civ stats + both RNG states) is stored with each
// save. If a later build changes the balance numbers, the replay drifts and the
// checksum no longer matches — the load still works but warns that the world
// differs from when it was saved.
//
// This module never edits the other feature modules' source: it wraps their
// choice entry points at load time, and every hook is skipped if a module is
// absent.
// ============================================================

const SaveSystem = {
  VERSION: 1,
  KEY: 'aeon_saves',
  AUTO: 'auto',
  MANUAL_SLOTS: ['1', '2', '3'],

  decisions: [],          // [{ y: year, k: 'c'|'v', i: choiceIndex }] for the current run
  replaying: false,       // true while fast-forwarding a loaded save
  _pending: null,         // replay only: the decision awaiting a recorded choice
  _runChronicles: '[]',   // raw chronicles at run start (Legacy input to the run)
  _origGetChronicles: null,
  _installed: false,
  _dialog: null,

  // ── per-run lifecycle ───────────────────────────────────────
  beginRun() {
    this._restoreChronicles();
    const load = (typeof Game !== 'undefined') ? Game._pendingLoad : null;
    if (load) {
      this.decisions = load.decisions.map(d => ({ y: d.y, k: d.k, i: d.i }));
      this._runChronicles = load.chronicles || '[]';
      // Legacy reads past chronicles when a run starts; feed it the ones this
      // run originally started with (restored in finishLoad).
      if (typeof LegacySystem !== 'undefined' && LegacySystem.getChronicles) {
        let parsed = [];
        try { parsed = JSON.parse(this._runChronicles); } catch (_) {}
        this._origGetChronicles = LegacySystem.getChronicles;
        LegacySystem.getChronicles = function () { return Array.isArray(parsed) ? parsed : []; };
      }
    } else {
      this.decisions = [];
      this._runChronicles = this._rawChronicles();
    }
    this._pending = null;
  },

  _restoreChronicles() {
    if (this._origGetChronicles && typeof LegacySystem !== 'undefined') {
      LegacySystem.getChronicles = this._origGetChronicles;
    }
    this._origGetChronicles = null;
  },

  _rawChronicles() {
    try { return localStorage.getItem('aeon_chronicles') || '[]'; } catch (_) { return '[]'; }
  },

  // ── decision recording (wraps the existing choice entry points) ──
  install() {
    if (this._installed) return;
    this._installed = true;
    const self = this;

    if (typeof CrisisSystem !== 'undefined') {
      const open = CrisisSystem._openModal;
      const choose = CrisisSystem._choose;
      if (typeof open === 'function') {
        CrisisSystem._openModal = function (ev, year) {
          if (self.replaying) return self._replayOpenCrisis(this, ev, year);
          return open.call(this, ev, year);
        };
      }
      if (typeof choose === 'function') {
        CrisisSystem._choose = function (idx) {
          const live = !self.replaying && !!this._pending && self._isSimPhase();
          if (live) self._record('c', idx);
          const r = choose.call(this, idx);
          if (live) self.autosave();
          return r;
        };
      }
    }

    if (typeof ConvergenceSystem !== 'undefined' && typeof ConvergenceSystem._modal === 'function') {
      const modal = ConvergenceSystem._modal;
      ConvergenceSystem._modal = function (opts, onChoose) {
        if (self.replaying) return self._replayOpenModal(this, opts, onChoose);
        const wrapped = (idx, choice) => {
          // Final-battle phases (Game.phase === 'battle') are never saved.
          const live = self._isSimPhase();
          if (live) self._record('v', idx);
          const r = onChoose ? onChoose(idx, choice) : undefined;
          if (live) self.autosave();
          return r;
        };
        return modal.call(this, opts, wrapped);
      };
    }
  },

  _isSimPhase() { return typeof Game !== 'undefined' && Game.phase === 'sim'; },

  _record(kind, idx) {
    this.decisions.push({ y: Game.year, k: kind, i: idx | 0 });
  },

  // ── replay-mode stand-ins for the modals ────────────────────
  _showOverlay(on) {
    let el = null;
    if (typeof CrisisSystem !== 'undefined' && CrisisSystem._ensureModal) el = CrisisSystem._ensureModal();
    if (!el && typeof document !== 'undefined') el = document.getElementById('crisis-overlay');
    if (el && el.classList) el.classList[on ? 'add' : 'remove']('show');
  },

  _replayOpenCrisis(sys, ev, year) {
    sys._modalOpen = true;
    sys._pending = { event: ev, year };
    this._showOverlay(true);       // the year hook treats a shown overlay as "decision open"
    this._pending = { apply: (i) => sys._choose(Math.max(0, Math.min(ev.choices.length - 1, i))) };
  },

  _replayOpenModal(sys, opts, onChoose) {
    sys._modalOpen = true;
    this._showOverlay(true);
    this._pending = {
      apply: (i) => {
        sys._modalOpen = false;
        this._showOverlay(false);
        const choice = opts.choices[i] || opts.choices[0];
        if (onChoose) onChoose(opts.choices[i] ? i : 0, choice);
      },
    };
  },

  // ── building / validating a save ────────────────────────────
  _fnv(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
  },

  // Fingerprint of the live world. Identical runs → identical digest.
  digest() {
    const parts = [];
    for (const c of Game.civs) {
      parts.push([c.side, Math.floor(c.population), Math.floor(c.army), Math.floor(c.knowledge),
                  c.techAge, c.territory, Math.floor(c.gold), Math.floor(c.morale), Math.floor(c.stability)].join(','));
    }
    parts.push(Game.rng ? Game.rng.state : 0);
    parts.push(Game._aeonRng ? Game._aeonRng.state : 0);
    for (const c of Game.civs) parts.push(c.rng ? c.rng.state : 0);
    return this._fnv(parts.join('|'));
  },

  _modalOpen() {
    const overlay = (typeof document !== 'undefined') ? document.getElementById('crisis-overlay') : null;
    return !!(overlay && overlay.classList && overlay.classList.contains('show'));
  },

  // Why the current state can't be saved, or null if it can.
  blockedReason(slot) {
    if (typeof Game === 'undefined' || Game.phase !== 'sim' || !Game.civs || !Game.civs.length) return 'Nothing to save — start a run first.';
    if (Game.year < 1) return 'Let the run start before saving.';
    if (Game.year >= Game.maxYear) return 'The final battle has begun — it can\'t be saved.';
    if (typeof MP !== 'undefined' && MP.active) return 'Challenge-link matches can\'t be saved; they replay from the link.';
    if (this._modalOpen()) return 'Resolve the current decision first.';
    if (typeof gameConfig !== 'undefined' && gameConfig.ironman && slot !== this.AUTO) {
      return 'Ironman: no manual saves. The game autosaves after every decision.';
    }
    return null;
  },

  _describe(save) {
    const c = save.config;
    const names = [c.A.name, c.B.name].concat(c.C ? [c.C.name] : []).join(' vs ');
    return `${names} · Y${save.year}/${c.world.maxYear}`;
  },

  buildSave() {
    const opts = {};
    if (typeof gameConfig !== 'undefined') {
      for (const k of ['mode', 'playerSide', 'crisisEnabled', 'crisisInterval', 'antagonistDoctrine',
                       'diplomacyDepth', 'convergenceEnabled', 'ironman']) opts[k] = gameConfig[k];
    }
    const save = {
      v: this.VERSION,
      savedAt: Date.now(),
      config: JSON.parse(JSON.stringify(Game.config)),
      options: opts,
      playerSide: (typeof gameConfig !== 'undefined') ? gameConfig.playerSide : 'A',
      year: Game.year,
      decisions: this.decisions.map(d => ({ y: d.y, k: d.k, i: d.i })),
      chronicles: this._runChronicles,
      digest: this.digest(),
    };
    save.label = this._describe(save);
    return save;
  },

  // Returns an error string, or null if the save looks loadable.
  validate(save) {
    if (!save || typeof save !== 'object') return 'Corrupt save.';
    if (save.v !== this.VERSION) return 'This save is from an incompatible version of AEON.';
    const c = save.config;
    if (!c || !c.world || !c.A || !c.B) return 'Corrupt save (missing configuration).';
    if (!Number.isInteger(save.year) || save.year < 1) return 'Corrupt save (bad year).';
    if (!Number.isInteger(c.world.maxYear) || save.year >= c.world.maxYear) return 'Corrupt save (bad year range).';
    const players = c.world.players === 3 ? 3 : 2;
    if (players === 3 && !c.C) return 'Corrupt save (missing third side).';
    for (const side of ['A', 'B'].concat(players === 3 ? ['C'] : [])) {
      const s = c[side];
      if (!RACES[s.race] || !FOCUSES[s.focus] || !GOVERNMENTS[s.government] || !WEAPONS[s.weapon] || !BIOMES[s.biome]) {
        return 'This save uses content that no longer exists in this version of AEON.';
      }
    }
    if (!MAP_SIZES[c.world.mapSize]) return 'Corrupt save (unknown map size).';
    if (!Array.isArray(save.decisions)) return 'Corrupt save (decision log).';
    let lastY = 0;
    for (const d of save.decisions) {
      if (!d || (d.k !== 'c' && d.k !== 'v') || !Number.isInteger(d.i) || d.i < 0 ||
          !Number.isInteger(d.y) || d.y < lastY || d.y > save.year) return 'Corrupt save (decision log).';
      lastY = d.y;
    }
    return null;
  },

  // ── slot storage ────────────────────────────────────────────
  _readAll() {
    try {
      const raw = localStorage.getItem(this.KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
    } catch (_) { return {}; }
  },

  _writeAll(obj) {
    try { localStorage.setItem(this.KEY, JSON.stringify(obj)); return true; }
    catch (_) { return false; }
  },

  // [{ slot, save|null, error|null }] for the autosave then the manual slots.
  list() {
    const all = this._readAll();
    return [this.AUTO].concat(this.MANUAL_SLOTS).map(slot => {
      const save = all[slot] || null;
      return { slot, save, error: save ? this.validate(save) : null };
    });
  },

  hasSaves() { return this.list().some(e => e.save && !e.error); },

  save(slot) {
    slot = String(slot);
    if (slot !== this.AUTO && !this.MANUAL_SLOTS.includes(slot)) return { ok: false, error: 'Unknown save slot.' };
    const why = this.blockedReason(slot);
    if (why) return { ok: false, error: why };
    const save = this.buildSave();
    const all = this._readAll();
    all[slot] = save;
    if (!this._writeAll(all)) return { ok: false, error: 'Could not write the save (storage full or unavailable).' };
    return { ok: true, save };
  },

  // Autosave: silent, never throws, never blocks the sim.
  autosave() {
    try {
      return this.save(this.AUTO);
    } catch (e) { console.warn('Autosave failed:', e); return { ok: false, error: String(e) }; }
  },

  remove(slot) {
    const all = this._readAll();
    delete all[String(slot)];
    this._writeAll(all);
  },

  // ── loading ─────────────────────────────────────────────────
  // Starts the saved run. The fast-forward itself happens in finishLoad(),
  // which startSim() calls once the renderer and timeline exist.
  load(slot) {
    slot = String(slot);
    const save = this._readAll()[slot];
    if (!save) return { ok: false, error: 'That slot is empty.' };
    const err = this.validate(save);
    if (err) return { ok: false, error: err };

    // A loaded game is never a challenge-link match.
    if (typeof MP !== 'undefined') MP.active = false;
    if (typeof gameConfig !== 'undefined') Object.assign(gameConfig, save.options || {});
    // Ironman: the autosave is consumed so a reload can't undo a mistake.
    if (save.options && save.options.ironman && slot === this.AUTO) this.remove(slot);

    Game._pendingLoad = save;
    this._closeDialog();
    startSim(JSON.parse(JSON.stringify(save.config)));
    return { ok: true, save };
  },

  finishLoad() {
    const save = Game._pendingLoad;
    Game._pendingLoad = null;
    if (!save) return;
    let drift = false;
    try {
      this._fastForward(save);
      drift = this.digest() !== save.digest;
    } catch (e) {
      console.warn('Load failed while replaying:', e);
      drift = true;
    } finally {
      this.replaying = false;
      this._pending = null;
      this._showOverlay(false);
      this._restoreChronicles();
    }

    Game.running = true;
    Game.yearAccumulator = 0;
    Game._aeonPrevSpeed = null;
    if (typeof aeonSetSimSpeed === 'function') aeonSetSimSpeed(0); else Game.speed = 0;
    if (typeof updateAllPanels === 'function') updateAllPanels();
    if (typeof showToast === 'function') {
      showToast(drift
        ? '⚠ Save loaded, but this version of AEON plays differently from when it was saved — the world may not match.'
        : `💾 Loaded Year ${Game.year} — press 1× to resume.`, drift ? 6000 : 3200);
    }
  },

  // Re-run years 1..save.year, re-applying each recorded choice in order.
  _fastForward(save) {
    this.replaying = true;
    this._pending = null;
    Game._skipping = false;
    const log = (side, year, text, tag) => {
      logEvent(side, year, text, tag);
      if (Game.timeline) Game.timeline.addEvent(year, tag, side);
    };
    let di = 0;
    for (let y = 1; y <= save.year; y++) {
      Game.year = y;
      tickAll(y, log);
      if (typeof aeonYearHook === 'function') aeonYearHook(y);
      while (di < save.decisions.length && save.decisions[di].y === y) {
        const d = save.decisions[di++];
        if (!this._pending) { console.warn('Save replay: decision with no open modal at year', y); continue; }
        const p = this._pending;
        this._pending = null;
        p.apply(d.i);
      }
    }
    Game.year = save.year;
  },

  // ── UI: save/load dialog + hooks ────────────────────────────
  _fmtDate(ts) {
    try { return new Date(ts).toLocaleString(); } catch (_) { return ''; }
  },

  _slotName(slot) { return slot === this.AUTO ? 'Autosave' : `Slot ${slot}`; },

  openDialog(mode) {
    // mode: 'save' (from the sim header) | 'load' (from the main menu)
    this._closeDialog();
    const canSave = mode === 'save';
    if (canSave && typeof Game !== 'undefined' && Game.phase === 'sim' && !this._modalOpen()) {
      this._dialogPrevSpeed = Game.speed;
      if (typeof aeonSetSimSpeed === 'function') aeonSetSimSpeed(0);
    } else {
      this._dialogPrevSpeed = null;
    }
    const el = document.createElement('div');
    el.className = 'save-overlay show';
    el.id = 'save-overlay';
    el.innerHTML = '<div class="save-card" role="dialog" aria-modal="true"><div id="save-body"></div></div>';
    el.addEventListener('click', (e) => {
      if (e.target === el) { this._closeDialog(); return; }
      const btn = e.target.closest ? e.target.closest('[data-save-act]') : null;
      if (!btn) return;
      this._onDialogAction(btn.dataset.saveAct, btn.dataset.slot);
    });
    document.body.appendChild(el);
    this._dialog = { el, mode };
    this._renderDialog();
  },

  _closeDialog() {
    if (!this._dialog) return;
    this._dialog.el.remove();
    this._dialog = null;
    if (this._dialogPrevSpeed != null && typeof Game !== 'undefined' && Game.phase === 'sim' && !this._modalOpen()) {
      if (typeof aeonSetSimSpeed === 'function') aeonSetSimSpeed(this._dialogPrevSpeed);
    }
    this._dialogPrevSpeed = null;
  },

  _renderDialog(msg) {
    if (!this._dialog) return;
    const mode = this._dialog.mode;
    const ironman = typeof gameConfig !== 'undefined' && gameConfig.ironman;
    let html = `<h2 class="save-title">${mode === 'save' ? 'Save / Load' : 'Continue'}</h2>`;
    if (mode === 'save' && ironman) html += '<p class="save-note">Ironman: manual saves are off. The game autosaves after every decision, and loading it uses it up.</p>';
    if (msg) html += `<p class="save-msg">${escapeHtml(msg)}</p>`;
    html += '<div class="save-list">';
    for (const e of this.list()) {
      const isAuto = e.slot === this.AUTO;
      html += `<div class="save-row${e.save ? '' : ' empty'}"><div class="save-info">
        <div class="save-name">${escapeHtml(this._slotName(e.slot))}</div>`;
      if (e.save && !e.error) {
        html += `<div class="save-meta">${escapeHtml(e.save.label || this._describe(e.save))}</div>
          <div class="save-date">${escapeHtml(this._fmtDate(e.save.savedAt))}</div>`;
      } else if (e.error) {
        html += `<div class="save-meta bad">${escapeHtml(e.error)}</div>`;
      } else {
        html += '<div class="save-meta">Empty</div>';
      }
      html += '</div><div class="save-btns">';
      if (mode === 'save' && !isAuto && !ironman) {
        html += `<button type="button" data-save-act="save" data-slot="${e.slot}">${e.save ? 'Overwrite' : 'Save'}</button>`;
      }
      if (e.save && !e.error) html += `<button type="button" data-save-act="load" data-slot="${e.slot}">Load</button>`;
      if (e.save) html += `<button type="button" class="danger" data-save-act="delete" data-slot="${e.slot}">✕</button>`;
      html += '</div></div>';
    }
    html += '</div><div class="save-footer"><button type="button" data-save-act="close">Close</button></div>';
    this._dialog.el.querySelector('#save-body').innerHTML = html;
  },

  _onDialogAction(act, slot) {
    if (act === 'close') { this._closeDialog(); return; }
    if (act === 'save') {
      const r = this.save(slot);
      if (r.ok) { this._renderDialog(`Saved to ${this._slotName(slot)}.`); }
      else this._renderDialog(r.error);
    } else if (act === 'load') {
      const r = this.load(slot);
      if (!r.ok) this._renderDialog(r.error);
    } else if (act === 'delete') {
      this.remove(slot);
      this._renderDialog();
      this._refreshMenu();
    }
  },

  _refreshMenu() {
    const cont = document.getElementById('menu-continue-btn');
    if (!cont) return;
    const has = this.hasSaves();
    cont.disabled = !has;
    cont.classList.toggle('disabled', !has);
    cont.innerHTML = has ? 'Continue<small>Resume a saved run</small>' : 'Continue<small>No saved runs</small>';
  },

  initUI() {
    // Header "Save" button.
    const saveBtn = document.getElementById('save-game-btn');
    if (saveBtn && !saveBtn._saveWired) {
      saveBtn._saveWired = true;
      saveBtn.addEventListener('click', () => this.openDialog('save'));
    }
    // Main-menu "Continue": the menu module keeps it disabled; take it over.
    const cont = document.getElementById('menu-continue-btn');
    if (cont && !cont._saveWired) {
      cont._saveWired = true;
      cont.addEventListener('click', () => { if (this.hasSaves()) this.openDialog('load'); });
      if (typeof AeonMenu !== 'undefined' && AeonMenu._refreshMenuState && !AeonMenu._saveWrapped) {
        const orig = AeonMenu._refreshMenuState;
        AeonMenu._saveWrapped = true;
        AeonMenu._refreshMenuState = function () {
          const r = orig.apply(this, arguments);
          SaveSystem._refreshMenu();
          return r;
        };
      }
      this._refreshMenu();
    }
  },
};

SaveSystem.install();

if (typeof window !== 'undefined') {
  window.SaveSystem = SaveSystem;
  document.addEventListener('DOMContentLoaded', () => SaveSystem.initUI());
}
