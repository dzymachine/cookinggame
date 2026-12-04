import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Box,
  ChefHat,
  Eye,
  Flame,
  GitBranch,
  Home,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  RefreshCw,
  RotateCcw,
  ShoppingBasket,
  Soup,
  Sun,
  Sunset,
  Thermometer,
  Utensils,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { kitchenAudio } from './audio/kitchenAudio';
import { CookingPanel } from './components/CookingPanel';
import { DagStudio } from './components/DagStudio';
import { HomePage } from './components/HomePage';
import { PantryPanel } from './components/PantryPanel';
import { PlatingPanel } from './components/PlatingPanel';
import { PrepPanel } from './components/PrepPanel';
import { RecipeBookView } from './components/RecipeBookView';
import { RecipeCardModal } from './components/RecipeCardModal';
import { SpiceRackModal } from './components/SpiceRackModal';
import { KitchenScene3D, SceneStats } from './scene/KitchenScene3D';
import {
  addItemToVessel,
  computeVesselEmulsion,
  createItem,
  createVessel,
  evaluateDish,
  formatSimTime,
  getTasteNote,
  isTrackedCookingIngredient,
  setVesselHeat,
  stepVessel,
} from './sim/engine';
import { INGREDIENTS } from './sim/ingredients';
import { StationId, TimeScale, VesselType } from './sim/types';
import { StoveCondimentId, useKitchenStore } from './store/useKitchenStore';
import { useLibraryStore } from './store/useLibraryStore';
import { useUiStore } from './store/useUiStore';

const ChefHudPill: React.FC = () => {
  const station = useKitchenStore((s) => s.station);
  const activeStoveVessel = useKitchenStore((s) => s.activeStoveVessel);
  const simSecDisplay = useKitchenStore((s) => Math.floor(s.simSec));
  const tempC = useKitchenStore((s) => {
    const vessel =
      s.station === 'oven'
        ? s.vessels.oven
        : s.station === 'stove' && s.activeStoveVessel === 'pot'
          ? s.vessels.pot
          : s.vessels.pan;
    return Math.round(vessel.temperatureC);
  });
  const tasteNote = useKitchenStore((s) => {
    if (s.station === 'oven') return getTasteNote(s.vessels.oven);
    if (s.station === 'stove') {
      return getTasteNote(
        s.activeStoveVessel === 'pot' ? s.vessels.pot : s.vessels.pan
      );
    }
    return 'Tip: Click 3D ingredients, knobs, pans, or the cutting board directly in the kitchen!';
  });

  const vesselLabel =
    station === 'oven'
      ? 'Oven'
      : station === 'stove' && activeStoveVessel === 'pot'
        ? 'Stockpot'
        : 'Skillet';

  return (
    <div className="chef-hud-pill">
      <div className="chef-hud-row">
        <span className="chef-hud-metric">
          <Thermometer size={11} /> {vesselLabel} {tempC}°C
        </span>
        <span>Clock {formatSimTime(simSecDisplay)}</span>
      </div>
      <div className="chef-hud-note">{tasteNote}</div>
    </div>
  );
};

interface QuickBar3DProps {
  platedCount: number;
  score: number;
  onSaveDish: (title: string, tags: string[]) => void;
  onClearPlate: () => void;
}

