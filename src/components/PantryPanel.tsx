import React, { useMemo, useState } from 'react';
import { Plus, Search, ShoppingBasket, Sparkles, ArrowRight } from 'lucide-react';
import { INGREDIENT_LIST } from '../sim/ingredients';
import { IngredientCategory, KitchenItem } from '../sim/types';

interface PantryPanelProps {
  basket: KitchenItem[];
  onAddDiscrete: (defId: string) => void;
  onLoadStarterKit: (kit: 'caramel_onion' | 'chicken_pasta') => void;
  onGoToPrep: () => void;
}

const CATEGORIES: { id: 'all' | IngredientCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'aromatic', label: 'Aromatics' },
  { id: 'fat', label: 'Fats' },
  { id: 'protein', label: 'Proteins' },
  { id: 'base', label: 'Base' },
];

export const PantryPanel: React.FC<PantryPanelProps> = ({
  basket,
  onAddDiscrete,
  onLoadStarterKit,
  onGoToPrep,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | IngredientCategory>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INGREDIENT_LIST.filter((ing) => {
      // Non-basket pourables & spices now live directly at the Stove & Spice Rack
      if (ing.unitType !== 'discrete') return false;
      if (category !== 'all' && ing.category !== category) return false;
      if (
        q &&
        !ing.name.toLowerCase().includes(q) &&
        !ing.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [query, category]);

  const countInBasket = (defId: string) =>
    basket
      .filter((b) => b.defId === defId)
      .reduce((sum, b) => sum + b.quantity, 0);

  return (
    <div className="station-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Sunlit Pantry</h2>
          <p className="panel-subtitle">
            Grab ingredients for your prep basket. Olive oil, stock, lemons &amp; the spice rack live right at the Stove.
          </p>
        </div>
      </div>

      <div className="starter-row">
        <button
          type="button"
          className="chip-btn accent-soft"
          onClick={() => onLoadStarterKit('caramel_onion')}
          id="starter-caramel-onion"
        >
          <Sparkles size={14} />
          Quick Kit: Caramelized Onion
        </button>
        <button
          type="button"
          className="chip-btn"
          onClick={() => onLoadStarterKit('chicken_pasta')}
          id="starter-chicken-pasta"
        >
          <ShoppingBasket size={14} />
          Quick Kit: Garlic Chicken
        </button>
      </div>

      <div className="search-wrap">
        <Search size={15} className="search-icon" />
        <input
          type="text"
          className="search-input"
          placeholder="Search ingredients (onion, butter, garlic...)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="cat-pills">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`cat-pill ${category === c.id ? 'active' : ''}`}
            onClick={() => setCategory(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="pantry-scroll">
        {filtered.map((ing) => {
          const count = countInBasket(ing.id);
          const isPourOrSprinkle = ing.unitType !== 'discrete';
          return (
            <div key={ing.id} className="pantry-card">
              <div
                className="ing-swatch"
                style={{ backgroundColor: ing.baseColor }}
                aria-hidden="true"
              >
                <span className="ing-swatch-inner" />
              </div>
              <div className="pantry-card-body">
                <div className="pantry-card-top">
                  <strong>{ing.name}</strong>
                  <span className="unit-pill">
                    {isPourOrSprinkle
                      ? `Hold to ${ing.unitType}`
                      : `1 ${ing.unitLabel}`}
                  </span>
                </div>
                <p className="pantry-desc">{ing.description}</p>
              </div>
              {isPourOrSprinkle ? (
                <span className="station-ready-badge">At Stove</span>
              ) : (
                <button
                  type="button"
                  className="add-unit-btn"
                  onClick={() => onAddDiscrete(ing.id)}
                  id={`pantry-add-${ing.id}`}
                >
                  <Plus size={14} />
                  {count > 0 ? `${count}` : 'Add'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {basket.length > 0 && (
        <div className="panel-footer">
          <button
            type="button"
            className="primary-btn full-width"
            onClick={onGoToPrep}
            id="go-to-prep-btn"
          >
            Head to Cutting Board ({basket.length} item{basket.length === 1 ? '' : 's'})
            <ArrowRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
};
