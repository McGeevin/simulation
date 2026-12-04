# AEON — 1v1 / 1v1v1 Civilization Simulator

A civilization sandbox simulator spanning anywhere from 500 to 10,000 years. Choose **two players (a duel) or three (a free-for-all)**, pick race, focus, weapon, government, and biome for each side, choose how long history runs, press play, and watch civilizations rise (or collapse) on a split-biome map. At the end of the run they fight a final battle for the world — and the aftermath screen shows exactly how that battle's power was calculated, factor by factor, for every side. You can also **challenge a friend to an async 1v1** by sharing a link — no server required (see Phase 7).

## Running

This is plain HTML/CSS/JS with no build step.

**Option 1 — Open directly:** Double-click `index.html`. Works in modern Chrome/Firefox/Edge.

**Option 2 — Local server (recommended):** Some browsers restrict file:// scripts. Easiest:

```bash
# In the project folder:
python3 -m http.server 8000
# or with Node:
npx serve
```

Then open `http://localhost:8000` in your browser.

**Option 3 — VS Code:** Install the **Live Server** extension, right-click `index.html`, "Open with Live Server".

The 3D map and 3D battle load **Babylon.js from a CDN** (`cdn.jsdelivr.net`), so the first load needs internet. If Babylon or WebGL is unavailable AEON falls back to the 2D canvas renderer automatically — everything still works.

## Testing

No dependencies and no build step — just Node 20+ (the tests use the built-in `node:test` runner):

```bash
cd aeon
node --test tests/*.test.js      # the full suite (~1s)
node --test tests/save.test.js   # one file
node test-sim.js                 # the original 1000-year smoke script (prints a summary, asserts nothing)
```

The suite loads the **real game scripts** into a Node `vm` context with a small stub DOM (`tests/helpers/env.js`), so it exercises the same code the browser runs — including the modal flows, which are "clicked" through the stub buttons. Tests assert **invariants, not balance numbers** (determinism, value bounds, ordering, round-trips, references between data tables), so retuning `data.js` or the crisis library doesn't break them; a failure means something structural changed.

| File | Covers |
| --- | --- |
| `data.test.js` | Catalogue integrity: requirement lists point at real races/focuses, tech ages ascend, every race has a legal build, crisis-event schema + chains, doctrines |
| `sim.test.js` | RNG determinism, yearly sim health across every race/focus/government/biome, map generation, 3-civ runs |
| `battle.test.js` | 1v1 and 1v1v1 resolution: consistent winner, casualty ordering, luck band, explainable breakdowns |
| `crisis.test.js` | Crisis effects, firing interval/windows (scaled to run length), chains, auto-resolve reproducibility, injection |
| `diplomacy.test.js` | Relationship memory, grievances/debts, alliances & trade pacts, grudge wars, betrayals, renegotiation |
| `convergence.test.js` | Buildup schedule scaling, warnings/allocations, all 27 paths through the 3-phase final battle |
| `campaign.test.js` | Ladder data legality for every horizon, round win/lose/complete transitions, persistence, power forecast |
| `legacy.test.js` | Chronicles, Remnant races, cultural memory, Ironman UI lock |
| `save.test.js` | Save → load reproduces the exact world and the same future; autosave; Ironman rules; corrupt/stale saves |

## Save / Load

AEON runs are deterministic, so a save stores **no world state** — just the setup config, the seed, the option flags, the current year, and an ordered log of every crisis / Convergence choice you made (with the year of each). Loading rebuilds the run from the seed and fast-forwards it, feeding your recorded choices back in at the same years. Saves are a few hundred bytes.

- **💾 Save** in the sim header opens a dialog with an **Autosave** slot (written after every decision you make) and **3 manual slots**. The sim pauses while it's open.
- **Continue** on the main menu lists the same slots and loads one. A loaded run starts **paused** at the saved year.
- You can't save while a decision modal is open, once the final battle starts, or in a challenge-link match. **Ironman** has no manual slots; its autosave is deleted when loaded, so reloading can't undo a mistake.
- Each save carries a checksum of the world. If the game's balance changes after a save was made, the replay no longer matches — the load still works, but warns that the world differs from the one you saved.
- Past-run Chronicles (Legacy World) are snapshotted at run start, so a save keeps replaying against the history it started with.

