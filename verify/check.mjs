// Formal explicit-state property checker for Mise en Place cooking simulation.
// Loads the real pure TypeScript modules from src/sim/ directly from cwd so
// every check runs against the live product code (including planted-defect clones).
//
// Usage:
//   node verify/check.mjs [--only <all|time-scale|caramelize-and-burn|replace-and-burnt-bits|macros-and-score>]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';

const onlyArgIdx = process.argv.indexOf('--only');
const ONLY = onlyArgIdx >= 0 ? process.argv[onlyArgIdx + 1] : 'all';

// ---- Load live TypeScript implementation from cwd (zero dependencies) ----
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-verify-'));
function cleanup() {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}
process.on('exit', cleanup);

function transpileFile(relPath, outName, rewriteImports = {}) {
  const fullPath = path.join(process.cwd(), relPath);
  let src = fs.readFileSync(fullPath, 'utf8');
  // Strip pure type-only import blocks referencing ./types so ESM loads cleanly
  src = src.replace(/import\s*\{[^}]*\}\s*from\s*['"]\.\/types['"];?/g, '');
  let outputText = stripTypeScriptTypes(src);
  for (const [from, to] of Object.entries(rewriteImports)) {
    outputText = outputText.replaceAll(from, to);
  }
  const dest = path.join(tmpDir, outName);
  fs.writeFileSync(dest, outputText, 'utf8');
  return pathToFileURL(dest).href;
}

fs.copyFileSync(
  path.join(process.cwd(), 'src/sim/culinaryGraph.json'),
  path.join(tmpDir, 'culinaryGraph.json')
);
transpileFile('src/sim/ingredients.ts', 'ingredients.mjs');
transpileFile('src/sim/culinaryGraph.ts', 'culinaryGraph.mjs');
const engineUrl = transpileFile('src/sim/engine.ts', 'engine.mjs', {
  "'./ingredients'": "'./ingredients.mjs'",
  '"./ingredients"': '"./ingredients.mjs"',
  "'./culinaryGraph'": "'./culinaryGraph.mjs'",
  '"./culinaryGraph"': '"./culinaryGraph.mjs"',
});
const sim = await import(engineUrl);

// ---- Helper: discretize vessel state into a finite, exact state space ----
// We step real functions (createVessel, createItem, addItemToVessel, setVesselHeat,
// stepVessel, replaceVessel, evaluateDish) and project onto exact discrete steps
// so explicit-state BFS visits 100% of reachable states exhaustively.
const MAX_COOK_TICKS = 10;

function runEngineFromState(s) {
  let pan = sim.createVessel('pan', 'v_pan', 'Skillet');
  pan = sim.setVesselHeat(pan, s.heat);
  if (s.hasButter) {
    pan = sim.addItemToVessel(pan, sim.createItem('butter', 2, 'whole', 'b'));
  }
  if (s.hasOnion) {
    pan = sim.addItemToVessel(pan, sim.createItem('yellow_onion', 1, 'diced', 'o'));
  }
  for (let t = 0; t < s.ticks; t++) {
    // Each discrete tick = 3s real @ 5x user speed (75s real-life onion time per tick)
    // Use 2 ticks per discrete model step (150s real-life onion time per model step)
    pan = sim.stepVessel(pan, 3, 5);
    pan = sim.stepVessel(pan, 3, 5);
  }
  return pan;
}

function makeModelState(s, pan) {
  const onion = pan.items.find((i) => i.defId === 'yellow_onion');
  const butter = pan.items.find((i) => i.defId === 'butter');
  return {
    ...s,
    onionStage: onion ? onion.stage : 'none',
    butterStage: butter ? butter.stage : 'none',
    hasBurntBits: pan.hasBurntBits,
    burntLevel: Number(pan.burntLevel.toFixed(2)),
    tempC: Math.round(pan.temperatureC),
  };
}

// ---- Explicit-State BFS Checker ----
const canon = (v) =>
  JSON.stringify(v, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((k) => [k, item[k]]))
      : item
  );

