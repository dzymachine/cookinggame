# Engineering Learnings & Anti-Slop Rules

A living log of architectural decisions, Three.js/R3F gotchas, and repo-specific lessons discovered while building this project.

---

## Anti-Slop Rules (Always Enforce)
1. **Never call React `setState` inside `useFrame`.** Read state via `store.getState()` and mutate refs/uniforms/matrices directly.
2. **Keep `src/sim/` pure TypeScript with zero npm/React/Three imports.** `verify/check.mjs` strips TS types and runs `src/sim/engine.ts` directly in Node.
3. **Never allocate `new THREE.Vector3()` / `new THREE.Color()` inside `useFrame` or hot emitters.** Reuse module-level scratch objects.
4. **Never set `mat.needsUpdate = true` just for `color` or `roughness` changes.** That triggers shader recompilation; only set it when changing material structure/maps.
5. **Use libraries before hand-rolling:** `@react-three/drei`, `zustand`, `@react-three/postprocessing`, and `react-three-rapier` replace custom boilerplate.

---

## Codebase Gotchas Discovered in Baseline Audit (2026-12-02)
- **`electric_stove.gltf` door naming:** Node `door_top` has multi-primitive child meshes named `Cube015` and `Cube015_1` by `GLTFLoader`. Raycast handlers checking `e.object.name === 'door_top'` fail silently; check ancestors or mesh names.
- **`KitchenMaterials.ts` roughness compression:** Multiplying a `roughnessMap` by `roughness < 1` compresses the authored PBR micro-roughness range toward uniform gloss. Keep `roughness: 1` when using `roughnessMap`s.
- **Poly Haven `*_arm_1k.jpg` maps:** The GLTF files bind `metallicRoughnessTexture` without `occlusionTexture`, so `aoMap` stays `null` unless wired explicitly.
- **`ACESFilmicToneMapping` vs `AgXToneMapping`:** ACES desaturates warm food colors (egg yolk, butter, lemon, caramel, brass). `THREE.AgXToneMapping` preserves hue saturation at high luminance.
- **Drei `<Environment>` offline safety:** Avoid `preset="..."` in Drei `<Environment>` (fetches HDRIs from external CDN); use declarative `<Lightformer>` children inside `<Environment resolution={256} frames={1}>` for zero-network, mood-synced reflections.
- **`verify/check.mjs` import assumption:** Uses a regex to strip `import ... from './types'` before `stripTypeScriptTypes`. Keep `src/sim/` imports clean and single-statement.

---

## Step 1 Learnings (2026-12-03)
- **Zustand + R3F visual equality selectors:** Using `useStoreWithEqualityFn` for `pan.items`/`pot.items`/`oven.items` (comparing structural visual fields rather than continuous `cookProgress` floats) prevents 60 Hz React re-renders in `KitchenScene3D` while `useFrame` reads `useKitchenStore.getState()` directly.
- **Keep `src/sim/` framework-free:** `useKitchenStore` imports `src/sim/engine.ts`, never the reverse, so `vitest` and `node verify/check.mjs` continue running in Node without React/Zustand/Three.

---

## Step 2 Learnings (2026-12-03)
- **UI doneness tracking vs. physical smoke point:** `isTrackedCookingIngredient('olive_oil')` stays `false` so UI panels don't clutter with oil doneness rows, while `stepVessel` still simulates `olive_oil` heating and smoke/burn thresholds (skipping only seasonings and `lemon`).
- **Aggregating by `defId` in `evaluateDish`:** Scoring per array entry creates a pour-splitting exploit; always aggregate quantities/grams by `defId` before computing flavor, macros, and penalties.

---

## Step 3 Learnings (2026-12-03)
- **Screenshot capture with `EffectComposer`:** When `<EffectComposer>` is active, `gl.render` alone bypasses post-processing; render through `composerRef.current.render()` before `toDataURL()` so screenshots preserve AgX tone mapping, AO, and Bloom.
- **Module-level texture caching on mood switch:** Disposing only `MeshStandardMaterial`s while keeping `THREE.Texture` instances cached in a `Map` eliminates re-fetching/re-decoding 20 1K JPEGs on every lighting mood toggle.

---

## Step 4 Learnings (2026-12-03)
- **Hybrid Rapier + kinematic spoon stirring:** Using `@react-three/rapier` (`1.5.0`) `<Physics>` inside `<Suspense>` for 3D drops and sauté pan tosses—while keeping the spoon kinematic/analytical (`useBeforePhysicsStep` soft velocity coupling, no rigid spoon collider) and pausing `<Physics>` once settled—gives realistic 3D arcs without explosive tunneling.
- **Pointer capture for 3D drags & hold buttons:** Both `SkilletStirSystem` and `HoldPourButton` need `setPointerCapture` + `window` `pointerup`/`pointercancel` listeners (and unmount cleanup in `HoldPourButton`) so fast mouse movement never drops drags or leaves pour VFX stuck.

---

## Step 5 Learnings (2026-12-03)
- **Vite 8 / Rolldown chunk splitting:** Use `build.rolldownOptions.output.codeSplitting.groups` with priority-ordered groups and a `vendor` catch-all (`priority: 10`) so vendor chunks stay acyclic and the app entry chunk (`index`) drops from `3.7 MB` to `251 kB` (`73 kB` gzip).
- **Web Audio SFX allocation:** Share a single pre-generated 1s white-noise `AudioBuffer` in `KitchenAudioEngine` with randomized start offsets for chop transients, dry spice ticks, and stir swishes instead of allocating buffers per sound event.

---

## Egg DAG, Dish Transform Rules & Cleanup (2026-12-04)
- **Form DAG + Multiset Term-Rewriting (`src/sim/engine.ts`):** Separating physical `ItemForm` (`intact` → `yolk_broken` → `whisked` → `scrambled` / `omelette`) from thermal `CookStage` and rewriting compatible pan items into a composite `KitchenItem` with `constituents` lets `evaluateDish`, `generateRealLifeRecipe`, and `PlatedDish3D` treat an omelette as a single hero dish while preserving full ingredient nutrition and flavor.
- **Vendor Dead-Code Pruning:** Removing unused shooter/terrain/weapon exports from `src/vendor/` (`VisualKit.js`, `VfxKit.js`, `GameFeel.js`) cut **2,841 lines (-111 KB)** of dead code without affecting runtime or tests.

---

## DAG Studio & Unchanging Stovetop Navigation Rules (2026-12-04)
- **JSON-Backed Culinary Graph (`src/sim/culinaryGraph.json` + `src/sim/culinaryGraph.ts`):** Keeping the Form DAG and `dishTransformRules` in `culinaryGraph.json` with a pure-TS Kahn/DFS cycle validator (`validateCulinaryGraph`) lets `@xyflow/react` (`DagStudio.tsx`) edit and save rules via `PUT /api/dev/culinary-graph` while mathematically guaranteeing irreversibility.
- **Unchanging Stovetop & Pantry UX Rules:**
  - Pantry clicks always stack (`addToBasket`), never toggle-remove.
  - At the stovetop, basket ingredients appear in `#stove-ingredient-bar` at the bottom; clicking the skillet only stirs (`stir('pan')`) and never auto-drops basket items.
  - Right-sidebar pour/sprinkle buttons are removed at the stove (use the 3D bottles/lemons/spice rack directly).
  - Cook time is tracked at the whole-vessel level (`VesselState.cookedSec`), not per individual ingredient.