const QuickBar3D: React.FC<QuickBar3DProps> = ({
  platedCount,
  score,
  onSaveDish,
  onClearPlate,
}) => {
  const [title, setTitle] = useState('');
  const station = useKitchenStore((s) => s.station);
  const activeStoveVessel = useKitchenStore((s) => s.activeStoveVessel);
  const setActiveStoveVessel = useKitchenStore((s) => s.setActiveStoveVessel);
  const replaceVessel = useKitchenStore((s) => s.replaceVessel);
  const plateFromVessel = useKitchenStore((s) => s.plateFromVessel);

  const panCount = useKitchenStore((s) => s.vessels.pan.items.length);
  const potCount = useKitchenStore((s) => s.vessels.pot.items.length);
  const ovenCount = useKitchenStore((s) => s.vessels.oven.items.length);
  const panBurnt = useKitchenStore((s) => s.vessels.pan.hasBurntBits);
  const potBurnt = useKitchenStore((s) => s.vessels.pot.hasBurntBits);
  const ovenBurnt = useKitchenStore((s) => s.vessels.oven.hasBurntBits);

  const fallbackVessel: VesselType =
    panCount > 0 || panBurnt
      ? 'pan'
      : potCount > 0 || potBurnt
        ? 'pot'
        : ovenCount > 0 || ovenBurnt
          ? 'baking_dish'
          : activeStoveVessel;

  const targetVessel: VesselType =
    station === 'oven'
      ? 'baking_dish'
      : station === 'stove'
        ? activeStoveVessel
        : fallbackVessel;

  const vesselShortLabel =
    targetVessel === 'baking_dish'
      ? 'Dish'
      : targetVessel === 'pan'
        ? 'Pan'
        : 'Pot';

  const vesselItemCount =
    targetVessel === 'baking_dish'
      ? ovenCount
      : targetVessel === 'pan'
        ? panCount
        : potCount;

  const vesselHasBurnt =
    targetVessel === 'baking_dish'
      ? ovenBurnt
      : targetVessel === 'pan'
        ? panBurnt
        : potBurnt;

  const showVesselControls =
    station !== 'plating' || vesselItemCount > 0 || vesselHasBurnt;

  const handleQuickSave = () => {
    const cleanTitle = title.trim() || 'House Creation';
    onSaveDish(cleanTitle, ['Comfort']);
    setTitle('');
  };

  return (
    <div
      className="quick-bar-3d"
      role="toolbar"
      aria-label="3D Mode Quick Actions"
      id="quick-bar-3d"
    >
      {station === 'stove' && (
        <div
          className="quick-vessel-switch"
          role="group"
          aria-label="Active stove vessel"
        >
          <button
            type="button"
            className={`quick-vessel-btn ${activeStoveVessel === 'pan' ? 'active' : ''}`}
            onClick={() => setActiveStoveVessel('pan')}
            id="quick-vessel-pan"
          >
            <Flame size={12} />
            Skillet{panCount > 0 ? ` (${panCount})` : ''}
          </button>
          <button
            type="button"
            className={`quick-vessel-btn ${activeStoveVessel === 'pot' ? 'active' : ''}`}
            onClick={() => setActiveStoveVessel('pot')}
            id="quick-vessel-pot"
          >
            <Soup size={12} />
            Pot{potCount > 0 ? ` (${potCount})` : ''}
          </button>
        </div>
      )}

      {showVesselControls && (
        <>
          <button
            type="button"
            className={`ghost-btn small ${vesselHasBurnt ? 'danger-outline' : ''}`}
            onClick={() => replaceVessel(targetVessel)}
            id="quick-replace-vessel-btn"
            title={`Swap in a clean ${vesselShortLabel.toLowerCase()}`}
          >
            <RefreshCw size={13} />
            Replace {vesselShortLabel}
          </button>
          <button
            type="button"
            className="secondary-btn small"
            onClick={() => plateFromVessel(targetVessel)}
            disabled={vesselItemCount === 0}
            id="quick-plate-dish-btn"
            title={`Transfer items from ${vesselShortLabel.toLowerCase()} to plate`}
          >
            <Utensils size={13} />
            Plate Dish
          </button>
        </>
      )}

      {station === 'plating' && platedCount > 0 && (
        <>
          <span className="quick-score-pill">{score}/100</span>
          <input
            type="text"
            className="quick-dish-input"
            placeholder="Name dish..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Dish title"
            id="quick-dish-title-input"
          />
          <button
            type="button"
            className="ghost-btn small"
            onClick={onClearPlate}
            title="Clear Plate"
            id="quick-clear-plate-btn"
          >
            <RotateCcw size={13} />
            Clear
          </button>
        </>
      )}

      <button
        type="button"
        className="primary-btn small"
        onClick={handleQuickSave}
        disabled={platedCount === 0}
        id="quick-save-dish-btn"
        title="Save plated dish to Recipe Book"
      >
        <BookOpen size={13} />
        Save Dish
      </button>
    </div>
  );
};

