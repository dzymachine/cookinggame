import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { kitchenAudio } from '../audio/kitchenAudio';
import {
  addItemToVessel,
  computeVesselEmulsion,
  createItem,
  createVessel,
  getHeatIntensity,
  HEAT_LABELS,
  HEAT_ORDER,
  OVEN_TEMPS,
  replaceVessel as resetVesselState,
  setVesselHeat,
  setVesselOvenTemp,
  stepVessel,
  stirVessel,
} from '../sim/engine';
import { INGREDIENTS } from '../sim/ingredients';
import {
  ActionLogEntry,
  CutStyle,
  HeatLevel,
  KitchenItem,
  OvenTemp,
  SavedRecipe,
  StationId,
  TimeScale,
  VesselState,
  VesselType,
} from '../sim/types';
import { useLibraryStore } from './useLibraryStore';
import { useUiStore } from './useUiStore';
import {
  captureSkilletVisualSnapshot,
  SkilletPieceSnapshot,
} from './skilletSnapshot';

export type StoveVesselId = 'pan' | 'pot';
export type PourTarget = 'pan' | 'pot' | 'oven' | 'plating';
export type StarterKitId = 'caramel_onion' | 'chicken_pasta';
export type StoveCondimentId =
  | 'olive_oil'
  | 'chicken_stock'
  | 'lemon'
  | 'kosher_salt'
  | 'black_pepper';

export interface CondimentAnimRequest {
  id: number;
  defId: StoveCondimentId;
}

export interface KitchenVessels {
  pan: VesselState;
  pot: VesselState;
  oven: VesselState;
}

export interface PlatedEmulsion {
  sauceColor: string;
  sauceOpacity: number;
  sauceGloss: number;
  sauceRadius: number;
  sauceRotationY: number;
  mixProgress: number;
  hasSauceBase: boolean;
  vesselTempC: number;
}

export interface PourState {
  color: string;
  target: PourTarget;
}

export interface KitchenStoreState {
  station: StationId;
  timeScale: TimeScale;
  simSec: number;
  activeStoveVessel: StoveVesselId;
  basket: KitchenItem[];
  activePrepId: string | null;
  forkParentId: string | undefined;
  vessels: KitchenVessels;
  platedItems: KitchenItem[];
  platedHadBurntBits: boolean;
  platedEmulsion: PlatedEmulsion | null;
  platedPieceSnapshots: Record<string, SkilletPieceSnapshot[]>;
  actionLog: ActionLogEntry[];
  beforeCut: KitchenItem | null;
  chopSeq: number;
  stirSeq: number;
  tossSeq: number;
  feelSeq: number;
  pourState: PourState | null;
  condimentAnimRequest: CondimentAnimRequest | null;

  setStation: (station: StationId) => void;
  setTimeScale: (timeScale: TimeScale) => void;
  setActiveStoveVessel: (vessel: StoveVesselId) => void;
  setActivePrepId: (id: string | null) => void;
  setForkParentId: (id: string | undefined) => void;
  setPourState: (pourState: PourState | null) => void;
  startPour: (target: PourTarget, color: string) => void;
  endPour: () => void;
  requestStoveCondiment: (defId: StoveCondimentId) => void;
  commitStoveCondiment: (defId: StoveCondimentId) => void;

  addToBasket: (defId: string, quantity?: number, cutStyle?: CutStyle) => void;
  toggleBasketItem: (defId: string) => void;
  loadStarterKit: (kit: StarterKitId) => void;
  chopItem: (id: string, cut: CutStyle) => void;
  sendToVessel: (itemId: string, vesselType: VesselType) => void;
  sendToPlate: (itemId: string) => void;
  discardBasketItem: (itemId: string) => void;
  setHeat: (vessel: StoveVesselId, level: HeatLevel) => void;
  cycleBurnerKnob: (vessel: StoveVesselId) => void;
  setOvenTemp: (temp: OvenTemp) => void;
  cycleOvenTemp: () => void;
  stir: (vessel: StoveVesselId) => void;
  stirFrom3D: (amount: number, vessel?: StoveVesselId) => void;
  tossSkillet: (vessel?: StoveVesselId) => void;
  pourCommit: (
    target: VesselType | PourTarget,
    defId: string,
    amount: number
  ) => void;
  replaceVessel: (vesselType: VesselType) => void;
  plateFromVessel: (vesselType: VesselType) => void;
  clearPlate: () => void;
  forkRecipe: (recipe: SavedRecipe) => void;
  tickCooking: (dt: number) => void;
}

