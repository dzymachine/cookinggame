import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { kitchenAudio } from '../audio/kitchenAudio';

export type AppScreen = 'home' | 'creative' | 'recipe_book';
export type RecipeBookTab = 'recipes' | 'trails';
export type LightingMood = 'morning' | 'golden_hour';

export interface UiStoreState {
  screen: AppScreen;
  recipeBookInitialTab: RecipeBookTab;
  mood: LightingMood;
  chefHud: boolean;
  dockOpen: boolean;
  spiceRackOpen: boolean;
  audioMuted: boolean;
  hoverHint: string | null;
  toast: string | null;

  setScreen: (screen: AppScreen) => void;
  setRecipeBookInitialTab: (tab: RecipeBookTab) => void;
  openRecipeBook: (tab?: RecipeBookTab) => void;
  setMood: (mood: LightingMood) => void;
  toggleMood: () => void;
  setChefHud: (chefHud: boolean) => void;
  toggleChefHud: () => void;
  setDockOpen: (dockOpen: boolean) => void;
  toggleDockOpen: () => void;
  setSpiceRackOpen: (open: boolean) => void;
  toggleSpiceRack: () => void;
  setAudioMuted: (audioMuted: boolean) => void;
  toggleAudio: () => void;
  setHoverHint: (hoverHint: string | null) => void;
  setToast: (toast: string | null) => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
}

const TOAST_DURATION_MS = 2800;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function cancelToastTimer(): void {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
}

export const useUiStore = create<UiStoreState>()(
  subscribeWithSelector((set, get) => ({
    screen: 'home',
    recipeBookInitialTab: 'recipes',
    mood: 'morning',
    chefHud: true,
    dockOpen: true,
    spiceRackOpen: false,
    audioMuted: true,
    hoverHint: null,
    toast: null,

    setScreen: (screen) =>
      set((state) => ({
        screen,
        spiceRackOpen: screen === 'creative' ? state.spiceRackOpen : false,
      })),
    setRecipeBookInitialTab: (recipeBookInitialTab) =>
      set({ recipeBookInitialTab }),
    openRecipeBook: (tab = 'recipes') =>
      set({ recipeBookInitialTab: tab, screen: 'recipe_book', spiceRackOpen: false }),

    setMood: (mood) => set({ mood }),
    toggleMood: () =>
      set((state) => ({
        mood: state.mood === 'morning' ? 'golden_hour' : 'morning',
      })),

    setChefHud: (chefHud) => set({ chefHud }),
    toggleChefHud: () => set((state) => ({ chefHud: !state.chefHud })),

    setDockOpen: (dockOpen) => set({ dockOpen }),
    toggleDockOpen: () => set((state) => ({ dockOpen: !state.dockOpen })),

    setSpiceRackOpen: (spiceRackOpen) => set({ spiceRackOpen }),
    toggleSpiceRack: () =>
      set((state) => ({ spiceRackOpen: !state.spiceRackOpen })),

    setAudioMuted: (audioMuted) => {
      kitchenAudio.setMuted(audioMuted);
      set({ audioMuted });
    },
    toggleAudio: () => {
      const next = !get().audioMuted;
      kitchenAudio.setMuted(next);
      set({ audioMuted: next });
    },

    setHoverHint: (hoverHint) => set({ hoverHint }),

    setToast: (toast) => {
      cancelToastTimer();
      set({ toast });
    },
    showToast: (msg) => {
      cancelToastTimer();
      set({ toast: msg });
      toastTimer = setTimeout(() => {
        toastTimer = null;
        set({ toast: null });
      }, TOAST_DURATION_MS);
    },
    clearToast: () => {
      cancelToastTimer();
      set({ toast: null });
    },
  }))
);
