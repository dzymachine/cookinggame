import React, { useState } from 'react';
import { Printer, X, RotateCcw, Clock, Users, Award } from 'lucide-react';
import { SavedRecipe } from '../sim/types';

interface RecipeCardModalProps {
  recipe: SavedRecipe;
  onClose: () => void;
  onForkRecipe: (recipe: SavedRecipe) => void;
}

export const RecipeCardModal: React.FC<RecipeCardModalProps> = ({
  recipe,
  onClose,
  onForkRecipe,
}) => {
  const [viewMode, setViewMode] = useState<'real_life' | 'actual_log'>('real_life');

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="recipe-card-sheet" id="printable-recipe-card">
        {/* Top Screen-only Controls */}
        <div className="recipe-card-toolbar no-print">
          <div className="mode-toggle">
            <button
              type="button"
              className={`mode-pill ${viewMode === 'real_life' ? 'active' : ''}`}
              onClick={() => setViewMode('real_life')}
              id="toggle-real-life-recipe"
            >
              Real-Life Recipe
            </button>
            <button
              type="button"
              className={`mode-pill ${viewMode === 'actual_log' ? 'active' : ''}`}
              onClick={() => setViewMode('actual_log')}
              id="toggle-actual-log"
            >
              Actual Cook Log ({recipe.actualLog.length})
            </button>
          </div>
          <div className="toolbar-right">
            <button
              type="button"
              className="secondary-btn"
              onClick={() => onForkRecipe(recipe)}
              id="fork-recipe-modal-btn"
            >
              <RotateCcw size={14} />
              Cook Again / Fork
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={() => window.print()}
              id="print-recipe-btn"
            >
              <Printer size={14} />
              Print / Save PDF
            </button>
            <button
              type="button"
              className="icon-ghost-btn"
              onClick={onClose}
              aria-label="Close recipe card"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Printable Heirloom Field Notebook Card */}
        <div className="notebook-page">
          <div className="notebook-header">
            <div className="notebook-title-block">
              <div className="notebook-kicker">
                MISE EN PLACE · KITCHEN ARCHIVE ·{' '}
                {new Date(recipe.createdAt).toLocaleDateString()}
              </div>
              <h1 className="notebook-title">{recipe.title}</h1>
              <div className="notebook-meta-row">
                <span>
                  <Clock size={13} /> Prep {recipe.realLifeRecipe.prepTimeMin}m
                </span>
                <span>
                  <Clock size={13} /> Cook {recipe.realLifeRecipe.cookTimeMin}m
                </span>
                <span>
                  <Users size={13} /> Serves {recipe.realLifeRecipe.servings}
                </span>
                <span className="notebook-score">
                  <Award size={13} /> {recipe.evaluation.score}/100 ·{' '}
                  {recipe.evaluation.ratingLabel}
                </span>
              </div>
              {recipe.tags.length > 0 && (
                <div className="notebook-tags">
                  {recipe.tags.map((t) => (
                    <span key={t} className="notebook-tag">
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {recipe.screenshotDataUrl && (
              <div className="notebook-photo-frame">
                <img
                  src={recipe.screenshotDataUrl}
                  alt={`Plated ${recipe.title}`}
                  className="notebook-photo"
                />
              </div>
            )}
          </div>

          <div className="notebook-macros">
            <span>
              <strong>{recipe.evaluation.macros.calories}</strong> kcal
            </span>
            <span>
              <strong>{recipe.evaluation.macros.proteinG}g</strong> protein
            </span>
            <span>
              <strong>{recipe.evaluation.macros.fatG}g</strong> fat
            </span>
            <span>
              <strong>{recipe.evaluation.macros.carbsG}g</strong> carbs
            </span>
            <span>
              <strong>{recipe.evaluation.macros.sugarG}g</strong> sugar
            </span>
            <span>
              <strong>{recipe.evaluation.macros.sodiumMg}mg</strong> sodium
            </span>
          </div>

          {viewMode === 'real_life' ? (
            <div className="notebook-columns">
              <div className="notebook-col">
                <h3 className="notebook-section-title">Ingredients</h3>
                <ul className="notebook-list">
                  {recipe.realLifeRecipe.ingredients.map((ing, idx) => (
                    <li key={idx}>{ing}</li>
                  ))}
                </ul>

                <h3 className="notebook-section-title">Pro Chef Notes</h3>
                <ul className="notebook-notes">
                  {recipe.evaluation.chefNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>

              <div className="notebook-col wide">
                <h3 className="notebook-section-title">
                  Real-Life Kitchen Instructions
                </h3>
                <ol className="notebook-steps">
                  {recipe.realLifeRecipe.steps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
          ) : (
            <div className="notebook-log-block">
              <h3 className="notebook-section-title">
                Actual In-Game Action Log
              </h3>
              <p className="notebook-log-hint">
                Every action recorded faithfully from your kitchen session (switch back to Real-Life Recipe for a cleaned-up home-cooking guide).
              </p>
              <ol className="notebook-log-list">
                {recipe.actualLog.map((entry, idx) => (
                  <li key={idx}>{entry}</li>
                ))}
              </ol>
            </div>
          )}

          <div className="notebook-footer">
            Nutrition figures are standard USDA averages. In-game cooks over 3 minutes run at 5× baseline speed; instructions above reflect real kitchen times.
          </div>
        </div>
      </div>
    </div>
  );
};