Slots live in `localStorage` under `aeon_saves`; options, chronicles and campaign progress use `aeon_options`, `aeon_chronicles` and `aeon_campaign`.

## File Map

```
aeon/
├── index.html            Entry point + DOM structure (script order matters — see the bottom of the file)
├── battle3d.html         Standalone Babylon.js 3D battle proof-of-concept
├── test-sim.js           Original 1000-year smoke script
├── tests/                Node test suite (see Testing) + helpers/env.js (headless harness)
├── assets/characters/    3D character models used by the battle
├── css/
│   ├── style.css         Base styling
│   └── features.css      Menu, crisis/convergence modals, diplomacy panel, campaign, save dialog
└── js/
    ├── — core simulation —
    ├── data.js           Races, focuses, weapons, governments, biomes, tech ages, random events
    ├── rng.js            Seeded RNG (mulberry32) — every run is a function of its seed
    ├── map.js            Map generation, territory expansion, settlements
    ├── sim.js            Yearly tick: population, resources, tech, events, disasters
    ├── battle.js         Final-battle resolution (1v1 and 1v1v1) + 2D visualizer
    ├── — rendering & UI —
    ├── render.js         2D canvas renderer (map + timeline) — the fallback
    ├── render3d.js       Babylon.js aerial 3D renderer (same interface as render.js)
    ├── battle3d.js       Babylon.js 3D battle, lazy-loaded
    ├── audio.js          Procedural Web Audio sound effects (no asset files)
    ├── ui.js             Setup screen, panels, event log, codex, challenge-link multiplayer
    ├── main.js           Orchestrator: game loop, screen transitions, feature wiring
    ├── — feature systems (each optional; absent or disabled = original behaviour) —
    ├── gameConfig.js     Single source of truth for feature toggles (+ persisted Options)
    ├── mainMenu.js       Main menu: New Game (Sandbox / Ironman / Legacy / Campaign), Continue, Options
    ├── crisisEventLibrary.js  The crisis events (data)
    ├── crisisEvents.js   Crisis engine: interval, windows, chains, choice modal
    ├── aiDoctrines.js    Rival personalities that bias diplomacy, the Convergence and the final battle
    ├── diplomacyMemory.js  Rivals remember what you do: grudges, alliances, trade pacts
    ├── convergenceSystem.js  The late-game buildup and 3-phase final battle
    ├── legacySystem.js   Ironman + Chronicles + Legacy World (carry-over between runs)
    ├── campaignLibrary.js  Imperial Campaign content (story arc + rival ladders)
    ├── campaignSystem.js   Imperial Campaign flow
    └── saveSystem.js     Save / Load (see above)
```

**Script order** (`index.html`): the core and rendering scripts, then `main.js`, then the feature systems. Feature modules only talk to the base game through a few hook points in `main.js` (`aeonInitRun`, `aeonYearHook`, `aeonResumeSim`, the battle hand-off, and the round-end callback), and each is guarded with `typeof X !== 'undefined'`.

## Game Modes & Feature Systems

Pick a mode from the main menu; the **Options** panel toggles the systems below (they persist in `localStorage`).

- **Sandbox** — the classic setup screen: choose both (or all three) sides and watch.
- **Imperial Campaign** (*Ascendant Conqueror*) — a 10-round ladder. Build one civilization and keep it while fighting ten progressively stronger real builds, each with a story beat and a doctrine. Win to climb; lose and the ascent restarts. Crises and the Convergence are off here; the scripted rival is the climax. Content lives in `campaignLibrary.js` (the ladders were taken from a balance sweep — if you rebalance `data.js`, regenerate them; `campaign.test.js` fails if a rung stops being a legal build).
- **Ironman** — no manual saves, no bailing to setup, and a Chronicle is written when the run ends.
- **Legacy World** — a new run carries forward the marks of past ones: ruins on the map, defeated races returning as weakened **Remnants**, and a cultural memory (mercy breeds goodwill, brutality breeds fear) that shifts rivals' opening stance.
- **Crisis Events** — every 50/75/100 years (scaled to run length) a modal puts a dilemma to *your* civilization (the "Play As" side). Choices change population, army, knowledge, resources, stability/morale and relationships; some set flags that arm follow-up events 100–200 years later.
- **AI Doctrines** — each rival gets a personality (Expansionist, Theocratic, Isolationist, Mercantile, Warmonger, Survivalist) that biases diplomacy and the final battle. Rivals don't take turn-by-turn actions; doctrines are a modifier layer over the base sim.
- **Diplomacy with Memory** — each rival tracks a relationship score, grievances, debts, an alliance with a loyalty meter, and a trade pact. Old grievances become *grudge wars*, frayed alliances *betray* you, expiring pacts must be *renegotiated* — all surfaced as crisis events.
- **The Convergence** — from 70% of the run a countdown begins, with periodic warnings (sabotage / court an ally / arm) and readiness-vs-stability allocations. The final battle then plays as Coalition Wars → Champion's Duel → Last Stand, adjusting your army and morale before the normal battle resolution.

