import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import {
  ApiHttpError,
  deleteUserRecipe,
  devLogin as devLoginApi,
  fetchCurrentSession,
  fetchUserRecipes,
  fetchUserTrails,
  listDevUsers,
  logoutSession,
  logUserTrail,
  saveUserRecipe,
  setStoredToken,
} from '../api/client';
import { kitchenAudio } from '../audio/kitchenAudio';
import {
  evaluateDish,
  formatSimTime,
  generateRealLifeRecipe,
} from '../sim/engine';
import { INGREDIENTS } from '../sim/ingredients';
import {
  ActionLogEntry,
  DishEvaluation,
  KitchenItem,
  RecipeTrail,
  SavedRecipe,
  UserProfile,
  UserStats,
} from '../sim/types';
import { useUiStore } from './useUiStore';

export const EMPTY_USER_STATS: UserStats = {
  recipeCount: 0,
  trailCount: 0,
  avgScore: 0,
  bestScore: 0,
};

export interface SaveDishInput {
  title: string;
  tags: string[];
  screenshotDataUrl?: string;
  actionLog: ActionLogEntry[];
  platedItems: KitchenItem[];
  evaluation?: DishEvaluation;
  parentRecipeId?: string;
  hadBurntBits: boolean;
  simSec?: number;
}

export interface LogExperimentTrailInput {
  actionLog: ActionLogEntry[];
  platedItems: KitchenItem[];
  evaluation?: DishEvaluation;
  parentRecipeId?: string;
  hadBurntBits: boolean;
  dishTitle?: string;
}

export interface LibraryStoreState {
  user: UserProfile | null;
  userStats: UserStats;
  availableUsers: UserProfile[];
  usingDb: boolean;
  authLoading: boolean;
  authError: string | null;
  recipes: SavedRecipe[];
  trails: RecipeTrail[];
  viewingRecipe: SavedRecipe | null;

