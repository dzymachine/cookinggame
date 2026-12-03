import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  ApiHttpError,
  deleteUserRecipe,
  devLogin,
  fetchCurrentSession,
  fetchUserRecipes,
  fetchUserTrails,
  getStoredToken,
  listDevUsers,
  logUserTrail,
  saveUserRecipe,
  setStoredToken,
} from './client';
import type { SavedRecipe } from '../sim/types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

const SAMPLE_RECIPE_PAYLOAD: Omit<SavedRecipe, 'id' | 'createdAt'> = {
  title: 'Test Skillet',
  tags: ['Quick'],
  screenshotDataUrl: '',
  actualLog: ['[0:01] Seared onion'],
  realLifeRecipe: {
    prepTimeMin: 5,
    cookTimeMin: 10,
    servings: 2,
    ingredients: ['1 Yellow Onion'],
    steps: ['Cook in pan.'],
  },
  evaluation: {
    macros: { calories: 120, proteinG: 2, fatG: 5, carbsG: 15, sugarG: 4, sodiumMg: 100 },
    flavor: { savory: 20, sweet: 15, salty: 10, acid: 0, bitter: 0, richness: 15 },
    score: 85,
    ratingLabel: "Chef's Kiss",
    chefNotes: ['Balanced'],
  },
  pantrySnapshot: [{ defId: 'yellow_onion', quantity: 1 }],
};

describe('API client error handling and offline scoping', () => {
  let localStorageMock: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    localStorageMock = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: localStorageMock });
    vi.stubGlobal('fetch', vi.fn());
  });

  it('throws ApiHttpError on 4xx responses instead of falling back to localStorage', async () => {
    setStoredToken('dev_expired_token');

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Not signed in. Please complete Dev Login.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(fetchUserRecipes()).rejects.toMatchObject({
      name: 'ApiHttpError',
      status: 401,
      message: 'Not signed in. Please complete Dev Login.',
    });

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Username must be at least 2 letters or numbers.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(devLogin('a')).rejects.toBeInstanceOf(ApiHttpError);

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ deleted: false }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(deleteUserRecipe('missing_id')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('clears expired dev token on 401 in fetchCurrentSession without localStorage fallback', async () => {
    setStoredToken('dev_stale_token');
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Not signed in.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const session = await fetchCurrentSession();
    expect(session).toBeNull();
    expect(getStoredToken()).toBe('');
  });

  it('falls back to localStorage on network TypeError and 5xx/502/503 proxy errors', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const usersRes = await listDevUsers();
    expect(usersRes.usingDb).toBe(false);

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('Bad Gateway', { status: 502 })
    );
    const loginRes = await devLogin('offline_chef', 'Offline Chef');
    expect(loginRes.usingDb).toBe(false);
    expect(getStoredToken()).toBe('local_offline_chef');
  });

  it('scopes fallback recipes and trails per offline username', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));

    await devLogin('alice');
    await saveUserRecipe({ ...SAMPLE_RECIPE_PAYLOAD, title: 'Alice Tart' });
    await logUserTrail({
      dishTitle: 'Alice Experiment',
      outcome: 'experiment',
      score: 70,
      ratingLabel: 'Good',
      actionLog: ['[0:01] Tested'],
      macros: SAMPLE_RECIPE_PAYLOAD.evaluation.macros,
      hadBurntBits: false,
    });

    expect((await fetchUserRecipes()).map((r) => r.title)).toEqual(['Alice Tart']);
    expect((await fetchUserTrails()).map((t) => t.dishTitle)).toContain('Alice Experiment');

    // Switch offline profile to bob: should not see alice's data
    await devLogin('bob');
    expect(await fetchUserRecipes()).toEqual([]);
    expect(await fetchUserTrails()).toEqual([]);

    await saveUserRecipe({ ...SAMPLE_RECIPE_PAYLOAD, title: 'Bob Soup' });
    expect((await fetchUserRecipes()).map((r) => r.title)).toEqual(['Bob Soup']);

    // Switch back to alice: alice's data is still isolated and intact
    await devLogin('alice');
    expect((await fetchUserRecipes()).map((r) => r.title)).toEqual(['Alice Tart']);
  });
});