**Determinism rule:** every system draws randomness from the seeded RNG (`Game._aeonRng`, forked from the run seed), never `Math.random`, so a run is reproducible from `seed + choices`. (`Math.random` is used only for cosmetics such as battle visuals and ambient citizens.) Challenge-link multiplayer runs disable the interactive systems, since choices aren't encoded in the shared seed.

## What's Implemented

**Phase 1 (Core)**
- Full setup screen with 16 races, 12 focuses, 16 weapons, 11 governments, 15 biomes — each with lore-rich descriptions, a **hover tooltip** brief, and live **stat lines** (colour-coded modifier breakdowns; weapons also show unlock age, a combat-power rating with stars, effect tags, and requirements)
- World settings: **simulation length (500–10,000 years)**, map size (up to 150×96), disaster frequency, starting tech, interaction mode, seed
- Split-biome map generation with wavy contested borders, winding rivers, and per-biome terrain detail
- Yearly tick simulation: population, food, metal, wood, gold, knowledge, faith, magic
- Tech age progression across 12 ages (Stone → … → Modern → Atomic → Information → Stellar → Singularity → Transcendent)
- Time controls: pause / 1x / 10x / 100x / MAX, plus Skip-to-End

**Phase 2 (Depth)**
- Tech tree with 12 ages, focus-weighted progression
- Cultural events (golden ages, schisms, breakthroughs, succession crises, rebellions, etc.)
- Biome-specific disasters (volcanic eruptions, blizzards, droughts, floods, plagues)
- Settlements visibly grow through tiers (tent → metropolis)
- Special weapon unlock at proper tech age
- Border contact and skirmishes when civs meet
- Side panels with live stats, color-coded event logs per civ
- Bottom timeline showing all major events plotted across 1000 years

**Phase 3 (Battle + Polish)**
- Stat-based battle resolution with invader/defender mechanics
- Real-time battle visualization: armies spawn, march, clash, resolve
- Special weapons trigger as mid-battle cinematic moments (particle bursts)
- Casualty rates reflect the resolved outcome
- Winner sweeps the map (territory recolor)
- Aftermath screen with a full **power breakdown**: every multiplier (tech-age arms, doctrine, morale, stability, terrain, fortification, special weapon, fog-of-war roll) is itemised for both sides, alongside a plain-language narrative explaining why the winner won, the visual battle log, and final stats

**Phase 4 (Graphics + UI)**
- Baked offscreen terrain layer (rivers, trees, hills, ice, dunes, vines, resource nodes) with only dynamic layers redrawn per frame — richer visuals *and* faster long runs
- Crisp territory borders, glowing capitals with banners, settlement tiers from tent to windowed metropolis
- Map legend, vignette, animated water, and a timeline that auto-scales to the run length
- Display/UI/mono font system, refined palette with gradients and glows, morale/stability bars, custom scrollbars
- Incremental owned-tile caching keeps even a 10,000-year run on the huge map under ~2 seconds when skipped to the end

**Phase 8 (Mobile / Phone Support)**
- On phones (detected by touch + user-agent) the app switches to an **app-like layout** — no more pinch-and-scroll. A `body.mobile` class gates every rule, so the desktop layout is completely untouched
- **Setup** becomes a tabbed flow (SIDE A · WORLD · SIDE B, plus SIDE C in free-for-all) — one panel at a time, no long scroll
- **Portrait sim:** compact stat strips (population, army, territory) are pinned above a full-width map and update live, so you always see the numbers. A bottom nav bar expands any side into a full detail sheet (all resources, morale/stability bars, event log)
- **Landscape sim (rotate the phone sideways):** a desktop-style layout — the side panels flank the map with *all* stats visible at once, and the bottom nav hides. Rotating re-fits the canvas automatically
- A **🎲 Randomize** button (solo only) rolls a functionally valid race/focus/government/weapon/biome for each side, respecting every requirement constraint

