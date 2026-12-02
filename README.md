# Mise en Place — Cozy First-Person 3D Cooking Lab

A relaxing, stylized low-poly 3D first-person web cooking game (Creative Mode MVP) where you shop a pantry, chop ingredients, cook across skillet, stockpot, and oven following scientific heat-and-time rules, plate your dish for macro & chef critique, and export printable real-life recipes.

Built using:
- **[OpenGame](https://github.com/nexu-io/opengame)** vendored 3D runtime kits (`VisualKit.js`, `VfxKit.js`, `GameFeel.js` under Apache 2.0 in `src/vendor/`), 3D craft standards (`PMREMGenerator` IBL, `ACESFilmicToneMapping`, normal-mapped ceramic backsplash, pooled GPU particles, dual-layer Web Audio), and `window.__omGame` telemetry hook.
- **[100x Engineer Skill](https://github.com/DeadInternetStudios/100x-engineer-skill)** formal explicit-state verification (`verify/check.mjs`, `verify/ledger.tsv`, `verify/red/`) and Playwright multi-viewport verification.

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (e.g. `http://localhost:5173`).

### Tests & Formal Verification

```bash
npm test            # Vitest unit tests for cooking simulation
npm run build       # Strict TypeScript check + Vite production build
100x verify status  # Check formal property ledger (exhaustive over 176 states)
100x verify run     # Re-run all formal property checks
```

## How to Play (Creative Mode MVP)

1. **Pantry:** Search or filter 12 starter ingredients (`Yellow Onion`, `Garlic`, `Unsalted Butter`, `Olive Oil`, `Kosher Salt`, `Black Pepper`, `Chicken Breast`, `Farm Egg`, `Artisan Pasta`, `Chicken Stock`, `Roma Tomato`, `Fresh Lemon Juice`), grab discrete units, or load a one-click starter kit.
2. **Prep & Cutting Board:** Pick an item from your basket and choose a cut style (`Whole`, `Diced`, `Minced`, `Julienned`, `Chunky`, `Sliced`) — the 3D knife and hand chop it and reshape the low-poly pieces.
3. **Stove & Oven:** Drop prepped items into the **Copper Skillet**, **Sage Stockpot**, or **Terracotta Baking Dish** inside the oven.
   - Use the **Heat Dial** (`Off` to `High`) or **Oven Temp** (`300°F–450°F`).
   - **Hold to Pour / Sprinkle** olive oil, chicken stock, lemon juice, kosher salt, or black pepper directly into the vessel for exact live measurements.
   - **Time Control:** `Pause`, `1×`, `2×`, `5×`. Quick-cooking items (`< 3 min` real life, like garlic or butter) run at `1×` real-time baseline; longer cooks (`>= 3 min`, like caramelizing onions or boiling pasta) automatically compress `5×` baseline.
   - **Scientific Rules:** Yellow onions on `Low`/`Med-Low` with butter or oil soften from `Raw` → `Translucent` → `Golden` → `Caramelized`. High heat without fat sears and burns instead. If anything burns, choose **Replace Pan** for a fresh skillet, or keep cooking to keep the charred flavor in your recipe.
   - Toggle **HUD** for live vessel temperatures, real-life elapsed cook times, and **Taste Spoon** notes, or toggle **Morning / Golden Hour** lighting and **Cozy Kitchen Audio** in the top bar.
4. **Plating & Critique:** Plate from any vessel, hold-to-garnish, review **Total Macros** (calories, protein, fat, carbs, sugar, sodium), **Flavor Balance**, **Pro Chef Notes**, and your **0–100 Score**.
5. **Recipe Book & Printable Card:** Name and save your dish (capturing a real 3D WebGL thumbnail) to `localStorage`. Toggle between **Real-Life Recipe** (cleaned-up quantities and real kitchen times) and **Actual Cook Log**, print or save as PDF, or hit **Cook Again / Fork** to iterate on your dish.

## Honest Limits & Roadmap

- Nutrition figures are estimated from standard USDA averages per 100g.
- Audio starts muted by default and requires clicking the speaker toggle to enable cozy BGM & procedural sizzle/chop foley; automated Playwright checks run muted so audible balance was not verified by ear.
- Deferred post-MVP features — including cut-style cooking rate physics, pan thermal mass & crowding, moisture evaporation curves, carryover cooking, **Compete Mode ("Chopped" style)**, and native desktop packaging — are tracked in [TODO.md](TODO.md).
