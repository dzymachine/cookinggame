import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItem, createVessel } from '../sim/engine';
import { useUiStore } from './useUiStore';
import { EMPTY_USER_STATS, useLibraryStore } from './useLibraryStore';
import { useKitchenStore } from './useKitchenStore';
import { registerSkilletSnapshotProvider } from './skilletSnapshot';
import {
  computeBowlLift,
  computeButterMeltScale,
  computeWholeBowlLift,
  isMeltedButter,
} from '../scene/SkilletStirSystem';
import { buildPlatedComponentPills } from '../components/PlatingPanel';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function resetStores() {
  useUiStore.getState().clearToast();
  useUiStore.setState({
    screen: 'home',
    recipeBookInitialTab: 'recipes',
    mood: 'morning',
    chefHud: true,
    dockOpen: true,
    spiceRackOpen: false,
    audioMuted: true,
    hoverHint: null,
    toast: null,
  });

  useLibraryStore.setState({
    user: null,
    userStats: EMPTY_USER_STATS,
    availableUsers: [],
    usingDb: false,
    authLoading: false,
    authError: null,
    recipes: [],
    trails: [],
    viewingRecipe: null,
  });

  useKitchenStore.setState({
    station: 'pantry',
    timeScale: 1,
    simSec: 0,
    activeStoveVessel: 'pan',
    basket: [],
    activePrepId: null,
    forkParentId: undefined,
    vessels: {
      pan: createVessel('pan', 'skillet_1', 'Brass Skillet'),
      pot: createVessel('pot', 'pot_1', 'Sage Stockpot'),
      oven: createVessel('baking_dish', 'oven_1', 'Baking Dish'),
    },
    platedItems: [],
    platedHadBurntBits: false,
    platedEmulsion: null,
    platedPieceSnapshots: {},
    actionLog: [],
    beforeCut: null,
    chopSeq: 0,
    stirSeq: 0,
    tossSeq: 0,
    feelSeq: 0,
    pourState: null,
    condimentAnimRequest: null,
  });
}

