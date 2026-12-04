import culinaryGraphJson from './culinaryGraph.json' with { type: 'json' };
import {
  canStirAdvanceForm,
  getInitialFormForIngredient,
  getSortedDishTransformRules,
  matchesStirCondition,
  resolveCookFormTransition,
  resolveStirFormTransition,
  type CulinaryGraph,
  type DishTransformRule,
} from './culinaryGraph';
import { INGREDIENTS } from './ingredients';
import {
  ActionLogEntry,
  CookStage,
  CutStyle,
  DishEvaluation,
  DishMacros,
  FlavorProfile,
  HeatLevel,
  IngredientDef,
  ItemForm,
  KitchenItem,
  OvenTemp,
  RealLifeRecipe,
  TimeScale,
  VesselEmulsion,
  VesselState,
  VesselType,
} from './types';

export const CULINARY_GRAPH = culinaryGraphJson as CulinaryGraph;

export const HEAT_LABELS: Record<HeatLevel, string> = {
  off: 'Off',
  low: 'Low',
  med_low: 'Med-Low',
  med: 'Medium',
  med_high: 'Med-High',
  high: 'High',
};

export const HEAT_ORDER: HeatLevel[] = [
  'off',
  'low',
  'med_low',
  'med',
  'med_high',
  'high',
];

export const OVEN_TEMPS: OvenTemp[] = [0, 300, 350, 400, 450];

export const STAGE_LABELS: Record<CookStage, string> = {
  raw: 'Raw',
  warming: 'Warming',
  melted: 'Melted',
  translucent: 'Translucent',
  golden: 'Golden',
  seared: 'Seared',
  caramelized: 'Caramelized',
  al_dente: 'Al Dente',
  cooked_through: 'Cooked Through',
  reduced: 'Reduced',
  overcooked: 'Overcooked',
  burnt: 'Burnt',
};

export const HEAT_TEMP_C: Record<HeatLevel, number> = {
  off: 22,
  low: 115,
  med_low: 140,
  med: 170,
  med_high: 205,
  high: 245,
};

export const OVEN_TEMP_C: Record<OvenTemp, number> = {
  0: 22,
  300: 149,
  350: 177,
  400: 204,
  450: 232,
};

/**
 * Main cooking ingredients are tracked with doneness stages and timers while cooking.
 * Seasonings (salt, pepper, future spices), cooking oils, and lemon juice still affect
 * heat transfer, emulsion, flavor balance, macros, and exported recipes, but are not
 * tracked as separate doneness rows during cooking.
 */
export function isTrackedCookingIngredient(defId: string): boolean {
  const def = INGREDIENTS[defId];
  if (!def) return false;
  if (def.category === 'seasoning') return false;
  if (defId === 'olive_oil' || defId === 'lemon') return false;
  return true;
}

/**
 * Quick-cooking ingredients (< 3 real-life minutes) run at 1:1 real-time baseline.
 * Longer-cooking ingredients (>= 3 real-life minutes) run 5x faster baseline,
 * stacking with the user's 1x/2x/5x speed control.
 */
export function getBaselineTimeMultiplier(idealRealCookSec: number): number {
  return idealRealCookSec < 180 ? 1 : 5;
}

export function getHeatIntensity(vessel: VesselState): number {
  if (vessel.type === 'baking_dish') {
    if (vessel.ovenTemp === 0) return 0;
    return (vessel.ovenTemp - 250) / 200; // 300F -> 0.25, 450F -> 1.0
  }
  switch (vessel.heatLevel) {
    case 'off':
      return 0;
    case 'low':
      return 0.35;
    case 'med_low':
      return 0.52;
    case 'med':
      return 0.75;
    case 'med_high':
      return 1.05;
    case 'high':
      return 1.45;
  }
}

export function createVessel(
  type: VesselType,
  id: string,
  name: string
): VesselState {
  return {
    id,
    type,
    name,
    heatLevel: 'off',
    ovenTemp: 0,
    temperatureC: 22,
    items: [],
    hasBurntBits: false,
    burntLevel: 0,
    mixProgress: 0,
    stirCount: 0,
    cookedSec: 0,
    elapsedSec: 0,
    lastStirSec: 0,
  };
}

export function addItemToVessel(
  vessel: VesselState,
  item: KitchenItem
): VesselState {
  return {
    ...vessel,
    items: [...vessel.items, item],
  };
}

export function setVesselHeat(
  vessel: VesselState,
  heatLevel: HeatLevel
): VesselState {
  return {
    ...vessel,
    heatLevel,
  };
}

export function setVesselOvenTemp(
  vessel: VesselState,
  ovenTemp: OvenTemp
): VesselState {
  return {
    ...vessel,
    ovenTemp,
  };
}

export const CUT_COOK_MULT: Record<CutStyle, number> = {
  whole: 1.0,
  chunky: 1.12,
  sliced: 1.25,
  julienned: 1.3,
  diced: 1.35,
  minced: 1.65,
};

export function stirVessel(
  vessel: VesselState,
  amount = 0.22,
  graph: CulinaryGraph = CULINARY_GRAPH
): VesselState {
  if (vessel.items.length === 0) return vessel;
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0.22;
  const prevMix = Number.isFinite(vessel.mixProgress) ? vessel.mixProgress : 0;
  const prevCount = Number.isFinite(vessel.stirCount) ? vessel.stirCount : 0;
  const canPreventBurn =
    vessel.temperatureC >= 55 &&
    (vessel.type === 'baking_dish'
      ? vessel.ovenTemp > 0
      : vessel.heatLevel !== 'off');
  return {
    ...vessel,
    mixProgress: Math.min(1, Math.max(0, prevMix + safeAmount)),
    stirCount: prevCount + 1,
    lastStirSec: vessel.elapsedSec ?? 0,
    items: vessel.items.map((item) => {
      const nextBurnProgress =
        item.stage === 'burnt' || !canPreventBurn
          ? item.burnProgress
          : Math.max(0, item.burnProgress - 0.06);

      const canWhisk = canStirAdvanceForm(
        graph,
        item.defId,
        item.form,
        item.cookProgress,
        item.stage
      );

      if (!canWhisk) {
        return nextBurnProgress === item.burnProgress
          ? item
          : { ...item, burnProgress: nextBurnProgress };
      }

      const nextWhisk = Math.min(
        1,
        (item.whiskProgress ?? 0) + Math.max(0.18, safeAmount * 1.1)
      );
      const nextForm = resolveStirFormTransition(
        graph,
        item.defId,
        item.form,
        nextWhisk,
        item.cookProgress
      ) as ItemForm | undefined;

      return {
        ...item,
        burnProgress: nextBurnProgress,
        whiskProgress: nextWhisk,
        form: nextForm,
      };
    }),
  };
}

export function replaceVessel(vessel: VesselState): VesselState {
  return {
    ...vessel,
    items: [],
    hasBurntBits: false,
    burntLevel: 0,
    temperatureC: 22,
    mixProgress: 0,
    stirCount: 0,
    cookedSec: 0,
    elapsedSec: 0,
    lastStirSec: 0,
  };
}

