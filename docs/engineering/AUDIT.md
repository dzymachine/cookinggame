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

- [ ] **Cut-style & thermal mass ignored (`src/sim/engine.ts:245-400`)**: `cutStyle` and `quantity` do not affect cook/burn rates (minced garlic = whole garlic; 5 onions = 1 onion).
- [ ] **Zero carryover cooking (`src/sim/engine.ts:225-231`)**: Turning burner `'off'` immediately halts cooking even at `245°C`.
- [ ] **Onion stage regression (`src/sim/engine.ts:316-340`)**: Raising heat to `med`/`high` regresses `'caramelized'` back to `'seared'`/`'golden'`; `caramProg` ignores intensity/temp.
- [ ] **Butter vs. olive oil burn rates (`src/sim/engine.ts:305-315, 373-382`)**: Butter burns slower than olive oil on `med` and never burns on `low`/`med_low`.
- [ ] **Pasta & liquid check (`src/sim/engine.ts:236-240, 351-358`)**: `hasLiquid` doesn't exclude burnt items and treats 1 tbsp lemon/tomato as boiling liquid; wet pasta never burns and liquids never evaporate.
- [ ] **Oven temp clamping (`src/sim/engine.ts:81-83, 272-291`)**: `300°F` (`0.25`) is clamped to `0.35` (same as `low` stovetop); `400°F` is excluded from `isHighHeat`.
- [ ] **Stir burn-reset exploit (`src/sim/engine.ts:151-169`, `App.tsx:471-485`)**: Spamming `#stir-btn` resets `burnProgress` even with heat `'off'`.
- [ ] **Evaluation & recipe exploits (`src/sim/engine.ts:788-811, 855-896, 958-1105`)**: `evaluateDish` awards flat flavor per array entry (pour-splitting exploit); `generateRealLifeRecipe` ignores `ActionLogEntry` and vessel type.

---

## 3. 3D Scene, Lighting, Materials & VFX (`src/scene/`, `src/vendor/`)

- [ ] **Tone mapping & post-processing (`src/scene/KitchenScene3D.tsx:1442-1456`)**: Switch from `ACESFilmicToneMapping` to `THREE.AgXToneMapping` and add `@react-three/postprocessing` (`<N8AO>`, selective `<Bloom>`, `<Vignette>`, `<ToneMapping>`).
- [ ] **Cold static IBL & sun/sky mismatch (`src/scene/KitchenScene3D.tsx:395-474`)**: Replace `RoomEnvironment` with mood-matched `<Environment>` + `<Lightformer>`s; align `sunLight` and `skyDome` sun direction; animate `skyDome.userData.update(dt)`.
- [ ] **Shadow quality & light bleed (`src/scene/KitchenScene3D.tsx:441-444, 807-812`, `src/scene/BistroRange3D.tsx:216-223`)**: Tighten `sunLight` shadow frustum (`mapSize` / smaller radius); fix unshadowed oven interior light bleeding through the stove body; replace 2D `ContactShadowDisk` decals with `<ContactShadows>`.
- [ ] **PBR material & GLTF fixes (`src/scene/KitchenMaterials.ts:48-142`, `public/models/*`)**: Stop compressing `roughnessMap` with `< 1` scalars; bind `occlusionTexture` for `*_arm_1k.jpg`; fix `mat.needsUpdate = true` in `RealisticModels.tsx:184`; stop re-fetching all 20 textures on `mood` toggle (`KitchenScene3D.tsx:477`); lazy-load GLTFs instead of eager `useGLTF.preload` (~25 MB on startup).
- [ ] **UV stretching & placeholder geometry (`src/scene/KitchenScene3D.tsx:168-200, 820-835`, `FoodMesh3D.tsx`)**: Fix `applyBoxWorldUvs` bevel seams and wall repeat squashing; replace solid-block bowls/plate/baking dish, z-fighting liquid discs, and untextured cut-food primitives; fix non-uniform GLTF distortion on `electric_stove`, `wooden_spoon`, and `wooden_cutting_board`.
- [ ] **Per-frame allocations (`src/vendor/GameFeel.js:84-98`, `VfxKit.js:442-480`)**: Eliminate `new Vector3()`/`new Color()` inside `useFrame` and `ParticleSystem.emit()`.

---

## 4. Gameplay Mechanics, Physics & UI (`src/scene/`, `src/components/`, `src/audio/`)

- [x] **Broken oven door raycast (`src/scene/BistroRange3D.tsx`)**: Added ancestor-walking `getRangeHitRole` checking `door_top`, `Cube015`, `Cube015_1`, `handle_bottom_attachment`, and `dial_4..6`.
- [ ] **Selective `react-three-rapier` physics**: Add rigid-body drop/toss/pile physics for skillet & baking dish; keep guided/kinematic controls for knife, spoon, pouring, and stove knobs.
- [ ] **Skillet stirring & wall clipping (`src/scene/SkilletStirSystem.tsx:715-727, 1037-1074`)**: Add pointer capture so drags don't drop outside `r = 0.29`; add `bowlLift` to `WholeSkilletItem` and cross-item collision; fix butter pop-out at `36°C`.
- [ ] **Chopping & audio desync (`src/scene/KitchenScene3D.tsx:627, 702-716`)**: Trigger chop audio on all 3 strokes; show slice feedback only for cuttable items; fix `ChefBlade` initial orientation and rapid-click guard.
- [ ] **Pouring (`src/components/HoldPourButton.tsx`, `KitchenScene3D.tsx:750-761`)**: Add `setPointerCapture` + unmount `onPourEnd()` cleanup so pour VFX never gets stuck; add a 3D bottle/mill prop.
- [ ] **Stove dials & oven capacity (`BistroRange3D.tsx:126-144`, `App.tsx:615-628`)**: Animate all dials; allow adding multiple items to oven via 3D click.
- [ ] **3D-only mode & CSS overlaps (`src/App.tsx:1053-1065`, `src/styles/app.css`)**: Fix `.top-bar` / `.hover-3d-pill` / `.station-dock` / `.chef-hud-pill` overlaps below `1120px`; expose 3D controls for pouring/tasting/saving when dock is closed; fix `handleClearPlate` wiping active vessel logs; fix `kitchenAudio.ts` sizzle driven by dial instead of `temperatureC`.
