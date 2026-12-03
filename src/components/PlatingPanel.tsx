import React, { useState } from 'react';
import { Award, BookOpen, RotateCcw, Sparkles } from 'lucide-react';
import { INGREDIENTS } from '../sim/ingredients';
import { isTrackedCookingIngredient, STAGE_LABELS } from '../sim/engine';
import { DishEvaluation, KitchenItem } from '../sim/types';
import { HoldPourButton } from './HoldPourButton';

interface PlatingPanelProps {
  platedItems: KitchenItem[];
  evaluation: DishEvaluation;
  hadBurntBits: boolean;
  onPourStart: (color: string) => void;
  onGarnishCommit: (defId: string, amount: number) => void;
  onPourEnd: () => void;
  onSaveDish: (title: string, tags: string[]) => void;
  onClearPlate: () => void;
}

const AVAILABLE_TAGS = [
  'Comfort',
  'Weeknight',
  'Caramelized',
  'Savory',
  'High-Protein',
  'Experimental',
];

const GROUPED_SEASONING_IDS = new Set(['kosher_salt', 'black_pepper']);

interface PlatedPillEntry {
  key: string;
  label: string;
}

/**
 * Collapses duplicate salt/pepper additions into a single pill showing count and total amount
 * while preserving the order of first appearance on the plate.
 */
export function buildPlatedComponentPills(platedItems: KitchenItem[]): PlatedPillEntry[] {
  const pills: PlatedPillEntry[] = [];
  const grouped = new Map<
    string,
    { index: number; name: string; unitLabel: string; count: number; totalQty: number }
  >();

  for (const item of platedItems) {
    const def = INGREDIENTS[item.defId];
    const name = def?.name ?? item.defId;
    if (GROUPED_SEASONING_IDS.has(item.defId)) {
      const qty = Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
      const existing = grouped.get(item.defId);
      if (existing) {
        existing.count += 1;
        existing.totalQty += qty;
        const totalRounded = Number(existing.totalQty.toFixed(2));
        const unitSuffix = existing.unitLabel ? ` ${existing.unitLabel}` : '';
        pills[existing.index] = {
          key: `seasoning_${item.defId}`,
          label: `${existing.name} ×${existing.count} · ${totalRounded}${unitSuffix}`,
        };
      } else {
        const unitLabel = def?.unitLabel ?? '';
        const totalRounded = Number(qty.toFixed(2));
        const unitSuffix = unitLabel ? ` ${unitLabel}` : '';
        const index = pills.length;
        grouped.set(item.defId, {
          index,
          name,
          unitLabel,
          count: 1,
          totalQty: qty,
        });
        pills.push({
          key: `seasoning_${item.defId}`,
          label: `${name} · ${totalRounded}${unitSuffix}`,
        });
      }
      continue;
    }

    pills.push({
      key: item.id,
      label: isTrackedCookingIngredient(item.defId)
        ? `${name} · ${STAGE_LABELS[item.stage]}`
        : name,
    });
  }

  return pills;
}