export function createItem(
  defId: string,
  quantity: number,
  cutStyle: CutStyle = 'whole',
  idSuffix?: string
): KitchenItem {
  const def = INGREDIENTS[defId];
  if (!def) {
    throw new Error(`Unknown ingredient: ${defId}`);
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error(`Quantity must be positive, received: ${quantity}`);
  }
  const grams = Number((quantity * def.gramsPerUnit).toFixed(1));
  const initialForm = getInitialFormForIngredient(CULINARY_GRAPH, defId) as
    | ItemForm
    | undefined;
  return {
    id: `${defId}_${Date.now()}_${idSuffix ?? Math.random().toString(36).slice(2, 7)}`,
    defId,
    quantity: Number(quantity.toFixed(2)),
    grams: Math.max(0.1, grams),
    cutStyle,
    stage: 'raw',
    cookProgress: 0,
    caramelizeProgress: 0,
    burnProgress: 0,
    temperatureC: 20,
    lastHeatLevel: 'off',
    form: initialForm,
    whiskProgress: 0,
  };
}

function matchesDishRule(
  vessel: VesselState,
  rule: DishTransformRule,
  timeSinceStir: number
): boolean {
  if (
    rule.vesselTypes.length > 0 &&
    !rule.vesselTypes.includes(vessel.type)
  ) {
    return false;
  }
  if (
    !matchesStirCondition(
      rule.stirCondition,
      timeSinceStir,
      vessel.stirCount ?? 0
    )
  ) {
    return false;
  }
  if (rule.required.length === 0) return false;

  for (const req of rule.required) {
    const minCount = req.minCount ?? 1;
    const count = vessel.items.filter(
      (item) =>
        item.defId === req.defId &&
        item.stage !== 'burnt' &&
        item.cookProgress >= rule.minCookProgress &&
        (req.form === undefined || item.form === req.form)
    ).length;
    if (count < minCount) {
      return false;
    }
  }
  return true;
}

function isItemCompatibleWithRule(
  item: KitchenItem,
  rule: DishTransformRule
): boolean {
  if (item.stage === 'burnt') return false;
  if (rule.excludeIds.includes(item.defId)) return false;

  const matchingReqs = rule.required.filter((r) => r.defId === item.defId);
  if (matchingReqs.length > 0) {
    return matchingReqs.some(
      (r) => r.form === undefined || item.form === r.form
    );
  }

  const def = INGREDIENTS[item.defId];
  if (!def) return false;
  return (
    rule.absorbTags.includes('*') || rule.absorbTags.includes(def.category)
  );
}

function executeDishRule(
  vessel: VesselState,
  rule: DishTransformRule
): VesselState {
  const mode =
    rule.mode ?? (rule.absorbTags.length > 0 ? 'composite' : 'in_place');
  const resultDefId = rule.resultDefId ?? rule.required[0]?.defId;
  if (!resultDefId) return vessel;
  const resultForm = rule.resultForm as ItemForm;

  if (mode === 'in_place') {
    return {
      ...vessel,
      items: vessel.items.map((item) => {
        const isTriggerItem =
          item.stage !== 'burnt' &&
          item.cookProgress >= rule.minCookProgress &&
          rule.required.some(
            (req) =>
              req.defId === item.defId &&
              (req.form === undefined || item.form === req.form)
          );
        return isTriggerItem ? { ...item, form: resultForm } : item;
      }),
    };
  }

  const absorbedItems: KitchenItem[] = [];
  const remainingItems: KitchenItem[] = [];
  let insertAt = -1;

  for (const item of vessel.items) {
    if (isItemCompatibleWithRule(item, rule)) {
      if (insertAt < 0) insertAt = remainingItems.length;
      absorbedItems.push(item);
    } else {
      remainingItems.push(item);
    }
  }

  const leadCandidates = absorbedItems.filter((i) => i.defId === resultDefId);
  const anchorPool = leadCandidates.length > 0 ? leadCandidates : absorbedItems;
  if (anchorPool.length === 0) return vessel;

  const leadItem = anchorPool.reduce(
    (best, cur) => (cur.cookProgress > best.cookProgress ? cur : best),
    anchorPool[0]
  );
  const totalLeadQty = Number(
    anchorPool.reduce((sum, e) => sum + e.quantity, 0).toFixed(2)
  );
  const totalGrams = Number(
    absorbedItems.reduce((sum, i) => sum + i.grams, 0).toFixed(1)
  );
  const maxWhiskProgress = anchorPool.reduce(
    (max, e) => Math.max(max, e.whiskProgress ?? 1),
    0
  );

  const compositeItem: KitchenItem = {
    id: leadItem.id,
    defId: resultDefId,
    quantity: totalLeadQty,
    grams: Math.max(0.1, totalGrams),
    cutStyle: 'whole',
    stage: leadItem.stage,
    cookProgress: leadItem.cookProgress,
    caramelizeProgress: leadItem.caramelizeProgress,
    burnProgress: leadItem.burnProgress,
    temperatureC: leadItem.temperatureC,
    lastHeatLevel: leadItem.lastHeatLevel,
    form: resultForm,
    whiskProgress: maxWhiskProgress,
    constituents: absorbedItems,
  };

  const nextItems = [...remainingItems];
  nextItems.splice(Math.max(0, insertAt), 0, compositeItem);

  return {
    ...vessel,
    items: nextItems,
  };
}

export function applyDishTransformRules(
  vessel: VesselState,
  graph: CulinaryGraph = CULINARY_GRAPH
): VesselState {
  const timeSinceStir = (vessel.elapsedSec ?? 0) - (vessel.lastStirSec ?? 0);
  let next = vessel;
  for (const rule of getSortedDishTransformRules(graph)) {
    if (matchesDishRule(next, rule, timeSinceStir)) {
      next = executeDishRule(next, rule);
    }
  }
  return next;
}