describe('Zustand stores', () => {
  beforeEach(() => {
    resetStores();
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('manages UI flags, navigation, and auto-clearing toasts in useUiStore', () => {
    vi.useFakeTimers();
    const ui = useUiStore.getState();
    expect(ui.screen).toBe('home');
    expect(ui.audioMuted).toBe(true);

    ui.openRecipeBook('trails');
    expect(useUiStore.getState().screen).toBe('recipe_book');
    expect(useUiStore.getState().recipeBookInitialTab).toBe('trails');

    ui.toggleMood();
    ui.toggleChefHud();
    ui.toggleDockOpen();
    ui.toggleAudio();
    expect(useUiStore.getState().mood).toBe('golden_hour');
    expect(useUiStore.getState().chefHud).toBe(false);
    expect(useUiStore.getState().dockOpen).toBe(false);
    expect(useUiStore.getState().audioMuted).toBe(false);

    ui.showToast('Sizzling!');
    expect(useUiStore.getState().toast).toBe('Sizzling!');
    vi.advanceTimersByTime(2800);
    expect(useUiStore.getState().toast).toBeNull();
  });

  it('uses Brass Skillet consistently and updates activePrepId cleanly on sendToPlate / discardBasketItem', () => {
    const kitchen = useKitchenStore.getState();
    expect(kitchen.vessels.pan.name).toBe('Brass Skillet');

    kitchen.addToBasket('yellow_onion');
    kitchen.addToBasket('garlic');
    kitchen.addToBasket('butter');

    const [onion, garlic, butter] = useKitchenStore.getState().basket;
    expect(useKitchenStore.getState().activePrepId).toBe(butter.id);

    // Select middle item (garlic) and sendToPlate -> activePrepId advances to butter
    useKitchenStore.getState().setActivePrepId(garlic.id);
    useKitchenStore.getState().sendToPlate(garlic.id);
    expect(useKitchenStore.getState().activePrepId).toBe(butter.id);
    expect(useKitchenStore.getState().platedItems).toHaveLength(1);

    // Discard active item (butter) -> activePrepId moves cleanly to remaining onion
    useKitchenStore.getState().discardBasketItem(butter.id);
    expect(useKitchenStore.getState().activePrepId).toBe(onion.id);

    // Chop and send onion to pan, then cycle burner knob & stir
    useKitchenStore.getState().chopItem(onion.id, 'diced');
    expect(useKitchenStore.getState().chopSeq).toBe(1);
    expect(useKitchenStore.getState().beforeCut?.cutStyle).toBe('whole');

    useKitchenStore.getState().sendToVessel(onion.id, 'pan');
    expect(useKitchenStore.getState().activePrepId).toBeNull();
    expect(useKitchenStore.getState().vessels.pan.items).toHaveLength(1);

    useKitchenStore.getState().cycleBurnerKnob('pan');
    expect(useKitchenStore.getState().vessels.pan.heatLevel).toBe('low');

    useKitchenStore.getState().stir('pan');
    expect(useKitchenStore.getState().stirSeq).toBe(1);
    expect(useKitchenStore.getState().vessels.pan.stirCount).toBe(1);

    const summaries = useKitchenStore
      .getState()
      .actionLog.map((entry) => entry.summary)
      .join(' ');
    expect(summaries).toContain('Brass Skillet');
    expect(summaries).not.toContain('Copper Skillet');
  });

  it('preserves actionLog and simSec on clearPlate when another vessel still holds items, and skips vessel allocation when idle', () => {
    // Idle tickCooking preserves vessels object identity
    const initialVessels = useKitchenStore.getState().vessels;
    useKitchenStore.getState().tickCooking(0.2);
    expect(useKitchenStore.getState().vessels).toBe(initialVessels);
    expect(useKitchenStore.getState().simSec).toBeCloseTo(0.2, 5);

    // Put garlic in pan and tick, put butter directly on plate
    const garlic = createItem('garlic', 1, 'minced', 'g');
    useKitchenStore.setState((s) => ({
      vessels: {
        ...s.vessels,
        pan: { ...s.vessels.pan, heatLevel: 'low', items: [garlic] },
      },
      platedItems: [createItem('butter', 1, 'whole', 'b')],
      actionLog: [
        {
          id: 'l1',
          simSec: 5,
          station: 'stove',
          type: 'add_to_vessel',
          summary: 'Added Garlic to Brass Skillet.',
        },
      ],
      simSec: 12,
    }));

    // Pan still has items -> clearPlate keeps actionLog and simSec
    useKitchenStore.getState().clearPlate();
    expect(useKitchenStore.getState().platedItems).toHaveLength(0);
    expect(useKitchenStore.getState().actionLog).toHaveLength(1);
    expect(useKitchenStore.getState().simSec).toBe(12);

    // Now clear pan and clearPlate -> actionLog and simSec reset
    useKitchenStore.getState().replaceVessel('pan');
    useKitchenStore.getState().clearPlate();
    expect(useKitchenStore.getState().actionLog).toHaveLength(0);
    expect(useKitchenStore.getState().simSec).toBe(0);
  });

  it('saves, deletes (refreshing trails), logs experiment trails, and forks recipes across library and kitchen stores', async () => {
    await useLibraryStore.getState().devLogin('chef_test', 'Chef Test');
    expect(useLibraryStore.getState().user?.username).toBe('chef_test');

    const saved = await useLibraryStore.getState().saveDish({
      title: 'Golden Onion Melt',
      tags: ['Comfort'],
      actionLog: [],
      platedItems: [createItem('yellow_onion', 1, 'diced', 'o1')],
      hadBurntBits: false,
      simSec: 10,
    });
    expect(saved).not.toBeNull();
    expect(useLibraryStore.getState().recipes).toHaveLength(1);
    expect(useLibraryStore.getState().trails).toHaveLength(1);

    // Fork into kitchen store
    useKitchenStore.getState().forkRecipe(saved!);
    expect(useLibraryStore.getState().viewingRecipe).toBeNull();
    expect(useUiStore.getState().screen).toBe('creative');
    expect(useKitchenStore.getState().forkParentId).toBe(saved!.id);
    expect(useKitchenStore.getState().basket).toHaveLength(1);

    // Log experiment trail
    const trail = await useLibraryStore.getState().logExperimentTrail({
      actionLog: [],
      platedItems: [createItem('garlic', 1, 'minced', 'g1')],
      hadBurntBits: false,
    });
    expect(trail?.outcome).toBe('experiment');
    expect(useLibraryStore.getState().trails).toHaveLength(2);

    // Delete recipe and verify trails refresh via fetchUserTrails
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal('fetch', fetchSpy);
    await useLibraryStore.getState().deleteRecipe(saved!.id);
    expect(useLibraryStore.getState().recipes).toHaveLength(0);
    expect(useLibraryStore.getState().trails).toHaveLength(2);
  });

  it('refreshes trails from API on deleteRecipe and handles 3D stir, pourCommit, and oven cycling', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/dev-login') {
        return new Response(
          JSON.stringify({
            token: 'server_tok_1',
            user: {
              id: 'u1',
              username: 'chef1',
              displayName: 'Chef One',
              avatarColor: '#d9482a',
              bio: '',
              createdAt: '2026-01-01T00:00:00Z',
              lastLoginAt: '2026-01-01T00:00:00Z',
            },
            stats: { recipeCount: 1, trailCount: 1, avgScore: 80, bestScore: 80 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/auth/users') {
        return new Response(JSON.stringify({ users: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/recipes' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            recipes: [
              {
                id: 'rec_1',
                title: 'Pan Roast',
                createdAt: '2026-01-01T00:00:00Z',
                tags: ['Savory'],
                actualLog: [],
                realLifeRecipe: {
                  prepTimeMin: 5,
                  cookTimeMin: 10,
                  servings: 2,
                  ingredients: ['1 onion'],
                  steps: ['Cook'],
                },
                evaluation: {
                  macros: {
                    calories: 100,
                    proteinG: 2,
                    fatG: 5,
                    carbsG: 10,
                    sugarG: 3,
                    sodiumMg: 50,
                  },
                  flavor: {
                    savory: 20,
                    sweet: 10,
                    salty: 5,
                    acid: 0,
                    bitter: 0,
                    richness: 10,
                  },
                  score: 80,
                  ratingLabel: "Chef's Kiss",
                  chefNotes: [],
                },
                pantrySnapshot: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/trails') {
        const refreshed = mockFetch.mock.calls.some(([u, o]) =>
          String(u).startsWith('/api/recipes/rec_1') && (o as RequestInit)?.method === 'DELETE'
        );
        return new Response(
          JSON.stringify({
            trails: [
              {
                id: 'tr_1',
                recipeId: refreshed ? undefined : 'rec_1',
                dishTitle: 'Pan Roast',
                outcome: 'saved',
                score: 80,
                ratingLabel: "Chef's Kiss",
                actionCount: 1,
                actionLog: ['[0:01] Cook'],
                macros: {},
                hadBurntBits: false,
                createdAt: '2026-01-01T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/recipes/rec_1' && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({
            deleted: true,
            stats: { recipeCount: 0, trailCount: 1, avgScore: 80, bestScore: 80 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    vi.stubGlobal('fetch', mockFetch);

    await useLibraryStore.getState().devLogin('chef1');
    expect(useLibraryStore.getState().recipes).toHaveLength(1);
    expect(useLibraryStore.getState().trails[0].recipeId).toBe('rec_1');

    await useLibraryStore.getState().deleteRecipe('rec_1');
    expect(useLibraryStore.getState().recipes).toHaveLength(0);
    expect(useLibraryStore.getState().trails[0].recipeId).toBeUndefined();

    // Test pourCommit, cycleOvenTemp, stirFrom3D, plateFromVessel
    const k = useKitchenStore.getState();
    k.pourCommit('pan', 'olive_oil', 1);
    k.pourCommit('oven', 'chicken_stock', 0.5);
    k.pourCommit('baking_dish', 'lemon', 0.5);
    k.cycleOvenTemp();
    expect(useKitchenStore.getState().vessels.oven.ovenTemp).toBe(300);
    expect(useKitchenStore.getState().vessels.oven.items).toHaveLength(2);

    k.stirFrom3D(0.15);
    k.stirFrom3D(0.15);
    expect(useKitchenStore.getState().vessels.pan.stirCount).toBe(2);

    k.plateFromVessel('pan');
    expect(useKitchenStore.getState().vessels.pan.items).toHaveLength(0);
    expect(useKitchenStore.getState().platedItems).toHaveLength(1);
    expect(useKitchenStore.getState().station).toBe('plating');

    await useLibraryStore.getState().logout();
    expect(useLibraryStore.getState().user).toBeNull();
    expect(useUiStore.getState().screen).toBe('home');
  });

  it('toggles spiceRackOpen, auto-closes when leaving stove, and animates/commits stove condiments', () => {
    vi.useFakeTimers();
    useUiStore.getState().setScreen('creative');
    useKitchenStore.getState().setStation('stove');

    useUiStore.getState().toggleSpiceRack();
    expect(useUiStore.getState().spiceRackOpen).toBe(true);

    // Triggering condiment while at stove sets anim request & clears after timeout
    useKitchenStore.getState().requestStoveCondiment('olive_oil');
    expect(useKitchenStore.getState().condimentAnimRequest?.defId).toBe('olive_oil');

    useKitchenStore.getState().commitStoveCondiment('olive_oil');
    useKitchenStore.getState().commitStoveCondiment('kosher_salt');
    useKitchenStore.getState().commitStoveCondiment('black_pepper');
    expect(useKitchenStore.getState().vessels.pan.items.map((i) => i.defId)).toEqual([
      'olive_oil',
      'kosher_salt',
      'black_pepper',
    ]);

    vi.advanceTimersByTime(1300);
    expect(useKitchenStore.getState().condimentAnimRequest).toBeNull();

    // Leaving stove auto-closes the spice rack
    useKitchenStore.getState().setStation('prep');
    expect(useUiStore.getState().spiceRackOpen).toBe(false);
  });

  it('captures skillet piece snapshots and full emulsion state when plating from pan', () => {
    const onion = createItem('yellow_onion', 1, 'diced', 'onion_snap');
    useKitchenStore.setState((s) => ({
      vessels: {
        ...s.vessels,
        pan: {
          ...s.vessels.pan,
          temperatureC: 118,
          mixProgress: 0.66,
          items: [createItem('butter', 1, 'whole', 'butter_snap'), onion],
        },
      },
    }));

    registerSkilletSnapshotProvider(() => ({
      pieces: {
        [onion.id]: [
          {
            x: 0.07,
            z: -0.05,
            rotY: 1.25,
            tiltX: 0.02,
            tiltZ: -0.01,
            baseY: 0.056,
            scaleX: 0.95,
            scaleZ: 1.02,
            shade: 0.92,
          },
        ],
      },
      sauceRadius: 0.195,
      sauceRotationY: 2.4,
    }));

    useKitchenStore.getState().plateFromVessel('pan');
    registerSkilletSnapshotProvider(null);

    const state = useKitchenStore.getState();
    expect(state.platedEmulsion?.sauceRadius).toBeCloseTo(0.195, 4);
    expect(state.platedEmulsion?.sauceRotationY).toBeCloseTo(2.4, 4);
    expect(state.platedEmulsion?.vesselTempC).toBe(118);
    expect(state.platedPieceSnapshots[onion.id]).toHaveLength(1);
    expect(state.platedPieceSnapshots[onion.id][0].x).toBeCloseTo(0.07, 4);

    useKitchenStore.getState().clearPlate();
    expect(useKitchenStore.getState().platedPieceSnapshots).toEqual({});
  });

  it('stacks pantry items in the basket when addToBasket is called multiple times', () => {
    const k = useKitchenStore.getState();
    k.addToBasket('yellow_onion');
    expect(useKitchenStore.getState().basket.map((b) => b.defId)).toEqual(['yellow_onion']);

    k.addToBasket('yellow_onion');
    const basketAfterTwo = useKitchenStore.getState().basket;
    expect(basketAfterTwo.map((b) => b.defId)).toEqual([
      'yellow_onion',
      'yellow_onion',
    ]);
    expect(basketAfterTwo[0].id).not.toBe(basketAfterTwo[1].id);

    k.addToBasket('butter');
    expect(useKitchenStore.getState().basket.map((b) => b.defId)).toEqual([
      'yellow_onion',
      'yellow_onion',
      'butter',
    ]);
    expect(useKitchenStore.getState().activePrepId).toBe(
      useKitchenStore.getState().basket[2].id
    );
  });

  it('triggers tossSkillet / tossSeq only when pan has items and smoothly computes butter melt & bowlLift', () => {
    const k = useKitchenStore.getState();
    // Empty pan should ignore tossSkillet
    k.tossSkillet('pan');
    expect(useKitchenStore.getState().tossSeq).toBe(0);

    // Add item and toss -> increments tossSeq, feelSeq, mixProgress, stirCount
    const onion = createItem('yellow_onion', 1, 'diced', 'toss_onion');
    useKitchenStore.setState((s) => ({
      vessels: {
        ...s.vessels,
        pan: { ...s.vessels.pan, items: [onion] },
      },
    }));
    useKitchenStore.getState().tossSkillet('pan');
    const afterToss = useKitchenStore.getState();
    expect(afterToss.tossSeq).toBe(1);
    expect(afterToss.feelSeq).toBe(1);
    expect(afterToss.vessels.pan.stirCount).toBe(1);
    expect(afterToss.vessels.pan.mixProgress).toBeGreaterThan(0.1);
    expect(afterToss.actionLog.some((e) => e.summary.includes('Tossed Brass Skillet'))).toBe(true);

    // Smooth butter melt across 32C..52C -> 1.0 down to 0.08, no early pop-out at 36C
    const rawButter = createItem('butter', 1, 'whole', 'b_melt');
    const meltedStageButter = { ...rawButter, stage: 'melted' as const };
    expect(computeButterMeltScale(22)).toBe(1);
    expect(computeButterMeltScale(32)).toBe(1);
    expect(computeButterMeltScale(42)).toBeCloseTo(0.54, 4);
    expect(computeButterMeltScale(52)).toBeCloseTo(0.08, 4);
    expect(isMeltedButter(rawButter, 36)).toBe(false);
    expect(isMeltedButter(meltedStageButter, 45)).toBe(false);
    expect(isMeltedButter(meltedStageButter, 52)).toBe(true);

    // Whole item bowlLift keeps whole items following the curved rim
    expect(computeBowlLift(0, 0)).toBe(0);
    expect(computeBowlLift(0.18, 0)).toBeCloseTo((0.18 - 0.12) * 0.16, 5);
    expect(computeWholeBowlLift('chicken_breast', 0, 0)).toBe(0);
    expect(computeWholeBowlLift('chicken_breast', 0.12, 0)).toBeGreaterThan(
      computeBowlLift(0.12, 0)
    );
    expect(computeWholeBowlLift('egg', 0.085, 0)).toBeGreaterThan(0.015);
  });

  it('recomputes platedEmulsion when pouring olive_oil or lemon directly on the plate and groups duplicate seasoning pills', () => {
    const chicken = createItem('chicken_breast', 1, 'whole', 'c1');
    chicken.stage = 'cooked_through';
    useKitchenStore.setState((s) => ({
      vessels: {
        ...s.vessels,
        pan: { ...s.vessels.pan, items: [chicken], mixProgress: 0 },
      },
    }));

    // Plate solid-only dish -> initially platedEmulsion is null
    useKitchenStore.getState().plateFromVessel('pan');
    expect(useKitchenStore.getState().platedEmulsion).toBeNull();

    // Pour olive_oil directly on the plate -> platedEmulsion populates with sauce base
    useKitchenStore.getState().pourCommit('plating', 'olive_oil', 1);
    const afterOil = useKitchenStore.getState().platedEmulsion;
    expect(afterOil).not.toBeNull();
    expect(afterOil?.hasSauceBase).toBe(true);
    expect(afterOil?.sauceColor).toBe('#c5d148');

    // Pour lemon juice directly on the plate -> platedEmulsion recomputes color, opacity, and radius
    useKitchenStore.getState().pourCommit('plating', 'lemon', 2);
    const afterLemon = useKitchenStore.getState().platedEmulsion;
    expect(afterLemon).not.toBeNull();
    expect(afterLemon?.sauceColor).not.toBe(afterOil?.sauceColor);
    expect(afterLemon!.sauceOpacity).toBeGreaterThan(afterOil!.sauceOpacity);
    expect(afterLemon!.sauceRadius).toBeGreaterThan(afterOil!.sauceRadius);

    // Group duplicate salt & pepper pills cleanly with count and total
    useKitchenStore.getState().pourCommit('plating', 'kosher_salt', 0.5);
    useKitchenStore.getState().pourCommit('plating', 'black_pepper', 0.25);
    useKitchenStore.getState().pourCommit('plating', 'kosher_salt', 0.35);
    useKitchenStore.getState().pourCommit('plating', 'black_pepper', 0.25);

    const pills = buildPlatedComponentPills(useKitchenStore.getState().platedItems);
    expect(pills.map((p) => p.label)).toEqual([
      'Chicken Breast · Cooked Through',
      'Olive Oil',
      'Fresh Lemon Juice',
      'Kosher Salt ×2 · 0.85 tsp',
      'Black Pepper ×2 · 0.5 tsp',
    ]);
  });

  it('supports adding multiple prepped items sequentially into the oven baking dish', () => {
    const k = useKitchenStore.getState();
    k.addToBasket('yellow_onion');
    k.addToBasket('garlic');
    k.addToBasket('tomato');
    k.addToBasket('chicken_breast');
    k.addToBasket('butter');

    for (let i = 0; i < 5; i++) {
      const state = useKitchenStore.getState();
      const activeId = state.activePrepId ?? state.basket[0]?.id;
      expect(activeId).toBeTruthy();
      state.sendToVessel(activeId!, 'baking_dish');
    }

    expect(useKitchenStore.getState().basket).toHaveLength(0);
    expect(useKitchenStore.getState().vessels.oven.items).toHaveLength(5);
  });
});