const actions = [
  {
    name: 'add-onion',
    pre: (s) => !s.plated && !s.hasOnion && s.ticks === 0,
    apply: (s) => {
      const next = { ...s, hasOnion: true };
      return makeModelState(next, runEngineFromState(next));
    },
  },
  {
    name: 'add-butter',
    pre: (s) => !s.plated && !s.hasButter && s.ticks === 0,
    apply: (s) => {
      const next = { ...s, hasButter: true };
      return makeModelState(next, runEngineFromState(next));
    },
  },
  {
    name: 'set-heat',
    params: () => ['low', 'high'],
    pre: (s, heat) => !s.plated && s.heat === 'off' && s.hasOnion && (heat === 'low' || heat === 'high'),
    apply: (s, heat) => {
      const next = { ...s, heat };
      return makeModelState(next, runEngineFromState(next));
    },
  },
  {
    name: 'cook-step',
    pre: (s) => !s.plated && s.heat !== 'off' && s.ticks < MAX_COOK_TICKS,
    apply: (s) => {
      const next = { ...s, ticks: s.ticks + 1 };
      return makeModelState(next, runEngineFromState(next));
    },
  },
  {
    name: 'pause-noop',
    pre: (s) => !s.plated && s.heat !== 'off' && s.ticks === 1,
    apply: (s) => {
      const pan = runEngineFromState(s);
      const paused = sim.stepVessel(pan, 10, 0);
      if (paused !== pan) {
        throw new Error('stepVessel with userTimeScale === 0 mutated or cloned state instead of no-op');
      }
      return s;
    },
  },
  {
    name: 'replace-pan',
    pre: (s) => !s.plated && s.hasBurntBits,
    apply: (s) => {
      const pan = runEngineFromState(s);
      const fresh = sim.replaceVessel(pan);
      if (
        fresh.items.length !== 0 ||
        fresh.hasBurntBits !== false ||
        fresh.burntLevel !== 0 ||
        fresh.temperatureC !== 22
      ) {
        throw new Error('replaceVessel failed to reset items, burnt bits, or temperature');
      }
      return {
        hasOnion: false,
        hasButter: false,
        heat: 'off',
        ticks: 0,
        plated: false,
        onionStage: 'none',
        butterStage: 'none',
        hasBurntBits: fresh.hasBurntBits,
        burntLevel: fresh.burntLevel,
        tempC: fresh.temperatureC,
        replaced: true,
      };
    },
  },
  {
    name: 'plate-dish',
    pre: (s) => !s.plated && s.hasOnion && s.ticks > 0,
    apply: (s) => {
      const pan = runEngineFromState(s);
      const ev = sim.evaluateDish(pan.items, pan.hasBurntBits);
      const recipe = sim.generateRealLifeRecipe([], pan.items);
      return {
        ...s,
        plated: true,
        score: ev.score,
        bitter: ev.flavor.bitter,
        hasBurntNote: ev.chefNotes.some((n) => n.toLowerCase().includes('burnt')),
        macrosOk: Object.values(ev.macros).every((v) => Number.isFinite(v) && v >= 0),
        recipeHasSteps: recipe.steps.length > 0 && recipe.ingredients.length > 0,
      };
    },
  },
];

// Explore state graph exhaustively
const init = {
  hasOnion: false,
  hasButter: false,
  heat: 'off',
  ticks: 0,
  plated: false,
  onionStage: 'none',
  butterStage: 'none',
  hasBurntBits: false,
  burntLevel: 0,
  tempC: 22,
  replaced: false,
};

const states = [];
const out = [];
const parent = [];
const seen = new Map();

function discover(state, from, label) {
  const key = canon(state);
  if (seen.has(key)) return seen.get(key);
  const idx = states.length;
  seen.set(key, idx);
  states.push(state);
  out.push([]);
  parent.push(from === null ? null : [from, label]);
  return idx;
}

