import React, { useMemo, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import { INGREDIENT_LIST } from '../sim/ingredients';

interface SpiceRackModalProps {
  activeAnimatingId: string | null;
  onAddSpice: (defId: string) => void;
  onClose: () => void;
}

const FUTURE_EMPTY_SLOTS = [
  'Empty Jar Slot',
  'Empty Jar Slot',
  'Empty Jar Slot',
  'Empty Jar Slot',
];

export const SpiceRackModal: React.FC<SpiceRackModalProps> = ({
  activeAnimatingId,
  onAddSpice,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const spices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INGREDIENT_LIST.filter((ing) => {
      if (ing.category !== 'seasoning') return false;
      if (
        q &&
        !ing.name.toLowerCase().includes(q) &&
        !ing.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [query]);

  return (
    <div
      className="spice-rack-popover"
      role="dialog"
      aria-label="Stovetop Spice Rack"
      id="spice-rack-popover"
    >
      <div className="spice-rack-head">
        <div>
          <div className="spice-rack-title">
            <Sparkles size={14} />
            Bistro Spice Rack
          </div>
          <p className="spice-rack-sub">
            Click any spice jar here or inside the 3D rack to season the skillet.
          </p>
        </div>
        <button
          type="button"
          className="icon-ghost-btn"
          onClick={onClose}
          title="Close Spice Rack"
          id="close-spice-rack-btn"
        >
          <X size={15} />
        </button>
      </div>

      <div className="search-wrap">
        <Search size={14} className="search-icon" />
        <input
          type="text"
          className="search-input"
          placeholder="Search spices (salt, pepper...)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          id="spice-rack-search"
        />
      </div>

      <div className="spice-rack-grid">
        {spices.map((spice) => {
          const isAdding = activeAnimatingId === spice.id;
          return (
            <button
              key={spice.id}
              type="button"
              className={`spice-jar-card ${isAdding ? 'adding' : ''}`}
              onClick={() => onAddSpice(spice.id)}
              id={`spice-rack-add-${spice.id}`}
            >
              <span
                className="spice-jar-cap"
                style={{ backgroundColor: spice.baseColor }}
              />
              <div className="spice-jar-meta">
                <strong>{spice.name}</strong>
                <span>{isAdding ? 'Seasoning...' : '+0.5 tsp'}</span>
              </div>
            </button>
          );
        })}

        {!query.trim() &&
          FUTURE_EMPTY_SLOTS.map((label, idx) => (
            <div
              key={idx}
              className="spice-jar-slot-empty"
              title="More spices will unlock here as the pantry grows"
            >
              <span className="spice-empty-dot" />
              <span>{label}</span>
            </div>
          ))}
      </div>
    </div>
  );
};