const MANUAL_STIR_LOG_COOLDOWN_MS = 3000;
let lastManualStirLogAt = -Infinity;
let lastTossLogAt = -Infinity;
let condimentAnimSeq = 1;
let condimentClearTimer: ReturnType<typeof setTimeout> | null = null;

const STOVE_CLICK_AMOUNTS: Record<StoveCondimentId, number> = {
  olive_oil: 1,
  chicken_stock: 0.5,
  lemon: 1,
  kosher_salt: 0.5,
  black_pepper: 0.5,
};

export function computePlatedSauceRadius(
  items: KitchenItem[],
  mixProgress: number,
  vesselTempC: number
): number {
  let fluidWeight = 0;
  for (const item of items) {
    if (item.defId === 'butter') {
      const meltScale = item.stage === 'raw' && vesselTempC < 36 ? 0.35 : 1;
      fluidWeight += item.grams * 2.2 * meltScale;
    } else if (item.defId === 'olive_oil') {
      fluidWeight += item.grams * 2.0;
    } else if (item.defId === 'chicken_stock' || item.defId === 'lemon') {
      fluidWeight += item.grams * 0.8;
    } else if (
      item.defId === 'tomato' &&
      (item.stage !== 'raw' || item.cookProgress >= 0.25)
    ) {
      fluidWeight += item.grams * (0.4 + mixProgress * 0.6);
    } else if (
      item.defId === 'yellow_onion' &&
      (item.stage === 'caramelized' || item.caramelizeProgress >= 0.5)
    ) {
      fluidWeight += item.grams * (0.3 + mixProgress * 0.55);
    }
  }
  const vol = Math.min(1, fluidWeight / 95);
  return Math.min(
    0.23,
    Math.max(0.14, 0.145 + vol * 0.048 + mixProgress * 0.022)
  );
}

function recomputePlatedEmulsion(
  platedItems: KitchenItem[],
  prevEmulsion: PlatedEmulsion | null,
  hadBurntBits: boolean
): PlatedEmulsion | null {
  if (platedItems.length === 0) return null;

  const virtualVessel = createVessel('pan', 'plate', 'Plate');
  virtualVessel.items = platedItems;
  virtualVessel.mixProgress = prevEmulsion?.mixProgress ?? 0;
  virtualVessel.hasBurntBits = hadBurntBits;
  virtualVessel.burntLevel = hadBurntBits ? 0.5 : 0;
  virtualVessel.temperatureC = prevEmulsion?.vesselTempC ?? 90;

  const emul = computeVesselEmulsion(virtualVessel);
  if (emul.mixProgress <= 0.01 && !emul.hasSauceBase) {
    return prevEmulsion;
  }

  const computedRadius = computePlatedSauceRadius(
    platedItems,
    emul.mixProgress,
    virtualVessel.temperatureC
  );
  return {
    sauceColor: emul.sauceColor,
    sauceOpacity: emul.sauceOpacity,
    sauceGloss: emul.sauceGloss,
    sauceRadius: Math.min(
      0.23,
      Math.max(prevEmulsion?.sauceRadius ?? 0, computedRadius)
    ),
    sauceRotationY: prevEmulsion?.sauceRotationY ?? 0,
    mixProgress: emul.mixProgress,
    hasSauceBase: emul.hasSauceBase,
    vesselTempC: virtualVessel.temperatureC,
  };
}

