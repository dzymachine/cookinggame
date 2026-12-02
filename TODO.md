# Mise en Place — Post-MVP To-Do List

Features intentionally deferred from the MVP so we can ship a clean, cozy, playable Creative Mode first:

## 1. Realistic 3D Food Asset Pipeline (from Research)
- [ ] **Realistic Whole Hero GLBs:** Pull CC0 base models from **Poly Haven** (`yellow_onion`, `lemon`, `wooden_cutting_board`, `wooden_spoon`, `pot_enamel_01`, `wine_bottles_01`, `long_life_food`) + CC0/CC-BY scans from **Sketchfab** (`garlic`, `tomato`) + **Hyper3D Rodin / Meshy Pro** for organic gaps (`chicken_breast`, interior cross-sections).
- [ ] **Cut-Piece Archetypes + `InstancedMesh`:** Author 2–4 cut archetypes per choppable ingredient offline in Blender and refactor `FoodMesh3D.tsx` to pooled `InstancedMesh` / `BatchedMesh` (1 draw call per ingredient).
- [ ] **GLB Optimization & GPU VRAM Guardrails:** Run `@gltf-transform/cli optimize --compress meshopt --texture-compress ktx2 --texture-size 1024`, add lazy-load `AssetRegistry` with LRU `.dispose()` eviction, and migrate cook-state shaders (`raw → translucent → caramelized → burnt`) to Three.js **TSL / Node Materials** for `WebGPURenderer` readiness.

## 2. Deeper Scientific Physics
- [ ] **Cut-style cooking physics:** Minced garlic burns faster than smashed/whole cloves; julienned onions release moisture faster than chunky wedges.
- [ ] **Thermal mass & pan crowding:** Adding cold ingredients drops pan temperature; overcrowding the pan traps steam and inhibits browning.
- [ ] **Moisture evaporation threshold:** Surface water must boil off before Maillard reaction / caramelization begins.
- [ ] **Fat smoke points & milk solids:** Butter milk solids brown/burn at lower temps than olive oil; deglazing fond with stock/acid; pan-sauce emulsification.
- [ ] **Carryover cooking:** Food continues cooking after burner is turned off or while resting off-heat.

## 3. Infrastructure, Auth & Modes
- [ ] **Production Auth Gate:** Swap the MVP Dev Login (`server/db.mjs`) for OAuth / Passkeys / JWT + Postgres + S3/R2 dish thumbnails.
- [ ] **Compete Mode ("Chopped" style):** Mystery ingredient basket, timed rounds, authoritative WebSocket server sharing `src/sim/engine.ts`, and head-to-head dish comparison.
- [ ] **Expanded Pantry & Equipment:** Additional proteins, herbs, spices, dairy, baking/roasting dishes, blender/whisk.
