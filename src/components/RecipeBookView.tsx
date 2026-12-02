import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Award,
  History,
  GitBranch,
  Home,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { RecipeTrail, SavedRecipe } from '../sim/types';

interface RecipeBookViewProps {
  recipes: SavedRecipe[];
  trails: RecipeTrail[];
  initialTab?: 'recipes' | 'trails';
  onOpenRecipe: (recipe: SavedRecipe) => void;
  onForkRecipe: (recipe: SavedRecipe) => void;
  onDeleteRecipe: (id: string) => void;
  onStartNewDish: () => void;
  onGoHome?: () => void;
}

export const RecipeBookView: React.FC<RecipeBookViewProps> = ({
  recipes,
  trails,
  initialTab = 'recipes',
  onOpenRecipe,
  onForkRecipe,
  onDeleteRecipe,
  onStartNewDish,
  onGoHome,
}) => {
  const [activeTab, setActiveTab] = useState<'recipes' | 'trails'>(initialTab);
  const [query, setQuery] = useState('');
  const [expandedTrailId, setExpandedTrailId] = useState<string | null>(null);

  const recipeById = useMemo(() => {
    const map = new Map<string, SavedRecipe>();
    recipes.forEach((r) => map.set(r.id, r));
    return map;
  }, [recipes]);

  const filteredRecipes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        r.realLifeRecipe.ingredients.some((i) => i.toLowerCase().includes(q))
    );
  }, [recipes, query]);

  const filteredTrails = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return trails;
    return trails.filter(
      (t) =>
        t.dishTitle.toLowerCase().includes(q) ||
        t.outcome.toLowerCase().includes(q) ||
        t.actionLog.some((a) => a.toLowerCase().includes(q))
    );
  }, [trails, query]);

  return (
    <div className="recipe-book-overlay">
      <div className="recipe-book-shell">
        <div className="recipe-book-header">
          <div>
            <div className="notebook-kicker">HEIRLOOM ARCHIVE · DATABASE SYNCED</div>
            <h2 className="notebook-book-title">
              <BookOpen size={22} />
              Recipe Book &amp; Trails
            </h2>
          </div>

          <div className="recipe-book-controls">
            <div className="mode-toggle">
              <button
                type="button"
                className={`mode-pill ${activeTab === 'recipes' ? 'active' : ''}`}
                onClick={() => setActiveTab('recipes')}
                id="tab-saved-recipes"
              >
                <BookOpen size={13} />
                Recipes ({recipes.length})
              </button>
              <button
                type="button"
                className={`mode-pill ${activeTab === 'trails' ? 'active' : ''}`}
                onClick={() => setActiveTab('trails')}
                id="tab-recipe-trails"
              >
                <History size={13} />
                Recipe Trails ({trails.length})
              </button>
            </div>

            <div className="search-wrap compact">
              <Search size={14} className="search-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search recipes, trails, tags..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {onGoHome && (
              <button
                type="button"
                className="ghost-btn"
                onClick={onGoHome}
                id="recipe-book-home-btn"
              >
                <Home size={14} />
                Home
              </button>
            )}

            <button
              type="button"
              className="primary-btn"
              onClick={onStartNewDish}
              id="recipe-book-cook-btn"
            >
              + Cook in Creative Mode
            </button>
          </div>
        </div>

        {activeTab === 'recipes' ? (
          filteredRecipes.length === 0 ? (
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
              {filteredRecipes.map((recipe) => {
                const parent = recipe.parentRecipeId
                  ? recipeById.get(recipe.parentRecipeId)
                  : undefined;
                return (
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
                      {recipe.parentRecipeId && (
                        <div className="fork-lineage-pill">
                          <GitBranch size={11} />
                          Forked from {parent ? parent.title : 'earlier recipe'}
                        </div>
                      )}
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
                );
              })}
            </div>
          )
        ) : filteredTrails.length === 0 ? (
          <div className="empty-card large">
            <p>
              No cooking trails recorded yet. Every saved dish, forked iteration,
              or kitchen experiment automatically logs a trail here.
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={onStartNewDish}
            >
              Start Your First Experiment
            </button>
          </div>
        ) : (
          <div className="trail-timeline">
            {filteredTrails.map((trail) => {
              const expanded = expandedTrailId === trail.id;
              const linkedRecipe = trail.recipeId
                ? recipeById.get(trail.recipeId)
                : undefined;
              return (
                <div key={trail.id} className="trail-card">
                  <div className="trail-card-head">
                    <div className="trail-head-left">
                      <span className={`trail-outcome outcome-${trail.outcome}`}>
                        {trail.outcome === 'forked' && <GitBranch size={11} />}
                        {trail.outcome}
                      </span>
                      <strong>{trail.dishTitle}</strong>
                      <span className="mono-mini">
                        {new Date(trail.createdAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="trail-head-right">
                      {trail.hadBurntBits && (
                        <span className="trail-burnt-pill">
                          <AlertTriangle size={11} /> Charred
                        </span>
                      )}
                      <span className="trail-score-pill">
                        {trail.score}/100 · {trail.ratingLabel}
                      </span>
                      {linkedRecipe && (
                        <button
                          type="button"
                          className="secondary-btn small"
                          onClick={() => onOpenRecipe(linkedRecipe)}
                        >
                          Open Card
                        </button>
                      )}
                      <button
                        type="button"
                        className="ghost-btn small-pad"
                        onClick={() =>
                          setExpandedTrailId(expanded ? null : trail.id)
                        }
                      >
                        {trail.actionCount} steps
                        {expanded ? (
                          <ChevronUp size={13} />
                        ) : (
                          <ChevronDown size={13} />
                        )}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="trail-log-expand">
                      <ol className="notebook-log-list compact">
                        {trail.actionLog.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