export const PlatingPanel: React.FC<PlatingPanelProps> = ({
  platedItems,
  evaluation,
  hadBurntBits,
  onPourStart,
  onGarnishCommit,
  onPourEnd,
  onSaveDish,
  onClearPlate,
}) => {
  const [title, setTitle] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['Comfort']);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSave = () => {
    const cleanTitle = title.trim() || 'House Creation';
    onSaveDish(cleanTitle, selectedTags);
    setTitle('');
  };

  return (
    <div className="station-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Plating &amp; Critique</h2>
          <p className="panel-subtitle">
            Finish with seasoning or fresh lemon, inspect macros and Pro Chef Notes, then save to your Recipe Book.
          </p>
        </div>
      </div>

      {platedItems.length === 0 ? (
        <div className="empty-card">
          <p>Your ceramic dinner plate is empty.</p>
          <p className="muted-meta">
            Cook ingredients at the Stove or Oven and hit <strong>Plate Dish</strong> to compose your meal.
          </p>
        </div>
      ) : (
        <>
          {/* Score Stamp */}
          <div className="score-banner">
            <div className="score-circle">
              <span className="score-num">{evaluation.score}</span>
              <span className="score-denom">/100</span>
            </div>
            <div>
              <div className="score-label">
                <Award size={15} />
                {evaluation.ratingLabel}
              </div>
              <p className="muted-meta">
                {platedItems.length} component{platedItems.length === 1 ? '' : 's'} plated
                {hadBurntBits ? ' · includes charred pan bits' : ''}
              </p>
            </div>
          </div>

          {/* Finish / Garnish Hold Buttons */}
          <div className="pour-section">
            <div className="section-label">Finish &amp; Garnish (Hold)</div>
            <div className="pour-grid">
              {['kosher_salt', 'black_pepper', 'lemon', 'olive_oil'].map((id) => (
                <HoldPourButton
                  key={id}
                  defId={id}
                  onPourStart={onPourStart}
                  onPourCommit={onGarnishCommit}
                  onPourEnd={onPourEnd}
                />
              ))}
            </div>
          </div>

          {/* Nutritional Macros Breakdown */}
          <div className="section-label">Nutrition Breakdown (Total Dish)</div>
          <div className="macro-grid">
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.calories}</span>
              <span className="macro-lbl">kcal</span>
            </div>
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.proteinG}g</span>
              <span className="macro-lbl">Protein</span>
            </div>
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.fatG}g</span>
              <span className="macro-lbl">Fat</span>
            </div>
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.carbsG}g</span>
              <span className="macro-lbl">Carbs</span>
            </div>
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.sugarG}g</span>
              <span className="macro-lbl">Sugar</span>
            </div>
            <div className="macro-cell">
              <span className="macro-val">{evaluation.macros.sodiumMg}mg</span>
              <span className="macro-lbl">Sodium</span>
            </div>
          </div>

          {/* Flavor Profile Bars */}
          <div className="section-label">Flavor Balance</div>
          <div className="flavor-bars">
            {(
              [
                ['Savory', evaluation.flavor.savory, '#c96243'],
                ['Sweet', evaluation.flavor.sweet, '#e8a23a'],
                ['Salty', evaluation.flavor.salty, '#7b9ec9'],
                ['Acid', evaluation.flavor.acid, '#9dc852'],
                ['Richness', evaluation.flavor.richness, '#d48d46'],
                ['Bitter', evaluation.flavor.bitter, '#5a4a5e'],
              ] as const
            ).map(([label, val, color]) => (
              <div key={label} className="flavor-row">
                <span className="flavor-name">{label}</span>
                <div className="flavor-track">
                  <div
                    className="flavor-fill"
                    style={{ width: `${val}%`, backgroundColor: color }}
                  />
                </div>
                <span className="mono-mini">{val}</span>
              </div>
            ))}
          </div>

          {/* Pro Chef Notes */}
          <div className="section-label">Pro Chef Notes</div>
          <ul className="chef-notes">
            {evaluation.chefNotes.map((note, idx) => (
              <li key={idx}>
                <Sparkles size={13} className="note-icon" />
                <span>{note}</span>
              </li>
            ))}
          </ul>

          {/* Components summary */}
          <div className="plated-pills">
            {buildPlatedComponentPills(platedItems).map((pill) => (
              <span key={pill.key} className="plated-pill">
                {pill.label}
              </span>
            ))}
          </div>

          {/* Save Form */}
          <div className="save-card">
            <input
              type="text"
              className="dish-title-input"
              placeholder="Name your dish (e.g., Golden Caramelized Onion Skillet)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              id="dish-title-input"
            />
            <div className="cat-pills">
              {AVAILABLE_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`cat-pill ${selectedTags.includes(tag) ? 'active' : ''}`}
                  onClick={() => toggleTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
            <div className="save-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={onClearPlate}
              >
                <RotateCcw size={14} />
                Clear Plate
              </button>
              <button
                type="button"
                className="primary-btn flex-1"
                onClick={handleSave}
                id="save-recipe-btn"
              >
                <BookOpen size={15} />
                Finish &amp; Save Recipe
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