const pathTo = (idx) => {
  const steps = [];
  for (let at = idx; parent[at]; at = parent[at][0]) {
    steps.unshift(parent[at][1]);
  }
  return steps;
};

discover(init, null, null);
const failures = [];
let transitionCount = 0;

for (let i = 0; i < states.length; i++) {
  const s = states[i];
  for (const act of actions) {
    const params = act.params ? act.params(s) : [undefined];
    for (const p of params) {
      if (!act.pre(s, p)) continue;
      const label = p === undefined ? act.name : `${act.name}(${p})`;
      try {
        const next = act.apply(s, p);
        const toIdx = discover(next, i, label);
        out[i].push({ to: toIdx, label });
        transitionCount++;
      } catch (err) {
        failures.push({
          group: act.name === 'replace-pan' ? 'replace-and-burnt-bits' : 'time-scale',
          check: `guard:${act.name}`,
          message: err.message,
          steps: [...pathTo(i), label],
        });
      }
    }
  }
}

// ---- Property Group 1: Smart Time Scaling & Pause Preconditions ----
if (ONLY === 'all' || ONLY === 'time-scale') {
  const quickMult = sim.getBaselineTimeMultiplier(60);
  const boundaryLow = sim.getBaselineTimeMultiplier(179);
  const boundaryHigh = sim.getBaselineTimeMultiplier(180);
  const longMult = sim.getBaselineTimeMultiplier(360);
  if (quickMult !== 1 || boundaryLow !== 1 || boundaryHigh !== 5 || longMult !== 5) {
    failures.push({
      group: 'time-scale',
      check: 'post:time-multiplier-rule',
      message: `expected (1,1,5,5) for (60,179,180,360), got (${quickMult},${boundaryLow},${boundaryHigh},${longMult})`,
      steps: ['getBaselineTimeMultiplier'],
    });
  }
  // Invalid createItem guards
  let rejectedBadQty = false;
  try {
    sim.createItem('yellow_onion', 0);
  } catch {
    rejectedBadQty = true;
  }
  if (!rejectedBadQty) {
    failures.push({
      group: 'time-scale',
      check: 'guard:create-positive-qty',
      message: 'createItem accepted quantity 0 instead of throwing',
      steps: ['createItem("yellow_onion", 0)'],
    });
  }
}

// ---- Property Group 2: Caramelization vs High-Heat Burn (Invariants + Liveness) ----
if (ONLY === 'all' || ONLY === 'caramelize-and-burn') {
  // Invariant: dry onion on high heat NEVER enters caramelized
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    if (s.heat === 'high' && !s.hasButter && s.onionStage === 'caramelized') {
      failures.push({
        group: 'caramelize-and-burn',
        check: 'inv:high-heat-never-caramelizes',
        message: 'yellow_onion caramelised on high heat without fat',
        steps: pathTo(i),
      });
      break;
    }
  }

  // Liveness: butter + onion on low heat reaches caramelized
  const canReach = (predicate) => {
    const ok = new Set();
    for (let i = 0; i < states.length; i++) {
      if (predicate(states[i])) ok.add(i);
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < states.length; i++) {
        if (ok.has(i)) continue;
        if (out[i].some((e) => ok.has(e.to))) {
          ok.add(i);
          changed = true;
        }
      }
    }
    return ok;
  };

  const reachesCaramel = canReach((s) => s.onionStage === 'caramelized' && !s.hasBurntBits);
  const lowButterStart = states.findIndex(
    (s) => s.hasOnion && s.hasButter && s.heat === 'low' && s.ticks === 0
  );
  if (lowButterStart < 0 || !reachesCaramel.has(lowButterStart)) {
    failures.push({
      group: 'caramelize-and-burn',
      check: 'live:butter-low-caramelizes',
      message: 'butter + yellow_onion on low heat never reached caramelized without burning',
      steps: lowButterStart >= 0 ? pathTo(lowButterStart) : ['init'],
    });
  }

  const reachesBurn = canReach((s) => s.onionStage === 'burnt' && s.hasBurntBits);
  const highDryStart = states.findIndex(
    (s) => s.hasOnion && !s.hasButter && s.heat === 'high' && s.ticks === 0
  );
  if (highDryStart < 0 || !reachesBurn.has(highDryStart)) {
    failures.push({
      group: 'caramelize-and-burn',
      check: 'live:high-heat-burns',
      message: 'yellow_onion on high heat without fat never reached burnt',
      steps: highDryStart >= 0 ? pathTo(highDryStart) : ['init'],
    });
  }
}

