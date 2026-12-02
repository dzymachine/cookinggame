import React, { useState } from 'react';
import {
  Flame,
  RefreshCw,
  Utensils,
  Thermometer,
  AlertTriangle,
  Soup,
  UtensilsCrossed,
} from 'lucide-react';
import { INGREDIENTS } from '../sim/ingredients';
import {
  formatSimTime,
  getTasteNote,
  HEAT_LABELS,
  HEAT_ORDER,
  OVEN_TEMPS,
  STAGE_LABELS,
} from '../sim/engine';
import {
  HeatLevel,
  KitchenItem,
  OvenTemp,
  VesselState,
  VesselType,
} from '../sim/types';
import { HoldPourButton } from './HoldPourButton';

interface CookingPanelProps {
  mode: 'stove' | 'oven';
  pan: VesselState;
  pot: VesselState;
  oven: VesselState;
  basket: KitchenItem[];
  chefHudEnabled: boolean;
  onSetHeat: (vessel: 'pan' | 'pot', level: HeatLevel) => void;
  onSetOvenTemp: (temp: OvenTemp) => void;
  onAddFromBasket: (itemId: string, vessel: VesselType) => void;
  onPourStart: (vessel: 'pan' | 'pot' | 'oven', color: string) => void;
  onPourCommit: (vessel: VesselType, defId: string, amount: number) => void;
  onPourEnd: () => void;
  onStir: (vessel: 'pan' | 'pot') => void;
  onReplaceVessel: (vessel: VesselType) => void;
  onPlateFromVessel: (vessel: VesselType) => void;
}

const POURABLES = ['olive_oil', 'chicken_stock', 'lemon', 'kosher_salt', 'black_pepper'];

export const CookingPanel: React.FC<CookingPanelProps> = ({
  mode,
  pan,
  pot,
  oven,
  basket,
  chefHudEnabled,
  onSetHeat,
  onSetOvenTemp,
  onAddFromBasket,
  onPourStart,
  onPourCommit,
  onPourEnd,
  onStir,
  onReplaceVessel,
  onPlateFromVessel,
}) => {
  const [activeStoveVessel, setActiveStoveVessel] = useState<'pan' | 'pot'>('pan');
  const [tasteMsg, setTasteMsg] = useState<string | null>(null);

  const vessel: VesselState =
    mode === 'oven' ? oven : activeStoveVessel === 'pan' ? pan : pot;

  const vesselType: VesselType =
    mode === 'oven' ? 'baking_dish' : activeStoveVessel;
  const pourTarget: 'pan' | 'pot' | 'oven' =
    mode === 'oven' ? 'oven' : activeStoveVessel;

  const tasteNote = getTasteNote(vessel);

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
        <div className="vessel-tabs">
          <button
            type="button"
            className={`vessel-tab ${activeStoveVessel === 'pan' ? 'active' : ''}`}
            onClick={() => {
              setActiveStoveVessel('pan');
              setTasteMsg(null);
            }}
            id="tab-skillet"
          >
            <Flame size={14} />
            Copper Skillet ({pan.items.length})
          </button>
          <button
            type="button"
            className={`vessel-tab ${activeStoveVessel === 'pot' ? 'active' : ''}`}
            onClick={() => {
              setActiveStoveVessel('pot');
              setTasteMsg(null);
            }}
            id="tab-stockpot"
          >
            <Soup size={14} />
            Sage Stockpot ({pot.items.length})
          </button>
        </div>
      )}

      {/* Heat / Oven Dial */}
      <div className="dial-box">
        <div className="dial-header">
          <span className="section-label">
            {mode === 'stove' ? 'Burner Heat Dial' : 'Oven Temperature'}
          </span>
          {chefHudEnabled && (
            <span className="mono-pill">
              <Thermometer size={12} />
              {Math.round(vessel.temperatureC)}°C
            </span>
          )}
        </div>

        {mode === 'stove' ? (
          <div className="dial-grid">
            {HEAT_ORDER.map((lvl) => (
              <button
                key={lvl}
                type="button"
                className={`dial-btn heat-${lvl} ${vessel.heatLevel === lvl ? 'active' : ''}`}
                onClick={() => onSetHeat(activeStoveVessel, lvl)}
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
                onClick={() => onSetOvenTemp(temp)}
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

      {/* Vessel Contents */}
      <div className="vessel-contents">
        <div className="section-label">
          Inside {vessel.name} ({vessel.items.length})
        </div>
        {vessel.items.length === 0 ? (
          <p className="muted-meta">
            Empty {vessel.name.toLowerCase()}. Drop prepped items or hold to pour below.
          </p>
        ) : (
          <div className="contents-list">
            {vessel.items.map((item) => {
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
                    {chefHudEnabled && item.realLifeCookedSec > 0 && (
                      <span className="mono-mini">
                        {formatSimTime(item.realLifeCookedSec)} real
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick drop from Prep Basket */}
      {basket.length > 0 && (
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
                  onClick={() => onAddFromBasket(item.id, vesselType)}
                >
                  + {item.quantity} {def?.name}
                  {item.cutStyle !== 'whole' ? ` (${item.cutStyle})` : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hold-to-Pour & Sprinkle */}
      <div className="pour-section">
        <div className="section-label">Hold to Pour / Sprinkle</div>
        <div className="pour-grid">
          {POURABLES.map((defId) => (
            <HoldPourButton
              key={defId}
              defId={defId}
              onPourStart={(color) => onPourStart(pourTarget, color)}
              onPourCommit={(id, amt) => onPourCommit(vesselType, id, amt)}
              onPourEnd={onPourEnd}
            />
          ))}
        </div>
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
            onClick={() => onStir(activeStoveVessel)}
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
            onReplaceVessel(vesselType);
            setTasteMsg(null);
          }}
          id="replace-pan-btn"
        >
          <RefreshCw size={14} />
          Replace {mode === 'oven' ? 'Dish' : activeStoveVessel === 'pan' ? 'Pan' : 'Pot'}
        </button>
        <button
          type="button"
          className="primary-btn"
          onClick={() => onPlateFromVessel(vesselType)}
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
