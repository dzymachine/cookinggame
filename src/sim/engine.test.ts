import { describe, it, expect } from 'vitest';
import {
  addItemToVessel,
  computeVesselEmulsion,
  createItem,
  createVessel,
  evaluateDish,
  generateRealLifeRecipe,
  getBaselineTimeMultiplier,
  isTrackedCookingIngredient,
  replaceVessel,
  setVesselHeat,
  setVesselOvenTemp,
  stepVessel,
  stirVessel,
} from './engine';
import type { ActionLogEntry } from './types';

describe('Cooking simulation engine', () => {
  it('uses 1x baseline for quick ingredients (<3 min) and 5x for long ingredients (>=3 min)', () => {
    expect(getBaselineTimeMultiplier(60)).toBe(1); // garlic
    expect(getBaselineTimeMultiplier(45)).toBe(1); // butter
    expect(getBaselineTimeMultiplier(120)).toBe(1); // egg
    expect(getBaselineTimeMultiplier(360)).toBe(5); // onion
    expect(getBaselineTimeMultiplier(480)).toBe(5); // chicken
  });

  it('caramelizes yellow onions in butter on low heat without burning', () => {
    let pan = createVessel('pan', 'pan_1', 'Skillet');
    pan = setVesselHeat(pan, 'low');
    pan = addItemToVessel(pan, createItem('butter', 2, 'whole', 'b'));
    pan = addItemToVessel(pan, createItem('yellow_onion', 1, 'diced', 'o'));

    // ~24 simulated real minutes on low heat (5x baseline * 5x user = 25x per real sec)
    for (let i = 0; i < 20; i++) {
      pan = stepVessel(pan, 3, 5);
    }

    const onion = pan.items.find((i) => i.defId === 'yellow_onion')!;
    expect(onion.stage).toBe('caramelized');
    expect(pan.hasBurntBits).toBe(false);
  });

  it('burns onions and garlic on high heat if left too long and flags burnt bits until pan is replaced', () => {
    let pan = createVessel('pan', 'pan_1', 'Skillet');
    pan = setVesselHeat(pan, 'high');
    pan = addItemToVessel(pan, createItem('garlic', 2, 'minced', 'g'));
    pan = addItemToVessel(pan, createItem('yellow_onion', 1, 'diced', 'o'));

    for (let i = 0; i < 40; i++) {
      pan = stepVessel(pan, 3, 2);
    }

    const garlic = pan.items.find((i) => i.defId === 'garlic')!;
    expect(garlic.stage).toBe('burnt');
    expect(pan.hasBurntBits).toBe(true);

    const cleanPan = replaceVessel(pan);
    expect(cleanPan.items).toHaveLength(0);
    expect(cleanPan.hasBurntBits).toBe(false);
    expect(cleanPan.burntLevel).toBe(0);
    expect(cleanPan.cookedSec).toBe(0);
  });

  it('treats paused timeScale (0) as a strict no-op', () => {
    let pan = createVessel('pan', 'pan_1', 'Skillet');
    pan = setVesselHeat(pan, 'high');
    pan = addItemToVessel(pan, createItem('garlic', 1, 'minced', 'g'));
    const next = stepVessel(pan, 10, 0);
    expect(next).toBe(pan);
  });

  it('returns the exact idle vessel reference without allocating when idle', () => {
    const pan = createVessel('pan', 'pan_idle', 'Brass Skillet');
    expect(pan.cookedSec).toBe(0);
    expect(stepVessel(pan, 0.2, 1)).toBe(pan);

    const oven = createVessel('baking_dish', 'oven_idle', 'Baking Dish');
    expect(oven.cookedSec).toBe(0);
    expect(stepVessel(oven, 0.2, 5)).toBe(oven);

    // Non-idle (cooling down from 80C) still steps temperature toward ambient
    const cooling = { ...pan, temperatureC: 80 };
    const stepped = stepVessel(cooling, 0.2, 1);
    expect(stepped).not.toBe(cooling);
    expect(stepped.temperatureC).toBeLessThan(80);
    expect(stepped.cookedSec).toBe(0);

    // Non-zero cookedSec prevents idle fast-path until replaceVessel resets it
    const usedPan = { ...pan, cookedSec: 12 };
    expect(stepVessel(usedPan, 0.2, 1)).not.toBe(usedPan);
    const resetUsed = replaceVessel(usedPan);
    expect(resetUsed.cookedSec).toBe(0);
    expect(stepVessel(resetUsed, 0.2, 1)).toBe(resetUsed);
  });

  it('calculates macros, chef notes, burnt penalties, and generates real-life recipe', () => {
    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.stage = 'caramelized';

    const butter = createItem('butter', 2, 'whole', 'b');
    butter.stage = 'melted';

    const salt = createItem('kosher_salt', 0.5, 'whole', 's');
    const lemon = createItem('lemon', 1, 'whole', 'l');

    const evaluation = evaluateDish([onion, butter, salt, lemon], false);
    expect(evaluation.macros.calories).toBeGreaterThan(200);
    expect(evaluation.score).toBeGreaterThan(80);
    expect(
      evaluation.chefNotes.some((n) => n.toLowerCase().includes('caramelized'))
    ).toBe(true);

    const burntEval = evaluateDish([onion, butter], true);
    expect(burntEval.flavor.bitter).toBeGreaterThan(0);
    expect(burntEval.score).toBeLessThan(evaluation.score);

    const real = generateRealLifeRecipe([], [onion, butter, salt, lemon]);
    expect(real.ingredients.length).toBe(4);
    expect(real.cookTimeMin).toBe(30);
    expect(
      real.steps.some((s) => s.toLowerCase().includes('30–35 minutes'))
    ).toBe(true);

    const egg = createItem('egg', 1, 'whole', 'e_time');
    egg.stage = 'cooked_through';
    const customTimed = generateRealLifeRecipe([], [egg], 600);
    expect(customTimed.cookTimeMin).toBe(10);
  });

  it('raises mixProgress and stirCount on stirVessel, limits burn-protection to hot active heat, and resets on replaceVessel', () => {
    let pan = createVessel('pan', 'pan_stir', 'Skillet');
    expect(pan.mixProgress).toBe(0);
    expect(pan.stirCount).toBe(0);

    // Stirring an empty vessel is a no-op
    const emptyStir = stirVessel(pan);
    expect(emptyStir.mixProgress).toBe(0);
    expect(emptyStir.stirCount).toBe(0);

    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.burnProgress = 0.3;
    const burntGarlic = createItem('garlic', 1, 'minced', 'g');
    burntGarlic.stage = 'burnt';
    burntGarlic.burnProgress = 1.2;
    pan = addItemToVessel(pan, onion);
    pan = addItemToVessel(pan, burntGarlic);
    pan = addItemToVessel(pan, createItem('butter', 2, 'whole', 'b'));

    // Cold / off pan: stirring mixes but does NOT reduce burnProgress
    pan = stirVessel(pan);
    expect(pan.stirCount).toBe(1);
    expect(pan.mixProgress).toBeCloseTo(0.22, 4);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.3, 4);

    // Hot pan with burner off: still does NOT reduce burnProgress
    pan = { ...pan, temperatureC: 120 };
    pan = stirVessel(pan, 0.08);
    expect(pan.stirCount).toBe(2);
    expect(pan.mixProgress).toBeCloseTo(0.3, 4);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.3, 4);

    // Burner on, but still cold (< 55C): does NOT reduce burnProgress
    pan = setVesselHeat(pan, 'med');
    pan = { ...pan, temperatureC: 40 };
    pan = stirVessel(pan, 0.05);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.3, 4);

    // Active heat (>= 55C and heatLevel !== 'off'): reduces non-burnt burnProgress by 0.06, never resets burnt
    pan = { ...pan, temperatureC: 120 };
    pan = stirVessel(pan, 0.05);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.24, 4);
    expect(pan.items[1].stage).toBe('burnt');
    expect(pan.items[1].burnProgress).toBeCloseTo(1.2, 4);

    // Clamps mixProgress at 1 and burnProgress at 0
    for (let i = 0; i < 6; i++) {
      pan = stirVessel(pan);
    }
    expect(pan.stirCount).toBe(10);
    expect(pan.mixProgress).toBe(1);
    expect(pan.items[0].burnProgress).toBe(0);

    // Replacing vessel clears mixProgress, stirCount, and cookedSec
    pan.cookedSec = 42;
    const fresh = replaceVessel(pan);
    expect(fresh.mixProgress).toBe(0);
    expect(fresh.stirCount).toBe(0);
    expect(fresh.cookedSec).toBe(0);
    expect(fresh.items).toHaveLength(0);
  });

  it('computes evolving emulsion color, gloss, opacity, viscosity, and blendLabel as ingredients combine', () => {
    // Empty and raw dry pans have no sauce base
    const empty = createVessel('pan', 'pan_e', 'Skillet');
    const emptyEmulsion = computeVesselEmulsion(empty);
    expect(emptyEmulsion.hasSauceBase).toBe(false);
    expect(emptyEmulsion.sauceOpacity).toBe(0);
    expect(emptyEmulsion.blendLabel).toBe('Separate');

    let dryPan = createVessel('pan', 'pan_dry', 'Skillet');
    dryPan = addItemToVessel(dryPan, createItem('yellow_onion', 1, 'diced', 'o'));
    dryPan = addItemToVessel(dryPan, createItem('tomato', 1, 'diced', 't'));
    expect(computeVesselEmulsion(dryPan).hasSauceBase).toBe(false);

    // Melted butter + caramelized onion + softened tomato evolves across stirs
    let pan = createVessel('pan', 'pan_emul', 'Skillet');
    const butter = createItem('butter', 2, 'whole', 'b');
    butter.stage = 'melted';
    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.stage = 'caramelized';
    onion.caramelizeProgress = 0.85;
    const tomato = createItem('tomato', 1, 'diced', 't');
    tomato.stage = 'golden';
    tomato.cookProgress = 0.7;

    pan = addItemToVessel(pan, butter);
    pan = addItemToVessel(pan, onion);
    pan = addItemToVessel(pan, tomato);

    const e0 = computeVesselEmulsion(pan);
    expect(e0.hasSauceBase).toBe(true);
    expect(e0.blendLabel).toBe('Separate');
    expect(e0.sauceColor).toMatch(/^#[0-9a-f]{6}$/);

    pan = stirVessel(pan); // 0.22
    const e1 = computeVesselEmulsion(pan);
    expect(e1.blendLabel).toBe('Coating');

    pan = stirVessel(pan); // 0.44
    const e2 = computeVesselEmulsion(pan);
    expect(e2.blendLabel).toBe('Blending');

    pan = stirVessel(pan); // 0.66
    const e3 = computeVesselEmulsion(pan);
    expect(e3.blendLabel).toBe('Glossy Glaze');

    pan = stirVessel(pan); // 0.88
    const e4 = computeVesselEmulsion(pan);
    expect(e4.blendLabel).toBe('Rich Emulsion');

    // Gloss & opacity rise as elements emulsify, and color shifts richer/deeper
    expect(e4.sauceOpacity).toBeGreaterThan(e0.sauceOpacity);
    expect(e4.sauceOpacity).toBeLessThanOrEqual(0.92);
    expect(e4.sauceGloss).toBeGreaterThan(e0.sauceGloss);
    expect(e4.sauceGloss).toBeLessThanOrEqual(0.95);
    expect(e4.sauceGloss).toBeGreaterThanOrEqual(0.3);
    expect(e4.sauceColor).not.toBe(e0.sauceColor);

    // Viscosity: butter + tomato + caramelized onion is thicker than thin stock/oil
    let brothyPan = createVessel('pan', 'pan_broth', 'Skillet');
    brothyPan = addItemToVessel(brothyPan, createItem('chicken_stock', 1, 'whole', 's'));
    brothyPan = addItemToVessel(brothyPan, createItem('olive_oil', 1, 'whole', 'oil'));
    const brothEmulsion = computeVesselEmulsion(brothyPan);
    expect(brothEmulsion.hasSauceBase).toBe(true);
    expect(brothEmulsion.viscosity).toBeGreaterThanOrEqual(0.2);
    expect(brothEmulsion.viscosity).toBeLessThan(e4.viscosity);
    expect(e4.viscosity).toBeLessThanOrEqual(1.0);
  });

  it('tracks whole-vessel cookedSec only when hot with items and keeps seasonings/lemon untracked while olive oil resists burning', () => {
    expect(isTrackedCookingIngredient('yellow_onion')).toBe(true);
    expect(isTrackedCookingIngredient('chicken_breast')).toBe(true);
    expect(isTrackedCookingIngredient('butter')).toBe(true);
    expect(isTrackedCookingIngredient('chicken_stock')).toBe(true);

    expect(isTrackedCookingIngredient('kosher_salt')).toBe(false);
    expect(isTrackedCookingIngredient('black_pepper')).toBe(false);
    expect(isTrackedCookingIngredient('olive_oil')).toBe(false);
    expect(isTrackedCookingIngredient('lemon')).toBe(false);

    // Preheating an empty pan does NOT advance cookedSec
    let pan = createVessel('pan', 'pan_untracked', 'Skillet');
    pan = setVesselHeat(pan, 'high');
    pan = stepVessel(pan, 5, 1);
    expect(pan.cookedSec).toBe(0);
    expect(pan.temperatureC).toBeGreaterThan(55);

    pan = addItemToVessel(pan, createItem('olive_oil', 1, 'whole', 'oil'));
    pan = addItemToVessel(pan, createItem('kosher_salt', 1, 'whole', 'salt'));
    pan = addItemToVessel(pan, createItem('black_pepper', 1, 'whole', 'pep'));
    pan = addItemToVessel(pan, createItem('lemon', 1, 'whole', 'lem'));
    pan = addItemToVessel(pan, createItem('yellow_onion', 1, 'diced', 'onion'));

    // Paused (userTimeScale === 0) does NOT advance cookedSec
    pan = stepVessel(pan, 10, 0);
    expect(pan.cookedSec).toBe(0);

    for (let i = 0; i < 60; i++) {
      pan = stepVessel(pan, 1, 1);
    }

    const oil = pan.items.find((x) => x.defId === 'olive_oil')!;
    const salt = pan.items.find((x) => x.defId === 'kosher_salt')!;
    const pepper = pan.items.find((x) => x.defId === 'black_pepper')!;
    const lemon = pan.items.find((x) => x.defId === 'lemon')!;
    const onion = pan.items.find((x) => x.defId === 'yellow_onion')!;

    // Single whole-vessel cook timer advances 1x userTimeScale across active heat
    expect(pan.cookedSec).toBe(60);
    // Olive oil warms/shimmers but resists burning across 60s on high heat
    expect(oil.stage).toBe('golden');
    expect(salt.stage).toBe('raw');
    expect(pepper.stage).toBe('raw');
    expect(lemon.stage).toBe('raw');
    // Main ingredient still cooks normally with olive oil acting as fat
    expect(onion.stage).not.toBe('raw');

    // User timeScale (2x) scales vessel cookedSec linearly
    pan = stepVessel(pan, 5, 2);
    expect(pan.cookedSec).toBe(70);

    // Replacing vessel resets cookedSec to 0
    const swapped = replaceVessel(pan);
    expect(swapped.cookedSec).toBe(0);
  });

  it('cooks and burns minced garlic faster than whole garlic and slows overcrowded pans', () => {
    let pan = createVessel('pan', 'pan_cut', 'Skillet');
    pan = setVesselHeat(pan, 'high');
    pan = addItemToVessel(pan, createItem('garlic', 1, 'minced', 'g_minced'));
    pan = addItemToVessel(pan, createItem('garlic', 1, 'whole', 'g_whole'));

    for (let i = 0; i < 55; i++) {
      pan = stepVessel(pan, 1, 1);
    }

    const minced = pan.items.find((i) => i.id.endsWith('g_minced'))!;
    const whole = pan.items.find((i) => i.id.endsWith('g_whole'))!;
    expect(minced.cookProgress).toBeGreaterThan(whole.cookProgress);
    expect(minced.burnProgress).toBeGreaterThan(whole.burnProgress);
    expect(minced.stage).toBe('burnt');
    expect(whole.stage).not.toBe('burnt');

    // Overcrowded pan (> 350g) cooks slower than small batch
    let lightPan = createVessel('pan', 'pan_light', 'Skillet');
    lightPan = setVesselHeat(lightPan, 'med');
    lightPan = addItemToVessel(
      lightPan,
      createItem('chicken_breast', 1, 'whole', 'c1')
    );

    let heavyPan = createVessel('pan', 'pan_heavy', 'Skillet');
    heavyPan = setVesselHeat(heavyPan, 'med');
    heavyPan = addItemToVessel(
      heavyPan,
      createItem('chicken_breast', 8, 'whole', 'c8')
    );

    for (let i = 0; i < 15; i++) {
      lightPan = stepVessel(lightPan, 2, 1);
      heavyPan = stepVessel(heavyPan, 2, 1);
    }
    expect(heavyPan.items[0].cookProgress).toBeLessThan(
      lightPan.items[0].cookProgress
    );
  });

  it('cools slower when turned off and continues carryover cooking while temperature stays >= 85C', () => {
    // Compare heating rate vs cooling rate
    let hotPan = createVessel('pan', 'pan_heat', 'Skillet');
    hotPan = setVesselHeat(hotPan, 'high');
    hotPan = stepVessel(hotPan, 1, 1);
    const heatDelta = hotPan.temperatureC - 22;

    let offPan = createVessel('pan', 'pan_cool', 'Skillet');
    offPan.temperatureC = 245;
    offPan = setVesselHeat(offPan, 'off');
    offPan = addItemToVessel(offPan, createItem('egg', 1, 'whole', 'e1'));
    const beforeCook = offPan.items[0].cookProgress;

    offPan = stepVessel(offPan, 1, 1);
    const coolDelta = 245 - offPan.temperatureC;
    // Both have same temp span (223C), so 0.18 coolRate drops less than 0.45 heatRate
    expect(coolDelta).toBeLessThan(heatDelta);
    expect(offPan.temperatureC).toBeGreaterThanOrEqual(85);
    expect(offPan.items[0].cookProgress).toBeGreaterThan(beforeCook);

    // Once cooled below 85C with burner off, carryover cooking stops
    let coolPan = createVessel('pan', 'pan_cold_off', 'Skillet');
    coolPan.temperatureC = 80;
    coolPan = addItemToVessel(coolPan, createItem('egg', 1, 'whole', 'e2'));
    coolPan = stepVessel(coolPan, 2, 1);
    expect(coolPan.temperatureC).toBeLessThan(80);
    expect(coolPan.items[0].cookProgress).toBe(0);
  });

  it('never regresses caramelized onions and advances medium/high onions through golden to seared', () => {
    let pan = createVessel('pan', 'pan_onion', 'Skillet');
    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.stage = 'caramelized';
    onion.cookProgress = 1.05;
    onion.caramelizeProgress = 0.8;
    pan = addItemToVessel(pan, onion);
    pan.temperatureC = 200;
    pan = setVesselHeat(pan, 'high');

    // Without fat on high heat, caramelized onion must stay caramelized until burnt
    pan = stepVessel(pan, 1, 1);
    expect(pan.items[0].stage).toBe('caramelized');
    expect(pan.items[0].stage).not.toBe('seared');
    expect(pan.items[0].stage).not.toBe('golden');

    // Fresh onion on medium heat progresses warming -> translucent -> golden -> seared
    let medPan = createVessel('pan', 'pan_med_onion', 'Skillet');
    medPan = setVesselHeat(medPan, 'med');
    medPan = addItemToVessel(
      medPan,
      createItem('yellow_onion', 1, 'sliced', 'o2')
    );

    const stageOrder: string[] = [];
    for (let i = 0; i < 70; i++) {
      medPan = stepVessel(medPan, 2, 1);
      const st = medPan.items[0].stage;
      if (stageOrder[stageOrder.length - 1] !== st) {
        stageOrder.push(st);
      }
    }
    expect(stageOrder).toEqual([
      'warming',
      'translucent',
      'golden',
      'seared',
      'burnt',
    ]);
  });

  it('burns butter faster and at lower heat than olive oil', () => {
    // On med_low, butter eventually burns while olive oil never burns
    let butterMedLow = createVessel('pan', 'p_bml', 'Skillet');
    butterMedLow = setVesselHeat(butterMedLow, 'med_low');
    butterMedLow = addItemToVessel(
      butterMedLow,
      createItem('butter', 1, 'whole', 'b1')
    );

    let oilMedLow = createVessel('pan', 'p_oml', 'Skillet');
    oilMedLow = setVesselHeat(oilMedLow, 'med_low');
    oilMedLow = addItemToVessel(
      oilMedLow,
      createItem('olive_oil', 1, 'whole', 'o1')
    );

    for (let i = 0; i < 360; i++) {
      butterMedLow = stepVessel(butterMedLow, 1, 1);
      oilMedLow = stepVessel(oilMedLow, 1, 1);
    }
    expect(butterMedLow.items[0].stage).toBe('burnt');
    expect(oilMedLow.items[0].stage).toBe('golden');
    expect(oilMedLow.items[0].burnProgress).toBe(0);

    // On high heat, butter reaches burnt much earlier than olive oil
    let butterHigh = createVessel('pan', 'p_bh', 'Skillet');
    butterHigh = setVesselHeat(butterHigh, 'high');
    butterHigh = addItemToVessel(
      butterHigh,
      createItem('butter', 1, 'whole', 'b2')
    );

    let oilHigh = createVessel('pan', 'p_oh', 'Skillet');
    oilHigh = setVesselHeat(oilHigh, 'high');
    oilHigh = addItemToVessel(
      oilHigh,
      createItem('olive_oil', 1, 'whole', 'o2')
    );

    let butterBurnSec = -1;
    let oilBurnSec = -1;
    for (let sec = 1; sec <= 220; sec++) {
      butterHigh = stepVessel(butterHigh, 1, 1);
      oilHigh = stepVessel(oilHigh, 1, 1);
      if (butterBurnSec < 0 && butterHigh.items[0].stage === 'burnt') {
        butterBurnSec = sec;
      }
      if (oilBurnSec < 0 && oilHigh.items[0].stage === 'burnt') {
        oilBurnSec = sec;
      }
    }
    expect(butterBurnSec).toBeGreaterThan(0);
    expect(oilBurnSec).toBeGreaterThan(butterBurnSec);
  });

  it('requires meaningful non-burnt liquid for pasta and handles oven temps and burntLevel updates', () => {
    // 1 tbsp lemon (15g) is not enough liquid to boil pasta
    let dryishPan = createVessel('pan', 'p_lem', 'Skillet');
    dryishPan = setVesselHeat(dryishPan, 'med');
    dryishPan = addItemToVessel(dryishPan, createItem('lemon', 1, 'whole', 'l'));
    dryishPan = addItemToVessel(dryishPan, createItem('pasta', 1, 'whole', 'p'));
    for (let i = 0; i < 60; i++) {
      dryishPan = stepVessel(dryishPan, 1, 2);
    }
    const dryPasta = dryishPan.items.find((i) => i.defId === 'pasta')!;
    expect(dryPasta.stage).not.toBe('al_dente');
    expect(dryPasta.burnProgress).toBeGreaterThan(0);

    // Burnt chicken stock (stage === 'burnt') does not count as liquid for pasta
    let burntStockPot = createVessel('pot', 'pot_burnt_stk', 'Stockpot');
    burntStockPot = setVesselHeat(burntStockPot, 'med');
    const burntStock = createItem('chicken_stock', 1, 'whole', 'bs');
    burntStock.stage = 'burnt';
    burntStock.burnProgress = 1;
    burntStockPot = addItemToVessel(burntStockPot, burntStock);
    burntStockPot = addItemToVessel(
      burntStockPot,
      createItem('pasta', 1, 'whole', 'p_bs')
    );
    for (let i = 0; i < 60; i++) {
      burntStockPot = stepVessel(burntStockPot, 1, 2);
    }
    const dryPastaInBurnt = burntStockPot.items.find((i) => i.defId === 'pasta')!;
    expect(dryPastaInBurnt.stage).not.toBe('al_dente');
    expect(dryPastaInBurnt.burnProgress).toBeGreaterThan(0);

    // 1 cup chicken stock (240g) boils pasta warming -> al_dente -> overcooked -> burnt
    let pot = createVessel('pot', 'pot_pasta', 'Stockpot');
    pot = setVesselHeat(pot, 'med');
    pot = addItemToVessel(
      pot,
      createItem('chicken_stock', 1, 'whole', 'stock')
    );
    pot = addItemToVessel(pot, createItem('pasta', 1, 'whole', 'pasta'));

    const pastaStages = new Set<string>();
    for (let i = 0; i < 160; i++) {
      pot = stepVessel(pot, 2, 2);
      pastaStages.add(pot.items.find((x) => x.defId === 'pasta')!.stage);
    }
    expect(pastaStages.has('warming')).toBe(true);
    expect(pastaStages.has('al_dente')).toBe(true);
    expect(pastaStages.has('overcooked')).toBe(true);
    expect(pastaStages.has('burnt')).toBe(true);

    // Oven 300F does not clamp intensity up to 0.35; 400F counts as high heat
    let oven300 = createVessel('baking_dish', 'ov300', 'Baking Dish');
    oven300.temperatureC = 149;
    oven300 = setVesselOvenTemp(oven300, 300);
    oven300 = addItemToVessel(
      oven300,
      createItem('chicken_breast', 1, 'whole', 'c300')
    );
    oven300 = stepVessel(oven300, 4, 1);
    // 4s * 5 baseMult = 20s; intensity 0.25 -> 20 * 0.25 / 480 = 0.010417 (vs 0.01458 at 0.35)
    expect(oven300.items[0].cookProgress).toBeCloseTo((20 * 0.25) / 480, 4);

    let oven400 = createVessel('baking_dish', 'ov400', 'Baking Dish');
    oven400.temperatureC = 204;
    oven400 = setVesselOvenTemp(oven400, 400);
    const hotButter = createItem('butter', 1, 'whole', 'b400');
    hotButter.cookProgress = 1.0; // > 0.95 triggers high-heat burn on 400F
    oven400 = addItemToVessel(oven400, hotButter);
    oven400 = stepVessel(oven400, 5, 1);
    expect(oven400.items[0].burnProgress).toBeGreaterThan(0);

    // Already-burnt item updates vessel.burntLevel
    let burntPan = createVessel('pan', 'p_burnt_lvl', 'Skillet');
    burntPan = setVesselHeat(burntPan, 'high');
    burntPan.temperatureC = 220;
    const preBurnt = createItem('garlic', 1, 'minced', 'gb');
    preBurnt.stage = 'burnt';
    preBurnt.burnProgress = 0.5;
    burntPan = addItemToVessel(burntPan, preBurnt);
    burntPan = stepVessel(burntPan, 10, 1);
    expect(burntPan.hasBurntBits).toBe(true);
    expect(burntPan.burntLevel).toBeGreaterThan(0.5);
  });

  it('aggregates split pours identically in evaluateDish and critiques overcooked/raw protein, pasta, and egg', () => {
    const singleStock = createItem('chicken_stock', 1, 'whole', 's_single');
    singleStock.stage = 'reduced';
    const pastaSingle = createItem('pasta', 1, 'whole', 'p_single');
    pastaSingle.stage = 'al_dente';
    const saltSingle = createItem('kosher_salt', 0.5, 'whole', 'k_single');

    const singleEval = evaluateDish(
      [singleStock, pastaSingle, saltSingle],
      false
    );

    const splitStock = Array.from({ length: 5 }, (_, idx) => {
      const pour = createItem('chicken_stock', 0.2, 'whole', `s_${idx}`);
      pour.stage = 'reduced';
      return pour;
    });
    const splitEval = evaluateDish(
      [...splitStock, pastaSingle, saltSingle],
      false
    );

    expect(splitEval.macros).toEqual(singleEval.macros);
    expect(splitEval.flavor).toEqual(singleEval.flavor);
    expect(splitEval.score).toBe(singleEval.score);
    expect(splitEval.ratingLabel).toBe(singleEval.ratingLabel);
    expect(splitEval.chefNotes).toEqual(singleEval.chefNotes);

    // Stage critiques: overcooked chicken, raw/overcooked pasta, raw egg
    const overChicken = createItem('chicken_breast', 1, 'whole', 'oc');
    overChicken.stage = 'overcooked';
    const rawPasta = createItem('pasta', 1, 'whole', 'rp');
    rawPasta.stage = 'raw';
    const rawEgg = createItem('egg', 1, 'whole', 're');
    rawEgg.stage = 'raw';
    const salt = createItem('kosher_salt', 0.5, 'whole', 'ks');

    const badEval = evaluateDish([overChicken, rawPasta, rawEgg, salt], false);
    expect(
      badEval.chefNotes.some((n) => n.toLowerCase().includes('overcooked'))
    ).toBe(true);
    expect(
      badEval.chefNotes.some((n) => n.toLowerCase().includes('pasta'))
    ).toBe(true);
    expect(
      badEval.chefNotes.some((n) => n.toLowerCase().includes('egg'))
    ).toBe(true);
    expect(badEval.score).toBeLessThan(68);

    const overPasta = createItem('pasta', 1, 'whole', 'op');
    overPasta.stage = 'overcooked';
    const overPastaEval = evaluateDish([overPasta, salt], false);
    const alDenteEval = evaluateDish([pastaSingle, salt], false);
    expect(overPastaEval.score).toBeLessThan(alDenteEval.score);
    expect(
      overPastaEval.chefNotes.some((n) => n.toLowerCase().includes('overcooked'))
    ).toBe(true);
  });

  it('generates vessel-aware recipes for baking dish / stockpot and lists only seasonings actually present', () => {
    const chicken = createItem('chicken_breast', 1, 'whole', 'chk');
    chicken.stage = 'cooked_through';
    chicken.lastHeatLevel = 'oven_400';
    const salt = createItem('kosher_salt', 0.5, 'whole', 'slt');

    const ovenLog: ActionLogEntry[] = [
      {
        id: '1',
        simSec: 1,
        station: 'oven',
        type: 'add_to_vessel',
        summary: 'Added Chicken Breast to Baking Dish.',
        defId: 'chicken_breast',
        vesselType: 'baking_dish',
      },
      {
        id: '2',
        simSec: 2,
        station: 'oven',
        type: 'set_heat',
        summary: 'Preheated Oven to 400°F.',
        vesselType: 'baking_dish',
        heatLabel: '400°F',
      },
    ];
    const ovenRecipe = generateRealLifeRecipe(ovenLog, [chicken, salt]);
    const ovenText = ovenRecipe.steps.join(' ').toLowerCase();
    expect(ovenText).toContain('baking dish');
    expect(ovenText).toContain('400°f');
    expect(ovenText).toContain('kosher salt');
    expect(ovenText).not.toContain('black pepper');
    expect(ovenText).not.toContain('lemon');

    const pasta = createItem('pasta', 1, 'whole', 'pst');
    pasta.stage = 'al_dente';
    const stock = createItem('chicken_stock', 1, 'whole', 'stk');
    stock.stage = 'reduced';

    const potLog: ActionLogEntry[] = [
      {
        id: '3',
        simSec: 1,
        station: 'stove',
        type: 'add_to_vessel',
        summary: 'Added Chicken Stock to Sage Stockpot.',
        defId: 'chicken_stock',
        vesselType: 'pot',
      },
      {
        id: '4',
        simSec: 2,
        station: 'stove',
        type: 'add_to_vessel',
        summary: 'Added Artisan Pasta to Sage Stockpot.',
        defId: 'pasta',
        vesselType: 'pot',
      },
    ];
    const potRecipe = generateRealLifeRecipe(potLog, [pasta, stock]);
    const potText = potRecipe.steps.join(' ').toLowerCase();
    expect(potText).toContain('stockpot');
    expect(potText).not.toContain('kosher salt');
    expect(potText).not.toContain('black pepper');
    expect(potText).not.toContain('lemon');
  });

  it('transitions egg form intact -> yolk_broken -> whisked on stirVessel and stops whisking once cooked or transformed', () => {
    let pan = createVessel('pan', 'pan_egg_whisk', 'Skillet');
    const egg = createItem('egg', 2, 'whole', 'e_whisk');
    const butter = createItem('butter', 1, 'whole', 'b_whisk');

    expect(egg.form).toBe('intact');
    expect(egg.whiskProgress).toBe(0);
    expect(butter.form).toBeUndefined();

    pan = addItemToVessel(pan, butter);
    pan = addItemToVessel(pan, egg);

    // 1st stir: 0.242 >= 0.15 -> yolk_broken
    pan = stirVessel(pan);
    expect(pan.stirCount).toBe(1);
    expect(pan.lastStirSec).toBe(0);
    expect(pan.items[1].whiskProgress).toBeCloseTo(0.242, 4);
    expect(pan.items[1].form).toBe('yolk_broken');

    // 2nd stir: 0.484 -> still yolk_broken
    pan = stirVessel(pan);
    expect(pan.items[1].whiskProgress).toBeCloseTo(0.484, 4);
    expect(pan.items[1].form).toBe('yolk_broken');

    // 3rd stir: 0.726 >= 0.55 -> whisked
    pan = stirVessel(pan);
    expect(pan.items[1].whiskProgress).toBeCloseTo(0.726, 4);
    expect(pan.items[1].form).toBe('whisked');

    // Once cookProgress >= 0.6 or burnt, stirring no longer advances whiskProgress
    const settingEgg = createItem('egg', 1, 'whole', 'e_set');
    settingEgg.cookProgress = 0.62;
    let hotPan = createVessel('pan', 'pan_set', 'Skillet');
    hotPan = addItemToVessel(hotPan, settingEgg);
    hotPan = stirVessel(hotPan);
    expect(hotPan.items[0].form).toBe('intact');
    expect(hotPan.items[0].whiskProgress).toBe(0);
  });

  it('transitions whisked eggs to scrambled when stirred recently at cookProgress >= 0.52', () => {
    let pan = createVessel('pan', 'pan_scramble', 'Skillet');
    pan = setVesselHeat(pan, 'med');
    pan = addItemToVessel(pan, createItem('butter', 1, 'whole', 'b_scr'));
    pan = addItemToVessel(pan, createItem('egg', 2, 'whole', 'e_scr'));

    // Whisk until form === 'whisked'
    pan = stirVessel(pan);
    pan = stirVessel(pan);
    pan = stirVessel(pan);
    expect(pan.items.find((i) => i.defId === 'egg')?.form).toBe('whisked');

    // Cook while actively stirring every 2 seconds until scrambled triggers
    for (let i = 0; i < 60; i++) {
      pan = stepVessel(pan, 2, 1);
      const egg = pan.items.find((x) => x.defId === 'egg')!;
      if (egg.form === 'scrambled') break;
      pan = stirVessel(pan);
    }

    const scrambled = pan.items.find((i) => i.defId === 'egg')!;
    expect(scrambled.form).toBe('scrambled');
    expect(scrambled.cookProgress).toBeGreaterThanOrEqual(0.52);

    // Resting undisturbed afterwards keeps scrambled (never mutates to omelette)
    for (let i = 0; i < 40; i++) {
      pan = stepVessel(pan, 2, 1);
    }
    expect(pan.items).toHaveLength(2);
    expect(pan.items.find((i) => i.defId === 'egg')!.form).toBe('scrambled');
    expect(pan.items.find((i) => i.defId === 'egg')!.stage).toBe('cooked_through');

    const scrambledEval = evaluateDish(pan.items, pan.hasBurntBits);
    expect(
      scrambledEval.chefNotes.some((n) => n.toLowerCase().includes('scrambled'))
    ).toBe(true);
  });

  it('rewrites whisked egg and compatible pan fillings into a single composite omelette when cooked undisturbed', () => {
    let pan = createVessel('pan', 'pan_omelette', 'Skillet');
    pan = setVesselHeat(pan, 'med_low');
    pan = addItemToVessel(pan, createItem('butter', 1, 'whole', 'b_om'));
    pan = addItemToVessel(pan, createItem('yellow_onion', 1, 'diced', 'o_om'));
    pan = addItemToVessel(pan, createItem('kosher_salt', 0.5, 'whole', 's_om'));

    // Warm aromatics gently, then add eggs and whisk
    for (let i = 0; i < 5; i++) {
      pan = stepVessel(pan, 2, 1);
    }
    pan = addItemToVessel(pan, createItem('egg', 2, 'whole', 'e_om'));
    pan = stirVessel(pan);
    pan = stirVessel(pan);
    pan = stirVessel(pan);
    expect(pan.items.find((i) => i.defId === 'egg')?.form).toBe('whisked');

    // Let rest undisturbed until omelette folds at cookProgress >= 0.72 and timeSinceStir > 4
    for (let i = 0; i < 120; i++) {
      pan = stepVessel(pan, 2, 1);
      if (pan.items.some((x) => x.form === 'omelette')) break;
    }

    expect(pan.items).toHaveLength(1);
    const omelette = pan.items[0];
    expect(omelette.defId).toBe('egg');
    expect(omelette.form).toBe('omelette');
    expect(omelette.quantity).toBe(2);
    expect(omelette.grams).toBeCloseTo(226.5, 1);
    expect(omelette.constituents).toHaveLength(4);
    expect(omelette.constituents!.map((c) => c.defId)).toEqual([
      'butter',
      'yellow_onion',
      'kosher_salt',
      'egg',
    ]);
    expect(omelette.cookProgress).toBeGreaterThanOrEqual(0.72);
    expect(['seared', 'cooked_through']).toContain(omelette.stage);

    // Pasta and burnt bits stay unabsorbed outside the omelette
    let mixedPan = createVessel('pan', 'pan_mixed', 'Skillet');
    mixedPan = setVesselHeat(mixedPan, 'med');
    mixedPan.temperatureC = 170;
    const whisked = createItem('egg', 1, 'whole', 'e_mix');
    whisked.form = 'whisked';
    whisked.whiskProgress = 0.8;
    whisked.cookProgress = 0.75;
    const pasta = createItem('pasta', 1, 'whole', 'p_mix');
    const burntGarlic = createItem('garlic', 1, 'minced', 'g_mix');
    burntGarlic.stage = 'burnt';
    burntGarlic.burnProgress = 1.1;
    mixedPan = addItemToVessel(mixedPan, whisked);
    mixedPan = addItemToVessel(mixedPan, createItem('butter', 1, 'whole', 'b_mix'));
    mixedPan = addItemToVessel(mixedPan, pasta);
    mixedPan = addItemToVessel(mixedPan, burntGarlic);
    mixedPan = stepVessel(mixedPan, 5, 1);

    expect(mixedPan.items.map((i) => i.defId)).toEqual(['egg', 'pasta', 'garlic']);
    expect(mixedPan.items[0].form).toBe('omelette');
    expect(mixedPan.items[0].constituents!.map((c) => c.defId)).toEqual([
      'egg',
      'butter',
    ]);

    // Pot never creates an omelette even if undisturbed past 0.72
    let pot = createVessel('pot', 'pot_no_om', 'Stockpot');
    pot = setVesselHeat(pot, 'med');
    pot.temperatureC = 170;
    const potEgg = createItem('egg', 1, 'whole', 'e_pot');
    potEgg.form = 'whisked';
    potEgg.whiskProgress = 0.8;
    potEgg.cookProgress = 0.8;
    pot = addItemToVessel(pot, potEgg);
    pot = stepVessel(pot, 5, 1);
    expect(pot.items[0].form).toBe('whisked');
  });

  it('unwraps omelette constituents in evaluateDish and generateRealLifeRecipe with +8 bonus', () => {
    let pan = createVessel('pan', 'pan_eval_om', 'Skillet');
    pan = setVesselHeat(pan, 'med_low');
    pan = addItemToVessel(pan, createItem('butter', 1, 'whole', 'b_eval'));
    pan = addItemToVessel(pan, createItem('yellow_onion', 1, 'diced', 'o_eval'));
    pan = addItemToVessel(pan, createItem('kosher_salt', 0.5, 'whole', 's_eval'));
    pan = addItemToVessel(pan, createItem('egg', 2, 'whole', 'e_eval'));

    pan = stirVessel(pan);
    pan = stirVessel(pan);
    pan = stirVessel(pan);

    // Cook undisturbed through omelette transformation up to cooked_through
    for (let i = 0; i < 140; i++) {
      pan = stepVessel(pan, 2, 1);
      const om = pan.items.find((x) => x.form === 'omelette');
      if (om && om.stage === 'cooked_through') break;
    }

    const omelette = pan.items[0];
    expect(omelette.form).toBe('omelette');
    expect(omelette.stage).toBe('cooked_through');

    const omeletteEval = evaluateDish(pan.items, pan.hasBurntBits);
    const plainConstituents = omelette.constituents!.map((c) =>
      c.defId === 'egg'
        ? { ...c, form: 'intact' as const, stage: omelette.stage }
        : c
    );
    const plainEval = evaluateDish(plainConstituents, false);

    expect(omeletteEval.macros).toEqual(plainEval.macros);
    expect(omeletteEval.flavor).toEqual(plainEval.flavor);
    expect(omeletteEval.score).toBe(plainEval.score + 8);
    expect(
      omeletteEval.chefNotes.some((n) => n.toLowerCase().includes('omelette'))
    ).toBe(true);

    // Overcooked omelette loses the +8 well-cooked bonus
    const overcookedOm = {
      ...omelette,
      stage: 'overcooked' as const,
      cookProgress: 1.5,
    };
    const overEval = evaluateDish([overcookedOm], false);
    expect(overEval.score).toBeLessThan(omeletteEval.score);
    expect(
      overEval.chefNotes.some((n) => n.toLowerCase().includes('omelette'))
    ).toBe(false);

    const recipe = generateRealLifeRecipe([], pan.items);
    expect(recipe.ingredients).toHaveLength(4);
    const ingText = recipe.ingredients.join(' | ');
    expect(ingText).toContain('Unsalted Butter');
    expect(ingText).toContain('Yellow Onion, diced');
    expect(ingText).toContain('Kosher Salt');
    expect(ingText).toContain('2 eggs Farm Egg');
    expect(recipe.steps.join(' ').toLowerCase()).toContain('omelette');
  });
});