function createInitialVessels(): KitchenVessels {
  return {
    pan: createVessel('pan', 'skillet_1', 'Brass Skillet'),
    pot: createVessel('pot', 'pot_1', 'Sage Stockpot'),
    oven: createVessel('baking_dish', 'oven_1', 'Baking Dish'),
  };
}

function getVesselKey(vesselType: VesselType | 'oven'): keyof KitchenVessels {
  switch (vesselType) {
    case 'pan':
      return 'pan';
    case 'pot':
      return 'pot';
    case 'baking_dish':
    case 'oven':
      return 'oven';
  }
}

function getVesselName(vesselType: VesselType | 'oven'): string {
  switch (vesselType) {
    case 'pan':
      return 'Brass Skillet';
    case 'pot':
      return 'Sage Stockpot';
    case 'baking_dish':
    case 'oven':
      return 'Baking Dish';
  }
}

function appendLog(
  prevLog: ActionLogEntry[],
  simSec: number,
  entry: Omit<ActionLogEntry, 'id' | 'simSec'>
): ActionLogEntry[] {
  return [
    ...prevLog,
    {
      ...entry,
      id: `log_${Date.now()}_${prevLog.length}`,
      simSec: Math.floor(simSec),
    },
  ];
}

function removeFromBasket(
  basket: KitchenItem[],
  activePrepId: string | null,
  itemId: string
): {
  item: KitchenItem | null;
  basket: KitchenItem[];
  activePrepId: string | null;
} {
  const idx = basket.findIndex((b) => b.id === itemId);
  if (idx < 0) return { item: null, basket, activePrepId };

  const item = basket[idx];
  const remaining = basket.filter((b) => b.id !== itemId);
  let nextActiveId = activePrepId;
  if (
    !nextActiveId ||
    nextActiveId === itemId ||
    !remaining.some((b) => b.id === nextActiveId)
  ) {
    nextActiveId =
      remaining[idx]?.id ?? remaining[idx - 1]?.id ?? remaining[0]?.id ?? null;
  }

  return { item, basket: remaining, activePrepId: nextActiveId };
}

