import { INGREDIENTS } from './ingredients';
import {
  ActionLogEntry,
  CookStage,
  CutStyle,
  DishEvaluation,
  DishMacros,
  FlavorProfile,
  HeatLevel,
  KitchenItem,
  OvenTemp,
  RealLifeRecipe,
  TimeScale,
  VesselState,
  VesselType,
} from './types';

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

export function stirVessel(vessel: VesselState): VesselState {
  if (vessel.items.length === 0) return vessel;
  return {
    ...vessel,
    items: vessel.items.map((item) =>
      item.stage === 'burnt'
        ? item
        : {
            ...item,
            burnProgress: Math.max(0, item.burnProgress - 0.14),
          }
    ),
  };
}

export function replaceVessel(vessel: VesselState): VesselState {
  return {
    ...vessel,
    items: [],
    hasBurntBits: false,
    burntLevel: 0,
    temperatureC: 22,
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
    realLifeCookedSec: 0,
    lastHeatLevel: 'off',
  };
}

export function stepVessel(
  vessel: VesselState,
  dtRealSec: number,
  userTimeScale: TimeScale
): VesselState {
  if (userTimeScale === 0 || dtRealSec <= 0) return vessel;

  const targetTemp =
    vessel.type === 'baking_dish'
      ? OVEN_TEMP_C[vessel.ovenTemp]
      : HEAT_TEMP_C[vessel.heatLevel];

  const tempRate = 1 - Math.exp(-dtRealSec * userTimeScale * 0.45);
  const nextTemp = Math.max(
    20,
    vessel.temperatureC + (targetTemp - vessel.temperatureC) * tempRate
  );
  const intensity = getHeatIntensity(vessel);
  const heatActive = intensity > 0 && nextTemp >= 55;

  const hasFat = vessel.items.some(
    (item) => INGREDIENTS[item.defId]?.isFat && item.stage !== 'burnt'
  );
  const hasLiquid = vessel.items.some(
    (item) =>
      (INGREDIENTS[item.defId]?.isLiquid && !INGREDIENTS[item.defId]?.isFat) ||
      item.defId === 'tomato'
  );

  let anyNewBurnt = vessel.hasBurntBits;
  let maxBurn = vessel.burntLevel;

  const nextItems = vessel.items.map((item) => {
    const def = INGREDIENTS[item.defId];
    if (!def) return item;

    const itemTemp = Math.max(
      20,
      item.temperatureC + (nextTemp - item.temperatureC) * tempRate
    );
    if (!heatActive) {
      return { ...item, temperatureC: itemTemp };
    }

    const baseMult = getBaselineTimeMultiplier(def.idealRealCookSec);
    const dtSimulatedRealSec = dtRealSec * userTimeScale * baseMult;
    const nextRealCooked = item.realLifeCookedSec + dtSimulatedRealSec;

    const heatLabel: KitchenItem['lastHeatLevel'] =
      vessel.type === 'baking_dish'
        ? `oven_${vessel.ovenTemp}`
        : vessel.heatLevel;

    let cookProg = item.cookProgress;
    let caramProg = item.caramelizeProgress;
    let burnProg = item.burnProgress;
    let stage: CookStage = item.stage;

    const isLowOrMedLow =
      vessel.type === 'baking_dish'
        ? vessel.ovenTemp > 0 && vessel.ovenTemp <= 350
        : vessel.heatLevel === 'low' || vessel.heatLevel === 'med_low';

    const isHighHeat =
      vessel.type === 'baking_dish'
        ? vessel.ovenTemp >= 425
        : vessel.heatLevel === 'med_high' || vessel.heatLevel === 'high';

    if (def.id === 'kosher_salt') {
      return {
        ...item,
        temperatureC: itemTemp,
        realLifeCookedSec: nextRealCooked,
        lastHeatLevel: heatLabel,
      };
    }

    cookProg +=
      (dtSimulatedRealSec * Math.max(0.35, intensity)) / def.idealRealCookSec;

    // Already burnt stays burnt
    if (stage === 'burnt') {
      return {
        ...item,
        temperatureC: itemTemp,
        cookProgress: cookProg,
        burnProgress: Math.min(2, burnProg + dtSimulatedRealSec / def.burnWindowSec),
        realLifeCookedSec: nextRealCooked,
        lastHeatLevel: heatLabel,
      };
    }

    if (def.id === 'butter') {
      if (itemTemp >= 36 && cookProg < 0.7) {
        stage = 'melted';
      } else if (cookProg >= 0.7 && cookProg < 1.35) {
        stage = 'golden';
      }
      if (isHighHeat && cookProg > 1.0) {
        burnProg += (dtSimulatedRealSec * intensity * 1.4) / def.burnWindowSec;
      } else if (!isLowOrMedLow && cookProg > 1.8) {
        burnProg += (dtSimulatedRealSec * intensity * 0.5) / def.burnWindowSec;
      }
    } else if (def.id === 'yellow_onion') {
      if (cookProg < 0.25) {
        stage = 'warming';
      } else if (cookProg < 0.85) {
        stage = 'translucent';
      } else if (isLowOrMedLow && hasFat) {
        // Low/med-low heat + butter/oil -> gentle caramelization path (~18-32 real min)
        caramProg = Math.min(1.5, caramProg + dtSimulatedRealSec / 900);
        if (caramProg >= 0.6) {
          stage = 'caramelized';
        } else {
          stage = 'golden';
        }
        if (caramProg >= 1.35) {
          burnProg += (dtSimulatedRealSec * 0.35) / def.burnWindowSec;
        }
      } else {
        // High heat or dry pan sears and burns instead of true caramelizing
        stage = cookProg < 1.2 ? 'seared' : 'golden';
        const burnMult = isHighHeat ? 1.5 : 0.85;
        if (cookProg > 1.15) {
          burnProg +=
            (dtSimulatedRealSec * intensity * burnMult) / def.burnWindowSec;
        }
      }
    } else if (def.id === 'garlic') {
      if (cookProg < 0.35) {
        stage = 'warming';
      } else if (cookProg < 1.1) {
        stage = 'golden';
      } else {
        const garlicBurnMult = isHighHeat ? 2.1 : 0.9;
        burnProg +=
          (dtSimulatedRealSec * intensity * garlicBurnMult) / def.burnWindowSec;
      }
    } else if (def.id === 'pasta') {
      if (hasLiquid) {
        if (cookProg < 0.85) stage = 'warming';
        else if (cookProg <= 1.3) stage = 'al_dente';
        else stage = 'overcooked';
      } else if (cookProg > 0.4) {
        burnProg += (dtSimulatedRealSec * intensity) / def.burnWindowSec;
      }
    } else if (def.id === 'chicken_stock' || def.id === 'lemon') {
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg <= 1.25) stage = 'reduced';
      else {
        burnProg += (dtSimulatedRealSec * intensity * 0.8) / def.burnWindowSec;
      }
    } else if (def.id === 'chicken_breast' || def.id === 'egg') {
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg < 0.85) stage = 'seared';
      else if (cookProg <= 1.35) stage = 'cooked_through';
      else {
        stage = 'overcooked';
        burnProg += (dtSimulatedRealSec * intensity * 0.9) / def.burnWindowSec;
      }
    } else {
      // Tomato, olive oil, black pepper
      if (cookProg < 0.3) stage = 'warming';
      else if (cookProg < 0.95) stage = 'golden';
      else if (def.canCaramelize && isLowOrMedLow && cookProg <= 1.65) {
        stage = 'caramelized';
      } else if (cookProg > 1.35) {
        burnProg += (dtSimulatedRealSec * intensity * 0.85) / def.burnWindowSec;
      }
    }

    if (burnProg >= 1) {
      stage = 'burnt';
      anyNewBurnt = true;
      maxBurn = Math.max(maxBurn, Math.min(1, burnProg));
    }

    return {
      ...item,
      temperatureC: itemTemp,
      cookProgress: cookProg,
      caramelizeProgress: caramProg,
      burnProgress: burnProg,
      stage,
      realLifeCookedSec: nextRealCooked,
      lastHeatLevel: heatLabel,
    };
  });

  return {
    ...vessel,
    temperatureC: nextTemp,
    items: nextItems,
    hasBurntBits: anyNewBurnt,
    burntLevel: Math.min(1, Math.max(0, maxBurn)),
  };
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

