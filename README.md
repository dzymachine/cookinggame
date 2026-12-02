# Mise en Place — Cozy First-Person 3D Cooking Lab

A relaxing, stylized low-poly 3D first-person web cooking game (Creative Mode MVP) with direct 3D interaction, a local SQLite database for user profiles, saved recipes, and recipe trails, scientific heat-and-time cooking rules, and printable heirloom recipe cards.

Built using:
- **[OpenGame](https://github.com/nexu-io/opengame)** vendored 3D runtime kits (`VisualKit.js`, `VfxKit.js`, `GameFeel.js` under Apache 2.0 in `src/vendor/`), 3D craft standards (`PMREMGenerator` IBL, `ACESFilmicToneMapping`, normal-mapped ceramic backsplash, pooled GPU particles, dual-layer Web Audio), and `window.__omGame` telemetry hook.
- **[100x Engineer Skill](https://github.com/DeadInternetStudios/100x-engineer-skill)** formal explicit-state verification (`verify/check.mjs`, `verify/ledger.tsv`, `verify/red/`) and Playwright multi-viewport checks.

## Quick Start

```bash
npm install
npm run dev
```

`npm run dev` launches both:
- **SQLite API Server** (`server/index.mjs` on `http://127.0.0.1:3001`, storing data in `data/mise_en_place.sqlite` via Node 22 built-in `node:sqlite`)
- **Vite 3D Frontend** (proxying `/api` automatically)

### Tests & Formal Verification

```bash
npm test            # Vitest unit tests (cooking sim + SQLite DB)
npm run build       # Strict TypeScript check + Vite production build
100x verify status  # Check formal property ledger (exhaustive over 176 states)
100x verify run     # Re-run all formal property checks
```

## Features

1. **Home Page & Dev Login Auth Gate:** Sign in or switch dev chef profiles stored in SQLite (`users` + `sessions` tables — ready for OAuth/JWT later). Launch **Creative Mode** or jump straight into your **Recipe Book & Recipe Trails** separately at any time.
2. **Direct 3D Click-to-Interact:** Click 3D ingredients right on the Pantry shelves/crate to grab them, click the Cutting Board or Chef's Knife to cycle cuts, click the Brass Stove Knobs to dial burner heat, click the Skillet/Stockpot to drop food in or stir, click the Oven to roast, and click the Ceramic Plate to plate! Hide the right-hand dock anytime for pure fullscreen 3D play.
3. **Scientific Cooking Simulation & Smart Time Scaling:** `Pause / 1× / 2× / 5×` time speed; quick items (`< 3 min` real life) run 1:1 real-time while longer cooks (`>= 3 min`) automatically compress `5×` baseline. Low heat + fat caramelizes yellow onions (`Raw → Translucent → Golden → Caramelized`); high heat without fat sears and burns instead.
4. **Macros, Chef Notes, Printable Cards & Recipe Trails:** Live total nutrition macros, flavor balance bars, Pro Chef Notes, 0–100 score, dual-view printable recipe card (**Real-Life Recipe** vs **Actual Cook Log**), fork lineage (`parentRecipeId`), and chronological **Recipe Trails** saved in SQLite.

## Honest Limits & Roadmap

- Nutrition figures are estimated from standard USDA averages per 100g.
- Audio starts muted by default until you toggle the speaker icon; automated Playwright runs are muted so speaker mix was not verified by ear.
- Deferred upgrades (realistic Poly Haven/Sketchfab/AI GLB pipeline with KTX2+Meshopt+InstancedMesh, deeper thermodynamics, production OAuth, and Compete Mode) are tracked in [TODO.md](TODO.md).
