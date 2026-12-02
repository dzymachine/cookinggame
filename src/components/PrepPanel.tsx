import React from 'react';
import { Utensils, Flame, Soup, Box, Trash2 } from 'lucide-react';
import { INGREDIENTS } from '../sim/ingredients';
import { CutStyle, KitchenItem, VesselType } from '../sim/types';

interface PrepPanelProps {
  basket: KitchenItem[];
  activePrepId: string | null;
  onSelectPrep: (id: string) => void;
  onChop: (id: string, cut: CutStyle) => void;
  onSendToVessel: (id: string, vessel: VesselType) => void;
  onSendToPlate: (id: string) => void;
  onDiscard: (id: string) => void;
  onGoToPantry: () => void;
}

const CUT_LABELS: Record<CutStyle, string> = {
  whole: 'Whole',
  diced: 'Diced',
  minced: 'Minced',
  julienned: 'Julienned',
  chunky: 'Chunky',
  sliced: 'Sliced',
};

export const PrepPanel: React.FC<PrepPanelProps> = ({
  basket,
  activePrepId,
  onSelectPrep,
  onChop,
  onSendToVessel,
  onSendToPlate,
  onDiscard,
  onGoToPantry,
}) => {
  const activeItem =
    basket.find((b) => b.id === activePrepId) ?? basket[0] ?? null;
  const activeDef = activeItem ? INGREDIENTS[activeItem.defId] : null;

  return (
    <div className="station-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Prep &amp; Cutting Board</h2>
          <p className="panel-subtitle">
            Pick an ingredient from your basket, choose a cut style, and drop it into a pan, pot, or baking dish.
          </p>
        </div>
      </div>

      {basket.length === 0 ? (
        <div className="empty-card">
          <p>Your prep basket is empty.</p>
          <button
            type="button"
            className="primary-btn"
            onClick={onGoToPantry}
          >
            Browse Sunlit Pantry
          </button>
        </div>
      ) : (
        <>
          <div className="section-label">Prep Basket ({basket.length})</div>
          <div className="basket-list">
            {basket.map((item) => {
              const def = INGREDIENTS[item.defId];
              const isSelected = activeItem?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`basket-chip ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectPrep(item.id)}
                >
                  <span
                    className="swatch-dot"
                    style={{ backgroundColor: def?.baseColor }}
                  />
                  <span>
                    {item.quantity} {def?.name}
                  </span>
                  {item.cutStyle !== 'whole' && (
                    <span className="cut-tag">{CUT_LABELS[item.cutStyle]}</span>
                  )}
                </button>
              );
            })}
          </div>

          {activeItem && activeDef && (
            <div className="active-prep-card">
              <div className="active-prep-head">
                <div>
                  <strong>{activeDef.name}</strong>
                  <span className="muted-meta">
                    {' '}
                    · {activeItem.quantity} {activeDef.unitLabel} ({activeItem.grams}g)
                  </span>
                </div>
                <button
                  type="button"
                  className="icon-ghost-btn"
                  onClick={() => onDiscard(activeItem.id)}
                  title="Remove from basket"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {activeDef.allowedCuts.length > 1 ? (
                <>
                  <div className="section-label">Choose Cut Style</div>
                  <div className="cut-grid">
                    {activeDef.allowedCuts.map((cut) => (
                      <button
                        key={cut}
                        type="button"
                        className={`cut-btn ${activeItem.cutStyle === cut ? 'active' : ''}`}
                        onClick={() => onChop(activeItem.id, cut)}
                        id={`chop-${cut}`}
                      >
                        {CUT_LABELS[cut]}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="muted-meta">
                  Ready to drop straight into a vessel as-is.
                </p>
              )}

              <div className="section-label">Move To Station</div>
              <div className="transfer-grid">
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => onSendToVessel(activeItem.id, 'pan')}
                  id="send-to-pan-btn"
                >
                  <Flame size={14} />
                  Skillet
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => onSendToVessel(activeItem.id, 'pot')}
                  id="send-to-pot-btn"
                >
                  <Soup size={14} />
                  Stockpot
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => onSendToVessel(activeItem.id, 'baking_dish')}
                  id="send-to-oven-btn"
                >
                  <Box size={14} />
                  Oven Dish
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => onSendToPlate(activeItem.id)}
                >
                  <Utensils size={14} />
                  Plate Raw
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
