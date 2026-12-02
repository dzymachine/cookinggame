import { describe, it, expect } from 'vitest';
import {
  addItemToVessel,
  createItem,
  createVessel,
  evaluateDish,
  generateRealLifeRecipe,
  getBaselineTimeMultiplier,
  replaceVessel,
  setVesselHeat,
  stepVessel,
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
});
