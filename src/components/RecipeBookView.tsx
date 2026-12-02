import React, { useMemo, useState } from 'react';
import { BookOpen, Printer, RotateCcw, Search, Trash2, Award } from 'lucide-react';
import { SavedRecipe } from '../sim/types';

interface RecipeBookViewProps {
  recipes: SavedRecipe[];
  onOpenRecipe: (recipe: SavedRecipe) => void;
  onForkRecipe: (recipe: SavedRecipe) => void;
  onDeleteRecipe: (id: string) => void;
  onStartNewDish: () => void;
}

export const RecipeBookView: React.FC<RecipeBookViewProps> = ({
  recipes,
  onOpenRecipe,
  onForkRecipe,
  onDeleteRecipe,
  onStartNewDish,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        r.realLifeRecipe.ingredients.some((i) => i.toLowerCase().includes(q))
    );
  }, [recipes, query]);

  return (
    <div className="recipe-book-overlay">
      <div className="recipe-book-shell">
        <div className="recipe-book-header">
          <div>
            <div className="notebook-kicker">HEIRLOOM ARCHIVE</div>
            <h2 className="notebook-book-title">
              <BookOpen size={22} />
              Your Recipe Book ({recipes.length})
            </h2>
          </div>
          <div className="recipe-book-controls">
            <div className="search-wrap compact">
              <Search size={14} className="search-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search recipes, tags, ingredients..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="primary-btn"
              onClick={onStartNewDish}
            >
              + New Creation
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty-card large">
            <p>
              {recipes.length === 0
                ? 'Your Recipe Book is waiting for your first dish!'
                : 'No recipes match that search.'}
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={onStartNewDish}
            >
              Start Cooking in Creative Mode
            </button>
          </div>
        ) : (
          <div className="recipe-grid">
            {filtered.map((recipe) => (
              <article key={recipe.id} className="recipe-thumb-card">
                <div className="recipe-thumb-media">
                  {recipe.screenshotDataUrl ? (
                    <img
                      src={recipe.screenshotDataUrl}
                      alt={recipe.title}
                      className="recipe-thumb-img"
                    />
                  ) : (
                    <div className="recipe-thumb-fallback">
                      <BookOpen size={26} />
                    </div>
                  )}
                  <span className="thumb-score-pill">
                    <Award size={12} />
                    {recipe.evaluation.score}
                  </span>
                </div>

                <div className="recipe-thumb-body">
                  <h3>{recipe.title}</h3>
                  <div className="thumb-meta">
                    <span>{recipe.evaluation.ratingLabel}</span>
                    <span>·</span>
                    <span>{recipe.evaluation.macros.calories} kcal</span>
                    <span>·</span>
                    <span>{recipe.realLifeRecipe.cookTimeMin} min</span>
                  </div>
                  <div className="thumb-tags">
                    {recipe.tags.slice(0, 3).map((t) => (
                      <span key={t} className="notebook-tag">
                        #{t}
                      </span>
                    ))}
                  </div>
                  <div className="thumb-actions">
                    <button
                      type="button"
                      className="primary-btn small"
                      onClick={() => onOpenRecipe(recipe)}
                    >
                      <Printer size={13} />
                      View &amp; Print
                    </button>
                    <button
                      type="button"
                      className="secondary-btn small"
                      onClick={() => onForkRecipe(recipe)}
                    >
                      <RotateCcw size={13} />
                      Cook Again
                    </button>
                    <button
                      type="button"
                      className="icon-ghost-btn"
                      onClick={() => onDeleteRecipe(recipe.id)}
                      aria-label={`Delete ${recipe.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