export function evaluateDish(
  platedItems: KitchenItem[],
  hadBurntBits: boolean
): DishEvaluation {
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

  for (const item of platedItems) {
    const def = INGREDIENTS[item.defId];
    if (!def) continue;
    const safeGrams = Math.max(0, Number.isFinite(item.grams) ? item.grams : 0);
    const factor = safeGrams / 100;
    macros.calories += def.nutritionPer100g.calories * factor;
    macros.proteinG += def.nutritionPer100g.protein * factor;
    macros.fatG += def.nutritionPer100g.fat * factor;
    macros.carbsG += def.nutritionPer100g.carbs * factor;
    macros.sugarG += def.nutritionPer100g.sugar * factor;
    macros.sodiumMg += def.nutritionPer100g.sodiumMg * factor;

    if (def.id === 'kosher_salt') flavor.salty += Math.min(40, item.quantity * 18);
    if (def.id === 'chicken_stock') {
      flavor.savory += 22;
      flavor.salty += 10;
    }
    if (def.id === 'chicken_breast' || def.id === 'egg') flavor.savory += 25;
    if (def.id === 'garlic') flavor.savory += 18;
    if (def.id === 'yellow_onion') {
      flavor.savory += 12;
      flavor.sweet +=
        item.stage === 'caramelized' ? 35 : item.stage === 'golden' ? 18 : 6;
    }
    if (def.id === 'tomato') {
      flavor.savory += 16;
      flavor.acid += 18;
      flavor.sweet += item.stage === 'caramelized' ? 20 : 10;
    }
    if (def.id === 'lemon') flavor.acid += Math.min(40, item.quantity * 18);
    if (def.id === 'butter' || def.id === 'olive_oil') {
      flavor.richness += Math.min(35, item.quantity * 14);
    }
    if (def.id === 'black_pepper') flavor.savory += 8;
    if (item.stage === 'burnt') flavor.bitter += 35;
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

  if (platedItems.length === 0) {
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

  const caramelizedOnions = platedItems.some(
    (i) => i.defId === 'yellow_onion' && i.stage === 'caramelized'
  );
  const translucentOnions = platedItems.some(
    (i) =>
      i.defId === 'yellow_onion' &&
      (i.stage === 'translucent' || i.stage === 'golden')
  );
  const rawOnion = platedItems.some(
    (i) => i.defId === 'yellow_onion' && i.stage === 'raw'
  );
  const burntItems = platedItems.filter((i) => i.stage === 'burnt');
  const rawChicken = platedItems.some(
    (i) =>
      i.defId === 'chicken_breast' &&
      (i.stage === 'raw' || i.stage === 'warming')
  );
  const cookedChicken = platedItems.some(
    (i) => i.defId === 'chicken_breast' && i.stage === 'cooked_through'
  );
  const hasSalt = platedItems.some((i) => i.defId === 'kosher_salt');
  const hasAcid = platedItems.some(
    (i) => i.defId === 'lemon' || i.defId === 'tomato'
  );
  const hasFat = platedItems.some((i) => INGREDIENTS[i.defId]?.isFat);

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

  if (burntItems.length > 0 || hadBurntBits) {
    score -= 18 * Math.max(1, burntItems.length);
    const names = burntItems
      .map((b) => INGREDIENTS[b.defId]?.name ?? b.defId)
      .join(', ');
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

  if (platedItems.length >= 4) {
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
  platedItems: KitchenItem[]
): RealLifeRecipe {
  const ingTotals = new Map<
    string,
    { name: string; qty: number; unit: string; cut?: CutStyle }
  >();
  for (const item of platedItems) {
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

  const steps: string[] = [];
  const prepCuts = Array.from(ingTotals.values()).filter((i) => i.cut);
  if (prepCuts.length > 0) {
    const cutList = prepCuts
      .map((i) => `${i.cut} ${i.name.toLowerCase()}`)
      .join(', ');
    steps.push(`Prep your ingredients on a clean board: ${cutList}.`);
  }

  const hasCaramelizedOnion = platedItems.some(
    (i) => i.defId === 'yellow_onion' && i.stage === 'caramelized'
  );
  const hasSauteedOnion = platedItems.some(
    (i) =>
      i.defId === 'yellow_onion' &&
      (i.stage === 'translucent' || i.stage === 'golden' || i.stage === 'seared')
  );
  const hasFat = platedItems.some((i) => INGREDIENTS[i.defId]?.isFat);

  if (hasFat) {
    const fatNames = platedItems
      .filter((i) => INGREDIENTS[i.defId]?.isFat)
      .map((i) => INGREDIENTS[i.defId].name.toLowerCase());
    const uniqueFats = Array.from(new Set(fatNames)).join(' and ');
    steps.push(
      `Warm ${uniqueFats} in a skillet over medium-low heat until melted and shimmering.`
    );
  }

  if (hasCaramelizedOnion) {
    steps.push(
      'Add the yellow onions and cook slowly over low to medium-low heat for 30–35 minutes, stirring occasionally, until deeply golden-brown and caramelized.'
    );
  } else if (hasSauteedOnion) {
    steps.push(
      'Add the yellow onions and sauté over medium heat for 5–7 minutes until translucent and tender.'
    );
  }

  const hasGarlic = platedItems.some((i) => i.defId === 'garlic');
  if (hasGarlic) {
    steps.push(
      'Stir in the garlic and cook gently for 45–60 seconds until fragrant (keep heat moderate so it does not burn).'
    );
  }

  const hasChicken = platedItems.some((i) => i.defId === 'chicken_breast');
  if (hasChicken) {
    steps.push(
      'Add chicken breast, sear until golden on both sides, and cook through (about 6–8 minutes total or 165°F internal).'
    );
  }

  const hasPasta = platedItems.some((i) => i.defId === 'pasta');
  const hasStock = platedItems.some((i) => i.defId === 'chicken_stock');
  if (hasPasta) {
    steps.push(
      hasStock
        ? 'Simmer pasta in chicken stock for 9–11 minutes until al dente.'
        : 'Boil pasta in salted water for 9–11 minutes until al dente, then drain and toss with pan ingredients.'
    );
  } else if (hasStock) {
    steps.push(
      'Pour in chicken stock to deglaze the pan and simmer 3–5 minutes to reduce into a glossy sauce.'
    );
  }

  const hasTomato = platedItems.some((i) => i.defId === 'tomato');
  if (hasTomato) {
    steps.push('Stir in tomatoes and cook 4–6 minutes until softened and saucy.');
  }

  const hasEgg = platedItems.some((i) => i.defId === 'egg');
  if (hasEgg) {
    steps.push(
      'Add egg and cook gently for 2–3 minutes until set to your liking.'
    );
  }

  const hasSeasoning = platedItems.some(
    (i) =>
      i.defId === 'kosher_salt' ||
      i.defId === 'black_pepper' ||
      i.defId === 'lemon'
  );
  if (hasSeasoning) {
    steps.push(
      'Finish to taste with kosher salt, cracked black pepper, and fresh lemon juice before plating.'
    );
  }

  if (steps.length === 0 && log.length > 0) {
    steps.push('Combine your chosen ingredients and plate to serve.');
  }

  const maxRealSec = platedItems.reduce(
    (acc, i) => Math.max(acc, i.realLifeCookedSec),
    0
  );
  const cookTimeMin = Math.max(2, Math.round(maxRealSec / 60));
  const prepTimeMin = Math.max(3, prepCuts.length * 3 + 2);

  return {
    prepTimeMin,
    cookTimeMin,
    servings: 2,
    ingredients,
    steps,
  };
}
