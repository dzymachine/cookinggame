import { describe, it, expect } from 'vitest';
import culinaryGraphJson from './culinaryGraph.json' with { type: 'json' };
import {
  getTopologicalOrder,
  validateCulinaryGraph,
  type CulinaryGraph,
} from './culinaryGraph';
import {
  addItemToVessel,
  applyDishTransformRules,
  createItem,
  createVessel,
  setVesselHeat,
  stirVessel,
} from './engine';

function cloneCanonicalGraph(): CulinaryGraph {
  return JSON.parse(JSON.stringify(culinaryGraphJson)) as CulinaryGraph;
}

describe('Culinary Graph DAG & Validator', () => {
  it('validates canonical src/sim/culinaryGraph.json as an acyclic irreversible DAG', () => {
    const graph = cloneCanonicalGraph();
    expect(validateCulinaryGraph(graph)).toEqual({
      valid: true,
      errors: [],
    });

    const topo = getTopologicalOrder(graph);
    expect(topo).not.toBeNull();
    expect(topo!.indexOf('egg:intact')).toBeLessThan(
      topo!.indexOf('egg:yolk_broken')
    );
    expect(topo!.indexOf('egg:yolk_broken')).toBeLessThan(
      topo!.indexOf('egg:whisked')
    );
    expect(topo!.indexOf('egg:whisked')).toBeLessThan(
      topo!.indexOf('egg:scrambled')
    );
    expect(topo!.indexOf('egg:whisked')).toBeLessThan(
      topo!.indexOf('egg:omelette')
    );
  });

  it('catches self-loops, 2-cycles, and multi-hop cycles in formEdges', () => {
    const selfLoop = cloneCanonicalGraph();
    selfLoop.formEdges.push({
      id: 'self_loop',
      defId: 'egg',
      fromForm: 'whisked',
      toForm: 'whisked',
      trigger: 'stir',
      minWhiskProgress: 0.2,
    });
    const selfRes = validateCulinaryGraph(selfLoop);
    expect(selfRes.valid).toBe(false);
    expect(selfRes.errors.some((e) => e.toLowerCase().includes('self-loop'))).toBe(
      true
    );

    const twoCycle = cloneCanonicalGraph();
    twoCycle.formEdges.push({
      id: 'back_to_intact',
      defId: 'egg',
      fromForm: 'yolk_broken',
      toForm: 'intact',
      trigger: 'stir',
      minWhiskProgress: 0.1,
    });
    const twoRes = validateCulinaryGraph(twoCycle);
    expect(twoRes.valid).toBe(false);
    expect(twoRes.errors.some((e) => e.includes('Cycle detected'))).toBe(true);
    expect(getTopologicalOrder(twoCycle)).toBeNull();

    const multiHopCycle = cloneCanonicalGraph();
    multiHopCycle.formEdges.push({
      id: 'whisked_to_intact',
      defId: 'egg',
      fromForm: 'whisked',
      toForm: 'intact',
      trigger: 'stir',
      minWhiskProgress: 0.8,
    });
    const multiRes = validateCulinaryGraph(multiHopCycle);
    expect(multiRes.valid).toBe(false);
    expect(
      multiRes.errors.some(
        (e) =>
          e.includes('Cycle detected') &&
          e.includes('egg:intact') &&
          e.includes('egg:whisked')
      )
    ).toBe(true);
  });

  it('catches cycles crossing between formEdges and dishTransformRules', () => {
    // Reverting an omelette back into whisked egg creates a cycle
    const reverseRule = cloneCanonicalGraph();
    reverseRule.dishTransformRules.push({
      id: 'unfold_omelette',
      label: 'Unfold Omelette (Forbidden)',
      priority: 50,
      vesselTypes: ['pan'],
      required: [{ defId: 'egg', form: 'omelette', minCount: 1 }],
      absorbTags: [],
      excludeIds: [],
      minCookProgress: 0.1,
      stirCondition: { mode: 'recent_stir', maxTimeSinceStirSec: 2 },
      resultDefId: 'egg',
      resultForm: 'whisked',
      mode: 'in_place',
      scoreBonus: 0,
      chefNote: '',
    });
    const res1 = validateCulinaryGraph(reverseRule);
    expect(res1.valid).toBe(false);
    expect(
      res1.errors.some(
        (e) =>
          e.includes('Cycle detected') &&
          e.includes('egg:whisked') &&
          e.includes('egg:omelette')
      )
    ).toBe(true);

    // Form edge going backwards from scrambled to intact also fails
    const scrambledBack = cloneCanonicalGraph();
    scrambledBack.formEdges.push({
      id: 'unscramble',
      defId: 'egg',
      fromForm: 'scrambled',
      toForm: 'intact',
      trigger: 'stir',
      minWhiskProgress: 0.1,
    });
    const res2 = validateCulinaryGraph(scrambledBack);
    expect(res2.valid).toBe(false);
    expect(res2.errors.some((e) => e.includes('Cycle detected'))).toBe(true);
  });

  it('rejects invalid node references, negative priorities, invalid vesselTypes, and contradictory excludeIds', () => {
    const badRefs = cloneCanonicalGraph();
    badRefs.formEdges.push({
      id: 'dangling',
      defId: 'egg',
      fromForm: 'whisked',
      toForm: 'souffle_missing',
      trigger: 'cook',
      minCookProgress: 0.8,
    });
    badRefs.dishTransformRules[0].priority = -10;
    badRefs.dishTransformRules[1].vesselTypes = ['blender' as 'pan'];
    badRefs.dishTransformRules[1].excludeIds = ['egg'];

    const res = validateCulinaryGraph(badRefs);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('egg:souffle_missing'))).toBe(true);
    expect(res.errors.some((e) => e.includes('invalid priority'))).toBe(true);
    expect(res.errors.some((e) => e.includes('blender'))).toBe(true);
    expect(res.errors.some((e) => e.includes('both requires and excludes'))).toBe(
      true
    );
  });

  it('executes custom graph rules dynamically in stirVessel and applyDishTransformRules', () => {
    const customGraph = cloneCanonicalGraph();
    customGraph.nodes.push({
      id: 'egg:frittata',
      defId: 'egg',
      form: 'frittata',
      label: 'Baked Frittata',
      kind: 'composite',
      whiskable: false,
    });
    customGraph.dishTransformRules.push({
      id: 'baked_frittata',
      label: 'Baked Frittata',
      priority: 110,
      vesselTypes: ['baking_dish'],
      required: [{ defId: 'egg', form: 'whisked', minCount: 1 }],
      absorbTags: ['fat', 'aromatic'],
      excludeIds: ['pasta'],
      minCookProgress: 0.7,
      stirCondition: { mode: 'undisturbed', minTimeSinceStirSec: 3 },
      resultDefId: 'egg',
      resultForm: 'frittata',
      mode: 'composite',
      scoreBonus: 10,
      chefNote: 'Puffed golden oven frittata.',
    });
    expect(validateCulinaryGraph(customGraph)).toEqual({
      valid: true,
      errors: [],
    });

    let dish = createVessel('baking_dish', 'ov_frit', 'Baking Dish');
    dish = setVesselHeat(dish, 'off');
    dish = addItemToVessel(dish, createItem('butter', 1, 'whole', 'bf'));
    dish = addItemToVessel(dish, createItem('yellow_onion', 1, 'diced', 'of'));
    dish = addItemToVessel(dish, createItem('egg', 2, 'whole', 'ef'));
    dish = addItemToVessel(dish, createItem('pasta', 1, 'whole', 'pf'));

    // Stir 3 times using customGraph
    dish = stirVessel(dish, 0.22, customGraph);
    dish = stirVessel(dish, 0.22, customGraph);
    dish = stirVessel(dish, 0.22, customGraph);
    expect(dish.items.find((i) => i.defId === 'egg')?.form).toBe('whisked');

    dish.elapsedSec = 10;
    dish.lastStirSec = 0;
    dish.items = dish.items.map((it) =>
      it.defId === 'egg' ? { ...it, cookProgress: 0.75 } : it
    );

    dish = applyDishTransformRules(dish, customGraph);
    expect(dish.items.map((i) => i.defId)).toEqual(['egg', 'pasta']);
    expect(dish.items[0].form).toBe('frittata');
    expect(dish.items[0].constituents?.map((c) => c.defId)).toEqual([
      'butter',
      'yellow_onion',
      'egg',
    ]);
  });
});