export const App: React.FC = () => {
  const [dagStudioOpen, setDagStudioOpen] = useState(false);

  // UI store
  const screen = useUiStore((s) => s.screen);
  const recipeBookInitialTab = useUiStore((s) => s.recipeBookInitialTab);
  const mood = useUiStore((s) => s.mood);
  const chefHud = useUiStore((s) => s.chefHud);
  const dockOpen = useUiStore((s) => s.dockOpen);
  const spiceRackOpen = useUiStore((s) => s.spiceRackOpen);
  const audioMuted = useUiStore((s) => s.audioMuted);
  const hoverHint = useUiStore((s) => s.hoverHint);
  const toast = useUiStore((s) => s.toast);
  const setScreen = useUiStore((s) => s.setScreen);
  const openRecipeBook = useUiStore((s) => s.openRecipeBook);
  const toggleMood = useUiStore((s) => s.toggleMood);
  const toggleChefHud = useUiStore((s) => s.toggleChefHud);
  const toggleDockOpen = useUiStore((s) => s.toggleDockOpen);
  const setSpiceRackOpen = useUiStore((s) => s.setSpiceRackOpen);
  const toggleAudio = useUiStore((s) => s.toggleAudio);

  // Library & auth store
  const user = useLibraryStore((s) => s.user);
  const userStats = useLibraryStore((s) => s.userStats);
  const availableUsers = useLibraryStore((s) => s.availableUsers);
  const usingDb = useLibraryStore((s) => s.usingDb);
  const authLoading = useLibraryStore((s) => s.authLoading);
  const authError = useLibraryStore((s) => s.authError);
  const recipes = useLibraryStore((s) => s.recipes);
  const trails = useLibraryStore((s) => s.trails);
  const viewingRecipe = useLibraryStore((s) => s.viewingRecipe);
  const devLogin = useLibraryStore((s) => s.devLogin);
  const logout = useLibraryStore((s) => s.logout);
  const deleteRecipe = useLibraryStore((s) => s.deleteRecipe);
  const setViewingRecipe = useLibraryStore((s) => s.setViewingRecipe);

  // Kitchen store
  const station = useKitchenStore((s) => s.station);
  const activeStoveVessel = useKitchenStore((s) => s.activeStoveVessel);
  const timeScale = useKitchenStore((s) => s.timeScale);
  const basket = useKitchenStore((s) => s.basket);
  const activePrepId = useKitchenStore((s) => s.activePrepId);
  const stoveItemCount = useKitchenStore(
    (s) =>
      s.vessels.pan.items.filter((i) => isTrackedCookingIngredient(i.defId)).length +
      s.vessels.pot.items.filter((i) => isTrackedCookingIngredient(i.defId)).length
  );
  const ovenItemCount = useKitchenStore(
    (s) =>
      s.vessels.oven.items.filter((i) => isTrackedCookingIngredient(i.defId)).length
  );
  const platedItems = useKitchenStore((s) => s.platedItems);
  const platedHadBurntBits = useKitchenStore((s) => s.platedHadBurntBits);
  const setStation = useKitchenStore((s) => s.setStation);
  const setTimeScale = useKitchenStore((s) => s.setTimeScale);
  const setActivePrepId = useKitchenStore((s) => s.setActivePrepId);
  const loadStarterKit = useKitchenStore((s) => s.loadStarterKit);
  const chopItem = useKitchenStore((s) => s.chopItem);
  const sendToVessel = useKitchenStore((s) => s.sendToVessel);
  const sendToPlate = useKitchenStore((s) => s.sendToPlate);
  const discardBasketItem = useKitchenStore((s) => s.discardBasketItem);
  const startPour = useKitchenStore((s) => s.startPour);
  const pourCommit = useKitchenStore((s) => s.pourCommit);
  const endPour = useKitchenStore((s) => s.endPour);
  const forkRecipe = useKitchenStore((s) => s.forkRecipe);
  const condimentAnimRequest = useKitchenStore((s) => s.condimentAnimRequest);
  const requestStoveCondiment = useKitchenStore((s) => s.requestStoveCondiment);

  const captureFnRef = useRef<() => string>(() => '');
  const sceneStatsRef = useRef<SceneStats>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    entities: 0,
    tick: 0,
  });

  // Bootstrap Dev Login session & available profiles from SQLite API
  useEffect(() => {
    void useLibraryStore.getState().initAuth();
  }, []);

  // Silence stove sizzle when leaving Creative Mode
  useEffect(() => {
    if (screen !== 'creative') {
      kitchenAudio.setSizzle(0);
    }
  }, [screen]);

  const handleCaptureReady = useCallback((fn: () => string) => {
    captureFnRef.current = fn;
  }, []);

  const handleStatsUpdate = useCallback((stats: SceneStats) => {
    sceneStatsRef.current = stats;
  }, []);

  const handleAddDiscrete = useCallback((defId: string) => {
    useKitchenStore.getState().addToBasket(defId);
  }, []);

  const evaluation = useMemo(
    () => evaluateDish(platedItems, platedHadBurntBits),
    [platedItems, platedHadBurntBits]
  );

  // Save dish to SQLite DB (automatically records Recipe + Recipe Trail!)
  const handleSaveDish = useCallback(async (title: string, tags: string[]) => {
    const kitchen = useKitchenStore.getState();
    const dishEvaluation = evaluateDish(
      kitchen.platedItems,
      kitchen.platedHadBurntBits
    );
    const saved = await useLibraryStore.getState().saveDish({
      title,
      tags,
      screenshotDataUrl: captureFnRef.current?.() || '',
      actionLog: kitchen.actionLog,
      platedItems: kitchen.platedItems,
      evaluation: dishEvaluation,
      parentRecipeId: kitchen.forkParentId,
      hadBurntBits: kitchen.platedHadBurntBits,
      simSec: kitchen.simSec,
    });
    if (saved) {
      kitchen.setForkParentId(undefined);
    }
  }, []);

  // Clear plate (also logs an 'experiment' trail in SQLite if user cooked items!)
  const handleClearPlate = useCallback(async () => {
    const kitchen = useKitchenStore.getState();
    const dishEvaluation = evaluateDish(
      kitchen.platedItems,
      kitchen.platedHadBurntBits
    );
    const logged = await useLibraryStore.getState().logExperimentTrail({
      actionLog: kitchen.actionLog,
      platedItems: kitchen.platedItems,
      evaluation: dishEvaluation,
      parentRecipeId: kitchen.forkParentId,
      hadBurntBits: kitchen.platedHadBurntBits,
    });
    kitchen.clearPlate();
    useUiStore
      .getState()
      .showToast(
        logged
          ? 'Plate cleared (experiment logged in Recipe Trails)'
          : 'Plate cleared'
      );
  }, []);

  // Expose OpenGame standard window.__omGame verification & telemetry hook
  useEffect(() => {
    const omGame = {
      getState: () => {
        const kitchen = useKitchenStore.getState();
        const ui = useUiStore.getState();
        const lib = useLibraryStore.getState();
        const { pan, pot, oven } = kitchen.vessels;
        return {
          selfId: lib.user?.username || 'player-1',
          players: {
            'player-1': {
              connected: true,
              x:
                kitchen.station === 'pantry'
                  ? -2.75
                  : kitchen.station === 'prep'
                    ? -0.95
                    : kitchen.station === 'plating'
                      ? 2.85
                      : 0.95,
              y: 1.75,
              z: 1.2,
            },
          },
          phase: ui.screen === 'creative' ? 'sandbox' : 'ready',
          screen: ui.screen,
          station: kitchen.station,
          activeStoveVessel: kitchen.activeStoveVessel,
          usingDb: lib.usingDb,
          signedIn: Boolean(lib.user),
          timeScale: kitchen.timeScale,
          basketCount: kitchen.basket.length,
          panItems: pan.items.map((i) => ({ id: i.defId, stage: i.stage })),
          panMixProgress: Number(pan.mixProgress.toFixed(3)),
          panStirCount: pan.stirCount,
          panBlendLabel: computeVesselEmulsion(pan).blendLabel,
          spiceRackOpen: ui.spiceRackOpen,
          potItems: pot.items.map((i) => ({ id: i.defId, stage: i.stage })),
          ovenItems: oven.items.map((i) => ({ id: i.defId, stage: i.stage })),
          platedCount: kitchen.platedItems.length,
          recipeCount: lib.recipes.length,
          trailCount: lib.trails.length,
        };
      },
      getStats: () => ({ ...sceneStatsRef.current }),
      sendAction: (action: {
        type?: string;
        station?: StationId;
        defId?: string;
      }) => {
        const ui = useUiStore.getState();
        const kitchen = useKitchenStore.getState();
        if (action?.type === 'enter_creative') {
          ui.setScreen('creative');
        } else if (action?.type === 'station' && action.station) {
          ui.setScreen('creative');
          kitchen.setStation(action.station);
        } else if (action?.type === 'click_pantry_3d' && action.defId) {
          kitchen.addToBasket(action.defId);
        } else if (action?.type === 'starter_onion') {
          ui.setScreen('creative');
          kitchen.loadStarterKit('caramel_onion');
        } else if (action?.type === 'toggle_spice_rack') {
          ui.setScreen('creative');
          kitchen.setStation('stove');
          ui.toggleSpiceRack();
        } else if (action?.type === 'trigger_condiment' && action.defId) {
          ui.setScreen('creative');
          kitchen.setStation('stove');
          kitchen.requestStoveCondiment(action.defId as StoveCondimentId);
        }
      },
      runSelfTests: () => {
        let testPan = createVessel('pan', 'self_pan', 'Test');
        testPan = setVesselHeat(testPan, 'low');
        testPan = addItemToVessel(
          testPan,
          createItem('butter', 2, 'whole', 'b')
        );
        testPan = addItemToVessel(
          testPan,
          createItem('yellow_onion', 1, 'diced', 'o')
        );
        for (let i = 0; i < 20; i++) testPan = stepVessel(testPan, 3, 5);
        const onion = testPan.items.find((i) => i.defId === 'yellow_onion');
        return {
          ok: onion?.stage === 'caramelized' && !testPan.hasBurntBits,
          onionStage: onion?.stage,
        };
      },
    };

    const win = window as unknown as { __omGame?: typeof omGame };
    win.__omGame = omGame;
    return () => {
      if (win.__omGame === omGame) {
        delete win.__omGame;
      }
    };
  }, []);

  return (
    <div className="app-root">
      {/* Full-bleed Stylized 3D First-Person Kitchen */}
      <div className="canvas-layer">
        <KitchenScene3D
          onCaptureReady={handleCaptureReady}
          onStatsUpdate={handleStatsUpdate}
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
          onDevLogin={devLogin}
          onLogout={logout}
          onEnterCreative={() => {
            setScreen('creative');
            setStation('pantry');
          }}
          onOpenRecipeBook={openRecipeBook}
          onOpenDagStudio={() => setDagStudioOpen(true)}
        />
      )}

      {/* ==================== SCREEN 2: CREATIVE MODE KITCHEN ==================== */}
      {screen === 'creative' && (
        <div className="creative-hud-shell">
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
                {stoveItemCount > 0 && (
                  <span className="nav-count">{stoveItemCount}</span>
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
                {ovenItemCount > 0 && (
                  <span className="nav-count">{ovenItemCount}</span>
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
                onClick={() => openRecipeBook('recipes')}
                id="nav-recipes"
              >
                <BookOpen size={14} />
                Book
                {recipes.length > 0 && (
                  <span className="nav-count">{recipes.length}</span>
                )}
              </button>
              <button
                type="button"
                className={`station-btn ${dagStudioOpen ? 'active' : ''}`}
                onClick={() => setDagStudioOpen(true)}
                id="nav-dag-studio"
                title="Open Culinary DAG Studio"
              >
                <GitBranch size={14} />
                DAG Studio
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
                onClick={toggleChefHud}
                title="Toggle Chef's HUD & Thermometer"
                id="toggle-chef-hud"
              >
                <Eye size={14} />
                HUD
              </button>

              <button
                type="button"
                className={`util-icon-btn ${!dockOpen ? 'active' : ''}`}
                onClick={toggleDockOpen}
                title={
                  dockOpen
                    ? 'Hide side panel (3D-only mode)'
                    : 'Show side panel'
                }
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
                onClick={toggleMood}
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

          <div className="creative-hud-workspace">
            <div className="creative-stage-overlay">
              {/* Top-center stacked 3D hover hint + feedback toast below top-bar */}
              <div className="hud-top-stack">
                {hoverHint && (
                  <div className="hover-3d-pill" role="status">
                    {hoverHint}
                  </div>
                )}
                {toast && !viewingRecipe && (
                  <div className="toast-banner" role="status">
                    {toast}
                  </div>
                )}
              </div>

              {/* Openable Stovetop Spice Rack Popover (expands automatically as new spices are added) */}
              {station === 'stove' && spiceRackOpen && (
                <SpiceRackModal
                  activeAnimatingId={condimentAnimRequest?.defId ?? null}
                  onAddSpice={(defId) => {
                    if (defId === 'kosher_salt' || defId === 'black_pepper') {
                      requestStoveCondiment(defId);
                    } else {
                      pourCommit('pan', defId, 0.5);
                    }
                  }}
                  onClose={() => setSpiceRackOpen(false)}
                />
              )}

              {/* Bottom Ingredient Bar (Stove Station) */}
              {station === 'stove' && (
                <div
                  id="stove-ingredient-bar"
                  className="stove-ingredient-bar"
                  role="toolbar"
                  aria-label="Add basket ingredients to active stovetop vessel"
                >
                  <span className="stove-bar-label">
                    Add to {activeStoveVessel === 'pot' ? 'Pot' : 'Skillet'}:
                  </span>
                  {basket.length === 0 ? (
                    <>
                      <span className="stove-ingredient-empty">
                        Basket empty — grab ingredients in Pantry
                      </span>
                      <button
                        type="button"
                        className="stove-pantry-btn"
                        onClick={() => setStation('pantry')}
                      >
                        Go to Pantry
                      </button>
                    </>
                  ) : (
                    basket.map((item) => {
                      const def = INGREDIENTS[item.defId];
                      const shortName = def?.name ?? item.defId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="stove-ingredient-chip"
                          onClick={() =>
                            sendToVessel(
                              item.id,
                              activeStoveVessel === 'pot' ? 'pot' : 'pan'
                            )
                          }
                          title={`Add ${shortName}${item.cutStyle !== 'whole' ? ` (${item.cutStyle})` : ''} to ${activeStoveVessel === 'pot' ? 'Sage Stockpot' : 'Brass Skillet'}`}
                        >
                          <span
                            className="swatch-dot"
                            style={{ backgroundColor: def?.baseColor }}
                            aria-hidden="true"
                          />
                          <span>
                            {item.quantity > 1 ? `${item.quantity}× ` : ''}
                            {shortName}
                          </span>
                          {item.cutStyle !== 'whole' && (
                            <span className="cut-tag">{item.cutStyle}</span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* Bottom HUD row: compact Chef's HUD + 3D-only quick action bar */}
              {(chefHud || !dockOpen) && (
                <div className="hud-bottom-row">
                  {chefHud && <ChefHudPill />}
                  {!dockOpen && (
                    <QuickBar3D
                      platedCount={platedItems.length}
                      score={evaluation.score}
                      onSaveDish={(t, tags) => void handleSaveDish(t, tags)}
                      onClearPlate={() => void handleClearPlate()}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Optional Collapsible Right Station Dock */}
            {dockOpen && (
              <aside className="station-dock">
                {station === 'pantry' && (
                  <PantryPanel
                    basket={basket}
                    onAddDiscrete={handleAddDiscrete}
                    onLoadStarterKit={loadStarterKit}
                    onGoToPrep={() => setStation('prep')}
                  />
                )}

                {station === 'prep' && (
                  <PrepPanel
                    basket={basket}
                    activePrepId={activePrepId}
                    onSelectPrep={setActivePrepId}
                    onChop={chopItem}
                    onSendToVessel={sendToVessel}
                    onSendToPlate={sendToPlate}
                    onDiscard={discardBasketItem}
                    onGoToPantry={() => setStation('pantry')}
                  />
                )}

                {(station === 'stove' || station === 'oven') && (
                  <CookingPanel mode={station} />
                )}

                {station === 'plating' && (
                  <PlatingPanel
                    platedItems={platedItems}
                    evaluation={evaluation}
                    hadBurntBits={platedHadBurntBits}
                    onPourStart={(color) => startPour('plating', color)}
                    onGarnishCommit={(defId, amt) =>
                      pourCommit('plating', defId, amt)
                    }
                    onPourEnd={endPour}
                    onSaveDish={(t, tags) => void handleSaveDish(t, tags)}
                    onClearPlate={() => void handleClearPlate()}
                  />
                )}
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ==================== SCREEN 3: STANDALONE RECIPE BOOK & TRAILS ==================== */}
      {screen === 'recipe_book' && (
        <RecipeBookView
          recipes={recipes}
          trails={trails}
          initialTab={recipeBookInitialTab}
          onOpenRecipe={setViewingRecipe}
          onForkRecipe={forkRecipe}
          onDeleteRecipe={(id) => void deleteRecipe(id)}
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
          onForkRecipe={forkRecipe}
        />
      )}

      {/* Culinary DAG Studio Overlay */}
      {dagStudioOpen && (
        <DagStudio onClose={() => setDagStudioOpen(false)} />
      )}

      {/* Feedback Toast (global fallback outside Creative stage / over modals) */}
      {toast && (screen !== 'creative' || Boolean(viewingRecipe)) && (
        <div className="toast-banner toast-banner-global" role="status">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