**Phase 7 (Async 1v1 Multiplayer — no server)**
- **"⚔ Challenge a Friend"** on the setup screen. Player 1 configures Side A, clicks it, and a shareable link encoding their choices + world settings is copied to the clipboard (with a confirmation toast)
- Player 2 opens the link → **Side A and the world settings load locked/read-only** ("🔒 Opponent locked in"), they pick Side B and press **Accept & Run**. The link is then rewritten to encode *both* sides and auto-copied so it can be sent back
- Player 1 opens that full link → both sides lock and the button becomes **Run Match** — both players watch the **identical** outcome
- Works on plain static hosting (Netlify, GitHub Pages, `file://`). No backend: the seed is **derived from a hash of the combined config**, so identical configs produce a bit-for-bit identical run for both players. Long civ names, unicode, and `#hex` colours are encoded losslessly via `URLSearchParams`. The simulation engine is untouched — only which integer seeds the RNG

**Phase 6 (Three-Player Free-for-All)**
- A **2-player / 3-player toggle** on the setup screen. Pick "3 · Free-for-all" and a third side (Side C) appears with its own race/focus/government/weapon/biome pickers
- The world splits into **three biome zones** (left / middle / right) with wavy contested borders between each neighbouring pair; each side gets its own capital and colour
- All three civilizations simulate in parallel — independent populations, tech, events, territory expansion, and border skirmishes wherever two of them touch
- A third live stats panel joins the map, and the timeline plots a third event stream
- The finale is a **three-way battle**: all three armies converge in a grand melee, the highest roll (after the fog-of-war swing) conquers the world, and the aftermath shows a full power breakdown for all three — including who fell first

**Phase 5 (Living Map + Codex)**
- **Ambient citizens**: small figures of each race wander between their settlements in real time, so the map feels populated (purely cosmetic — never affects the deterministic sim)
- **Construction animations**: every new or upgraded settlement rises out of the ground behind scaffolding, with dust and chimney smoke
- **Biome-themed terrain** driven by a `terrain` archetype: forests fill with trees, coastlines grow a real sea with sandy beaches and foam, mountains gain snow-capped peaks, volcanic land glows with animated lava, deserts ripple with dunes, taiga mixes pines and snow, etc.
- **Hover tooltips** on every picker for a quick overview before you commit
- **Codex modal** ("📊 Compare All Options"): a dropdown switches between comparison charts for Races / Focuses / Governments / Weapons / Biomes / Tech Ages — diverging stat bars for the mod-based categories, a combat-power chart for weapons, and a knowledge/army-multiplier chart for the ages

## Customization Pointers

**Add a race:** edit `js/data.js`, append to the `RACES` object. The setup screen will populate automatically.

**Tweak balance:** the `mods` object on each race/focus/government/biome stacks multiplicatively. Search `getMod(civ, 'something')` in `sim.js` to see what's queried.

**Add an event:** append to the `EVENTS` object in `data.js`. Set a `tag` so it color-codes in the timeline and event log.

**Map size / tile detail:** `MAP_SIZES` in `map.js`. Tile size auto-scales to canvas.

**Battle balance:** `computeBattlePower()` in `battle.js`. RNG band is the `rng.range(0.90, 1.10)` line.

## Known Quirks

- Browser tabs in the background throttle `requestAnimationFrame`, so the sim pauses if you switch away. Come back and it resumes.
- At MAX speed, individual frames may simulate 50 years each. Rendering looks choppy but that's intentional (time-blur).
- Loading a save replays the run from year 1, so very long runs (10,000 years, huge map) take a couple of seconds to restore.
- Saves record decisions, not state: a save made on an older balance version loads with a warning and may not match the world you saved.
- Constructs have a unique growth model: they need metal + knowledge to build new units. They can stall if either resource is depleted.

## Next Steps If You Want to Extend

- Replace canvas-drawn shapes with actual sprite sheets in `assets/`
- Player-initiated diplomacy (today relationships change through crisis choices)
- Four-or-more-way maps (the engine and renderer already generalise to N sides — it's mostly UI/layout work)
- Periodic autosave between decisions (today it saves after each choice)
- More tech-age-specific unit visuals during battle
