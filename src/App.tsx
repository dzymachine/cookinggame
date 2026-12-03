import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChefHat,
  Eye,
  Flame,
  Home,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  ShoppingBasket,
  Sun,
  Sunset,
  Thermometer,
  Utensils,
  Volume2,
  VolumeX,
  Box,
} from 'lucide-react';
import {
  ActionLogEntry,
  CutStyle,
  HeatLevel,
  KitchenItem,
  OvenTemp,
  RecipeTrail,
  SavedRecipe,
  StationId,
  TimeScale,
  UserProfile,
  UserStats,
  VesselState,
  VesselType,
} from './sim/types';
import {
  addItemToVessel,
  computeVesselEmulsion,
  createItem,
  createVessel,
  evaluateDish,
  formatSimTime,
  generateRealLifeRecipe,
  getHeatIntensity,
  getTasteNote,
  HEAT_LABELS,
  HEAT_ORDER,
  OVEN_TEMPS,
  replaceVessel,
  setVesselHeat,
  setVesselOvenTemp,
  stepVessel,
  stirVessel,
} from './sim/engine';
import { INGREDIENTS } from './sim/ingredients';
import {
  KitchenScene3D,
  LightingMood,
  SceneStats,
} from './scene/KitchenScene3D';
import { HomePage } from './components/HomePage';
import { PantryPanel } from './components/PantryPanel';
import { PrepPanel } from './components/PrepPanel';
import { CookingPanel } from './components/CookingPanel';
import { PlatingPanel } from './components/PlatingPanel';
import { RecipeBookView } from './components/RecipeBookView';
import { RecipeCardModal } from './components/RecipeCardModal';
import { kitchenAudio } from './audio/kitchenAudio';
import {
  deleteUserRecipe,
  devLogin,
  fetchCurrentSession,
  fetchUserRecipes,
  fetchUserTrails,
  listDevUsers,
  logoutSession,
  logUserTrail,
  saveUserRecipe,
} from './api/client';

type AppScreen = 'home' | 'creative' | 'recipe_book';

const EMPTY_STATS: UserStats = {
  recipeCount: 0,
  trailCount: 0,
  avgScore: 0,
  bestScore: 0,
};