export function stepVessel(
  vessel: VesselState,
  dtRealSec: number,
  userTimeScale: TimeScale
): VesselState {
  if (userTimeScale === 0 || dtRealSec <= 0) return vessel;
  if (
    vessel.items.length === 0 &&
    vessel.heatLevel === 'off' &&
    (vessel.ovenTemp ?? 0) === 0 &&
    Math.abs(vessel.temperatureC - 22) < 0.05 &&
    !vessel.hasBurntBits &&
    vessel.burntLevel === 0 &&
    vessel.mixProgress === 0 &&
    vessel.stirCount === 0 &&
    (vessel.cookedSec ?? 0) === 0
  ) {
    return vessel;
  }

  const dtSim = dtRealSec * userTimeScale;
  const nextElapsedSec = (vessel.elapsedSec ?? 0) + dtSim;
  const isOff =
    vessel.type === 'baking_dish'
      ? vessel.ovenTemp === 0
      : vessel.heatLevel === 'off';
  const targetTemp =
    vessel.type === 'baking_dish'
      ? OVEN_TEMP_C[vessel.ovenTemp]
      : HEAT_TEMP_C[vessel.heatLevel];

  const tempAlpha = isOff || targetTemp < vessel.temperatureC ? 0.18 : 0.45;
  const tempRate = 1 - Math.exp(-dtRealSec * userTimeScale * tempAlpha);
  const heatTempRate = 1 - Math.exp(-dtRealSec * userTimeScale * 0.45);
  const nextTemp = Math.max(
    20,
    vessel.temperatureC + (targetTemp - vessel.temperatureC) * tempRate
  );
  const dialIntensity = getHeatIntensity(vessel);
  const carryoverActive = isOff && nextTemp >= 85;
  const intensity = carryoverActive
    ? Math.min(1, (nextTemp - 55) / 165)
    : dialIntensity;
  const heatActive = carryoverActive || (dialIntensity > 0 && nextTemp >= 55);
  const nextCookedSec =
    heatActive && vessel.items.length > 0
      ? (vessel.cookedSec ?? 0) + dtSim
      : (vessel.cookedSec ?? 0);

  const hasFat = vessel.items.some(
    (item) => INGREDIENTS[item.defId]?.isFat && item.stage !== 'burnt'
  );
  const totalLiquidGrams = vessel.items.reduce((sum, item) => {
    if (item.stage === 'burnt') return sum;
    const def = INGREDIENTS[item.defId];
    if (!def) return sum;
    if ((def.isLiquid && !def.isFat) || item.defId === 'tomato') {
      return (
        sum +
        (Number.isFinite(item.grams)
          ? Math.max(0, item.grams)
          : def.gramsPerUnit)
      );
    }
    return sum;
  }, 0);
  const hasLiquid = totalLiquidGrams >= 60;

  const totalGrams = vessel.items.reduce(
    (sum, item) =>
      sum + (Number.isFinite(item.grams) ? Math.max(0, item.grams) : 0),
    0
  );
  const massFactor = Math.max(
    0.55,
    1 / (1 + Math.max(0, totalGrams - 350) / 1400)
  );

  let anyNewBurnt = vessel.hasBurntBits;
  let maxBurn = vessel.burntLevel;

  const nextItems = vessel.items.map((item) => {
    const def = INGREDIENTS[item.defId];
    if (!def) return item;

    const itemRate = item.temperatureC < nextTemp ? heatTempRate : tempRate;
    const itemTemp = Math.max(
      20,
      item.temperatureC + (nextTemp - item.temperatureC) * itemRate
    );
    if (!heatActive) {
      return { ...item, temperatureC: itemTemp };
    }

    // Seasonings and lemon juice are not tracked for cooking stages or burn timers
    if (def.category === 'seasoning' || def.id === 'lemon') {
      return {
        ...item,
        temperatureC: itemTemp,
      };
    }

    const baseMult = getBaselineTimeMultiplier(def.idealRealCookSec);
    const cutMult = CUT_COOK_MULT[item.cutStyle] ?? 1.0;
    const dtSimulatedRealSec = dtSim * baseMult;
    const dtCook = dtSimulatedRealSec * cutMult * massFactor;

    const heatLabel: KitchenItem['lastHeatLevel'] = isOff
      ? item.lastHeatLevel
      : vessel.type === 'baking_dish'
        ? `oven_${vessel.ovenTemp}`
        : vessel.heatLevel;

    let cookProg = item.cookProgress;
    let caramProg = item.caramelizeProgress;
    let burnProg = item.burnProgress;
    let stage: CookStage = item.stage;

    const isLowOrMedLow = isOff
      ? nextTemp <= 155
      : vessel.type === 'baking_dish'
        ? vessel.ovenTemp > 0 && vessel.ovenTemp <= 350
        : vessel.heatLevel === 'low' || vessel.heatLevel === 'med_low';

    const isMedLow = isOff
      ? nextTemp >= 130 && nextTemp <= 155
      : vessel.type === 'baking_dish'
        ? vessel.ovenTemp === 350
        : vessel.heatLevel === 'med_low';

    const isHighHeat = isOff
      ? nextTemp >= 195
      : vessel.type === 'baking_dish'
        ? vessel.ovenTemp >= 400
        : vessel.heatLevel === 'med_high' || vessel.heatLevel === 'high';

    cookProg += (dtCook * Math.max(0.2, intensity)) / def.idealRealCookSec;

    // Already burnt stays burnt
    if (stage === 'burnt') {
      const nextBurnProg = Math.min(2, burnProg + dtCook / def.burnWindowSec);
      anyNewBurnt = true;
      maxBurn = Math.max(maxBurn, Math.min(1, nextBurnProg));
      return {
        ...item,
        temperatureC: itemTemp,
        cookProgress: cookProg,
        burnProgress: nextBurnProg,
        lastHeatLevel: heatLabel,
      };
    }

    if (def.id === 'butter') {
      if (itemTemp >= 36) {
        stage = cookProg < 0.7 ? 'melted' : 'golden';
      }
      if (isHighHeat && cookProg > 0.95) {
        burnProg += (dtCook * intensity * 1.4) / def.burnWindowSec;
      } else if (!isLowOrMedLow && cookProg > 1.25) {
        burnProg += (dtCook * intensity * 0.85) / def.burnWindowSec;
      } else if (isMedLow && cookProg > 1.65) {
        burnProg += (dtCook * intensity * 0.55) / def.burnWindowSec;
      }
    } else if (def.id === 'olive_oil') {
      stage = cookProg < 0.3 ? 'warming' : 'golden';
      if (isHighHeat && cookProg > 1.55) {
        burnProg += (dtCook * intensity * 0.75) / def.burnWindowSec;
      } else if (!isLowOrMedLow && cookProg > 1.85) {
        burnProg += (dtCook * intensity * 0.45) / def.burnWindowSec;
      }
    } else if (def.id === 'yellow_onion') {
      const alreadyCaramelized = stage === 'caramelized';
      if (!alreadyCaramelized && cookProg < 0.25) {
        stage = 'warming';
      } else if (!alreadyCaramelized && cookProg < 0.85) {
        stage = 'translucent';
      } else if (isLowOrMedLow && hasFat) {
        // Low/med-low heat + butter/oil -> gentle caramelization path (~18-32 real min)
        caramProg = Math.min(
          1.5,
          caramProg + (dtSimulatedRealSec * massFactor) / 900
        );
        if (!alreadyCaramelized) {
          stage = caramProg >= 0.6 ? 'caramelized' : 'golden';
        }
        if (caramProg >= 1.35) {
          burnProg += (dtCook * 0.35) / def.burnWindowSec;
        }
      } else {
        // High heat or dry pan sears and burns instead of true caramelizing
        if (!alreadyCaramelized) {
          stage = cookProg < 1.15 ? 'golden' : 'seared';
        }
        const burnMult = isHighHeat ? 1.5 : 0.85;
        if (cookProg > 1.15) {
          burnProg += (dtCook * intensity * burnMult) / def.burnWindowSec;
        }
      }
    } else if (def.id === 'garlic') {
      if (cookProg < 0.35) {
        stage = 'warming';
      } else if (cookProg < 1.1) {
        stage = 'golden';
      } else {
        stage = 'golden';
        const garlicBurnMult = isHighHeat ? 2.1 : 0.9;
        burnProg +=
          (dtCook * intensity * garlicBurnMult) / def.burnWindowSec;
      }
    } else if (def.id === 'pasta') {
      if (hasLiquid) {
        if (cookProg < 0.85) stage = 'warming';
        else if (cookProg <= 1.3) stage = 'al_dente';
        else {
          stage = 'overcooked';
          if (cookProg > 1.85) {
            burnProg += (dtCook * intensity * 0.8) / def.burnWindowSec;
          }
        }
      } else if (cookProg > 0.4) {
        burnProg += (dtCook * intensity) / def.burnWindowSec;
      }
    } else if (def.id === 'chicken_stock') {
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg <= 1.25) stage = 'reduced';
      else {
        stage = 'reduced';
        burnProg += (dtCook * intensity * 0.8) / def.burnWindowSec;
      }
    } else if (def.id === 'chicken_breast' || def.id === 'egg') {
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg < 0.85) stage = 'seared';
      else if (cookProg <= 1.35) stage = 'cooked_through';
      else {
        stage = 'overcooked';
        burnProg += (dtCook * intensity * 0.9) / def.burnWindowSec;
      }
    } else {
      // Tomato and other caramelizable aromatics
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg < 0.95) stage = 'golden';
      else if (def.canCaramelize && isLowOrMedLow && cookProg <= 1.65) {
        stage = 'caramelized';
      } else {
        if (stage !== 'caramelized') stage = 'golden';
        if (cookProg > 1.35) {
          burnProg += (dtCook * intensity * 0.85) / def.burnWindowSec;
        }
      }
    }

    if (burnProg >= 1) {
      stage = 'burnt';
      anyNewBurnt = true;
      maxBurn = Math.max(maxBurn, Math.min(1, burnProg));
    }

    const nextForm = resolveCookFormTransition(
      CULINARY_GRAPH,
      item.defId,
      item.form,
      cookProg,
      stage
    ) as ItemForm | undefined;

    return {
      ...item,
      temperatureC: itemTemp,
      cookProgress: cookProg,
      caramelizeProgress: caramProg,
      burnProgress: burnProg,
      stage,
      ...(nextForm !== item.form ? { form: nextForm } : {}),
      lastHeatLevel: heatLabel,
    };
  });

  return applyDishTransformRules({
    ...vessel,
    elapsedSec: nextElapsedSec,
    cookedSec: nextCookedSec,
    temperatureC: nextTemp,
    items: nextItems,
    hasBurntBits: anyNewBurnt,
    burntLevel: Math.min(1, Math.max(0, maxBurn)),
  });
}

