import { RecipeTrail, SavedRecipe, UserProfile, UserStats } from '../sim/types';

const TOKEN_KEY = 'mise_en_place_dev_token_v1';
const FALLBACK_USER_KEY = 'mise_en_place_fallback_user_v1';
const FALLBACK_RECIPES_KEY = 'mise_en_place_recipes_v1';
const FALLBACK_TRAILS_KEY = 'mise_en_place_trails_v1';

export function getStoredToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data.error || `API request failed (${res.status})`);
  }
  return data as T;
}

export async function checkApiHealth(): Promise<boolean> {
  try {
    const res = await fetch('/api/health');
    return res.ok;
  } catch {
    return false;
  }
}

export async function listDevUsers(): Promise<{
  users: UserProfile[];
  usingDb: boolean;
}> {
  try {
    const data = await apiFetch<{ users: UserProfile[] }>('/api/auth/users');
    return { users: data.users, usingDb: true };
  } catch {
    const fallbackUser = loadFallbackUser();
    return {
      users: fallbackUser
        ? [fallbackUser]
        : [
            {
              id: 'user_demo_chef',
              username: 'chef_demo',
              displayName: 'Chef Soleil',
              avatarColor: '#d9482a',
              bio: 'Offline local profile',
              createdAt: new Date().toISOString(),
              lastLoginAt: new Date().toISOString(),
            },
          ],
      usingDb: false,
    };
  }
}

export async function devLogin(
  username: string,
  displayName?: string
): Promise<{
  user: UserProfile;
  stats: UserStats;
  usingDb: boolean;
}> {
  try {
    const data = await apiFetch<{
      token: string;
      user: UserProfile;
      stats: UserStats;
    }>('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ username, displayName }),
    });
    setStoredToken(data.token);
    return { user: data.user, stats: data.stats, usingDb: true };
  } catch {
    const clean = username.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'chef_demo';
    const user: UserProfile = {
      id: `local_${clean}`,
      username: clean,
      displayName: displayName?.trim() || clean,
      avatarColor: '#d9482a',
      bio: 'Local browser chef profile',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    };
    saveFallbackUser(user);
    setStoredToken(`local_${clean}`);
    return { user, stats: computeFallbackStats(), usingDb: false };
  }
}

export async function fetchCurrentSession(): Promise<{
  user: UserProfile;
  stats: UserStats;
  usingDb: boolean;
} | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const data = await apiFetch<{ user: UserProfile; stats: UserStats }>(
      '/api/auth/me'
    );
    return { user: data.user, stats: data.stats, usingDb: true };
  } catch {
    if (token.startsWith('local_')) {
      const user = loadFallbackUser();
      if (user) {
        return { user, stats: computeFallbackStats(), usingDb: false };
      }
    }
    return null;
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  } finally {
    setStoredToken('');
  }
}

export async function fetchUserRecipes(): Promise<SavedRecipe[]> {
  try {
    const data = await apiFetch<{ recipes: SavedRecipe[] }>('/api/recipes');
    return data.recipes;
  } catch {
    return loadFallbackRecipes();
  }
}

export async function saveUserRecipe(
  recipe: Omit<SavedRecipe, 'id' | 'createdAt'> & {
    id?: string;
    hadBurntBits?: boolean;
  }
): Promise<{ recipe: SavedRecipe; trail: RecipeTrail; stats: UserStats }> {
  try {
    return await apiFetch<{
      recipe: SavedRecipe;
      trail: RecipeTrail;
      stats: UserStats;
    }>('/api/recipes', {
      method: 'POST',
      body: JSON.stringify(recipe),
    });
  } catch {
    const now = new Date().toISOString();
    const saved: SavedRecipe = {
      ...recipe,
      id: recipe.id || `recipe_${Date.now()}`,
      createdAt: now,
    };
    const allRecipes = [saved, ...loadFallbackRecipes()];
    window.localStorage.setItem(FALLBACK_RECIPES_KEY, JSON.stringify(allRecipes));

    const trail: RecipeTrail = {
      id: `trail_${Date.now()}`,
      recipeId: saved.id,
      parentRecipeId: saved.parentRecipeId,
      dishTitle: saved.title,
      outcome: saved.parentRecipeId ? 'forked' : 'saved',
      score: saved.evaluation.score,
      ratingLabel: saved.evaluation.ratingLabel,
      actionCount: saved.actualLog.length,
      actionLog: saved.actualLog,
      macros: saved.evaluation.macros,
      hadBurntBits: Boolean(recipe.hadBurntBits),
      createdAt: now,
    };
    const allTrails = [trail, ...loadFallbackTrails()];
    window.localStorage.setItem(FALLBACK_TRAILS_KEY, JSON.stringify(allTrails));

    return { recipe: saved, trail, stats: computeFallbackStats() };
  }
}

export async function deleteUserRecipe(
  id: string
): Promise<{ deleted: boolean; stats: UserStats }> {
  try {
    return await apiFetch<{ deleted: boolean; stats: UserStats }>(
      `/api/recipes/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  } catch {
    const next = loadFallbackRecipes().filter((r) => r.id !== id);
    window.localStorage.setItem(FALLBACK_RECIPES_KEY, JSON.stringify(next));
    return { deleted: true, stats: computeFallbackStats() };
  }
}

export async function fetchUserTrails(): Promise<RecipeTrail[]> {
  try {
    const data = await apiFetch<{ trails: RecipeTrail[] }>('/api/trails');
    return data.trails;
  } catch {
    return loadFallbackTrails();
  }
}

export async function logUserTrail(
  payload: Omit<RecipeTrail, 'id' | 'createdAt' | 'actionCount'>
): Promise<{ trail: RecipeTrail; stats: UserStats }> {
  try {
    return await apiFetch<{ trail: RecipeTrail; stats: UserStats }>('/api/trails', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch {
    const trail: RecipeTrail = {
      ...payload,
      id: `trail_${Date.now()}`,
      actionCount: payload.actionLog.length,
      createdAt: new Date().toISOString(),
    };
    const allTrails = [trail, ...loadFallbackTrails()];
    window.localStorage.setItem(FALLBACK_TRAILS_KEY, JSON.stringify(allTrails));
    return { trail, stats: computeFallbackStats() };
  }
}

function loadFallbackUser(): UserProfile | null {
  try {
    const raw = window.localStorage.getItem(FALLBACK_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveFallbackUser(user: UserProfile): void {
  try {
    window.localStorage.setItem(FALLBACK_USER_KEY, JSON.stringify(user));
  } catch {
    // ignore
  }
}

function loadFallbackRecipes(): SavedRecipe[] {
  try {
    const raw = window.localStorage.getItem(FALLBACK_RECIPES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function loadFallbackTrails(): RecipeTrail[] {
  try {
    const raw = window.localStorage.getItem(FALLBACK_TRAILS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function computeFallbackStats(): UserStats {
  const recipes = loadFallbackRecipes();
  const trails = loadFallbackTrails();
  const scores = trails.map((t) => t.score);
  return {
    recipeCount: recipes.length,
    trailCount: trails.length,
    avgScore: scores.length
      ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
      : 0,
    bestScore: scores.length ? Math.max(...scores) : 0,
  };
}
