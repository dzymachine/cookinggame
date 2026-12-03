import { RecipeTrail, SavedRecipe, UserProfile, UserStats } from '../sim/types';

const TOKEN_KEY = 'mise_en_place_dev_token_v1';
const FALLBACK_USER_KEY = 'mise_en_place_fallback_user_v1';
const FALLBACK_RECIPES_PREFIX = 'mise_en_place_recipes_v1';
const FALLBACK_TRAILS_PREFIX = 'mise_en_place_trails_v1';

export class ApiHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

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

function isLocalToken(token = getStoredToken()): boolean {
  return token.startsWith('local_');
}

function isNetworkOrOfflineError(err: unknown): boolean {
  if (err instanceof ApiHttpError) {
    return err.status >= 500;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return false;
  }
  return true;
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
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new ApiHttpError(res.status, `API request failed (${res.status})`);
      }
      throw new SyntaxError(`Invalid JSON response (${res.status})`);
    }
  }
  if (!res.ok) {
    const message =
      typeof data.error === 'string' && data.error
        ? data.error
        : `API request failed (${res.status})`;
    throw new ApiHttpError(res.status, message);
  }
  return data as T;
}

async function runWithOfflineFallback<T>(
  remoteFn: () => Promise<T>,
  fallbackFn: () => T
): Promise<T> {
  if (isLocalToken()) {
    return fallbackFn();
  }
  try {
    return await remoteFn();
  } catch (err) {
    if (isNetworkOrOfflineError(err)) {
      return fallbackFn();
    }
    throw err;
  }
}

export async function listDevUsers(): Promise<{
  users: UserProfile[];
  usingDb: boolean;
}> {
  try {
    const data = await apiFetch<{ users: UserProfile[] }>('/api/auth/users');
    return { users: data.users, usingDb: true };
  } catch (err) {
    if (!isNetworkOrOfflineError(err)) {
      throw err;
    }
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
  } catch (err) {
    if (!isNetworkOrOfflineError(err)) {
      throw err;
    }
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
  if (isLocalToken(token)) {
    const user = loadFallbackUser();
    return user ? { user, stats: computeFallbackStats(), usingDb: false } : null;
  }
  try {
    const data = await apiFetch<{ user: UserProfile; stats: UserStats }>(
      '/api/auth/me'
    );
    return { user: data.user, stats: data.stats, usingDb: true };
  } catch (err) {
    if (err instanceof ApiHttpError && err.status === 401) {
      setStoredToken('');
      return null;
    }
    if (!isNetworkOrOfflineError(err)) {
      throw err;
    }
    return null;
  }
}

export async function logoutSession(): Promise<void> {
  try {
    if (!isLocalToken()) {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    }
  } catch {
    // ignore
  } finally {
    setStoredToken('');
  }
}

export async function fetchUserRecipes(): Promise<SavedRecipe[]> {
  return runWithOfflineFallback(
    async () => {
      const data = await apiFetch<{ recipes: SavedRecipe[] }>('/api/recipes');
      return data.recipes;
    },
    () => loadFallbackRecipes()
  );
}

export async function saveUserRecipe(
  recipe: Omit<SavedRecipe, 'id' | 'createdAt'> & {
    id?: string;
    hadBurntBits?: boolean;
  }
): Promise<{ recipe: SavedRecipe; trail: RecipeTrail; stats: UserStats }> {
  return runWithOfflineFallback(
    () =>
      apiFetch<{
        recipe: SavedRecipe;
        trail: RecipeTrail;
        stats: UserStats;
      }>('/api/recipes', {
        method: 'POST',
        body: JSON.stringify(recipe),
      }),
    () => {
      const now = new Date().toISOString();
      const saved: SavedRecipe = {
        ...recipe,
        id: recipe.id || `recipe_${Date.now()}`,
        createdAt: now,
      };
      const allRecipes = [saved, ...loadFallbackRecipes()];
      saveFallbackRecipes(allRecipes);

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
      saveFallbackTrails(allTrails);

      return { recipe: saved, trail, stats: computeFallbackStats() };
    }
  );
}

export async function deleteUserRecipe(
  id: string
): Promise<{ deleted: boolean; stats: UserStats }> {
  return runWithOfflineFallback(
    () =>
      apiFetch<{ deleted: boolean; stats: UserStats }>(
        `/api/recipes/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      ),
    () => {
      const next = loadFallbackRecipes().filter((r) => r.id !== id);
      saveFallbackRecipes(next);
      return { deleted: true, stats: computeFallbackStats() };
    }
  );
}

export async function fetchUserTrails(): Promise<RecipeTrail[]> {
  return runWithOfflineFallback(
    async () => {
      const data = await apiFetch<{ trails: RecipeTrail[] }>('/api/trails');
      return data.trails;
    },
    () => loadFallbackTrails()
  );
}

export async function logUserTrail(
  payload: Omit<RecipeTrail, 'id' | 'createdAt' | 'actionCount'>
): Promise<{ trail: RecipeTrail; stats: UserStats }> {
  return runWithOfflineFallback(
    () =>
      apiFetch<{ trail: RecipeTrail; stats: UserStats }>('/api/trails', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    () => {
      const trail: RecipeTrail = {
        ...payload,
        id: `trail_${Date.now()}`,
        actionCount: payload.actionLog.length,
        createdAt: new Date().toISOString(),
      };
      const allTrails = [trail, ...loadFallbackTrails()];
      saveFallbackTrails(allTrails);
      return { trail, stats: computeFallbackStats() };
    }
  );
}

function getFallbackRecipesKey(): string {
  const username = loadFallbackUser()?.username || 'chef_demo';
  return `${FALLBACK_RECIPES_PREFIX}:${username}`;
}

function getFallbackTrailsKey(): string {
  const username = loadFallbackUser()?.username || 'chef_demo';
  return `${FALLBACK_TRAILS_PREFIX}:${username}`;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function loadFallbackUser(): UserProfile | null {
  return readLocalJson<UserProfile | null>(FALLBACK_USER_KEY, null);
}

function saveFallbackUser(user: UserProfile): void {
  writeLocalJson(FALLBACK_USER_KEY, user);
}

function loadFallbackRecipes(): SavedRecipe[] {
  return readLocalJson<SavedRecipe[]>(getFallbackRecipesKey(), []);
}

function saveFallbackRecipes(recipes: SavedRecipe[]): void {
  writeLocalJson(getFallbackRecipesKey(), recipes);
}

function loadFallbackTrails(): RecipeTrail[] {
  return readLocalJson<RecipeTrail[]>(getFallbackTrailsKey(), []);
}

function saveFallbackTrails(trails: RecipeTrail[]): void {
  writeLocalJson(getFallbackTrailsKey(), trails);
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
