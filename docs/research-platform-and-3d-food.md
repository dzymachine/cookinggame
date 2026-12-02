# Infrastructure & 3D Food Asset Research

Summary of two independent research reviews conducted for **Mise en Place**.

---

## 1. Platform Verdict: Stay Web-First (**Strong Go**)

**Recommendation:** Keep the game on the web (`React + TypeScript + Three.js [WebGL2 -> WebGPURenderer/TSL] + Web Workers/WASM + Backend API/WebSockets`). Do **not** migrate to Unity/Godot/Unreal or wrap in Tauri for performance reasons.

### Why Web Fits *Mise en Place*
- **Bounded active working set:** Even with 500+ ingredients in the database, a player only brings 10–25 active ingredients into one cooking session (~100–190 MB active VRAM with KTX2 + Meshopt — safely under iOS Safari's ~500 MB tab ceiling and effortless on desktop).
- **Zero-install "Chopped" Compete Mode:** Sharing a link gets players into timed mystery-basket battles in <3 seconds, and `src/sim/engine.ts` (pure TypeScript) can run verbatim on a Node/WebSocket server for authoritative timers and anti-cheat scoring.
- **Unbeatable Recipe Book / Print UX:** Searchable catalogs, macro breakdowns, fork lineage, and `@media print` recipe cards are dramatically faster and cleaner in React/DOM than inside native game engine UI systems.
- **Why Tauri doesn't raise 3D limits:** Tauri uses OS WebViews (`WKWebView`/`WebView2`/`WebKitGTK`), inheriting WebView memory limits and lacking Steam Overlay support.

### 5 Architectural Guardrails to Keep Scaling Smooth
1. **Keep `src/sim/` pure & renderer-agnostic** (ready for Web Workers / WASM / authoritative multiplayer).
2. **Refactor chopped food pieces in `FoodMesh3D.tsx` to `InstancedMesh` / `BatchedMesh`** (1 draw call per ingredient instead of 18+ separate mesh nodes).
3. **Standardize `GLB + Meshopt + KTX2` (`@gltf-transform/cli`) + LRU `.dispose()` VRAM cache** — WebP shrinks downloads, **not** GPU VRAM; KTX2 (UASTC normals, ETC1S albedo) cuts GPU VRAM by 4–8×.
4. **Drive cook states (`raw -> translucent -> golden -> caramelized -> seared -> burnt`) via shaders (TSL / Node Materials)** instead of duplicating GLBs per cook stage.
5. **Move recipes & dish thumbnails off `localStorage` into a real DB** *(Step 1 already complete: local SQLite DB in `server/db.mjs`; later Postgres + S3/R2)*.

---

## 2. Realistic 3D Food Objects Libraries & Pipeline

### Key Reality Check
- **No photorealistic 3D library ships matched Whole + Cut (`diced`/`minced`/`julienned`/`sliced`/`chunky`) + Cooked food states.**
- **WebGL licensing trap:** Standard Royalty-Free marketplaces (**TurboSquid**, **CGTrader**, **Poliigon**, **BlenderKit RF**) restrict serving raw unencrypted `.glb`/textures over open HTTP. Prefer **CC0 / CC-BY** sources, **Fab Standard License** (bundled app assets), or **paid-tier AI / self-scanned assets**.

### Ranked Shortlist (Three.js / WebGL-Safe)
| Rank | Library / Tool | License | Best Role in *Mise en Place* |
|---|---|---|---|
| 1 | **Poly Haven** (`polyhaven.com/models/food_kitchen`) | **CC0** | Gold-standard photogrammetry: `yellow_onion`, `lemon`, `wooden_cutting_board`, `wooden_spoon`, `pot_enamel_01`, `wine_bottles_01` (olive oil), `long_life_food` (stock carton). |
| 2 | **Sketchfab (CC0 / CC-BY filter)** | **CC0 / CC-BY 4.0** *(avoid NC/ND)* | Single-ingredient & sliced photogrammetry scans (`garlic`, `tomato`, `onion slices`, `lemon slice`). Decimate high-poly scans in Blender first. |
| 3 | **Fab / Quixel Megascans** (`fab.com`) | **Fab Standard** (engine-agnostic, free <$100k rev) | Kitchen surfaces, cookware, selected produce, and third-party food PBR texture packs (Dekogon, CGHawk). |
| 4 | **ambientCG + Google Scanned Objects** | **CC0 / CC-BY 4.0** | Seamless wood/ceramic/metal PBRs + cross-section textures (`ambientCG`) and pantry containers (`GSO`). |
| 5 | **AI Image-to-3D (Hyper3D Rodin, Meshy Pro, Tripo Pro, MIT TRELLIS.2)** or **RealityScan** | **Full ownership (paid) / MIT / Self-owned** | Fastest way to fill missing realistic heroes (`chicken_breast`, `roma_tomato`, `garlic_clove`) and custom cut-piece archetypes. |
| Ref | **KayKit Restaurant Bits / Kenney Food Kit** | **CC0** | Stylized low-poly only — great reference for multi-state (`raw/chopped/cooked/burnt`) asset layout, not photorealistic. |

### Recommended Pipeline for Our 12 MVP Ingredients
1. **Whole heroes:** Pull `yellow_onion`, `lemon`, and kitchen props from **Poly Haven (CC0)**; source `garlic` & `tomato` from **Sketchfab CC0/CC-BY**; generate `chicken_breast` and custom cross-sections via **Rodin / Meshy Pro** (or model simple forms like `butter`, `egg`, `penne pasta` directly in Blender with PBR maps).
2. **Chopped states:** Author 2–4 cut-piece archetypes offline per choppable ingredient in Blender and scatter them via **`THREE.InstancedMesh`** (60–250 tris/piece, 512px KTX2).
3. **Cooked states:** Drive `raw -> translucent -> golden -> caramelized -> seared -> burnt` continuously via a custom **`MeshPhysicalMaterial` / TSL shader** (bottom-biased Maillard noise, roughness/clearcoat curves, butter melt slump, egg white opacity transition).
4. **Optimize every GLB:**
   ```bash
   npx @gltf-transform/cli optimize input.glb output.glb \
     --compress meshopt \
     --texture-compress ktx2 \
     --texture-size 1024
   ```