export const App: React.FC = () => {
  // Top-level screen & auth state (backed by local SQLite API)
  const [screen, setScreen] = useState<AppScreen>('home');
  const [recipeBookInitialTab, setRecipeBookInitialTab] = useState<'recipes' | 'trails'>('recipes');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [userStats, setUserStats] = useState<UserStats>(EMPTY_STATS);
  const [availableUsers, setAvailableUsers] = useState<UserProfile[]>([]);
  const [usingDb, setUsingDb] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Kitchen state
  const [station, setStation] = useState<StationId>('pantry');
  const [mood, setMood] = useState<LightingMood>('morning');
  const [timeScale, setTimeScale] = useState<TimeScale>(1);
  const [chefHud, setChefHud] = useState<boolean>(true);
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [audioMuted, setAudioMuted] = useState<boolean>(true);
  const [hoverHint, setHoverHint] = useState<string | null>(null);

  const [basket, setBasket] = useState<KitchenItem[]>([]);
  const [activePrepId, setActivePrepId] = useState<string | null>(null);
  const [forkParentId, setForkParentId] = useState<string | undefined>(undefined);

  const [pan, setPan] = useState<VesselState>(() =>
    createVessel('pan', 'skillet_1', 'Brass Skillet')
  );
  const [pot, setPot] = useState<VesselState>(() =>
    createVessel('pot', 'pot_1', 'Sage Stockpot')
  );
  const [oven, setOven] = useState<VesselState>(() =>
    createVessel('baking_dish', 'oven_1', 'Baking Dish')
  );

  const [platedItems, setPlatedItems] = useState<KitchenItem[]>([]);
  const [platedHadBurntBits, setPlatedHadBurntBits] = useState(false);
  const [platedEmulsion, setPlatedEmulsion] = useState<{
    sauceColor: string;
    mixProgress: number;
    hasSauceBase: boolean;
  } | null>(null);
  const lastManualStirLogRef = useRef<number>(0);

  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const simSecRef = useRef(0);
  const [simSecDisplay, setSimSecDisplay] = useState(0);

  // Persisted recipes & recipe trails from SQLite DB
  const [recipes, setRecipes] = useState<SavedRecipe[]>([]);
  const [trails, setTrails] = useState<RecipeTrail[]>([]);
  const [viewingRecipe, setViewingRecipe] = useState<SavedRecipe | null>(null);

  // 3D animation pulses & VFX
  const [beforeCut, setBeforeCut] = useState<KitchenItem | null>(null);
  const [chopPulse, setChopPulse] = useState(0);
  const [stirPulse, setStirPulse] = useState(0);
  const [feelPulse, setFeelPulse] = useState(0);
  const [pourActiveColor, setPourActiveColor] = useState<string | null>(null);
  const [pourTargetStation, setPourTargetStation] = useState<
    'pan' | 'pot' | 'oven' | 'plating' | null
  >(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const captureFnRef = useRef<() => string>(() => '');
  const sceneStatsRef = useRef<SceneStats>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    entities: 0,
    tick: 0,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refreshUserLibrary = useCallback(async () => {
    const [loadedRecipes, loadedTrails] = await Promise.all([
      fetchUserRecipes(),
      fetchUserTrails(),
    ]);
    setRecipes(loadedRecipes);
    setTrails(loadedTrails);
  }, []);

  // Bootstrap Dev Login session & available profiles from SQLite API
  useEffect(() => {
    let cancelled = false;
    async function initAuth() {
      const [{ users, usingDb: dbUp }, session] = await Promise.all([
        listDevUsers(),
        fetchCurrentSession(),
      ]);
      if (cancelled) return;
      setAvailableUsers(users);
      setUsingDb(dbUp);
      if (session) {
        setUser(session.user);
        setUserStats(session.stats);
        setUsingDb(session.usingDb);
        await refreshUserLibrary();
      }
    }
    void initAuth();
    return () => {
      cancelled = true;
    };
  }, [refreshUserLibrary]);

  const handleDevLogin = useCallback(
    async (username: string, displayName?: string) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const res = await devLogin(username, displayName);
        setUser(res.user);
        setUserStats(res.stats);
        setUsingDb(res.usingDb);
        const list = await listDevUsers();
        setAvailableUsers(list.users);
        await refreshUserLibrary();
        showToast(`Signed in as ${res.user.displayName}`);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Login failed');
      } finally {
        setAuthLoading(false);
      }
    },
    [refreshUserLibrary, showToast]
  );

  const handleLogout = useCallback(async () => {
    await logoutSession();
    setUser(null);
    setUserStats(EMPTY_STATS);
    setRecipes([]);
    setTrails([]);
    setScreen('home');
    const list = await listDevUsers();
    setAvailableUsers(list.users);
    showToast('Signed out of dev chef profile');
  }, [showToast]);

  const recordLog = useCallback(
    (entry: Omit<ActionLogEntry, 'id' | 'simSec'>) => {
      setActionLog((prev) => [
        ...prev,
        {
          ...entry,
          id: `log_${Date.now()}_${prev.length}`,
          simSec: Math.floor(simSecRef.current),
        },
      ]);
    },
    []
  );

  // Real-time simulation tick (active in Creative Mode)
  useEffect(() => {
    if (screen !== 'creative' || timeScale === 0) {
      kitchenAudio.setSizzle(0);
      return;
    }
    const dt = 0.2;
    const interval = window.setInterval(() => {
      simSecRef.current += dt * timeScale;
      setSimSecDisplay(Math.floor(simSecRef.current));
      setPan((prev) => stepVessel(prev, dt, timeScale));
      setPot((prev) => stepVessel(prev, dt, timeScale));
      setOven((prev) => stepVessel(prev, dt, timeScale));
    }, 200);
    return () => window.clearInterval(interval);
  }, [screen, timeScale]);

  // Dynamic Web Audio sizzle intensity
  useEffect(() => {
    if (screen !== 'creative') {
      kitchenAudio.setSizzle(0);
      return;
    }
    const panHot = pan.items.length > 0 ? getHeatIntensity(pan) : 0;
    const potHot = pot.items.length > 0 ? getHeatIntensity(pot) * 0.6 : 0;
    const active = Math.max(panHot, potHot);
    kitchenAudio.setSizzle(timeScale === 0 ? 0 : Math.min(1, active / 1.3));
  }, [screen, pan, pot, timeScale]);

  // Kitchen Action Handlers
  const handleAddDiscrete = useCallback(
    (defId: string) => {
      const def = INGREDIENTS[defId];
      if (!def) return;
      if (def.unitType !== 'discrete') {
        showToast(
          `${def.name} is ready at the Stove, Oven, or Plate — hold its button there to pour!`
        );
        return;
      }
      const item = createItem(defId, 1, 'whole');
      setBasket((prev) => [...prev, item]);
      setActivePrepId(item.id);
      setFeelPulse((p) => p + 1);
      kitchenAudio.playDialClick();
      recordLog({
        station: 'pantry',
        type: 'shop',
        summary: `Grabbed 1 ${def.unitLabel} ${def.name} from pantry.`,
        defId,
        quantity: 1,
      });
      showToast(`Added ${def.name} to prep basket`);
    },
    [recordLog, showToast]
  );

  const handleLoadStarterKit = useCallback(
    (kit: 'caramel_onion' | 'chicken_pasta') => {
      const defs =
        kit === 'caramel_onion'
          ? ['yellow_onion', 'butter', 'butter', 'garlic']
          : ['chicken_breast', 'yellow_onion', 'garlic', 'butter', 'pasta', 'tomato'];
      const newItems = defs.map((d, i) => createItem(d, 1, 'whole', `kit_${i}`));
      setBasket((prev) => [...prev, ...newItems]);
      setActivePrepId(newItems[0].id);
      kitchenAudio.playDialClick();
      recordLog({
        station: 'pantry',
        type: 'shop',
        summary: `Loaded ${kit === 'caramel_onion' ? 'Caramelized Onion' : 'Garlic Chicken Pasta'} starter kit.`,
      });
      setStation('prep');
      showToast('Starter kit loaded — click the onion on the board to chop!');
    },
    [recordLog, showToast]
  );

  const handleChop = useCallback(
    (id: string, cut: CutStyle) => {
      const target = basket.find((item) => item.id === id);
      if (!target) return;
      setBasket((prev) =>
        prev.map((item) => (item.id === id ? { ...item, cutStyle: cut } : item))
      );
      recordLog({
        station: 'prep',
        type: 'chop',
        summary: `Cut ${INGREDIENTS[target.defId].name} (${cut}).`,
        defId: target.defId,
        cutStyle: cut,
      });
      setBeforeCut(target);
      setChopPulse((p) => p + 1);
    },
    [basket, recordLog]
  );

  const handleSendToVessel = useCallback(
    (itemId: string, vesselType: VesselType) => {
      const item = basket.find((b) => b.id === itemId);
      if (!item) return;
      const remaining = basket.filter((b) => b.id !== itemId);
      setBasket(remaining);
      setActivePrepId(remaining[0]?.id ?? null);

      if (vesselType === 'pan') {
        setPan((prev) => addItemToVessel(prev, item));
        setStation('stove');
      } else if (vesselType === 'pot') {
        setPot((prev) => addItemToVessel(prev, item));
        setStation('stove');
      } else {
        setOven((prev) => addItemToVessel(prev, item));
        setStation('oven');
      }

      setFeelPulse((p) => p + 1);
      kitchenAudio.playDialClick();
      recordLog({
        station: vesselType === 'baking_dish' ? 'oven' : 'stove',
        type: 'add_to_vessel',
        summary: `Added ${item.quantity} ${INGREDIENTS[item.defId].unitLabel} ${INGREDIENTS[item.defId].name}${item.cutStyle !== 'whole' ? ` (${item.cutStyle})` : ''} to ${vesselType === 'pan' ? 'Copper Skillet' : vesselType === 'pot' ? 'Sage Stockpot' : 'Baking Dish'}.`,
        defId: item.defId,
        quantity: item.quantity,
        cutStyle: item.cutStyle,
        vesselType,
      });
      showToast(
        `Dropped ${INGREDIENTS[item.defId].name} into ${vesselType === 'pan' ? 'Copper Skillet' : vesselType === 'pot' ? 'Sage Stockpot' : 'Baking Dish'}`
      );
    },
    [basket, recordLog, showToast]
  );

  const handleSendToPlate = useCallback(
    (itemId: string) => {
      const item = basket.find((b) => b.id === itemId);
      if (!item) return;
      setBasket((prev) => prev.filter((b) => b.id !== itemId));
      setPlatedItems((prev) => [...prev, item]);
      setStation('plating');
      setFeelPulse((p) => p + 1);
      kitchenAudio.playPlateChime();
      recordLog({
        station: 'plating',
        type: 'plate',
        summary: `Plated raw ${INGREDIENTS[item.defId].name}.`,
        defId: item.defId,
      });
    },
    [basket, recordLog]
  );

  const handleDiscardBasketItem = useCallback((itemId: string) => {
    setBasket((prev) => prev.filter((b) => b.id !== itemId));
  }, []);

  const handleSetHeat = useCallback(
    (vessel: 'pan' | 'pot', level: HeatLevel) => {
      if (vessel === 'pan') setPan((p) => setVesselHeat(p, level));
      else setPot((p) => setVesselHeat(p, level));
      kitchenAudio.playDialClick();
      recordLog({
        station: 'stove',
        type: 'set_heat',
        summary: `Set ${vessel === 'pan' ? 'Copper Skillet' : 'Sage Stockpot'} burner to ${HEAT_LABELS[level]}.`,
        vesselType: vessel,
        heatLabel: HEAT_LABELS[level],
      });
      showToast(
        `${vessel === 'pan' ? 'Skillet' : 'Stockpot'} heat: ${HEAT_LABELS[level]}`
      );
    },
    [recordLog, showToast]
  );

  const handleSetOvenTemp = useCallback(
    (temp: OvenTemp) => {
      setOven((o) => setVesselOvenTemp(o, temp));
      kitchenAudio.playDialClick();
      recordLog({
        station: 'oven',
        type: 'set_heat',
        summary:
          temp === 0 ? 'Turned Oven off.' : `Preheated Oven to ${temp}°F.`,
        vesselType: 'baking_dish',
        heatLabel: temp === 0 ? 'Off' : `${temp}°F`,
      });
      showToast(temp === 0 ? 'Oven turned off' : `Oven set to ${temp}°F`);
    },
    [recordLog, showToast]
  );

  const handlePourCommit = useCallback(
    (target: VesselType | 'plating', defId: string, amount: number) => {
      const item = createItem(defId, amount, 'whole');
      if (target === 'pan') setPan((p) => addItemToVessel(p, item));
      else if (target === 'pot') setPot((p) => addItemToVessel(p, item));
      else if (target === 'baking_dish') setOven((o) => addItemToVessel(o, item));
      else setPlatedItems((pl) => [...pl, item]);

      const def = INGREDIENTS[defId];
      recordLog({
        station:
          target === 'plating'
            ? 'plating'
            : target === 'baking_dish'
              ? 'oven'
              : 'stove',
        type: 'add_to_vessel',
        summary: `${def.unitType === 'sprinkle' ? 'Sprinkled' : 'Poured'} ${amount} ${def.unitLabel} ${def.name} into ${target === 'plating' ? 'dinner plate' : target === 'pan' ? 'Copper Skillet' : target === 'pot' ? 'Sage Stockpot' : 'Baking Dish'}.`,
        defId,
        quantity: amount,
      });
      showToast(`Added ${amount} ${def.unitLabel} ${def.name}`);
    },
    [recordLog, showToast]
  );

  const handleStir = useCallback(
    (vessel: 'pan' | 'pot') => {
      if (vessel === 'pan') setPan((p) => stirVessel(p));
      else setPot((p) => stirVessel(p));
      setStirPulse((s) => s + 1);
      kitchenAudio.playStir();
      recordLog({
        station: 'stove',
        type: 'stir',
        summary: `Stirred ${vessel === 'pan' ? 'Brass Skillet' : 'Sage Stockpot'} with wooden spoon.`,
        vesselType: vessel,
      });
    },
    [recordLog]
  );

  const handleManualStir = useCallback(
    (amount: number) => {
      setPan((p) => stirVessel(p, amount));
      kitchenAudio.playStir();
      const now = performance.now();
      if (now - lastManualStirLogRef.current > 3000) {
        lastManualStirLogRef.current = now;
        recordLog({
          station: 'stove',
          type: 'stir',
          summary: 'Stirred Brass Skillet by hand with wooden spoon.',
          vesselType: 'pan',
        });
      }
    },
    [recordLog]
  );

  const handleReplaceVessel = useCallback(
    (vesselType: VesselType) => {
      if (vesselType === 'pan') setPan((p) => replaceVessel(p));
      else if (vesselType === 'pot') setPot((p) => replaceVessel(p));
      else setOven((o) => replaceVessel(o));
      setFeelPulse((p) => p + 1);
      kitchenAudio.playDialClick();
      recordLog({
        station: vesselType === 'baking_dish' ? 'oven' : 'stove',
        type: 'replace_pan',
        summary: `Swapped in a clean ${vesselType === 'pan' ? 'Copper Skillet' : vesselType === 'pot' ? 'Sage Stockpot' : 'Baking Dish'}.`,
        vesselType,
      });
      showToast('Swapped in a clean vessel!');
    },
    [recordLog, showToast]
  );

  const handlePlateFromVessel = useCallback(
    (vesselType: VesselType) => {
      const source =
        vesselType === 'pan' ? pan : vesselType === 'pot' ? pot : oven;
      if (source.items.length === 0) return;

      setPlatedItems((prev) => [...prev, ...source.items]);
      if (source.hasBurntBits) {
        setPlatedHadBurntBits(true);
      }
      const emul = computeVesselEmulsion(source);
      if (emul.mixProgress > 0.05 || emul.hasSauceBase) {
        setPlatedEmulsion({
          sauceColor: emul.sauceColor,
          mixProgress: emul.mixProgress,
          hasSauceBase: emul.hasSauceBase,
        });
      }

      if (vesselType === 'pan') {
        setPan((p) => ({ ...p, items: [], mixProgress: 0, stirCount: 0 }));
      } else if (vesselType === 'pot') {
        setPot((p) => ({ ...p, items: [], mixProgress: 0, stirCount: 0 }));
      } else {
        setOven((o) => ({ ...o, items: [], mixProgress: 0, stirCount: 0 }));
      }

      setStation('plating');
      setFeelPulse((p) => p + 1);
      kitchenAudio.playPlateChime();
      recordLog({
        station: 'plating',
        type: 'plate',
        summary: `Transferred ${source.items.length} cooked item(s) from ${source.name} onto dinner plate${source.hasBurntBits ? ' (with charred pan bits)' : ''}.`,
        vesselType,
      });
    },
    [pan, pot, oven, recordLog]
  );

  // ---- Direct 3D Viewport Click Handlers ----
  const activePrepItem =
    basket.find((b) => b.id === activePrepId) ?? basket[0] ?? null;

  const handleClick3DCuttingBoard = useCallback(() => {
    if (screen !== 'creative') return;
    if (station !== 'prep') {
      setStation('prep');
      return;
    }
    if (!activePrepItem) {
      showToast('Basket is empty — click 3D ingredients in the Pantry first!');
      setStation('pantry');
      return;
    }
    const def = INGREDIENTS[activePrepItem.defId];
    if (!def || def.allowedCuts.length <= 1) {
      showToast(`${def?.name} doesn't need chopping — click the Skillet to drop it in!`);
      return;
    }
    const idx = def.allowedCuts.indexOf(activePrepItem.cutStyle);
    const nextCut = def.allowedCuts[(idx + 1) % def.allowedCuts.length];
    handleChop(activePrepItem.id, nextCut);
    showToast(`Chopped ${def.name}: ${nextCut}`);
  }, [screen, station, activePrepItem, handleChop, showToast]);

  const handleClick3DBurnerKnob = useCallback(
    (vessel: 'pan' | 'pot') => {
      if (screen !== 'creative') return;
      if (station !== 'stove') setStation('stove');
      const cur = vessel === 'pan' ? pan.heatLevel : pot.heatLevel;
      const next = HEAT_ORDER[(HEAT_ORDER.indexOf(cur) + 1) % HEAT_ORDER.length];
      handleSetHeat(vessel, next);
    },
    [screen, station, pan.heatLevel, pot.heatLevel, handleSetHeat]
  );

  const handleClick3DSkillet = useCallback(() => {
    if (screen !== 'creative') return;
    if (station !== 'stove') {
      setStation('stove');
      return;
    }
    if (activePrepItem) {
      handleSendToVessel(activePrepItem.id, 'pan');
    } else if (pan.items.length > 0) {
      handleStir('pan');
    } else {
      showToast('Skillet is empty — grab ingredients in the Pantry first!');
    }
  }, [screen, station, activePrepItem, pan.items.length, handleSendToVessel, handleStir, showToast]);

  const handleClick3DOven = useCallback(() => {
    if (screen !== 'creative') return;
    if (station !== 'oven') {
      setStation('oven');
      return;
    }
    if (activePrepItem && oven.items.length === 0) {
      handleSendToVessel(activePrepItem.id, 'baking_dish');
      return;
    }
    const nextTemp =
      OVEN_TEMPS[(OVEN_TEMPS.indexOf(oven.ovenTemp) + 1) % OVEN_TEMPS.length];
    handleSetOvenTemp(nextTemp);
  }, [screen, station, activePrepItem, oven.items.length, oven.ovenTemp, handleSendToVessel, handleSetOvenTemp]);

  const handleClick3DPlate = useCallback(() => {
    if (screen !== 'creative') return;
    if (pan.items.length > 0) {
      handlePlateFromVessel('pan');
    } else if (pot.items.length > 0) {
      handlePlateFromVessel('pot');
    } else if (oven.items.length > 0) {
      handlePlateFromVessel('baking_dish');
    } else {
      setStation('plating');
    }
  }, [screen, pan.items.length, pot.items.length, oven.items.length, handlePlateFromVessel]);

  const evaluation = useMemo(
    () => evaluateDish(platedItems, platedHadBurntBits),
    [platedItems, platedHadBurntBits]
  );

  // Save dish to SQLite DB (automatically records Recipe + Recipe Trail!)
  const handleSaveDish = useCallback(
    async (title: string, tags: string[]) => {
      const screenshotDataUrl = captureFnRef.current?.() || '';
      const realLifeRecipe = generateRealLifeRecipe(actionLog, platedItems);
      const actualLog = actionLog.map(
        (entry) => `[${formatSimTime(entry.simSec)}] ${entry.summary}`
      );
      const pantryMap = new Map<string, number>();
      platedItems.forEach((item) => {
        if (INGREDIENTS[item.defId]?.unitType === 'discrete') {
          pantryMap.set(
            item.defId,
            (pantryMap.get(item.defId) ?? 0) +
              Math.max(1, Math.round(item.quantity))
          );
        }
      });

      const res = await saveUserRecipe({
        title,
        tags,
        parentRecipeId: forkParentId,
        screenshotDataUrl,
        actualLog:
          actualLog.length > 0
            ? actualLog
            : [`[${formatSimTime(simSecRef.current)}] Plated ${title}.`],
        realLifeRecipe,
        evaluation,
        pantrySnapshot: Array.from(pantryMap.entries()).map(
          ([defId, quantity]) => ({ defId, quantity })
        ),
        hadBurntBits: platedHadBurntBits,
      });

      setRecipes((prev) => [res.recipe, ...prev]);
      setTrails((prev) => [res.trail, ...prev]);
      setUserStats(res.stats);
      setForkParentId(undefined);
      setViewingRecipe(res.recipe);
      kitchenAudio.playPlateChime();
      showToast(`Saved "${title}" & logged recipe trail to database!`);
    },
    [actionLog, platedItems, evaluation, forkParentId, platedHadBurntBits, showToast]
  );

  // Clear plate (also logs an 'experiment' trail in SQLite if user cooked items!)
  const handleClearPlate = useCallback(async () => {
    if (platedItems.length > 0 && user) {
      const actualLog = actionLog.map(
        (e) => `[${formatSimTime(e.simSec)}] ${e.summary}`
      );
      const res = await logUserTrail({
        dishTitle: 'Unsaved Kitchen Experiment',
        outcome: 'experiment',
        parentRecipeId: forkParentId,
        score: evaluation.score,
        ratingLabel: evaluation.ratingLabel,
        actionLog:
          actualLog.length > 0
            ? actualLog
            : ['Cleared plated experiment without saving card.'],
        macros: evaluation.macros,
        hadBurntBits: platedHadBurntBits,
      });
      setTrails((prev) => [res.trail, ...prev]);
      setUserStats(res.stats);
    }
    setPlatedItems([]);
    setPlatedHadBurntBits(false);
    setPlatedEmulsion(null);
    setForkParentId(undefined);
    setActionLog([]);
    simSecRef.current = 0;
    setSimSecDisplay(0);
    showToast('Plate cleared (experiment logged in Recipe Trails)');
  }, [platedItems.length, user, actionLog, forkParentId, evaluation, platedHadBurntBits, showToast]);

  const handleForkRecipe = useCallback(
    (recipe: SavedRecipe) => {
      setViewingRecipe(null);
      setScreen('creative');
      setPlatedItems([]);
      setPlatedHadBurntBits(false);
      setPlatedEmulsion(null);
      setForkParentId(recipe.id);
      setPan((p) => replaceVessel(setVesselHeat(p, 'off')));
      setPot((p) => replaceVessel(setVesselHeat(p, 'off')));
      setOven((o) => replaceVessel(setVesselOvenTemp(o, 0)));
      setActionLog([
        {
          id: `fork_start_${Date.now()}`,
          simSec: 0,
          station: 'prep',
          type: 'shop',
          summary: `Forked "${recipe.title}" to start a new variation.`,
        },
      ]);
      simSecRef.current = 0;
      setSimSecDisplay(0);

      const reloaded: KitchenItem[] = [];
      recipe.pantrySnapshot.forEach((snap) => {
        for (let i = 0; i < snap.quantity; i++) {
          reloaded.push(createItem(snap.defId, 1, 'whole', `fork_${i}`));
        }
      });
      setBasket(reloaded);
      setActivePrepId(reloaded[0]?.id ?? null);
      setStation(reloaded.length > 0 ? 'prep' : 'pantry');
      showToast(`Forked "${recipe.title}" — iterate & save v2!`);
    },
    [showToast]
  );

  const handleDeleteRecipe = useCallback(
    async (id: string) => {
      const res = await deleteUserRecipe(id);
      setRecipes((prev) => prev.filter((r) => r.id !== id));
      setUserStats(res.stats);
    },
    []
  );

  const toggleAudio = () => {
    const next = !audioMuted;
    setAudioMuted(next);
    kitchenAudio.setMuted(next);
  };

  // Expose OpenGame standard window.__omGame verification & telemetry hook
  useEffect(() => {
    const omGame = {
      getState: () => ({
        selfId: user?.username || 'player-1',
        players: {
          'player-1': {
            connected: true,
            x:
              station === 'pantry'
                ? -2.75
                : station === 'prep'
                  ? -0.95
                  : station === 'plating'
                    ? 2.85
                    : 0.95,
            y: 1.75,
            z: 1.2,
          },
        },
        phase: screen === 'creative' ? 'sandbox' : 'ready',
        screen,
        station,
        usingDb,
        signedIn: Boolean(user),
        timeScale,
        basketCount: basket.length,
        panItems: pan.items.map((i) => ({ id: i.defId, stage: i.stage })),
        panMixProgress: Number(pan.mixProgress.toFixed(3)),
        panStirCount: pan.stirCount,
        panBlendLabel: computeVesselEmulsion(pan).blendLabel,
        potItems: pot.items.map((i) => ({ id: i.defId, stage: i.stage })),
        ovenItems: oven.items.map((i) => ({ id: i.defId, stage: i.stage })),
        platedCount: platedItems.length,
        recipeCount: recipes.length,
        trailCount: trails.length,
      }),
      getStats: () => ({ ...sceneStatsRef.current }),
      sendAction: (action: { type?: string; station?: StationId; defId?: string }) => {
        if (action?.type === 'enter_creative') {
          setScreen('creative');
        } else if (action?.type === 'station' && action.station) {
          setScreen('creative');
          setStation(action.station);
        } else if (action?.type === 'click_pantry_3d' && action.defId) {
          handleAddDiscrete(action.defId);
        } else if (action?.type === 'starter_onion') {
          setScreen('creative');
          handleLoadStarterKit('caramel_onion');
        }
      },
      runSelfTests: () => {
        let testPan = createVessel('pan', 'self_pan', 'Test');
        testPan = setVesselHeat(testPan, 'low');
        testPan = addItemToVessel(testPan, createItem('butter', 2, 'whole', 'b'));
        testPan = addItemToVessel(testPan, createItem('yellow_onion', 1, 'diced', 'o'));
        for (let i = 0; i < 20; i++) testPan = stepVessel(testPan, 3, 5);
        const onion = testPan.items.find((i) => i.defId === 'yellow_onion');
        return {
          ok: onion?.stage === 'caramelized' && !testPan.hasBurntBits,
          onionStage: onion?.stage,
        };
      },
    };
    (window as unknown as { __omGame?: typeof omGame }).__omGame = omGame;
  }, [
    user,
    screen,
    station,
    usingDb,
    timeScale,
    basket.length,
    pan,
    pot.items,
    oven.items,
    platedItems.length,
    recipes.length,
    trails.length,
    handleAddDiscrete,
    handleLoadStarterKit,
  ]);

  return (
    <div className="app-root">
      {/* Full-bleed Stylized 3D First-Person Kitchen */}
      <div className="canvas-layer">
        <KitchenScene3D
          station={screen === 'recipe_book' ? 'recipe_book' : station}
          mood={mood}
          activePrepItem={activePrepItem}
          basket={basket}
          onSelectPrep={setActivePrepId}
          pan={pan}
          oven={oven}
          platedItems={platedItems}
          platedEmulsion={platedEmulsion}
          beforeCut={beforeCut}
          onBladeContact={() => kitchenAudio.playChop()}
          chopPulse={chopPulse}
          stirPulse={stirPulse}
          pourActiveColor={pourActiveColor}
          pourTargetStation={pourTargetStation}
          feelPulse={feelPulse}
          isHomeOverview={screen === 'home'}
          dockOpen={dockOpen}
          onCaptureReady={(fn) => {
            captureFnRef.current = fn;
          }}
          onStatsUpdate={(s) => {
            sceneStatsRef.current = s;
          }}
          onHoverHint={screen === 'creative' ? setHoverHint : undefined}
          onClickPantryItem={screen === 'creative' ? handleAddDiscrete : undefined}
          onClickCuttingBoard={handleClick3DCuttingBoard}
          onClickSkillet={handleClick3DSkillet}
          onManualStir={handleManualStir}
          onClickBurnerKnob={handleClick3DBurnerKnob}
          onClickOven={handleClick3DOven}
          onClickPlate={handleClick3DPlate}
        />
      </div>

      {/* ==================== SCREEN 1: HOME PAGE + DEV LOGIN AUTH GATE ==================== */}
      {screen === 'home' && (
        <HomePage
          user={user}
          stats={userStats}
          availableUsers={availableUsers}
          usingDb={usingDb}
          authLoading={authLoading}
          authError={authError}
          onDevLogin={handleDevLogin}
          onLogout={handleLogout}
          onEnterCreative={() => {
            setScreen('creative');
            setStation('pantry');
          }}
          onOpenRecipeBook={(tab = 'recipes') => {
            setRecipeBookInitialTab(tab);
            setScreen('recipe_book');
          }}
        />
      )}

      {/* ==================== SCREEN 2: CREATIVE MODE KITCHEN ==================== */}
      {screen === 'creative' && (
        <>
          <header className="top-bar">
            <div className="brand-pill">
              <button
                type="button"
                className="brand-home-btn"
                onClick={() => setScreen('home')}
                id="nav-home"
                title="Back to Home Page"
              >
                <Home size={15} />
              </button>
              <div className="brand-badge">
                <ChefHat size={16} />
              </div>
              <div>
                <div className="brand-title">Mise en Place</div>
                <div className="mode-badges">
                  <span className="mode-active-tag">
                    {user ? user.displayName : 'Creative Mode'}
                  </span>
                </div>
              </div>
            </div>

            <nav className="station-nav" aria-label="Kitchen stations">
              <button
                type="button"
                className={`station-btn ${station === 'pantry' ? 'active' : ''}`}
                onClick={() => setStation('pantry')}
                id="nav-pantry"
              >
                <ShoppingBasket size={14} />
                Pantry
              </button>
              <button
                type="button"
                className={`station-btn ${station === 'prep' ? 'active' : ''}`}
                onClick={() => setStation('prep')}
                id="nav-prep"
              >
                Prep
                {basket.length > 0 && (
                  <span className="nav-count">{basket.length}</span>
                )}
              </button>
              <button
                type="button"
                className={`station-btn ${station === 'stove' ? 'active' : ''}`}
                onClick={() => setStation('stove')}
                id="nav-stove"
              >
                <Flame size={14} />
                Stove
                {pan.items.length > 0 && (
                  <span className="nav-count">
                    {pan.items.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={`station-btn ${station === 'oven' ? 'active' : ''}`}
                onClick={() => setStation('oven')}
                id="nav-oven"
              >
                <Box size={14} />
                Oven
                {oven.items.length > 0 && (
                  <span className="nav-count">{oven.items.length}</span>
                )}
              </button>
              <button
                type="button"
                className={`station-btn ${station === 'plating' ? 'active' : ''}`}
                onClick={() => setStation('plating')}
                id="nav-plating"
              >
                <Utensils size={14} />
                Plate
                {platedItems.length > 0 && (
                  <span className="nav-count">{platedItems.length}</span>
                )}
              </button>
              <button
                type="button"
                className="station-btn"
                onClick={() => {
                  setRecipeBookInitialTab('recipes');
                  setScreen('recipe_book');
                }}
                id="nav-recipes"
              >
                <BookOpen size={14} />
                Book
                {recipes.length > 0 && (
                  <span className="nav-count">{recipes.length}</span>
                )}
              </button>
            </nav>

            <div className="utility-bar">
              <div className="speed-group" role="group" aria-label="Time speed">
                {([0, 1, 2, 5] as TimeScale[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`speed-btn ${timeScale === s ? 'active' : ''}`}
                    onClick={() => setTimeScale(s)}
                    id={`speed-${s}x`}
                    title={s === 0 ? 'Pause cooking' : `Speed ${s}x`}
                  >
                    {s === 0 ? <Pause size={12} /> : `${s}×`}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`util-icon-btn ${chefHud ? 'active' : ''}`}
                onClick={() => setChefHud((h) => !h)}
                title="Toggle Chef's HUD & Thermometer"
                id="toggle-chef-hud"
              >
                <Eye size={14} />
                HUD
              </button>

              <button
                type="button"
                className={`util-icon-btn ${!dockOpen ? 'active' : ''}`}
                onClick={() => setDockOpen((o) => !o)}
                title={dockOpen ? 'Hide side panel (3D-only mode)' : 'Show side panel'}
                id="toggle-dock"
              >
                {dockOpen ? (
                  <PanelRightClose size={14} />
                ) : (
                  <PanelRightOpen size={14} />
                )}
              </button>

              <button
                type="button"
                className="util-icon-btn"
                onClick={() =>
                  setMood((m) => (m === 'morning' ? 'golden_hour' : 'morning'))
                }
                title="Switch kitchen lighting mood"
                id="toggle-lighting"
              >
                {mood === 'morning' ? <Sun size={14} /> : <Sunset size={14} />}
              </button>

              <button
                type="button"
                className={`util-icon-btn ${!audioMuted ? 'active' : ''}`}
                onClick={toggleAudio}
                title={audioMuted ? 'Enable cozy kitchen audio' : 'Mute audio'}
                id="toggle-audio"
              >
                {audioMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
          </header>

          {/* 3D Direct-Click Hover Tooltip Pill */}
          {hoverHint && (
            <div className="hover-3d-pill" role="status">
              {hoverHint}
            </div>
          )}

          {/* Optional Chef's HUD Telemetry Pill */}
          {chefHud && (
            <div className="chef-hud-pill">
              <div className="chef-hud-row">
                <span>
                  <Thermometer size={11} /> Skillet {Math.round(pan.temperatureC)}°C
                </span>
                <span>Clock {formatSimTime(simSecDisplay)}</span>
              </div>
              <div>
                {station === 'stove'
                  ? getTasteNote(pan)
                  : station === 'oven'
                    ? getTasteNote(oven)
                    : 'Tip: Click 3D ingredients, knobs, pans, or the cutting board directly in the kitchen!'}
              </div>
            </div>
          )}

          {/* Optional Collapsible Right Station Dock */}
          {dockOpen && (
            <aside className="station-dock">
              {station === 'pantry' && (
                <PantryPanel
                  basket={basket}
                  onAddDiscrete={handleAddDiscrete}
                  onLoadStarterKit={handleLoadStarterKit}
                  onGoToPrep={() => setStation('prep')}
                />
              )}

              {station === 'prep' && (
                <PrepPanel
                  basket={basket}
                  activePrepId={activePrepId}
                  onSelectPrep={setActivePrepId}
                  onChop={handleChop}
                  onSendToVessel={handleSendToVessel}
                  onSendToPlate={handleSendToPlate}
                  onDiscard={handleDiscardBasketItem}
                  onGoToPantry={() => setStation('pantry')}
                />
              )}

              {(station === 'stove' || station === 'oven') && (
                <CookingPanel
                  mode={station}
                  pan={pan}

                  oven={oven}
                  basket={basket}
                  chefHudEnabled={chefHud}
                  onSetHeat={handleSetHeat}
                  onSetOvenTemp={handleSetOvenTemp}
                  onAddFromBasket={handleSendToVessel}
                  onPourStart={(target, color) => {
                    setPourTargetStation(target);
                    setPourActiveColor(color);
                  }}
                  onPourCommit={(vessel, defId, amt) =>
                    handlePourCommit(vessel, defId, amt)
                  }
                  onPourEnd={() => {
                    setPourActiveColor(null);
                    setPourTargetStation(null);
                  }}
                  onStir={handleStir}
                  onReplaceVessel={handleReplaceVessel}
                  onPlateFromVessel={handlePlateFromVessel}
                />
              )}

              {station === 'plating' && (
                <PlatingPanel
                  platedItems={platedItems}
                  evaluation={evaluation}
                  hadBurntBits={platedHadBurntBits}
                  onPourStart={(color) => {
                    setPourTargetStation('plating');
                    setPourActiveColor(color);
                  }}
                  onGarnishCommit={(defId, amt) =>
                    handlePourCommit('plating', defId, amt)
                  }
                  onPourEnd={() => {
                    setPourActiveColor(null);
                    setPourTargetStation(null);
                  }}
                  onSaveDish={(t, tags) => void handleSaveDish(t, tags)}
                  onClearPlate={() => void handleClearPlate()}
                />
              )}
            </aside>
          )}
        </>
      )}

      {/* ==================== SCREEN 3: STANDALONE RECIPE BOOK & TRAILS ==================== */}
      {screen === 'recipe_book' && (
        <RecipeBookView
          recipes={recipes}
          trails={trails}
          initialTab={recipeBookInitialTab}
          onOpenRecipe={setViewingRecipe}
          onForkRecipe={handleForkRecipe}
          onDeleteRecipe={(id) => void handleDeleteRecipe(id)}
          onStartNewDish={() => {
            setScreen('creative');
            setStation('pantry');
          }}
          onGoHome={() => setScreen('home')}
        />
      )}

      {/* Printable Recipe Card Modal */}
      {viewingRecipe && (
        <RecipeCardModal
          recipe={viewingRecipe}
          onClose={() => setViewingRecipe(null)}
          onForkRecipe={handleForkRecipe}
        />
      )}

      {/* Feedback Toast */}
      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};

export default App;