// ---- Property Group 3: Burnt Bits Monotonicity & Replace Pan ----
if (ONLY === 'all' || ONLY === 'replace-and-burnt-bits') {
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    if (s.onionStage === 'burnt' && !s.hasBurntBits) {
      failures.push({
        group: 'replace-and-burnt-bits',
        check: 'inv:burnt-sets-flag',
        message: 'item reached burnt stage without setting vessel.hasBurntBits',
        steps: pathTo(i),
      });
      break;
    }
    if (s.plated && s.hasBurntBits && (s.bitter <= 0 || !s.hasBurntNote)) {
      failures.push({
        group: 'replace-and-burnt-bits',
        check: 'inv:burnt-adds-bitter-and-note',
        message: 'plated dish with burnt bits lacked bitter flavor > 0 or burnt chef note',
        steps: pathTo(i),
      });
      break;
    }
  }
  const hasReplacedState = states.some((s) => s.replaced && !s.hasBurntBits);
  if (!hasReplacedState) {
    failures.push({
      group: 'replace-and-burnt-bits',
      check: 'post:replace-clears-pan',
      message: 'replace-pan transition never cleared burnt bits',
      steps: ['init'],
    });
  }
}

// ---- Property Group 4: Macros, Score Bounds & Dual Recipe Export ----
if (ONLY === 'all' || ONLY === 'macros-and-score') {
  let platedChecked = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    if (!s.plated) continue;
    platedChecked++;
    if (!s.macrosOk) {
      failures.push({
        group: 'macros-and-score',
        check: 'inv:macros-non-negative',
        message: 'evaluateDish returned negative or non-finite macros',
        steps: pathTo(i),
      });
      break;
    }
    if (!Number.isInteger(s.score) || s.score < 0 || s.score > 100) {
      failures.push({
        group: 'macros-and-score',
        check: 'inv:score-in-range',
        message: `score out of [0, 100] integer range: ${s.score}`,
        steps: pathTo(i),
      });
      break;
    }
    if (!s.recipeHasSteps) {
      failures.push({
        group: 'macros-and-score',
        check: 'post:recipe-non-empty',
        message: 'generateRealLifeRecipe emitted empty ingredients or steps for plated dish',
        steps: pathTo(i),
      });
      break;
    }
  }
  if (platedChecked === 0) {
    failures.push({
      group: 'macros-and-score',
      check: 'coverage:plated-states',
      message: 'no plated states were explored',
      steps: ['init'],
    });
  }
}

const relevantFailures =
  ONLY === 'all' ? failures : failures.filter((f) => f.group === ONLY);

if (relevantFailures.length > 0) {
  for (const f of relevantFailures) {
    console.log(`FAIL  ${f.check}. ${f.message}. Steps: ${f.steps.join(', ')}`);
  }
  console.log(
    `summary: ${relevantFailures.length} failed, exhaustive over ${states.length} states, ${transitionCount} transitions`
  );
  process.exit(1);
}

console.log(
  `pass  ${ONLY}. exhaustive over ${states.length} states, ${transitionCount} transitions, 0 violations`
);
process.exit(0);
