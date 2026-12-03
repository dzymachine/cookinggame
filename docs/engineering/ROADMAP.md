# Step-by-Step Engineering Roadmap

How we work:
1. User explains how a mechanic/system should look and feel.
2. Agents implement cleanly (no slop, library-first, small focused diffs) and update `AUDIT.md`, `ROADMAP.md`, and `LEARNINGS.md`.
3. Every step is verified with `npm run build`, `npm test`, and `node verify/check.mjs` (plus runtime/visual checks where applicable).

---

## Step 1 — State & Architecture Foundation (`zustand` + Clean Boundaries)
**Status:** `Done` (Verified 2026-12-03: `npm run build` 0 errors, `npm test` 20/20 passed, `node verify/check.mjs` 176 states / 0 violations)
- [x] Install `zustand` (`pmndrs/zustand`)
- [x] Create `useKitchenStore`, `useUiStore`, `useLibraryStore`
- [x] Eliminate 5 Hz `App.tsx` re-render cascade & `setState` inside `useFrame`
- [x] Decide & wire (or remove) `pot` ("Sage Stockpot") + unify `Brass Skillet` naming
- [x] Harden `src/api/client.ts` & `server/db.mjs` error handling and offline scoping

## Step 2 — Core Cooking Simulation (`src/sim/engine.ts`)
**Status:** `Done` (Verified 2026-12-03: `npm run build` 0 errors, `npm test` 30/30 passed, `node verify/check.mjs` 176 states / 232 transitions / 0 violations)
- [x] Add `cutStyle` & `quantity`/thermal mass multipliers
- [x] Add carryover cooking when burner turns off on a hot pan
- [x] Fix onion stage regression, butter vs. olive oil burn points, pasta liquid/burn, oven temp clamping, stir exploit
- [x] Fix `evaluateDish` pour-splitting exploit & wire `ActionLogEntry` into `generateRealLifeRecipe`
- [x] Update/extend `src/sim/engine.test.ts` and `verify/check.mjs`

## Step 3 — High-Res 3D Kitchen, Lighting & Post-Processing
**Status:** `Done` (Verified 2026-12-03: `npm run build` 0 errors, `npm test` 31/31 passed, `node verify/check.mjs` 176 states / 232 transitions / 0 violations, live Chrome WebGL `glErr: 0` / `59 fps`)
- [x] Install `@react-three/postprocessing` (compatible with React 18 / R3F v8 / Three 0.187)
- [x] Switch to `THREE.AgXToneMapping` + `<N8AO>`, selective `<Bloom>`, `<Vignette>`
- [x] Replace `RoomEnvironment` + `ContactShadowDisk` with `@react-three/drei` `<Environment>`/`<Lightformer>` & `<ContactShadows>`
- [x] Fix `sunLight` shadow frustum, oven light bleed, `door_top` raycast (`Cube015`), PBR `roughness: 1` + AO maps, and mood-toggle texture reloads
- [x] Trim `src/vendor/` unused code & eliminate per-frame allocations

## Step 4 — Hands-On Mechanics & Selective Physics (`react-three-rapier`)
**Status:** `Done` (Verified 2026-12-03: `npm run build` 0 errors, `npm test` 34/34 passed, `node verify/check.mjs` 176 states / 232 transitions / 0 violations)
- [x] Evaluate & install `pmndrs/react-three-rapier` for vessel drops, pan tossing/flipping, and natural piling
- [x] Fix `SkilletStirSystem` pointer capture, `WholeSkilletItem` bowl lift, cross-item collisions, butter melt curve
- [x] Upgrade chopping (`ChefBlade`), pouring (`HoldPourButton` + 3D spout/mill), oven multi-item placement, and interactive plating

## Step 5 — Audio Sync, Responsive HUD & Polish
**Status:** `Done` (Verified 2026-12-03: `npm run build` 0 errors, `npm test` 34/34 passed, `node verify/check.mjs` 176 states / 232 transitions / 0 violations)
- [x] Drive `kitchenAudio.ts` sizzle by `temperatureC` & moisture, sync all 3 chop strokes, differentiate dry/wet pours
- [x] Fix CSS overlaps (`top-bar`, `station-dock`, `chef-hud-pill`, `toast-banner`) and 3D-only mode controls
- [x] Configure Vite manual chunking to resolve the `1.28 MB` bundle-size warning
