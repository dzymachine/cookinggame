# Codebase Audit Tracker

**Baseline Date:** 2026-12-02  
**Baseline Checks:**
- `npm run build` (`tsc && vite build`): PASS (0 TS errors; `dist/assets/index-BMKtWIrL.js` `1,276.65 kB` bundle-size warning)
- `npm test` (`vitest run`): PASS (2 files, 9 tests: `server/db.test.mjs`, `src/sim/engine.test.ts`)
- `node verify/check.mjs`: PASS (`176 states, 226 transitions, 0 violations`)

---

## 1. Architecture, State & Backend (`src/App.tsx`, `src/sim/`, `src/api/`, `server/`)

- [x] **5 Hz full-tree React re-render cascade (`src/App.tsx`, `src/sim/engine.ts`)**: Added idle fast-path in `stepVessel`, moved cooking tick into `useFrame` (`tickCooking`), and isolated selectors via Zustand.
- [x] **`setState` inside `useFrame` (`src/scene/KitchenScene3D.tsx`, `src/scene/SkilletStirSystem.tsx`)**: Replaced `setContactPulse` with `contactPulseRef` and moved `stirFrom3D` / `setHoverHint` to Zustand `getState()`.
- [x] **Migrate to `zustand` stores (`useKitchenStore`, `useUiStore`, `useLibraryStore`)**: `src/sim/engine.ts` stays pure TS; `App.tsx` shrunk from 1,227 → 606 lines and `<KitchenScene3D>` props shrunk from 29 → 2.
- [x] **Orphaned `pot` ("Sage Stockpot")**: Wired into `CookingPanel` (vessel tabs), `PrepPanel` ("Stockpot" button), `BistroRange3D` (`dial_2`/`dial_3`), and `KitchenScene3D` (`pot_enamel_01` click/hover, `FoodMesh3D`, steam & pour VFX).
- [x] **Naming drift**: Unified all `'Copper Skillet'` references to `'Brass Skillet'`.
- [x] **API error masking (`src/api/client.ts`, `server/db.mjs`)**: Added `ApiHttpError` so 4xx responses are not swallowed into `localStorage`; scoped offline fallback by username; `deleteRecipe` refreshes `trails`; `devLogin` prunes sessions to 5 most recent per user.
- [ ] **Dead code & unused exports**: Remove unused exports in `src/api/client.ts`, `src/audio/kitchenAudio.ts`, `src/sim/types.ts` (`lastHeatLevel`, `UserStats.avgScore`, `UserProfile.bio`), `src/scene/SkilletStirSystem.tsx` (`onAutoStirComplete`, `dragStartX/Z`), and trim ~45–75% unused code in `src/vendor/` (4,847 lines total).

---

## 2. Core Simulation (`src/sim/engine.ts`)

- [x] **Cut-style & thermal mass (`src/sim/engine.ts`)**: Added `CUT_COOK_MULT` (`whole: 1.0` to `minced: 1.65`) and pan crowding `massFactor` (`<= 350g` = `1.0`, scales down to `0.55`).
- [x] **Carryover cooking (`src/sim/engine.ts`)**: Cooling uses slower alpha (`0.18` vs `0.45`) and continues cooking while `nextTemp >= 85°C` after heat turns off.
- [x] **Onion stage regression (`src/sim/engine.ts`)**: Prevented regression from `'caramelized'` and fixed non-caramelizing progression (`warming -> translucent -> golden -> seared`).
- [x] **Butter vs. olive oil burn rates (`src/sim/engine.ts`)**: Butter burns earlier/at lower heat than olive oil; `olive_oil` tracks smoke/burn in `stepVessel` while `isTrackedCookingIngredient('olive_oil')` stays `false` for UI.
- [x] **Pasta & liquid check (`src/sim/engine.ts`)**: `hasLiquid` excludes burnt items and requires `>= 60g` non-fat liquid/tomato; wet pasta can burn past `cookProg > 1.85`.
- [x] **Oven temp clamping (`src/sim/engine.ts`)**: `300°F` (`0.25`) is no longer clamped up to `0.35` (`Math.max(0.2, intensity)`), and `isHighHeat` triggers at `ovenTemp >= 400`.
- [x] **Stir burn-reset exploit (`src/sim/engine.ts`)**: `stirVessel` reduces `burnProgress` by `-0.06` only when `temperatureC >= 55` and heat is active.
- [x] **Evaluation & recipe exploits (`src/sim/engine.ts`)**: `evaluateDish` aggregates by `defId` (eliminating pour-splitting exploit) and critiques overcooked/raw pasta, egg, and chicken; `generateRealLifeRecipe` reads `ActionLogEntry` vessel types and lists only seasonings present.

---

## 3. 3D Scene, Lighting, Materials & VFX (`src/scene/`, `src/vendor/`)

