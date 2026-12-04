export type StationId =
  | 'pantry'
  | 'prep'
  | 'stove'
  | 'oven'
  | 'plating'
  | 'recipe_book';

export type CutStyle =
  | 'whole'
  | 'diced'
  | 'minced'
  | 'julienned'
  | 'chunky'
  | 'sliced';

export type HeatLevel = 'off' | 'low' | 'med_low' | 'med' | 'med_high' | 'high';

export type OvenTemp = 0 | 300 | 350 | 400 | 450;

export type TimeScale = 0 | 1 | 2 | 5;

export type VesselType = 'pan' | 'pot' | 'baking_dish';

export type ItemForm =
  | 'intact'
  | 'yolk_broken'
  | 'whisked'
  | 'scrambled'
  | 'omelette'
  | (string & {});

export type CookStage =
  | 'raw'
  | 'warming'
  | 'melted'
  | 'translucent'
  | 'golden'
  | 'seared'
  | 'caramelized'
  | 'al_dente'
  | 'cooked_through'
  | 'reduced'
  | 'overcooked'
  | 'burnt';

export type IngredientCategory =
  | 'aromatic'
  | 'fat'
  | 'seasoning'
  | 'protein'
  | 'base'
  | 'liquid';

export interface NutritionPer100g {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  sugar: number;
  sodiumMg: number;
}

export interface IngredientDef {
  id: string;
  name: string;
  category: IngredientCategory;
  unitType: 'discrete' | 'pour' | 'sprinkle';
  unitLabel: string;
  gramsPerUnit: number;
  pourRateUnitsPerSec?: number;
  allowedCuts: CutStyle[];
  baseColor: string;
  cookedColor: string;
  caramelColor?: string;
  burntColor: string;
  /** Real-life seconds to reach ideal cooked stage at medium/standard heat */
  idealRealCookSec: number;
  /** Real-life seconds from ideal to burnt at medium-high/high heat */
  burnWindowSec: number;
  canCaramelize?: boolean;
  isLiquid?: boolean;
  isFat?: boolean;
  nutritionPer100g: NutritionPer100g;
  description: string;
}

export interface KitchenItem {
  id: string;
  defId: string;
  quantity: number;
  grams: number;
  cutStyle: CutStyle;
  stage: CookStage;
  /** 0 to 1 = raw to ideal; > 1 moves toward overcooked/burnt */
  cookProgress: number;
  /** 0 to 1 = caramelization progress when conditions are met */
  caramelizeProgress: number;
  /** 0 to 1 = burn progress */
  burnProgress: number;
  temperatureC: number;
  /** Dominant heat level used while cooking this item */
  lastHeatLevel: HeatLevel | `oven_${OvenTemp}`;
  form?: ItemForm;
  whiskProgress?: number;
  constituents?: KitchenItem[];
}

export interface VesselState {
  id: string;
  type: VesselType;
  name: string;
  heatLevel: HeatLevel;
  ovenTemp: OvenTemp;
  temperatureC: number;
  items: KitchenItem[];
  hasBurntBits: boolean;
  burntLevel: number;
  /** 0 to 1 = separate raw additions to fully emulsified combined dish */
  mixProgress: number;
  /** Total number of stirs performed in this vessel */
  stirCount: number;
  /** Accumulated simulated seconds spent actively cooking with ingredients inside */
  cookedSec: number;
  elapsedSec?: number;
  lastStirSec?: number;
}

export interface VesselEmulsion {
  mixProgress: number;
  hasSauceBase: boolean;
  sauceColor: string;
  sauceOpacity: number;
  sauceGloss: number;
  viscosity: number;
  blendLabel: string;
}

export interface ActionLogEntry {
  id: string;
  simSec: number;
  station: StationId;
  type:
    | 'shop'
    | 'chop'
    | 'add_to_vessel'
    | 'set_heat'
    | 'stir'
    | 'replace_pan'
    | 'plate'
    | 'finish';
  summary: string;
  defId?: string;
  quantity?: number;
  cutStyle?: CutStyle;
  vesselType?: VesselType;
  heatLabel?: string;
}

export interface DishMacros {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  sugarG: number;
  sodiumMg: number;
}

export interface FlavorProfile {
  savory: number;
  sweet: number;
  salty: number;
  acid: number;
  bitter: number;
  richness: number;
}

export interface DishEvaluation {
  macros: DishMacros;
  flavor: FlavorProfile;
  score: number;
  ratingLabel: string;
  chefNotes: string[];
}

export interface RealLifeRecipe {
  prepTimeMin: number;
  cookTimeMin: number;
  servings: number;
  ingredients: string[];
  steps: string[];
}

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  bio: string;
  createdAt: string;
  lastLoginAt: string;
}

export interface UserStats {
  recipeCount: number;
  trailCount: number;
  avgScore: number;
  bestScore: number;
}

export interface RecipeTrail {
  id: string;
  userId?: string;
  recipeId?: string;
  parentRecipeId?: string;
  dishTitle: string;
  outcome: 'saved' | 'forked' | 'experiment' | 'abandoned';
  score: number;
  ratingLabel: string;
  actionCount: number;
  actionLog: string[];
  macros: Partial<DishMacros>;
  hadBurntBits: boolean;
  createdAt: string;
}

export interface SavedRecipe {
  id: string;
  userId?: string;
  parentRecipeId?: string;
  title: string;
  createdAt: string;
  tags: string[];
  screenshotDataUrl?: string;
  actualLog: string[];
  realLifeRecipe: RealLifeRecipe;
  evaluation: DishEvaluation;
  pantrySnapshot: { defId: string; quantity: number }[];
}
