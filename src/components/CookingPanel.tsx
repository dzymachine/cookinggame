import React, { useEffect, useState } from 'react';
import {
  Flame,
  RefreshCw,
  Utensils,
  Thermometer,
  Clock,
  AlertTriangle,
  Soup,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { INGREDIENTS } from '../sim/ingredients';
import {
  computeVesselEmulsion,
  formatSimTime,
  getTasteNote,
  HEAT_LABELS,
  HEAT_ORDER,
  isTrackedCookingIngredient,
  OVEN_TEMPS,
  STAGE_LABELS,
} from '../sim/engine';
import { VesselState, VesselType } from '../sim/types';
import { PourTarget, useKitchenStore } from '../store/useKitchenStore';
import { useUiStore } from '../store/useUiStore';
import { HoldPourButton } from './HoldPourButton';

interface CookingPanelProps {
  mode: 'stove' | 'oven';
}

const POURABLES = [
  'olive_oil',
  'chicken_stock',
  'lemon',
  'kosher_salt',
  'black_pepper',
];

export const CookingPanel: React.FC<CookingPanelProps> = ({ mode }) => {
  const [tasteMsg, setTasteMsg] = useState<string | null>(null);

  const activeStoveVessel = useKitchenStore((s) => s.activeStoveVessel);
  const setActiveStoveVessel = useKitchenStore((s) => s.setActiveStoveVessel);
  const panCount = useKitchenStore(
    (s) => s.vessels.pan.items.filter((i) => isTrackedCookingIngredient(i.defId)).length
  );
  const potCount = useKitchenStore(
    (s) => s.vessels.pot.items.filter((i) => isTrackedCookingIngredient(i.defId)).length
  );
  const vessel: VesselState = useKitchenStore((s) =>
    mode === 'oven'
      ? s.vessels.oven
      : s.activeStoveVessel === 'pot'
        ? s.vessels.pot
        : s.vessels.pan
  );
  const basket = useKitchenStore((s) => s.basket);
  const setHeat = useKitchenStore((s) => s.setHeat);
  const setOvenTemp = useKitchenStore((s) => s.setOvenTemp);
  const sendToVessel = useKitchenStore((s) => s.sendToVessel);
  const startPour = useKitchenStore((s) => s.startPour);
  const pourCommit = useKitchenStore((s) => s.pourCommit);
  const endPour = useKitchenStore((s) => s.endPour);
  const stir = useKitchenStore((s) => s.stir);
  const replaceVessel = useKitchenStore((s) => s.replaceVessel);
  const plateFromVessel = useKitchenStore((s) => s.plateFromVessel);
  const chefHudEnabled = useUiStore((s) => s.chefHud);
  const spiceRackOpen = useUiStore((s) => s.spiceRackOpen);
  const toggleSpiceRack = useUiStore((s) => s.toggleSpiceRack);

  useEffect(() => {
    setTasteMsg(null);
  }, [mode, activeStoveVessel]);

  const vesselType: VesselType =
    mode === 'oven' ? 'baking_dish' : activeStoveVessel;
  const pourTarget: PourTarget = mode === 'oven' ? 'oven' : activeStoveVessel;

  const tasteNote = getTasteNote(vessel);
  const vesselCookedSec =
    (vessel as VesselState & { cookedSec?: number }).cookedSec ?? 0;
  const emulsion = computeVesselEmulsion(vessel);
  const blendPct = Math.round(emulsion.mixProgress * 100);
  const trackedItems = vessel.items.filter((item) =>
    isTrackedCookingIngredient(item.defId)
  );
  const condimentNames = Array.from(
    new Set(
      vessel.items
        .filter((item) => !isTrackedCookingIngredient(item.defId))
        .map((item) => INGREDIENTS[item.defId]?.name)
        .filter((n): n is string => Boolean(n))
    )
  );

  return (
    <div className="station-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            {mode === 'stove' ? 'Stovetop Range' : 'Countertop Oven'}
          </h2>
          <p className="panel-subtitle">
            {mode === 'stove'
              ? 'Dial in heat carefully. Low heat with fat caramelizes, while high heat sears and burns fast.'
              : 'Bake or roast slowly at 300–450°F inside the terracotta baking dish.'}
          </p>
        </div>
      </div>

      {mode === 'stove' && (
        <div className="vessel-tabs" role="tablist" aria-label="Stove vessels">
          <button
            type="button"
            role="tab"
            aria-selected={activeStoveVessel === 'pan'}
            className={`vessel-tab ${activeStoveVessel === 'pan' ? 'active' : ''}`}
            onClick={() => setActiveStoveVessel('pan')}
            id="tab-skillet"
          >
            <Flame size={14} />
            Brass Skillet ({panCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeStoveVessel === 'pot'}
            className={`vessel-tab ${activeStoveVessel === 'pot' ? 'active' : ''}`}
            onClick={() => setActiveStoveVessel('pot')}
            id="tab-stockpot"
          >
            <Soup size={14} />
            Sage Stockpot ({potCount})
          </button>
        </div>
      )}

      {/* Heat / Oven Dial */}
      <div className="dial-box">
        <div className="dial-header">
          <span className="section-label">
            {mode === 'stove' ? 'Burner Heat Dial' : 'Oven Temperature'}
          </span>
          <div className="dial-header-metrics">
            <span className="mono-pill" id="vessel-cook-time">
              <Clock size={12} />
              Cook Time: {formatSimTime(vesselCookedSec)}
            </span>
            {chefHudEnabled && (
              <span className="mono-pill">
                <Thermometer size={12} />
                {Math.round(vessel.temperatureC)}°C
              </span>
            )}
          </div>
        </div>

        {mode === 'stove' ? (
          <div className="dial-grid">
            {HEAT_ORDER.map((lvl) => (
              <button
                key={lvl}
                type="button"
                className={`dial-btn heat-${lvl} ${vessel.heatLevel === lvl ? 'active' : ''}`}
                onClick={() => setHeat(activeStoveVessel, lvl)}
                id={`heat-${lvl}`}
              >
                {HEAT_LABELS[lvl]}
              </button>
            ))}
          </div>
        ) : (
          <div className="dial-grid five-col">
            {OVEN_TEMPS.map((temp) => (
              <button
                key={temp}
                type="button"
                className={`dial-btn ${temp > 0 ? 'heat-med' : 'heat-off'} ${vessel.ovenTemp === temp ? 'active' : ''}`}
                onClick={() => setOvenTemp(temp)}
                id={`oven-${temp}`}
              >
                {temp === 0 ? 'Off' : `${temp}°F`}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Burnt warning banner */}
      {vessel.hasBurntBits && (
        <div className="burnt-banner">
          <AlertTriangle size={16} />
          <div>
            <strong>Burnt bits detected!</strong> Keep cooking to include charred
            flavor in the recipe, or swap for a fresh {vessel.name.toLowerCase()}.
          </div>
        </div>
      )}

      {/* Live Dish Blend & Emulsion Meter (Stove Vessels) */}
      {mode === 'stove' && vessel.items.length > 0 && (
        <div className="blend-meter-box" id="dish-blend-meter">
          <div className="blend-meter-top">
            <span className="blend-label-pill">
              <span
                className="blend-swatch"
                style={{ backgroundColor: emulsion.sauceColor }}
              />
              Dish Blend: {emulsion.blendLabel}
            </span>
            <span className="mono-mini">{blendPct}%</span>
          </div>
          <div className="blend-track">
            <div
              className="blend-fill"
              style={{
                width: `${blendPct}%`,
                backgroundColor: emulsion.sauceColor,
              }}
            />
          </div>
          <span className="blend-hint">
            {activeStoveVessel === 'pan'
              ? 'Drag inside the skillet to stir by hand, or click Stir to fold & glaze.'
              : 'Click Stir to simmer & blend ingredients in the stockpot.'}
          </span>
        </div>
      )}

      {/* Vessel Contents (tracked main ingredients only) */}
      <div className="vessel-contents">
        <div className="section-label">
          Inside {vessel.name} ({trackedItems.length})
        </div>
        {trackedItems.length === 0 ? (
          <p className="muted-meta">
            {condimentNames.length > 0
              ? `No main ingredients yet. Ready with ${condimentNames.join(', ')}.`
              : mode === 'stove'
                ? `Empty ${vessel.name.toLowerCase()}. Select an ingredient at the bottom to add.`
                : `Empty ${vessel.name.toLowerCase()}. Drop prepped ingredients from your basket.`}
          </p>
        ) : (
          <div className="contents-list">
            {trackedItems.map((item) => {
              const def = INGREDIENTS[item.defId];
              return (
                <div key={item.id} className="content-row">
                  <span
                    className="swatch-dot"
                    style={{ backgroundColor: def?.baseColor }}
                  />
                  <div className="content-info">
                    <strong>
                      {item.quantity} {def?.unitLabel} {def?.name}
                    </strong>
                    {item.cutStyle !== 'whole' && (
                      <span className="cut-tag">{item.cutStyle}</span>
                    )}
                  </div>
                  <div className="content-badges">
                    <span className={`stage-pill stage-${item.stage}`}>
                      {STAGE_LABELS[item.stage]}
                    </span>
                  </div>
                </div>
              );
            })}
            {condimentNames.length > 0 && (
              <p className="muted-meta" style={{ margin: '2px 2px 0' }}>
                Seasoned with {condimentNames.join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Quick drop from Prep Basket (Oven only; Stove uses bottom ingredient bar) */}
      {mode === 'oven' && basket.length > 0 && (
        <div className="quick-drop">
          <div className="section-label">Drop from Prep Basket</div>
          <div className="basket-list compact">
            {basket.map((item) => {
              const def = INGREDIENTS[item.defId];
              return (
                <button
                  key={item.id}
                  type="button"
                  className="basket-chip"
                  onClick={() => sendToVessel(item.id, vesselType)}
                >
                  + {item.quantity} {def?.name}
                  {item.cutStyle !== 'whole' ? ` (${item.cutStyle})` : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hold-to-Pour (Oven) & Stovetop Seasoning Note + Spice Rack */}
      <div className="pour-section">
        <div className="dial-header">
          <div className="section-label">
            {mode === 'stove' ? 'Stovetop Liquids & Spice Rack' : 'Hold to Pour / Sprinkle'}
          </div>
          {mode === 'stove' && (
            <button
              type="button"
              className={`chip-btn ${spiceRackOpen ? 'accent-soft' : ''}`}
              onClick={toggleSpiceRack}
              id="toggle-spice-rack-btn"
            >
              <Sparkles size={12} />
              {spiceRackOpen ? 'Close Spice Rack' : 'Open Spice Rack'}
            </button>
          )}
        </div>
        {mode === 'stove' ? (
          <p className="blend-hint" style={{ margin: '6px 0 0' }}>
            Click the 3D Olive Oil, Chicken Stock, Lemon, or Spice Rack on the counter to season.
          </p>
        ) : (
          <div className="pour-grid">
            {POURABLES.map((defId) => (
              <HoldPourButton
                key={defId}
                defId={defId}
                onPourStart={(color) => startPour(pourTarget, color)}
                onPourCommit={(id, amt) => pourCommit(vesselType, id, amt)}
                onPourEnd={endPour}
              />
            ))}
          </div>
        )}
      </div>

      {/* Chef's Taste Spoon Note */}
      {(chefHudEnabled || tasteMsg) && (
        <div className="taste-box">
          <strong>Taste Spoon:</strong> {tasteMsg ?? tasteNote}
        </div>
      )}

      {/* Action Buttons */}
      <div className="vessel-actions">
        {mode === 'stove' && (
          <button
            type="button"
            className="secondary-btn"
            onClick={() => stir(activeStoveVessel)}
            disabled={vessel.items.length === 0}
            id="stir-btn"
          >
            <UtensilsCrossed size={14} />
            Stir
          </button>
        )}
        <button
          type="button"
          className="ghost-btn"
          onClick={() => setTasteMsg(tasteNote)}
          id="taste-btn"
        >
          Taste Spoon
        </button>
        <button
          type="button"
          className={`ghost-btn ${vessel.hasBurntBits ? 'danger-outline' : ''}`}
          onClick={() => {
            replaceVessel(vesselType);
            setTasteMsg(null);
          }}
          id="replace-pan-btn"
        >
          <RefreshCw size={14} />
          Replace{' '}
          {mode === 'oven'
            ? 'Dish'
            : activeStoveVessel === 'pan'
              ? 'Pan'
              : 'Pot'}
        </button>
        <button
          type="button"
          className="primary-btn"
          onClick={() => plateFromVessel(vesselType)}
          disabled={vessel.items.length === 0}
          id="transfer-plate-btn"
        >
          <Utensils size={14} />
          Plate Dish
        </button>
      </div>
    </div>
  );
};
