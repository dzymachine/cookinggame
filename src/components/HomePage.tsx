import React, { useState } from 'react';
import {
  BookOpen,
  ChefHat,
  Database,
  Flame,
  Lock,
  LogOut,
  Sparkles,
  Trophy,
  UserPlus,
  ArrowRight,
  History,
  GitBranch,
} from 'lucide-react';
import { UserProfile, UserStats } from '../sim/types';

interface HomePageProps {
  user: UserProfile | null;
  stats: UserStats;
  availableUsers: UserProfile[];
  usingDb: boolean;
  authLoading: boolean;
  authError: string | null;
  onDevLogin: (username: string, displayName?: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onEnterCreative: () => void;
  onOpenRecipeBook: (initialTab?: 'recipes' | 'trails') => void;
  onOpenDagStudio?: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  user,
  stats,
  availableUsers,
  usingDb,
  authLoading,
  authError,
  onDevLogin,
  onLogout,
  onEnterCreative,
  onOpenRecipeBook,
  onOpenDagStudio,
}) => {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    await onDevLogin(username, displayName || undefined);
    setUsername('');
    setDisplayName('');
  };

  return (
    <div className="home-overlay">
      <div className="home-card">
        {/* Top Brand + Storage Status */}
        <div className="home-top">
          <div className="home-brand">
            <div className="home-logo">
              <ChefHat size={24} />
            </div>
            <div>
              <h1 className="home-title">Mise en Place</h1>
              <p className="home-tagline">
                Cozy 3D First-Person Scientific Cooking Lab
              </p>
            </div>
          </div>

          <div className="home-top-actions">
            {onOpenDagStudio && (
              <button
                type="button"
                className="ghost-btn small"
                onClick={onOpenDagStudio}
                id="home-open-dag-studio"
              >
                <GitBranch size={13} />
                DAG Studio
              </button>
            )}
            <span
              className={`db-status-pill ${usingDb ? 'connected' : 'offline'}`}
              title={
                usingDb
                  ? 'Connected to local SQLite database (data/mise_en_place.sqlite)'
                  : 'SQLite API server offline; using browser storage fallback'
              }
            >
              <Database size={12} />
              {usingDb ? 'SQLite DB Connected' : 'Local Fallback'}
            </span>
          </div>
        </div>

        {/* Auth Gate (Dev Login MVP) vs Signed-In Hub */}
        {!user ? (
          <div className="auth-gate-box">
            <div className="auth-gate-header">
              <div className="auth-badge">
                <Lock size={13} />
                Planned Auth Gate · MVP Dev Login
              </div>
              <h2>Sign in to your Kitchen Profile</h2>
              <p className="muted-meta">
                Pick a dev chef profile or create a handle below. Your recipes,
                fork lineage, and cooking experiment trails save straight to the
                database.
              </p>
            </div>

            {availableUsers.length > 0 && (
              <div className="dev-users-section">
                <div className="section-label">Quick Dev Profiles</div>
                <div className="dev-user-pills">
                  {availableUsers.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      className="dev-user-pill"
                      onClick={() => void onDevLogin(u.username, u.displayName)}
                      disabled={authLoading}
                      id={`quick-login-${u.username}`}
                    >
                      <span
                        className="avatar-dot"
                        style={{ backgroundColor: u.avatarColor }}
                      >
                        {u.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="dev-user-text">
                        <strong>{u.displayName}</strong>
                        <small>@{u.username}</small>
                      </span>
                      <ArrowRight size={14} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form className="dev-login-form" onSubmit={handleSubmit}>
              <div className="section-label">Or Create / Sign In with Handle</div>
              <div className="dev-login-inputs">
                <input
                  type="text"
                  className="dish-title-input"
                  placeholder="Chef username (e.g., dessy)"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  id="dev-login-username"
                  required
                  minLength={2}
                />
                <input
                  type="text"
                  className="dish-title-input"
                  placeholder="Display name (optional, e.g., Chef Dessy)"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  id="dev-login-display"
                />
              </div>
              {authError && <p className="auth-error">{authError}</p>}
              <button
                type="submit"
                className="primary-btn full-width"
                disabled={authLoading || username.trim().length < 2}
                id="dev-login-submit"
              >
                <UserPlus size={15} />
                {authLoading ? 'Signing in...' : 'Continue with Dev Login'}
              </button>
            </form>
          </div>
        ) : (
          <div className="home-hub">
            {/* Signed-In Profile Bar */}
            <div className="profile-strip">
              <div className="profile-left">
                <span
                  className="avatar-dot large"
                  style={{ backgroundColor: user.avatarColor }}
                >
                  {user.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <div className="profile-name">
                    Welcome back, <strong>{user.displayName}</strong>
                  </div>
                  <div className="profile-sub">@{user.username} · Dev Session Active</div>
                </div>
              </div>

              <div className="profile-stats">
                <div className="stat-chip">
                  <strong>{stats.recipeCount}</strong>
                  <span>Recipes</span>
                </div>
                <div className="stat-chip">
                  <strong>{stats.trailCount}</strong>
                  <span>Trails</span>
                </div>
                <div className="stat-chip">
                  <strong>{stats.bestScore}</strong>
                  <span>Best Score</span>
                </div>
                <button
                  type="button"
                  className="ghost-btn small-pad"
                  onClick={() => void onLogout()}
                  id="home-logout-btn"
                  title="Switch chef profile"
                >
                  <LogOut size={14} />
                  Switch
                </button>
              </div>
            </div>

            {/* Main Mode Selection Cards */}
            <div className="mode-card-grid">
              <button
                type="button"
                className="mode-card primary-mode"
                onClick={onEnterCreative}
                id="home-enter-creative"
              >
                <div className="mode-card-icon accent">
                  <Flame size={22} />
                </div>
                <div className="mode-card-content">
                  <div className="mode-card-eyebrow">PLAY NOW · 3D SANDBOX</div>
                  <h3>Creative Mode</h3>
                  <p>
                    Click ingredients directly on the 3D pantry shelves, chop on
                    the butcher block, control heat knobs, and craft printable
                    real-life recipes.
                  </p>
                </div>
                <span className="mode-card-cta">
                  Step Into Kitchen <ArrowRight size={15} />
                </span>
              </button>

              <button
                type="button"
                className="mode-card"
                onClick={() => onOpenRecipeBook('recipes')}
                id="home-open-recipe-book"
              >
                <div className="mode-card-icon sage">
                  <BookOpen size={22} />
                </div>
                <div className="mode-card-content">
                  <div className="mode-card-eyebrow">ARCHIVE &amp; PRINT</div>
                  <h3>Recipe Book &amp; Trails</h3>
                  <p>
                    Access all saved dishes, printable heirloom recipe cards,
                    fork lineage, and your full cooking experiment trail anytime.
                  </p>
                </div>
                <span className="mode-card-cta secondary">
                  Open Book ({stats.recipeCount}) <ArrowRight size={15} />
                </span>
              </button>

              <div className="mode-card locked-mode" aria-disabled="true">
                <div className="mode-card-icon muted">
                  <Trophy size={22} />
                </div>
                <div className="mode-card-content">
                  <div className="mode-card-eyebrow">ROADMAP · CHOPPED STYLE</div>
                  <h3>Compete Mode</h3>
                  <p>
                    Timed mystery ingredient baskets and head-to-head dish
                    judging against other chefs. Planned post-MVP in TODO.md.
                  </p>
                </div>
                <span className="mode-card-cta muted">
                  <Sparkles size={13} /> Coming Soon
                </span>
              </div>
            </div>

            {stats.trailCount > 0 && (
              <div className="home-trail-strip">
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => onOpenRecipeBook('trails')}
                  id="home-view-trails-btn"
                >
                  <History size={14} />
                  Jump straight to your {stats.trailCount} recorded Recipe Trail
                  {stats.trailCount === 1 ? '' : 's'} →
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