export function getItemVisualColor(item: KitchenItem): string {
  const def = INGREDIENTS[item.defId];
  if (!def) return '#ffffff';
  if (item.stage === 'burnt') return def.burntColor;
  if (item.stage === 'caramelized' && def.caramelColor) return def.caramelColor;
  if (
    item.stage === 'golden' ||
    item.stage === 'seared' ||
    item.stage === 'cooked_through' ||
    item.stage === 'melted' ||
    item.stage === 'al_dente' ||
    item.stage === 'reduced'
  ) {
    return def.cookedColor;
  }
  return def.baseColor;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [217, 164, 65];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function blendHex(a: string, b: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(
    ar + (br - ar) * clamped,
    ag + (bg - ag) * clamped,
    ab + (bb - ab) * clamped
  );
}

export function computeVesselEmulsion(vessel: VesselState): VesselEmulsion {
  const mixProgress = Math.max(
    0,
    Math.min(1, Number.isFinite(vessel.mixProgress) ? vessel.mixProgress : 0)
  );

  if (vessel.items.length === 0) {
    return {
      mixProgress,
      hasSauceBase: false,
      sauceColor: '#d9a441',
      sauceOpacity: 0,
      sauceGloss: 0.3,
      viscosity: 0.3,
      blendLabel: 'Separate',
    };
  }

  let hasFat = false;
  let hasLiquid = false;
  let hasSoftenedTomato = false;
  let hasCaramelizedOnion = false;

  let fatGrams = 0;
  let nonFatLiquidGrams = 0;
  let softenedTomatoGrams = 0;
  let caramelizedOnionGrams = 0;

  let colorR = 0;
  let colorG = 0;
  let colorB = 0;
  let colorWeightSum = 0;

  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let fallbackWeightSum = 0;

  let viscSum = 0;
  let viscWeightSum = 0;

  for (const item of vessel.items) {
    const def = INGREDIENTS[item.defId];
    if (!def) continue;

    const grams = Math.max(0.1, Number.isFinite(item.grams) ? item.grams : def.gramsPerUnit);
    const visualColor = getItemVisualColor(item);
    const [r, g, b] = hexToRgb(visualColor);

    fallbackR += r * grams;
    fallbackG += g * grams;
    fallbackB += b * grams;
    fallbackWeightSum += grams;

    const isFat = Boolean(def.isFat);
    const isLiquid = Boolean(def.isLiquid);
    const isSoftTomato =
      item.defId === 'tomato' &&
      (item.stage !== 'raw' || item.cookProgress >= 0.25);
    const isCaramelOnion =
      item.defId === 'yellow_onion' &&
      (item.stage === 'caramelized' || item.caramelizeProgress >= 0.5);
    const isCookedAromatic =
      def.category === 'aromatic' &&
      (item.stage !== 'raw' || item.cookProgress >= 0.25);

    if (isFat) {
      hasFat = true;
      fatGrams += grams;
    }
    if (isLiquid) {
      hasLiquid = true;
      if (!isFat) {
        nonFatLiquidGrams += grams;
      }
    }
    if (isSoftTomato) {
      hasSoftenedTomato = true;
      softenedTomatoGrams += grams;
    }
    if (isCaramelOnion) {
      hasCaramelizedOnion = true;
      caramelizedOnionGrams += grams;
    }

    // Weight color contributions by grams and mixProgress so butter/oil start bright,
    // then deepen smoothly into golden onion-butter or rich amber/ruby glaze as aromatics meld.
    let cWeight = 0;
    let itemColor = visualColor;
    if (item.defId === 'butter') {
      // Freshly melted butter stays sunny-gold before browning into beurre noisette
      if (item.stage === 'melted') {
        itemColor = blendHex(def.baseColor, def.cookedColor, 0.45);
      }
      cWeight = grams * 2.2;
    } else if (item.defId === 'olive_oil') {
      cWeight = grams * 1.8;
    } else if (item.defId === 'chicken_stock') {
      cWeight = Math.min(grams, 260) * 0.65;
    } else if (item.defId === 'lemon') {
      cWeight = grams * 1.2;
    } else if (item.defId === 'tomato') {
      if (isSoftTomato) {
        cWeight = grams * (0.16 + mixProgress * 1.45);
      } else if (mixProgress > 0.05) {
        cWeight = grams * mixProgress * 0.45;
      }
    } else if (item.defId === 'yellow_onion') {
      if (isCaramelOnion) {
        cWeight = grams * (0.14 + mixProgress * 1.3);
      } else if (isCookedAromatic) {
        // Golden / translucent onion warms the butter subtly as it stirs
        itemColor =
          item.stage === 'translucent'
            ? blendHex(def.cookedColor, def.caramelColor ?? '#8d4b1e', 0.22)
            : item.stage === 'golden' || item.stage === 'seared'
              ? blendHex(def.cookedColor, def.caramelColor ?? '#8d4b1e', 0.48)
              : visualColor;
        cWeight = grams * (0.06 + mixProgress * 0.78);
      }
    } else if (item.defId === 'garlic' && isCookedAromatic) {
      cWeight = grams * (0.25 + mixProgress * 1.6);
    } else if (item.defId === 'black_pepper' && mixProgress > 0.1) {
      cWeight = grams * mixProgress * 0.7;
    }

    if (cWeight > 0) {
      const [ir, ig, ib] = hexToRgb(itemColor);
      colorR += ir * cWeight;
      colorG += ig * cWeight;
      colorB += ib * cWeight;
      colorWeightSum += cWeight;
    }

    // Viscosity weighting: thicker with butter, tomato, caramelized onions; thinner with stock/oil/lemon.
    let itemVisc = 0;
    let vWeight = 0;
    if (item.defId === 'butter') {
      itemVisc = 0.78;
      vWeight = grams * 2.0;
    } else if (item.defId === 'tomato' && (isSoftTomato || mixProgress > 0.15)) {
      itemVisc = item.stage === 'caramelized' ? 0.92 : 0.84;
      vWeight = grams * (isSoftTomato ? 1.1 : 0.45);
    } else if (item.defId === 'yellow_onion' && (isCaramelOnion || isCookedAromatic)) {
      itemVisc = isCaramelOnion ? 0.94 : 0.68;
      vWeight = grams * (isCaramelOnion ? 1.15 : 0.45);
    } else if (item.defId === 'chicken_stock') {
      itemVisc = item.stage === 'reduced' ? 0.48 : 0.24;
      vWeight = Math.min(grams, 200) * 0.9;
    } else if (item.defId === 'olive_oil') {
      itemVisc = 0.34;
      vWeight = grams * 1.6;
    } else if (item.defId === 'lemon') {
      itemVisc = 0.2;
      vWeight = grams * 1.2;
    }

    if (vWeight > 0) {
      viscSum += itemVisc * vWeight;
      viscWeightSum += vWeight;
    }
  }

  const hasSauceBase =
    hasFat || hasLiquid || hasSoftenedTomato || hasCaramelizedOnion;

  let sauceColor = '#d9a441';
  if (colorWeightSum > 0) {
    sauceColor = rgbToHex(
      colorR / colorWeightSum,
      colorG / colorWeightSum,
      colorB / colorWeightSum
    );
  } else if (fallbackWeightSum > 0) {
    sauceColor = rgbToHex(
      fallbackR / fallbackWeightSum,
      fallbackG / fallbackWeightSum,
      fallbackB / fallbackWeightSum
    );
  }

  // Deepen glaze slightly into a luscious reduced sheen as emulsion reaches high mixProgress
  if (hasSauceBase && mixProgress > 0.25 && !vessel.hasBurntBits) {
    const enrichTarget = hasSoftenedTomato
      ? '#9e2e1d'
      : hasCaramelizedOnion
        ? '#8c491c'
        : '#c98e32';
    sauceColor = blendHex(sauceColor, enrichTarget, (mixProgress - 0.25) * 0.18);
  }

  if (vessel.hasBurntBits) {
    sauceColor = blendHex(
      sauceColor,
      '#281a14',
      Math.min(0.65, 0.22 + vessel.burntLevel * 0.4)
    );
  }

  let sauceOpacity = 0;
  if (hasSauceBase) {
    const effectiveVolume =
      fatGrams * 2.4 +
      nonFatLiquidGrams * 0.85 +
      softenedTomatoGrams * (0.45 + 0.55 * mixProgress) +
      caramelizedOnionGrams * (0.35 + 0.55 * mixProgress);
    const volumeFactor = Math.min(1, effectiveVolume / 120);
    sauceOpacity = Math.max(
      0.14,
      Math.min(0.92, 0.22 + volumeFactor * 0.34 + mixProgress * 0.36)
    );
  }

  const rawGloss =
    0.3 +
    (hasSauceBase ? 0.18 : 0) +
    (hasFat ? 0.18 : 0) +
    (hasLiquid ? 0.08 : 0) +
    mixProgress * (hasSauceBase ? 0.24 : 0.12) -
    (vessel.hasBurntBits ? vessel.burntLevel * 0.35 : 0);
  const sauceGloss = Math.max(0.3, Math.min(0.95, Number(rawGloss.toFixed(3))));

  const baseVisc = viscWeightSum > 0 ? viscSum / viscWeightSum : 0.55;
  const emulsionThickening = hasSauceBase ? mixProgress * 0.08 : 0;
  const viscosity = Math.max(
    0.2,
    Math.min(1.0, Number((baseVisc + emulsionThickening).toFixed(3)))
  );

  let blendLabel = 'Separate';
  if (mixProgress >= 0.88 && hasSauceBase) {
    blendLabel = 'Rich Emulsion';
  } else if (mixProgress >= 0.65) {
    blendLabel = 'Glossy Glaze';
  } else if (mixProgress >= 0.38) {
    blendLabel = 'Blending';
  } else if (mixProgress >= 0.15) {
    blendLabel = 'Coating';
  }

  return {
    mixProgress,
    hasSauceBase,
    sauceColor,
    sauceOpacity: Number(sauceOpacity.toFixed(3)),
    sauceGloss,
    viscosity,
    blendLabel,
  };
}

export function getTasteNote(vessel: VesselState): string {
  if (vessel.items.length === 0) {
    return vessel.hasBurntBits
      ? 'Empty pan with charred residue — swap for a clean pan before cooking!'
      : 'Clean and ready. Drop ingredients in from your prep tray.';
  }
  const burnt = vessel.items.filter((i) => i.stage === 'burnt');
  if (burnt.length > 0) {
    return `Acrid smoke! ${burnt.map((b) => INGREDIENTS[b.defId]?.name).join(', ')} burned. Kill heat or replace the pan.`;
  }
  const caramel = vessel.items.find((i) => i.stage === 'caramelized');
  if (caramel) {
    return `Sweet, glossy aroma! ${INGREDIENTS[caramel.defId]?.name} is richly caramelized — ready to plate or build a sauce.`;
  }
  const translucent = vessel.items.find((i) => i.stage === 'translucent');
  if (translucent) {
    const hasFat = vessel.items.some((i) => INGREDIENTS[i.defId]?.isFat);
    const low = vessel.heatLevel === 'low' || vessel.heatLevel === 'med_low';
    if (hasFat && low) {
      return 'Onions are translucent and sweetening in the fat — keep low & slow to caramelize!';
    }
    return 'Onions are translucent and tender. Add butter on Low to caramelize, or plate now.';
  }
  const cookedChicken = vessel.items.find(
    (i) => i.defId === 'chicken_breast' && i.stage === 'cooked_through'
  );
  if (cookedChicken) {
    return 'Juicy golden chicken breast cooked through cleanly. Rest or plate soon!';
  }
  const alDente = vessel.items.find(
    (i) => i.defId === 'pasta' && i.stage === 'al_dente'
  );
  if (alDente) {
    return 'Pasta has tender bite (al dente)! Ready to plate.';
  }
  if (vessel.heatLevel === 'off' && vessel.ovenTemp === 0) {
    return 'Heat is off — turn the dial up to start cooking.';
  }
  return `Cooking gently at ${Math.round(vessel.temperatureC)}°C. Watch color and aroma cues.`;
}

interface AggregatedIngredient {
  def: IngredientDef;
  totalGrams: number;
  totalQty: number;
  stages: Set<CookStage>;
  onionSweetWeighted: number;
  tomatoSweetWeighted: number;
}

export function flattenConstituents(items: KitchenItem[]): KitchenItem[] {
  const result: KitchenItem[] = [];
  for (const item of items) {
    if (item.constituents && item.constituents.length > 0) {
      const hasSameDefInConstituents = item.constituents.some(
        (c) => c.defId === item.defId
      );
      if (hasSameDefInConstituents) {
        const synced = item.constituents.map((c) =>
          c.defId === item.defId
            ? {
                ...c,
                stage: item.stage,
                cookProgress: item.cookProgress,
                burnProgress: item.burnProgress,
                temperatureC: item.temperatureC,
                lastHeatLevel: item.lastHeatLevel,
                form: item.form ?? c.form,
              }
            : c
        );
        result.push(...flattenConstituents(synced));
      } else {
        const fillings = flattenConstituents(item.constituents);
        const fillingsGrams = fillings.reduce(
          (sum, f) => sum + (Number.isFinite(f.grams) ? f.grams : 0),
          0
        );
        const def = INGREDIENTS[item.defId];
        const fallbackGrams = def
          ? item.quantity * def.gramsPerUnit
          : item.grams;
        const baseGrams =
          item.grams > fillingsGrams + 0.05
            ? Number((item.grams - fillingsGrams).toFixed(1))
            : fallbackGrams;
        const { constituents: _omitted, ...baseItem } = item;
        result.push({ ...baseItem, grams: baseGrams }, ...fillings);
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

export function evaluateDish(
  platedItems: KitchenItem[],
  hadBurntBits: boolean
): DishEvaluation {
  const flatItems = flattenConstituents(platedItems);
  const macros: DishMacros = {
    calories: 0,
    proteinG: 0,
    fatG: 0,
    carbsG: 0,
    sugarG: 0,
    sodiumMg: 0,
  };

  const flavor: FlavorProfile = {
    savory: 0,
    sweet: 0,
    salty: 0,
    acid: 0,
    bitter: 0,
    richness: 0,
  };

  const byDefId = new Map<string, AggregatedIngredient>();
  for (const item of flatItems) {
    const def = INGREDIENTS[item.defId];
    if (!def) continue;
    const safeGrams = Math.max(0, Number.isFinite(item.grams) ? item.grams : 0);
    const safeQty = Number.isFinite(item.quantity)
      ? Math.max(0, item.quantity)
      : safeGrams / def.gramsPerUnit;
    const onionSweet =
      item.stage === 'caramelized' ? 35 : item.stage === 'golden' ? 18 : 6;
    const tomatoSweet = item.stage === 'caramelized' ? 20 : 10;

    const existing = byDefId.get(item.defId);
    if (existing) {
      existing.totalGrams += safeGrams;
      existing.totalQty += safeQty;
      existing.stages.add(item.stage);
      existing.onionSweetWeighted += safeGrams * onionSweet;
      existing.tomatoSweetWeighted += safeGrams * tomatoSweet;
    } else {
      byDefId.set(item.defId, {
        def,
        totalGrams: safeGrams,
        totalQty: safeQty,
        stages: new Set([item.stage]),
        onionSweetWeighted: safeGrams * onionSweet,
        tomatoSweetWeighted: safeGrams * tomatoSweet,
      });
    }
  }

  for (const entry of byDefId.values()) {
    const { def, totalGrams, totalQty, stages } = entry;
    const factor = totalGrams / 100;
    macros.calories += def.nutritionPer100g.calories * factor;
    macros.proteinG += def.nutritionPer100g.protein * factor;
    macros.fatG += def.nutritionPer100g.fat * factor;
    macros.carbsG += def.nutritionPer100g.carbs * factor;
    macros.sugarG += def.nutritionPer100g.sugar * factor;
    macros.sodiumMg += def.nutritionPer100g.sodiumMg * factor;

    if (def.id === 'kosher_salt') flavor.salty += Math.min(40, totalQty * 18);
    if (def.id === 'chicken_stock') {
      flavor.savory += 22;
      flavor.salty += 10;
    }
    if (def.id === 'chicken_breast' || def.id === 'egg') flavor.savory += 25;
    if (def.id === 'garlic') flavor.savory += 18;
    if (def.id === 'yellow_onion') {
      flavor.savory += 12;
      flavor.sweet +=
        totalGrams > 0 ? entry.onionSweetWeighted / totalGrams : 6;
    }
    if (def.id === 'tomato') {
      flavor.savory += 16;
      flavor.acid += 18;
      flavor.sweet +=
        totalGrams > 0 ? entry.tomatoSweetWeighted / totalGrams : 10;
    }
    if (def.id === 'lemon') flavor.acid += Math.min(40, totalQty * 18);
    if (def.id === 'butter' || def.id === 'olive_oil') {
      flavor.richness += Math.min(35, totalQty * 14);
    }
    if (def.id === 'black_pepper') flavor.savory += 8;
    if (stages.has('burnt')) flavor.bitter += 35;
  }

  if (hadBurntBits) {
    flavor.bitter += 20;
  }

  (Object.keys(flavor) as (keyof FlavorProfile)[]).forEach((k) => {
    flavor[k] = Math.round(Math.min(100, Math.max(0, flavor[k])));
  });

  macros.calories = Math.max(0, Math.round(macros.calories));
  macros.proteinG = Math.max(0, Number(macros.proteinG.toFixed(1)));
  macros.fatG = Math.max(0, Number(macros.fatG.toFixed(1)));
  macros.carbsG = Math.max(0, Number(macros.carbsG.toFixed(1)));
  macros.sugarG = Math.max(0, Number(macros.sugarG.toFixed(1)));
  macros.sodiumMg = Math.max(0, Math.round(macros.sodiumMg));

  let score = 68;
  const chefNotes: string[] = [];

  if (byDefId.size === 0) {
    return {
      macros,
      flavor,
      score: 0,
      ratingLabel: 'Empty Plate',
      chefNotes: [
        'Nothing was plated yet! Cook some ingredients and plate them to get a chef critique.',
      ],
    };
  }

  const onionEntry = byDefId.get('yellow_onion');
  const caramelizedOnions = Boolean(onionEntry?.stages.has('caramelized'));
  const translucentOnions = Boolean(
    onionEntry?.stages.has('translucent') || onionEntry?.stages.has('golden')
  );
  const rawOnion = Boolean(onionEntry?.stages.has('raw'));

  const burntEntries = Array.from(byDefId.values()).filter((e) =>
    e.stages.has('burnt')
  );

  const chickenEntry = byDefId.get('chicken_breast');
  const rawChicken = Boolean(
    chickenEntry?.stages.has('raw') || chickenEntry?.stages.has('warming')
  );
  const cookedChicken = Boolean(chickenEntry?.stages.has('cooked_through'));
  const overcookedChicken = Boolean(chickenEntry?.stages.has('overcooked'));

  const pastaEntry = byDefId.get('pasta');
  const alDentePasta = Boolean(pastaEntry?.stages.has('al_dente'));
  const rawPasta = Boolean(
    pastaEntry?.stages.has('raw') || pastaEntry?.stages.has('warming')
  );
  const overcookedPasta = Boolean(pastaEntry?.stages.has('overcooked'));

  const eggEntry = byDefId.get('egg');
  const cookedEgg = Boolean(eggEntry?.stages.has('cooked_through'));
  const rawEgg = Boolean(
    eggEntry?.stages.has('raw') || eggEntry?.stages.has('warming')
  );

  const hasSalt = byDefId.has('kosher_salt');
  const hasAcid = byDefId.has('lemon') || byDefId.has('tomato');
  const hasFat = Array.from(byDefId.values()).some((e) => e.def.isFat);

  if (caramelizedOnions) {
    score += 14;
    chefNotes.push(
      'Beautifully caramelized onions — deep sweetness and rich savory depth.'
    );
  } else if (translucentOnions) {
    score += 6;
    chefNotes.push('Onions are nicely sweated and translucent.');
  } else if (rawOnion) {
    score -= 6;
    chefNotes.push(
      'Raw onion adds sharp bite; sweating them in butter or oil would soften the harshness.'
    );
  }

  if (cookedChicken) {
    score += 10;
    chefNotes.push('Chicken breast is seared golden and cooked through cleanly.');
  }
  if (rawChicken) {
    score -= 35;
    chefNotes.push(
      'Food safety alert: chicken breast is undercooked! Sear longer until cooked through.'
    );
  }
  if (overcookedChicken) {
    score -= 10;
    chefNotes.push(
      'Chicken breast is overcooked and a bit dry — pull it right when it cooks through.'
    );
  }

  if (alDentePasta) {
    score += 8;
    chefNotes.push('Pasta is cooked to tender al dente.');
  }
  if (rawPasta) {
    score -= 16;
    chefNotes.push(
      'Pasta is still raw and crunchy — simmer it in stock or liquid until al dente.'
    );
  }
  if (overcookedPasta) {
    score -= 8;
    chefNotes.push(
      'Pasta is overcooked and mushy — pull it earlier at al dente.'
    );
  }

  if (cookedEgg) {
    score += 6;
    chefNotes.push('Egg is cooked gently until silky and set.');
  }
  const creditedResultDefIds = new Set<string>();
  for (const rule of getSortedDishTransformRules(CULINARY_GRAPH)) {
    const resDefId = rule.resultDefId ?? rule.required[0]?.defId;
    if (!resDefId || creditedResultDefIds.has(resDefId)) continue;
    const matchedWellCooked = flatItems.some(
      (i) =>
        i.defId === resDefId &&
        i.form === rule.resultForm &&
        (i.stage === 'cooked_through' || i.stage === 'seared')
    );
    if (matchedWellCooked) {
      creditedResultDefIds.add(resDefId);
      score += rule.scoreBonus;
      if (rule.chefNote) {
        chefNotes.push(rule.chefNote);
      }
    }
  }
  if (rawEgg) {
    score -= 16;
    chefNotes.push(
      'Egg is still raw and runny — cook a bit longer until the whites set.'
    );
  }

  if (burntEntries.length > 0 || hadBurntBits) {
    score -= 18 * Math.max(1, burntEntries.length);
    const names = burntEntries.map((b) => b.def.name).join(', ');
    chefNotes.push(
      names
        ? `Burnt ${names} introduced acrid bitterness. Lower the heat or swap to a fresh pan next time.`
        : 'Leftover burnt bits in the pan added bitter notes to the final dish.'
    );
  }

  if (!hasSalt) {
    score -= 8;
    chefNotes.push(
      'Needs seasoning — a pinch of kosher salt would wake up every flavor.'
    );
  } else if (macros.sodiumMg > 2200) {
    score -= 10;
    chefNotes.push('Very high sodium — ease back on the salt or stock reduction.');
  } else {
    score += 4;
  }

  if (hasFat && hasAcid) {
    score += 6;
    chefNotes.push(
      'Great fat-and-acid balance — brightness cuts cleanly through the richness.'
    );
  } else if (hasFat && !hasAcid) {
    chefNotes.push(
      'Rich dish! A squeeze of fresh lemon or tomato would add welcome brightness.'
    );
  }

  if (byDefId.size >= 4) {
    score += 4;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let ratingLabel = 'Home Cook';
  if (score >= 90) ratingLabel = 'Michelin-Worthy';
  else if (score >= 78) ratingLabel = "Chef's Kiss";
  else if (score >= 62) ratingLabel = 'Solid Comfort Food';
  else if (score >= 40) ratingLabel = 'Needs Tweaking';
  else ratingLabel = 'Kitchen Hazard';

  return {
    macros,
    flavor,
    score,
    ratingLabel,
    chefNotes,
  };
}

export function formatSimTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function generateRealLifeRecipe(
  log: ActionLogEntry[],
  platedItems: KitchenItem[],
  vesselCookedSec?: number
): RealLifeRecipe {
  const flatItems = flattenConstituents(platedItems);
  const ingTotals = new Map<
    string,
    { name: string; qty: number; unit: string; cut?: CutStyle }
  >();
  for (const item of flatItems) {
    const def = INGREDIENTS[item.defId];
    if (!def) continue;
    const key = `${item.defId}_${item.cutStyle}`;
    const existing = ingTotals.get(key);
    if (existing) {
      existing.qty += item.quantity;
    } else {
      ingTotals.set(key, {
        name: def.name,
        qty: item.quantity,
        unit: def.unitLabel,
        cut: item.cutStyle !== 'whole' ? item.cutStyle : undefined,
      });
    }
  }

  const ingredients = Array.from(ingTotals.values()).map((entry) => {
    const q = Number(entry.qty.toFixed(2));
    const plural =
      q > 1 &&
      !entry.unit.endsWith('s') &&
      entry.unit !== 'tbsp' &&
      entry.unit !== 'tsp'
        ? 's'
        : '';
    const cutText = entry.cut ? `, ${entry.cut}` : '';
    return `${q} ${entry.unit}${plural} ${entry.name}${cutText}`;
  });

  const usedVessels = new Set<VesselType>();
  let ovenTempLabel: string | undefined;
  for (const entry of log) {
    if (entry.type === 'replace_pan') continue;
    if (entry.vesselType) {
      if (
        entry.type !== 'set_heat' ||
        (entry.heatLabel && entry.heatLabel !== 'Off')
      ) {
        usedVessels.add(entry.vesselType);
      }
    } else if (entry.station === 'oven') {
      usedVessels.add('baking_dish');
    }
    if (
      (entry.vesselType === 'baking_dish' || entry.station === 'oven') &&
      entry.type === 'set_heat' &&
      entry.heatLabel &&
      entry.heatLabel !== 'Off'
    ) {
      ovenTempLabel = entry.heatLabel;
    }
  }
  if (!ovenTempLabel) {
    const ovenCooked = flatItems.find(
      (i) => i.lastHeatLevel?.startsWith('oven_') && i.lastHeatLevel !== 'oven_0'
    );
    if (ovenCooked) {
      usedVessels.add('baking_dish');
      ovenTempLabel = `${ovenCooked.lastHeatLevel.replace('oven_', '')}°F`;
    }
  }

  const usedOven = usedVessels.has('baking_dish');
  const usedPot = usedVessels.has('pot');
  const usedPan = usedVessels.has('pan');
  const ovenOnly = usedOven && !usedPan && !usedPot;
  const stovetopVesselName = usedPot && !usedPan ? 'stockpot' : 'skillet';
  const ovenTempText = ovenTempLabel ?? '375°F';

  const steps: string[] = [];
  const prepCuts = Array.from(ingTotals.values()).filter((i) => i.cut);
  if (prepCuts.length > 0) {
    const cutList = prepCuts
      .map((i) => `${i.cut} ${i.name.toLowerCase()}`)
      .join(', ');
    steps.push(`Prep your ingredients on a clean board: ${cutList}.`);
  }

  if (usedOven) {
    steps.push(`Preheat oven to ${ovenTempText} and prepare a baking dish.`);
  }

  const hasCaramelizedOnion = flatItems.some(
    (i) => i.defId === 'yellow_onion' && i.stage === 'caramelized'
  );
  const hasSauteedOnion = flatItems.some(
    (i) =>
      i.defId === 'yellow_onion' &&
      (i.stage === 'translucent' || i.stage === 'golden' || i.stage === 'seared')
  );
  const hasAnyOnion = flatItems.some((i) => i.defId === 'yellow_onion');
  const hasFat = flatItems.some((i) => INGREDIENTS[i.defId]?.isFat);

  if (hasFat) {
    const fatNames = flatItems
      .filter((i) => INGREDIENTS[i.defId]?.isFat)
      .map((i) => INGREDIENTS[i.defId].name.toLowerCase());
    const uniqueFats = Array.from(new Set(fatNames)).join(' and ');
    steps.push(
      ovenOnly
        ? `Toss with ${uniqueFats} in the baking dish to coat.`
        : `Warm ${uniqueFats} in a ${stovetopVesselName} over medium-low heat until melted and shimmering.`
    );
  }

  if (hasCaramelizedOnion) {
    steps.push(
      ovenOnly
        ? `Roast the yellow onions in the baking dish at ${ovenTempText} for 30–35 minutes until deeply golden-brown and caramelized.`
        : `Add the yellow onions to the ${stovetopVesselName} and cook slowly over low to medium-low heat for 30–35 minutes, stirring occasionally, until deeply golden-brown and caramelized.`
    );
  } else if (hasSauteedOnion) {
    steps.push(
      ovenOnly
        ? `Bake the yellow onions in the baking dish at ${ovenTempText} for 8–12 minutes until translucent and tender.`
        : `Add the yellow onions to the ${stovetopVesselName} and sauté over medium heat for 5–7 minutes until translucent and tender.`
    );
  } else if (hasAnyOnion) {
    steps.push('Toss in yellow onions lightly before serving.');
  }

  const hasGarlic = flatItems.some((i) => i.defId === 'garlic');
  if (hasGarlic) {
    steps.push(
      ovenOnly
        ? 'Add the garlic to the baking dish and roast briefly until fragrant (watch closely so it does not burn).'
        : 'Stir in the garlic and cook gently for 45–60 seconds until fragrant (keep heat moderate so it does not burn).'
    );
  }

  const hasChicken = flatItems.some((i) => i.defId === 'chicken_breast');
  if (hasChicken) {
    steps.push(
      ovenOnly
        ? `Arrange chicken breast in the baking dish and bake at ${ovenTempText} until golden and cooked through (165°F internal).`
        : `Add chicken breast to the ${stovetopVesselName}, sear until golden on both sides, and cook through (about 6–8 minutes total or 165°F internal).`
    );
  }

  const hasPasta = flatItems.some((i) => i.defId === 'pasta');
  const hasStock = flatItems.some((i) => i.defId === 'chicken_stock');
  const pastaVesselName = usedPot ? 'stockpot' : stovetopVesselName;
  if (hasPasta) {
    steps.push(
      ovenOnly
        ? hasStock
          ? `Pour chicken stock over the pasta in the baking dish and bake covered at ${ovenTempText} until al dente.`
          : 'Boil pasta in salted water for 9–11 minutes until al dente, then drain and transfer to the baking dish.'
        : hasStock
          ? `Simmer pasta in chicken stock in the ${pastaVesselName} for 9–11 minutes until al dente.`
          : `Boil pasta in salted water in the ${pastaVesselName} for 9–11 minutes until al dente, then drain and toss with ${usedPot && usedPan ? 'skillet' : 'pan'} ingredients.`
    );
  } else if (hasStock) {
    steps.push(
      ovenOnly
        ? 'Pour chicken stock into the baking dish around the ingredients to keep them moist and build savory pan juices.'
        : `Pour in chicken stock to deglaze the ${stovetopVesselName} and simmer 3–5 minutes to reduce into a glossy sauce.`
    );
  }

  const hasTomato = flatItems.some((i) => i.defId === 'tomato');
  if (hasTomato) {
    steps.push(
      ovenOnly
        ? `Nestle tomatoes into the baking dish and roast at ${ovenTempText} until softened and saucy.`
        : `Stir tomatoes into the ${stovetopVesselName} and cook 4–6 minutes until softened and saucy.`
    );
  }

  const hasEgg = flatItems.some((i) => i.defId === 'egg');
  const hasOmelette = flatItems.some(
    (i) => i.defId === 'egg' && i.form === 'omelette'
  );
  const hasScrambled = flatItems.some(
    (i) => i.defId === 'egg' && i.form === 'scrambled'
  );
  const hasWhiskedEgg = flatItems.some(
    (i) => i.defId === 'egg' && i.form === 'whisked'
  );
  if (hasEgg) {
    if (hasOmelette) {
      steps.push(
        `Whisk the eggs thoroughly, pour into the ${stovetopVesselName}, let set undisturbed until the edges firm, and fold gently over the fillings into an omelette.`
      );
    } else if (hasScrambled) {
      steps.push(
        `Whisk the eggs until smooth, pour into the ${stovetopVesselName}, and stir continuously over gentle heat until soft, creamy scrambled curds form.`
      );
    } else if (hasWhiskedEgg) {
      steps.push(
        `Whisk the eggs and cook gently in the ${stovetopVesselName} for 2–3 minutes until softly set.`
      );
    } else {
      steps.push(
        ovenOnly
          ? `Crack egg into the baking dish and bake at ${ovenTempText} for 3–5 minutes until set to your liking.`
          : `Add egg to the ${stovetopVesselName} and cook gently for 2–3 minutes until set to your liking.`
      );
    }
  }

  if (usedOven && (usedPan || usedPot)) {
    steps.push(
      `Transfer everything to the baking dish and finish in the ${ovenTempText} oven until heated through.`
    );
  }

  const seasoningNames: string[] = [];
  if (flatItems.some((i) => i.defId === 'kosher_salt')) {
    seasoningNames.push('kosher salt');
  }
  if (flatItems.some((i) => i.defId === 'black_pepper')) {
    seasoningNames.push('cracked black pepper');
  }
  if (flatItems.some((i) => i.defId === 'lemon')) {
    seasoningNames.push('fresh lemon juice');
  }
  if (seasoningNames.length > 0) {
    const formatted =
      seasoningNames.length === 1
        ? seasoningNames[0]
        : seasoningNames.length === 2
          ? `${seasoningNames[0]} and ${seasoningNames[1]}`
          : `${seasoningNames[0]}, ${seasoningNames[1]}, and ${seasoningNames[2]}`;
    steps.push(`Finish to taste with ${formatted} before plating.`);
  }

  if (steps.length === 0 && log.length > 0) {
    steps.push('Combine your chosen ingredients and plate to serve.');
  }

  const estimatedItemRealSec = flatItems.reduce((acc, item) => {
    if (!isTrackedCookingIngredient(item.defId)) return acc;
    const def = INGREDIENTS[item.defId];
    if (!def) return acc;
    if (item.stage === 'raw' && item.cookProgress <= 0) return acc;
    if (item.defId === 'yellow_onion' && item.stage === 'caramelized') {
      return Math.max(acc, 1800);
    }
    const progressFactor =
      item.cookProgress > 0
        ? Math.min(1.5, Math.max(0.4, item.cookProgress))
        : 1;
    return Math.max(acc, def.idealRealCookSec * progressFactor);
  }, 0);
  const safeVesselSec =
    typeof vesselCookedSec === 'number' &&
    Number.isFinite(vesselCookedSec) &&
    vesselCookedSec > 0
      ? vesselCookedSec
      : 0;
  const cookTimeMin = Math.max(
    2,
    Math.round(Math.max(safeVesselSec, estimatedItemRealSec) / 60)
  );
  const prepTimeMin = Math.max(3, prepCuts.length * 3 + 2);

  return {
    prepTimeMin,
    cookTimeMin,
    servings: 2,
    ingredients,
    steps,
  };
}