  initAuth: () => Promise<void>;
  devLogin: (username: string, displayName?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  saveDish: (input: SaveDishInput) => Promise<SavedRecipe | null>;
  deleteRecipe: (id: string) => Promise<boolean>;
  logExperimentTrail: (
    input: LogExperimentTrailInput
  ) => Promise<RecipeTrail | null>;
  setViewingRecipe: (recipe: SavedRecipe | null) => void;
}

let authEpoch = 0;

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export const useLibraryStore = create<LibraryStoreState>()(
  subscribeWithSelector((set, get) => {
    const handleAuthOrApiError = (err: unknown, fallback: string): void => {
      const msg = getErrorMessage(err, fallback);
      if (err instanceof ApiHttpError && err.status === 401) {
        setStoredToken('');
        set({
          user: null,
          userStats: EMPTY_USER_STATS,
          recipes: [],
          trails: [],
          viewingRecipe: null,
          authError: msg,
        });
      }
      useUiStore.getState().showToast(msg);
    };

    return {
      user: null,
      userStats: EMPTY_USER_STATS,
      availableUsers: [],
      usingDb: false,
      authLoading: false,
      authError: null,
      recipes: [],
      trails: [],
      viewingRecipe: null,

      initAuth: async () => {
        const epoch = authEpoch;
        try {
          const [{ users, usingDb: dbUp }, session] = await Promise.all([
            listDevUsers(),
            fetchCurrentSession(),
          ]);
          if (epoch !== authEpoch) return;
          set({
            availableUsers: users,
            usingDb: session ? session.usingDb : dbUp,
            ...(session
              ? { user: session.user, userStats: session.stats }
              : {}),
          });
          if (session) {
            const [loadedRecipes, loadedTrails] = await Promise.all([
              fetchUserRecipes(),
              fetchUserTrails(),
            ]);
            if (epoch !== authEpoch) return;
            set({ recipes: loadedRecipes, trails: loadedTrails });
          }
        } catch (err) {
          if (epoch === authEpoch) {
            set({
              authError: getErrorMessage(err, 'Failed to initialize session'),
            });
          }
        }
      },

      devLogin: async (username, displayName) => {
        const epoch = ++authEpoch;
        set({ authLoading: true, authError: null });
        try {
          const res = await devLoginApi(username, displayName);
          if (epoch !== authEpoch) return;
          set({
            user: res.user,
            userStats: res.stats,
            usingDb: res.usingDb,
          });
          const [list, loadedRecipes, loadedTrails] = await Promise.all([
            listDevUsers(),
            fetchUserRecipes(),
            fetchUserTrails(),
          ]);
          if (epoch !== authEpoch) return;
          set({
            availableUsers: list.users,
            recipes: loadedRecipes,
            trails: loadedTrails,
          });
          useUiStore
            .getState()
            .showToast(`Signed in as ${res.user.displayName}`);
        } catch (err) {
          if (epoch === authEpoch) {
            set({ authError: getErrorMessage(err, 'Login failed') });
          }
        } finally {
          if (epoch === authEpoch) {
            set({ authLoading: false });
          }
        }
      },

      logout: async () => {
        const epoch = ++authEpoch;
        await logoutSession();
        if (epoch !== authEpoch) return;
        set({
          user: null,
          userStats: EMPTY_USER_STATS,
          recipes: [],
          trails: [],
          viewingRecipe: null,
          authError: null,
        });
        useUiStore.getState().setScreen('home');
        try {
          const list = await listDevUsers();
          if (epoch !== authEpoch) return;
          set({ availableUsers: list.users, usingDb: list.usingDb });
        } catch {
          // ignore user list refresh failures during logout
        }
        useUiStore.getState().showToast('Signed out of dev chef profile');
      },

      refreshLibrary: async () => {
        try {
          const [loadedRecipes, loadedTrails] = await Promise.all([
            fetchUserRecipes(),
            fetchUserTrails(),
          ]);
          set({ recipes: loadedRecipes, trails: loadedTrails });
        } catch (err) {
          handleAuthOrApiError(err, 'Failed to refresh recipe library');
        }
      },

      saveDish: async (input) => {
        const cleanTitle = input.title.trim() || 'House Creation';
        const evaluation =
          input.evaluation ??
          evaluateDish(input.platedItems, input.hadBurntBits);
        const realLifeRecipe = generateRealLifeRecipe(
          input.actionLog,
          input.platedItems
        );
        const actualLog = input.actionLog.map(
          (entry) => `[${formatSimTime(entry.simSec)}] ${entry.summary}`
        );
        const pantryMap = new Map<string, number>();
        input.platedItems.forEach((item) => {
          if (INGREDIENTS[item.defId]?.unitType === 'discrete') {
            pantryMap.set(
              item.defId,
              (pantryMap.get(item.defId) ?? 0) +
                Math.max(1, Math.round(item.quantity))
            );
          }
        });

        try {
          const res = await saveUserRecipe({
            title: cleanTitle,
            tags: input.tags,
            parentRecipeId: input.parentRecipeId,
            screenshotDataUrl: input.screenshotDataUrl ?? '',
            actualLog:
              actualLog.length > 0
                ? actualLog
                : [
                    `[${formatSimTime(input.simSec ?? 0)}] Plated ${cleanTitle}.`,
                  ],
            realLifeRecipe,
            evaluation,
            pantrySnapshot: Array.from(pantryMap.entries()).map(
              ([defId, quantity]) => ({ defId, quantity })
            ),
            hadBurntBits: input.hadBurntBits,
          });

          set((state) => ({
            recipes: [res.recipe, ...state.recipes],
            trails: [res.trail, ...state.trails],
            userStats: res.stats,
            viewingRecipe: res.recipe,
          }));
          kitchenAudio.playPlateChime();
          useUiStore
            .getState()
            .showToast(
              `Saved "${cleanTitle}" & logged recipe trail to database!`
            );
          return res.recipe;
        } catch (err) {
          handleAuthOrApiError(err, 'Failed to save recipe');
          return null;
        }
      },

      deleteRecipe: async (id) => {
        try {
          const res = await deleteUserRecipe(id);
          const refreshedTrails = await fetchUserTrails();
          set((state) => ({
            recipes: state.recipes.filter((r) => r.id !== id),
            trails: refreshedTrails,
            userStats: res.stats,
            viewingRecipe:
              state.viewingRecipe?.id === id ? null : state.viewingRecipe,
          }));
          return res.deleted;
        } catch (err) {
          handleAuthOrApiError(err, 'Failed to delete recipe');
          return false;
        }
      },

      logExperimentTrail: async (input) => {
        if (input.platedItems.length === 0 || !get().user) {
          return null;
        }
        const evaluation =
          input.evaluation ??
          evaluateDish(input.platedItems, input.hadBurntBits);
        const actualLog = input.actionLog.map(
          (entry) => `[${formatSimTime(entry.simSec)}] ${entry.summary}`
        );
        try {
          const res = await logUserTrail({
            dishTitle: input.dishTitle ?? 'Unsaved Kitchen Experiment',
            outcome: 'experiment',
            parentRecipeId: input.parentRecipeId,
            score: evaluation.score,
            ratingLabel: evaluation.ratingLabel,
            actionLog:
              actualLog.length > 0
                ? actualLog
                : ['Cleared plated experiment without saving card.'],
            macros: evaluation.macros,
            hadBurntBits: input.hadBurntBits,
          });
          set((state) => ({
            trails: [res.trail, ...state.trails],
            userStats: res.stats,
          }));
          return res.trail;
        } catch (err) {
          handleAuthOrApiError(err, 'Failed to log experiment trail');
          return null;
        }
      },

      setViewingRecipe: (viewingRecipe) => set({ viewingRecipe }),
    };
  })
);