- [x] **Tone mapping & post-processing (`src/scene/KitchenScene3D.tsx`)**: Added `@react-three/postprocessing` `<EffectComposer multisampling={4}>` with `ToneMappingMode.AGX`, `<N8AO>`/`<SSAO>`, selective `<Bloom>`, and `<Vignette>`.
- [x] **Mood-matched IBL & sun/sky (`src/scene/KitchenScene3D.tsx`)**: Replaced `RoomEnvironment` with Drei `<Environment resolution={256} frames={1}>` + mood-matched `<Lightformer>`s (no external CDN fetch).
- [x] **Shadow quality & light bleed (`src/scene/KitchenScene3D.tsx`, `src/scene/BistroRange3D.tsx`)**: Tightened `sunLight` shadow frustum, fixed oven interior `<pointLight>` bleed, and replaced 2D `ContactShadowDisk` blobs with Drei `<ContactShadows>`.
- [x] **PBR material & GLTF fixes (`src/scene/KitchenMaterials.ts`, `src/scene/RealisticModels.tsx`)**: Restored `roughness: 1.0` on `roughnessMap` materials (and `metalness: 1.0` on `brass`), bound `aoMap = roughnessMap` on Poly Haven `*_arm_1k.jpg` GLTFs, removed `mat.needsUpdate = true` from uniform tint updates, cached textures across `mood` toggles, and replaced eager `useGLTF.preload` with lazy `preloadKitchenModels()`.
- [ ] **UV stretching & placeholder geometry (`src/scene/KitchenScene3D.tsx:168-200, 820-835`, `FoodMesh3D.tsx`)**: Fix `applyBoxWorldUvs` bevel seams and wall repeat squashing; replace solid-block bowls/plate/baking dish, z-fighting liquid discs, and untextured cut-food primitives; fix non-uniform GLTF distortion on `electric_stove`, `wooden_spoon`, and `wooden_cutting_board`.
- [x] **Per-frame allocations (`src/vendor/GameFeel.js`, `src/vendor/VfxKit.js`)**: Reused module-scope scratch `Vector3`, `Color`, range tuples, and options objects in `FeedbackController.update()` and `ParticleSystem.emit()`.

---

## 4. Gameplay Mechanics, Physics & UI (`src/scene/`, `src/components/`, `src/audio/`)

- [x] **Broken oven door raycast (`src/scene/BistroRange3D.tsx`)**: Added ancestor-walking `getRangeHitRole` checking `door_top`, `Cube015`, `Cube015_1`, `handle_bottom_attachment`, and `dial_4..6`.
- [x] **Selective `react-three-rapier` physics (`src/scene/SkilletStirSystem.tsx`, `src/store/useKitchenStore.ts`)**: Integrated `@react-three/rapier` (`1.5.0`) `<Physics>` + compound skillet bowl collider + dynamic `<RigidBody>` proxy bodies for 3D drops and sauté pan tosses (double-click or `tossSkillet`), pausing automatically when settled; kept guided/kinematic controls for knife, spoon, pouring, and stove knobs.
- [x] **Skillet stirring & wall clipping (`src/scene/SkilletStirSystem.tsx`)**: Added `setPointerCapture` / `window` release listeners so drags don't drop outside `r = 0.29`; added `bowlLift` to `WholeSkilletItem` and mass-weighted cross-item collision; fixed butter melt pop-out (`32°C..52°C` smooth shrink).
- [x] **Chopping & audio desync (`src/scene/KitchenScene3D.tsx`, `src/scene/IngredientStations.tsx`)**: Fired `playChop()` on all 3 downstrokes; gated slice hint to cuttable items (`allowedCuts.length > 1`); fixed `knifeGroupRef` initial orientation and rapid-click guard; prevented `PantryBasket` fly-in replay on station switch.
- [x] **Pouring (`src/components/HoldPourButton.tsx`)**: Added `setPointerCapture`, keyboard hold (`Enter`/`Space`), idempotent `stopHolding`, and unmount `onPourEnd()` cleanup so pour VFX never gets stuck.
- [x] **Stove dials & oven capacity (`BistroRange3D.tsx`, `KitchenScene3D.tsx`, `FoodMesh3D.tsx`, `PlatingPanel.tsx`)**: Wired `dial_1` (`pan`), `dial_2`/`dial_3` (`pot`), `dial_4` (`oven`); enabled multi-item 3D oven placement in a 2D grid (`computeOvenItemLayout`); prevented liquid disc z-fighting; recomputed `platedEmulsion` on plate pours and grouped duplicate seasoning pills.
- [x] **3D-only mode & CSS overlaps (`src/App.tsx`, `src/styles/app.css`, `src/audio/kitchenAudio.ts`, `src/scene/KitchenScene3D.tsx`)**: Replaced hardcoded `top: 76px` overlays with `.creative-hud-shell` flex/grid layout (fixing `.top-bar` / `.hover-3d-pill` / `.station-dock` / `.chef-hud-pill` / `.toast-banner` overlaps), added `QuickBar3D` (`#quick-bar-3d`) for 3D-only mode when `dockOpen === false`, fixed `clearPlate` conditional reset in `useKitchenStore`, and drove `kitchenAudio.setSizzle` by `temperatureC` (`85..245°C`) & food presence with realistic chop/pour/stir SFX.