function syncSizzle(vessels: KitchenVessels, timeScale: TimeScale): void {
  if (timeScale === 0) {
    kitchenAudio.setSizzle(0);
    return;
  }
  const panHot = vessels.pan.items.length > 0 ? getHeatIntensity(vessels.pan) : 0;
  const potHot =
    vessels.pot.items.length > 0 ? getHeatIntensity(vessels.pot) * 0.6 : 0;
  const active = Math.max(panHot, potHot);
  kitchenAudio.setSizzle(Math.min(1, active / 1.3));
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export const useKitchenStore = create<KitchenStoreState>()(
  subscribeWithSelector((set, get) => ({
    station: 'pantry',
    timeScale: 1,
    simSec: 0,
    activeStoveVessel: 'pan',
    basket: [],
    activePrepId: null,
    forkParentId: undefined,
    vessels: createInitialVessels(),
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

    setStation: (station) => {
      if (station !== 'stove') {
        useUiStore.getState().setSpiceRackOpen(false);
      }
      set({ station });
    },
    setTimeScale: (timeScale) => {
      set({ timeScale });
      syncSizzle(get().vessels, timeScale);
    },
    setActiveStoveVessel: (activeStoveVessel) => set({ activeStoveVessel }),
    setActivePrepId: (activePrepId) => set({ activePrepId }),
    setForkParentId: (forkParentId) => set({ forkParentId }),
    setPourState: (pourState) => set({ pourState }),
    startPour: (target, color) => set({ pourState: { target, color } }),
    endPour: () => set({ pourState: null }),

    requestStoveCondiment: (defId) => {
      const state = get();
      if (state.station !== 'stove') {
        set({ station: 'stove', activeStoveVessel: 'pan' });
        return;
      }
      const nextId = condimentAnimSeq++;
      set({
        activeStoveVessel: 'pan',
        condimentAnimRequest: { id: nextId, defId },
      });
      kitchenAudio.playDialClick();
      if (condimentClearTimer !== null) {
        clearTimeout(condimentClearTimer);
      }
      condimentClearTimer = setTimeout(() => {
        condimentClearTimer = null;
        if (get().condimentAnimRequest?.id === nextId) {
          set({ condimentAnimRequest: null });
        }
      }, 1250);
    },

    commitStoveCondiment: (defId) => {
      const amount = STOVE_CLICK_AMOUNTS[defId];
      get().pourCommit('pan', defId, amount);
      set((prev) => ({ feelSeq: prev.feelSeq + 1 }));
    },

    addToBasket: (defId, quantity = 1, cutStyle = 'whole') => {
      const def = INGREDIENTS[defId];
      if (!def) return;
      if (def.unitType !== 'discrete') {
        useUiStore
          .getState()
          .showToast(
            `${def.name} is ready at the Stove, Oven, or Plate — hold its button there to pour!`
          );
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0) return;

      const item = createItem(defId, quantity, cutStyle);
      set((state) => ({
        basket: [...state.basket, item],
        activePrepId: item.id,
        feelSeq: state.feelSeq + 1,
        actionLog: appendLog(state.actionLog, state.simSec, {
          station: 'pantry',
          type: 'shop',
          summary: `Grabbed ${item.quantity} ${def.unitLabel} ${def.name} from pantry.`,
          defId,
          quantity: item.quantity,
        }),
      }));
      kitchenAudio.playDialClick();
      useUiStore.getState().showToast(`Added ${def.name} to prep basket`);
    },

    toggleBasketItem: (defId) => {
      const def = INGREDIENTS[defId];
      if (!def) return;
      const state = get();
      // Remove the most recently added matching item if already in the basket
      let existingIdx = -1;
      for (let i = state.basket.length - 1; i >= 0; i--) {
        if (state.basket[i].defId === defId) {
          existingIdx = i;
          break;
        }
      }
      if (existingIdx >= 0) {
        const target = state.basket[existingIdx];
        const next = removeFromBasket(state.basket, state.activePrepId, target.id);
        set({
          basket: next.basket,
          activePrepId: next.activePrepId,
          feelSeq: state.feelSeq + 1,
        });
        kitchenAudio.playDialClick();
        useUiStore.getState().showToast(`Removed ${def.name} from prep basket`);
        return;
      }
      get().addToBasket(defId);
    },

    loadStarterKit: (kit) => {
      const defs =
        kit === 'caramel_onion'
          ? ['yellow_onion', 'butter', 'butter', 'garlic']
          : [
              'chicken_breast',
              'yellow_onion',
              'garlic',
              'butter',
              'pasta',
              'tomato',
            ];
      const newItems = defs.map((d, i) => createItem(d, 1, 'whole', `kit_${i}`));
      set((state) => ({
        basket: [...state.basket, ...newItems],
        activePrepId: newItems[0].id,
        station: 'prep',
        actionLog: appendLog(state.actionLog, state.simSec, {
          station: 'pantry',
          type: 'shop',
          summary: `Loaded ${kit === 'caramel_onion' ? 'Caramelized Onion' : 'Garlic Chicken Pasta'} starter kit.`,
        }),
      }));
      kitchenAudio.playDialClick();
      useUiStore
        .getState()
        .showToast('Starter kit loaded — click the onion on the board to chop!');
    },

    chopItem: (id, cut) => {
      const state = get();
      const target = state.basket.find((item) => item.id === id);
      if (!target) return;
      const def = INGREDIENTS[target.defId];
      if (!def) return;

      set((prev) => ({
        basket: prev.basket.map((item) =>
          item.id === id ? { ...item, cutStyle: cut } : item
        ),
        beforeCut: target,
        chopSeq: prev.chopSeq + 1,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: 'prep',
          type: 'chop',
          summary: `Cut ${def.name} (${cut}).`,
          defId: target.defId,
          cutStyle: cut,
        }),
      }));
    },

    sendToVessel: (itemId, vesselType) => {
      const state = get();
      const removed = removeFromBasket(state.basket, state.activePrepId, itemId);
      if (!removed.item) return;

      const item = removed.item;
      const def = INGREDIENTS[item.defId];
      if (!def) return;

      const key = getVesselKey(vesselType);
      const vesselName = getVesselName(vesselType);
      const nextVessels: KitchenVessels = {
        ...state.vessels,
        [key]: addItemToVessel(state.vessels[key], item),
      };

      set((prev) => ({
        basket: removed.basket,
        activePrepId: removed.activePrepId,
        vessels: nextVessels,
        station: vesselType === 'baking_dish' ? 'oven' : 'stove',
        activeStoveVessel:
          vesselType === 'pan' || vesselType === 'pot'
            ? vesselType
            : prev.activeStoveVessel,
        feelSeq: prev.feelSeq + 1,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: vesselType === 'baking_dish' ? 'oven' : 'stove',
          type: 'add_to_vessel',
          summary: `Added ${item.quantity} ${def.unitLabel} ${def.name}${item.cutStyle !== 'whole' ? ` (${item.cutStyle})` : ''} to ${vesselName}.`,
          defId: item.defId,
          quantity: item.quantity,
          cutStyle: item.cutStyle,
          vesselType,
        }),
      }));

      kitchenAudio.playDialClick();
      syncSizzle(nextVessels, state.timeScale);
      useUiStore.getState().showToast(`Dropped ${def.name} into ${vesselName}`);
    },

    sendToPlate: (itemId) => {
      const state = get();
      const removed = removeFromBasket(state.basket, state.activePrepId, itemId);
      if (!removed.item) return;

      const item = removed.item;
      const def = INGREDIENTS[item.defId];
      if (!def) return;

      set((prev) => {
        const nextPlatedItems = [...prev.platedItems, item];
        return {
          basket: removed.basket,
          activePrepId: removed.activePrepId,
          platedItems: nextPlatedItems,
          platedEmulsion: recomputePlatedEmulsion(
            nextPlatedItems,
            prev.platedEmulsion,
            prev.platedHadBurntBits
          ),
          station: 'plating',
          feelSeq: prev.feelSeq + 1,
          actionLog: appendLog(prev.actionLog, prev.simSec, {
            station: 'plating',
            type: 'plate',
            summary: `Plated raw ${def.name}.`,
            defId: item.defId,
          }),
        };
      });
      kitchenAudio.playPlateChime();
    },

    discardBasketItem: (itemId) => {
      const state = get();
      const removed = removeFromBasket(state.basket, state.activePrepId, itemId);
      if (!removed.item) return;
      set({
        basket: removed.basket,
        activePrepId: removed.activePrepId,
      });
    },

    setHeat: (vessel, level) => {
      const state = get();
      const nextVessels: KitchenVessels = {
        ...state.vessels,
        [vessel]: setVesselHeat(state.vessels[vessel], level),
      };
      const vesselName = getVesselName(vessel);

      set((prev) => ({
        vessels: nextVessels,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: 'stove',
          type: 'set_heat',
          summary: `Set ${vesselName} burner to ${HEAT_LABELS[level]}.`,
          vesselType: vessel,
          heatLabel: HEAT_LABELS[level],
        }),
      }));

      kitchenAudio.playDialClick();
      syncSizzle(nextVessels, state.timeScale);
      useUiStore
        .getState()
        .showToast(
          `${vessel === 'pan' ? 'Skillet' : 'Stockpot'} heat: ${HEAT_LABELS[level]}`
        );
    },

    cycleBurnerKnob: (vessel) => {
      const state = get();
      const current = state.vessels[vessel].heatLevel;
      const next =
        HEAT_ORDER[(HEAT_ORDER.indexOf(current) + 1) % HEAT_ORDER.length];
      set({ station: 'stove', activeStoveVessel: vessel });
      get().setHeat(vessel, next);
    },

    setOvenTemp: (temp) => {
      set((prev) => ({
        vessels: {
          ...prev.vessels,
          oven: setVesselOvenTemp(prev.vessels.oven, temp),
        },
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: 'oven',
          type: 'set_heat',
          summary:
            temp === 0 ? 'Turned Oven off.' : `Preheated Oven to ${temp}°F.`,
          vesselType: 'baking_dish',
          heatLabel: temp === 0 ? 'Off' : `${temp}°F`,
        }),
      }));

      kitchenAudio.playDialClick();
      useUiStore
        .getState()
        .showToast(temp === 0 ? 'Oven turned off' : `Oven set to ${temp}°F`);
    },

    cycleOvenTemp: () => {
      const current = get().vessels.oven.ovenTemp;
      const next = OVEN_TEMPS[(OVEN_TEMPS.indexOf(current) + 1) % OVEN_TEMPS.length];
      set({ station: 'oven' });
      get().setOvenTemp(next);
    },

    stir: (vessel) => {
      const state = get();
      if (state.vessels[vessel].items.length === 0) return;

      const vesselName = getVesselName(vessel);
      set((prev) => ({
        vessels: {
          ...prev.vessels,
          [vessel]: stirVessel(prev.vessels[vessel]),
        },
        stirSeq: prev.stirSeq + 1,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: 'stove',
          type: 'stir',
          summary: `Stirred ${vesselName} with wooden spoon.`,
          vesselType: vessel,
        }),
      }));
      kitchenAudio.playStir();
    },

    stirFrom3D: (amount, vessel = 'pan') => {
      const state = get();
      if (state.vessels[vessel].items.length === 0) return;

      const now = nowMs();
      const shouldLog = now - lastManualStirLogAt > MANUAL_STIR_LOG_COOLDOWN_MS;
      if (shouldLog) {
        lastManualStirLogAt = now;
      }

      const vesselName = getVesselName(vessel);
      set((prev) => ({
        vessels: {
          ...prev.vessels,
          [vessel]: stirVessel(prev.vessels[vessel], amount),
        },
        ...(shouldLog
          ? {
              actionLog: appendLog(prev.actionLog, prev.simSec, {
                station: 'stove',
                type: 'stir',
                summary: `Stirred ${vesselName} by hand with wooden spoon.`,
                vesselType: vessel,
              }),
            }
          : {}),
      }));
      kitchenAudio.playStir();
    },

    tossSkillet: (vessel = 'pan') => {
      const state = get();
      if (state.vessels[vessel].items.length === 0) return;

      const now = nowMs();
      const shouldLog = now - lastTossLogAt > MANUAL_STIR_LOG_COOLDOWN_MS;
      if (shouldLog) {
        lastTossLogAt = now;
      }

      const vesselName = getVesselName(vessel);
      set((prev) => ({
        vessels: {
          ...prev.vessels,
          [vessel]: stirVessel(prev.vessels[vessel], 0.16),
        },
        tossSeq: prev.tossSeq + 1,
        feelSeq: prev.feelSeq + 1,
        ...(shouldLog
          ? {
              actionLog: appendLog(prev.actionLog, prev.simSec, {
                station: 'stove',
                type: 'stir',
                summary: `Tossed ${vesselName} to flip and mix ingredients.`,
                vesselType: vessel,
              }),
            }
          : {}),
      }));
      kitchenAudio.playStir();
    },

    pourCommit: (target, defId, amount) => {
      const def = INGREDIENTS[defId];
      if (!def || !Number.isFinite(amount) || amount <= 0) return;

      const state = get();
      const item = createItem(defId, amount, 'whole');
      const targetName =
        target === 'plating' ? 'dinner plate' : getVesselName(target);
      const logStation: StationId =
        target === 'plating'
          ? 'plating'
          : target === 'baking_dish' || target === 'oven'
            ? 'oven'
            : 'stove';

      if (target === 'plating') {
        set((prev) => {
          const nextPlatedItems = [...prev.platedItems, item];
          return {
            platedItems: nextPlatedItems,
            platedEmulsion: recomputePlatedEmulsion(
              nextPlatedItems,
              prev.platedEmulsion,
              prev.platedHadBurntBits
            ),
            actionLog: appendLog(prev.actionLog, prev.simSec, {
              station: logStation,
              type: 'add_to_vessel',
              summary: `${def.unitType === 'sprinkle' ? 'Sprinkled' : 'Poured'} ${amount} ${def.unitLabel} ${def.name} into ${targetName}.`,
              defId,
              quantity: amount,
            }),
          };
        });
      } else {
        const key = getVesselKey(target);
        const nextVessels: KitchenVessels = {
          ...state.vessels,
          [key]: addItemToVessel(state.vessels[key], item),
        };
        set((prev) => ({
          vessels: nextVessels,
          actionLog: appendLog(prev.actionLog, prev.simSec, {
            station: logStation,
            type: 'add_to_vessel',
            summary: `${def.unitType === 'sprinkle' ? 'Sprinkled' : 'Poured'} ${amount} ${def.unitLabel} ${def.name} into ${targetName}.`,
            defId,
            quantity: amount,
            vesselType: key === 'oven' ? 'baking_dish' : key,
          }),
        }));
        syncSizzle(nextVessels, state.timeScale);
      }

      useUiStore.getState().showToast(`Added ${amount} ${def.unitLabel} ${def.name}`);
    },

    replaceVessel: (vesselType) => {
      const state = get();
      const key = getVesselKey(vesselType);
      const vesselName = getVesselName(vesselType);
      const nextVessels: KitchenVessels = {
        ...state.vessels,
        [key]: resetVesselState(state.vessels[key]),
      };

      set((prev) => ({
        vessels: nextVessels,
        feelSeq: prev.feelSeq + 1,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: vesselType === 'baking_dish' ? 'oven' : 'stove',
          type: 'replace_pan',
          summary: `Swapped in a clean ${vesselName}.`,
          vesselType,
        }),
      }));

      kitchenAudio.playDialClick();
      syncSizzle(nextVessels, state.timeScale);
      useUiStore.getState().showToast('Swapped in a clean vessel!');
    },

    plateFromVessel: (vesselType) => {
      const state = get();
      const key = getVesselKey(vesselType);
      const source = state.vessels[key];
      if (source.items.length === 0) return;

      const emul = computeVesselEmulsion(source);
      const skilletSnap =
        key === 'pan'
          ? captureSkilletVisualSnapshot()
          : { pieces: {}, sauceRadius: 0.18, sauceRotationY: 0 };
      const nextPlatedEmulsion: PlatedEmulsion | null =
        emul.mixProgress > 0.01 || emul.hasSauceBase
          ? {
              sauceColor: emul.sauceColor,
              sauceOpacity: emul.sauceOpacity,
              sauceGloss: emul.sauceGloss,
              sauceRadius: skilletSnap.sauceRadius,
              sauceRotationY: skilletSnap.sauceRotationY,
              mixProgress: emul.mixProgress,
              hasSauceBase: emul.hasSauceBase,
              vesselTempC: source.temperatureC,
            }
          : state.platedEmulsion;

      const nextVessels: KitchenVessels = {
        ...state.vessels,
        [key]: {
          ...source,
          items: [],
          mixProgress: 0,
          stirCount: 0,
        },
      };

      set((prev) => ({
        platedItems: [...prev.platedItems, ...source.items],
        platedHadBurntBits: prev.platedHadBurntBits || source.hasBurntBits,
        platedEmulsion: nextPlatedEmulsion,
        platedPieceSnapshots: {
          ...prev.platedPieceSnapshots,
          ...skilletSnap.pieces,
        },
        vessels: nextVessels,
        station: 'plating',
        feelSeq: prev.feelSeq + 1,
        actionLog: appendLog(prev.actionLog, prev.simSec, {
          station: 'plating',
          type: 'plate',
          summary: `Transferred ${source.items.length} cooked item(s) from ${source.name} onto dinner plate${source.hasBurntBits ? ' (with charred pan bits)' : ''}.`,
          vesselType,
        }),
      }));

      kitchenAudio.playPlateChime();
      syncSizzle(nextVessels, state.timeScale);
    },

    clearPlate: () => {
      set((state) => {
        const allVesselsEmpty =
          state.vessels.pan.items.length === 0 &&
          state.vessels.pot.items.length === 0 &&
          state.vessels.oven.items.length === 0;
        return {
          platedItems: [],
          platedHadBurntBits: false,
          platedEmulsion: null,
          platedPieceSnapshots: {},
          forkParentId: undefined,
          ...(allVesselsEmpty ? { actionLog: [], simSec: 0 } : {}),
        };
      });
    },

    forkRecipe: (recipe) => {
      useLibraryStore.getState().setViewingRecipe(null);
      useUiStore.getState().setScreen('creative');

      const reloaded: KitchenItem[] = [];
      recipe.pantrySnapshot.forEach((snap) => {
        if (!INGREDIENTS[snap.defId]) return;
        const count = Math.max(0, Math.floor(snap.quantity));
        for (let i = 0; i < count; i++) {
          reloaded.push(
            createItem(snap.defId, 1, 'whole', `fork_${reloaded.length}`)
          );
        }
      });

      set((state) => {
        const nextVessels: KitchenVessels = {
          pan: resetVesselState(setVesselHeat(state.vessels.pan, 'off')),
          pot: resetVesselState(setVesselHeat(state.vessels.pot, 'off')),
          oven: resetVesselState(setVesselOvenTemp(state.vessels.oven, 0)),
        };
        return {
          platedItems: [],
          platedHadBurntBits: false,
          platedEmulsion: null,
          platedPieceSnapshots: {},
          forkParentId: recipe.id,
          activeStoveVessel: 'pan',
          vessels: nextVessels,
          simSec: 0,
          beforeCut: null,
          pourState: null,
          basket: reloaded,
          activePrepId: reloaded[0]?.id ?? null,
          station: reloaded.length > 0 ? 'prep' : 'pantry',
          actionLog: [
            {
              id: `fork_start_${Date.now()}`,
              simSec: 0,
              station: 'prep',
              type: 'shop',
              summary: `Forked "${recipe.title}" to start a new variation.`,
            },
          ],
        };
      });

      syncSizzle(get().vessels, get().timeScale);
      useUiStore
        .getState()
        .showToast(`Forked "${recipe.title}" — iterate & save v2!`);
    },

    tickCooking: (dt) => {
      if (!Number.isFinite(dt) || dt <= 0) return;
      const state = get();
      if (state.timeScale === 0) {
        kitchenAudio.setSizzle(0);
        return;
      }

      const { pan, pot, oven } = state.vessels;
      const nextPan = stepVessel(pan, dt, state.timeScale);
      const nextPot = stepVessel(pot, dt, state.timeScale);
      const nextOven = stepVessel(oven, dt, state.timeScale);
      const nextSimSec = state.simSec + dt * state.timeScale;

      if (nextPan !== pan || nextPot !== pot || nextOven !== oven) {
        const nextVessels: KitchenVessels = {
          pan: nextPan,
          pot: nextPot,
          oven: nextOven,
        };
        set({
          simSec: nextSimSec,
          vessels: nextVessels,
        });
        syncSizzle(nextVessels, state.timeScale);
      } else {
        set({ simSec: nextSimSec });
      }
    },
  }))
);
