import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChefHat,
  Eye,
  Flame,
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
  SavedRecipe,
  StationId,
  TimeScale,
  VesselState,
  VesselType,
} from './sim/types';
import {
  addItemToVessel,
  createItem,
  createVessel,
  evaluateDish,
  formatSimTime,
  generateRealLifeRecipe,
  getHeatIntensity,
  getTasteNote,
  HEAT_LABELS,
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
import { PantryPanel } from './components/PantryPanel';
import { PrepPanel } from './components/PrepPanel';
import { CookingPanel } from './components/CookingPanel';
import { PlatingPanel } from './components/PlatingPanel';
import { RecipeBookView } from './components/RecipeBookView';
import { RecipeCardModal } from './components/RecipeCardModal';
import { kitchenAudio } from './audio/kitchenAudio';

const STORAGE_KEY = 'mise_en_place_recipes_v1';

function loadSavedRecipes(): SavedRecipe[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const App: React.FC = () => {
  const [station, setStation] = useState<StationId>('pantry');
  const [mood, setMood] = useState<LightingMood>('morning');
  const [timeScale, setTimeScale] = useState<TimeScale>(1);
  const [chefHud, setChefHud] = useState<boolean>(true);
  const [audioMuted, setAudioMuted] = useState<boolean>(true);

  const [basket, setBasket] = useState<KitchenItem[]>([]);
  const [activePrepId, setActivePrepId] = useState<string | null>(null);

  const [pan, setPan] = useState<VesselState>(() =>
    createVessel('pan', 'skillet_1', 'Copper Skillet')
  );
  const [pot, setPot] = useState<VesselState>(() =>
    createVessel('pot', 'pot_1', 'Sage Stockpot')
  );
  const [oven, setOven] = useState<VesselState>(() =>
    createVessel('baking_dish', 'oven_1', 'Baking Dish')
  );

  const [platedItems, setPlatedItems] = useState<KitchenItem[]>([]);
  const [platedHadBurntBits, setPlatedHadBurntBits] = useState(false);

  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const simSecRef = useRef(0);
  const [simSecDisplay, setSimSecDisplay] = useState(0);

  // Saved recipe book
  const [recipes, setRecipes] = useState<SavedRecipe[]>(() =>
    loadSavedRecipes()
  );
  const [viewingRecipe, setViewingRecipe] = useState<SavedRecipe | null>(null);

  // 3D animation pulses & VFX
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

  // Persist recipes to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(recipes));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [recipes]);

  // Real-time simulation tick (200ms step)
  useEffect(() => {
    if (timeScale === 0) {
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
  }, [timeScale]);

  // Dynamic Web Audio sizzle intensity coupled to pan/pot heat
  useEffect(() => {
    const panHot = pan.items.length > 0 ? getHeatIntensity(pan) : 0;
    const potHot = pot.items.length > 0 ? getHeatIntensity(pot) * 0.6 : 0;
    const active = Math.max(panHot, potHot);
    kitchenAudio.setSizzle(timeScale === 0 ? 0 : Math.min(1, active / 1.3));
  }, [pan, pot, timeScale]);

  // Handlers
  const handleAddDiscrete = useCallback(
    (defId: string) => {
      const item = createItem(defId, 1, 'whole');
      setBasket((prev) => [...prev, item]);
      setActivePrepId(item.id);
      kitchenAudio.playDialClick();
      recordLog({
        station: 'pantry',
        type: 'shop',
        summary: `Grabbed 1 ${INGREDIENTS[defId].unitLabel} ${INGREDIENTS[defId].name} from pantry.`,
        defId,
        quantity: 1,
      });
      showToast(`Added ${INGREDIENTS[defId].name} to prep basket`);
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
      showToast('Starter kit loaded — ready on the cutting board!');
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
      setChopPulse((p) => p + 1);
      kitchenAudio.playChop();
    },
    [basket, recordLog]
  );

  const handleSendToVessel = useCallback(
    (itemId: string, vesselType: VesselType) => {
      const item = basket.find((b) => b.id === itemId);
      if (!item) return;
      setBasket((prev) => prev.filter((b) => b.id !== itemId));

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
    },
    [basket, recordLog]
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
    },
    [recordLog]
  );

  const handleSetOvenTemp = useCallback(
    (temp: OvenTemp) => {
      setOven((o) => setVesselOvenTemp(o, temp));
      kitchenAudio.playDialClick();
      recordLog({
        station: 'oven',
        type: 'set_heat',
        summary:
          temp === 0
            ? 'Turned Oven off.'
            : `Preheated Oven to ${temp}°F.`,
        vesselType: 'baking_dish',
        heatLabel: temp === 0 ? 'Off' : `${temp}°F`,
      });
    },
    [recordLog]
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
        station: target === 'plating' ? 'plating' : target === 'baking_dish' ? 'oven' : 'stove',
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
        summary: `Stirred ${vessel === 'pan' ? 'Copper Skillet' : 'Sage Stockpot'} with wooden spoon.`,
        vesselType: vessel,
      });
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

      if (vesselType === 'pan') setPan((p) => ({ ...p, items: [] }));
      else if (vesselType === 'pot') setPot((p) => ({ ...p, items: [] }));
      else setOven((o) => ({ ...o, items: [] }));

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

  const evaluation = useMemo(
    () => evaluateDish(platedItems, platedHadBurntBits),
    [platedItems, platedHadBurntBits]
  );

  const handleSaveDish = useCallback(
    (title: string, tags: string[]) => {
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
            (pantryMap.get(item.defId) ?? 0) + Math.max(1, Math.round(item.quantity))
          );
        }
      });

      const saved: SavedRecipe = {
        id: `recipe_${Date.now()}`,
        title,
        createdAt: new Date().toISOString(),
        tags,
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
      };

      setRecipes((prev) => [saved, ...prev]);
      setViewingRecipe(saved);
      kitchenAudio.playPlateChime();
      showToast(`Saved "${title}" to your Recipe Book!`);
    },
    [actionLog, platedItems, evaluation, showToast]
  );

  const handleClearPlate = useCallback(() => {
    setPlatedItems([]);
    setPlatedHadBurntBits(false);
    setActionLog([]);
    simSecRef.current = 0;
    setSimSecDisplay(0);
    showToast('Cleared dinner plate for a fresh dish');
  }, [showToast]);

  const handleForkRecipe = useCallback(
    (recipe: SavedRecipe) => {
      setViewingRecipe(null);
      setPlatedItems([]);
      setPlatedHadBurntBits(false);
      setPan((p) => replaceVessel(setVesselHeat(p, 'off')));
      setPot((p) => replaceVessel(setVesselHeat(p, 'off')));
      setOven((o) => replaceVessel(setVesselOvenTemp(o, 0)));
      setActionLog([]);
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
      showToast(`Loaded "${recipe.title}" ingredients — iterate away!`);
    },
    [showToast]
  );

  const handleDeleteRecipe = useCallback((id: string) => {
    setRecipes((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const toggleAudio = () => {
    const next = !audioMuted;
    setAudioMuted(next);
    kitchenAudio.setMuted(next);
  };

  // Expose OpenGame standard window.__omGame verification & telemetry hook
  useEffect(() => {
    const omGame = {
      getState: () => ({
        selfId: 'player-1',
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
        phase: 'sandbox',
        station,
        timeScale,
        basketCount: basket.length,
        panItems: pan.items.map((i) => ({ id: i.defId, stage: i.stage })),
        potItems: pot.items.map((i) => ({ id: i.defId, stage: i.stage })),
        ovenItems: oven.items.map((i) => ({ id: i.defId, stage: i.stage })),
        platedCount: platedItems.length,
        recipeCount: recipes.length,
      }),
      getStats: () => ({ ...sceneStatsRef.current }),
      sendAction: (action: { type?: string; station?: StationId }) => {
        if (action?.type === 'station' && action.station) {
          setStation(action.station);
        } else if (action?.type === 'starter_onion') {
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
    station,
    timeScale,
    basket.length,
    pan.items,
    pot.items,
    oven.items,
    platedItems.length,
    recipes.length,
    handleLoadStarterKit,
  ]);

  const activePrepItem =
    basket.find((b) => b.id === activePrepId) ?? basket[0] ?? null;

  return (
    <div className="app-root">
      {/* Full-bleed Stylized 3D First-Person Kitchen */}
      <div className="canvas-layer">
        <KitchenScene3D
          station={station}
          mood={mood}
          activePrepItem={activePrepItem}
          pan={pan}
          pot={pot}
          oven={oven}
          platedItems={platedItems}
          chopPulse={chopPulse}
          stirPulse={stirPulse}
          pourActiveColor={pourActiveColor}
          pourTargetStation={pourTargetStation}
          feelPulse={feelPulse}
          onCaptureReady={(fn) => {
            captureFnRef.current = fn;
          }}
          onStatsUpdate={(s) => {
            sceneStatsRef.current = s;
          }}
        />
      </div>

      {/* Top Navigation & Controls */}
      <header className="top-bar">
        <div className="brand-pill">
          <div className="brand-badge">
            <ChefHat size={17} />
          </div>
          <div>
            <div className="brand-title">Mise en Place</div>
            <div className="mode-badges">
              <span className="mode-active-tag">Creative Mode</span>
              <span className="mode-soon-tag" title="Planned post-MVP">
                Compete (Soon)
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
            {pan.items.length + pot.items.length > 0 && (
              <span className="nav-count">
                {pan.items.length + pot.items.length}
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
            className={`station-btn ${station === 'recipe_book' ? 'active' : ''}`}
            onClick={() => setStation('recipe_book')}
            id="nav-recipes"
          >
            <BookOpen size={14} />
            Recipes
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

      {/* Optional Chef's HUD Telemetry Pill */}
      {chefHud && station !== 'recipe_book' && (
        <div className="chef-hud-pill">
          <div className="chef-hud-row">
            <span>
              <Thermometer size={11} /> Skillet {Math.round(pan.temperatureC)}°C
            </span>
            <span>Pot {Math.round(pot.temperatureC)}°C</span>
            <span>Clock {formatSimTime(simSecDisplay)}</span>
          </div>
          <div>
            {station === 'stove'
              ? getTasteNote(pan.items.length > 0 ? pan : pot)
              : station === 'oven'
                ? getTasteNote(oven)
                : 'Tip: Long cooks (>3m) run 5x faster. Quick items stay real-time.'}
          </div>
        </div>
      )}

      {/* Docked Right Station Controls */}
      {station !== 'recipe_book' && (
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
              pot={pot}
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
              onSaveDish={handleSaveDish}
              onClearPlate={handleClearPlate}
            />
          )}
        </aside>
      )}

      {/* Recipe Book View */}
      {station === 'recipe_book' && (
        <RecipeBookView
          recipes={recipes}
          onOpenRecipe={setViewingRecipe}
          onForkRecipe={handleForkRecipe}
          onDeleteRecipe={handleDeleteRecipe}
          onStartNewDish={() => setStation('pantry')}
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
