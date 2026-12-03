import { describe, it, expect } from 'vitest';
import {
  addItemToVessel,
  computeVesselEmulsion,
  createItem,
  createVessel,
  evaluateDish,
  generateRealLifeRecipe,
  getBaselineTimeMultiplier,
  replaceVessel,
  setVesselHeat,
  stepVessel,
  stirVessel,
} from './engine';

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
    expect(stepVessel(pan, 0.2, 1)).toBe(pan);

    const oven = createVessel('baking_dish', 'oven_idle', 'Baking Dish');
    expect(stepVessel(oven, 0.2, 5)).toBe(oven);

    // Non-idle (cooling down from 80C) still steps temperature toward ambient
    const cooling = { ...pan, temperatureC: 80 };
    const stepped = stepVessel(cooling, 0.2, 1);
    expect(stepped).not.toBe(cooling);
    expect(stepped.temperatureC).toBeLessThan(80);
  });

  it('calculates macros, chef notes, burnt penalties, and generates real-life recipe', () => {
    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.stage = 'caramelized';
    onion.realLifeCookedSec = 1800;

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
    expect(
      real.steps.some((s) => s.toLowerCase().includes('30–35 minutes'))
    ).toBe(true);
  });

  it('raises mixProgress and stirCount on stirVessel, preserves burn-protection, and resets on replaceVessel', () => {
    let pan = createVessel('pan', 'pan_stir', 'Skillet');
    expect(pan.mixProgress).toBe(0);
    expect(pan.stirCount).toBe(0);

    // Stirring an empty vessel is a no-op
    const emptyStir = stirVessel(pan);
    expect(emptyStir.mixProgress).toBe(0);
    expect(emptyStir.stirCount).toBe(0);

    const onion = createItem('yellow_onion', 1, 'diced', 'o');
    onion.burnProgress = 0.3;
    pan = addItemToVessel(pan, onion);
    pan = addItemToVessel(pan, createItem('butter', 2, 'whole', 'b'));

    // Default stir amount (0.22) + burn protection (-0.14)
    pan = stirVessel(pan);
    expect(pan.stirCount).toBe(1);
    expect(pan.mixProgress).toBeCloseTo(0.22, 4);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.16, 4);

    // Custom manual drag stir amount (0.08)
    pan = stirVessel(pan, 0.08);
    expect(pan.stirCount).toBe(2);
    expect(pan.mixProgress).toBeCloseTo(0.3, 4);
    expect(pan.items[0].burnProgress).toBeCloseTo(0.02, 4);

    // Clamps mixProgress at 1 and burnProgress at 0
    for (let i = 0; i < 6; i++) {
      pan = stirVessel(pan);
    }
    expect(pan.stirCount).toBe(8);
    expect(pan.mixProgress).toBe(1);
    expect(pan.items[0].burnProgress).toBe(0);

    // Replacing vessel clears mixProgress and stirCount
    const fresh = replaceVessel(pan);
    expect(fresh.mixProgress).toBe(0);
    expect(fresh.stirCount).toBe(0);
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
});
