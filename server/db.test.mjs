import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openKitchenDb } from './db.mjs';

describe('SQLite kitchen database', () => {
  let db;

  beforeEach(() => {
    db = openKitchenDb(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('seeds a default demo chef and supports dev login + session lookup + logout', () => {
    const initialUsers = db.listUsers();
    expect(initialUsers.length).toBe(1);
    expect(initialUsers[0].username).toBe('chef_demo');

    const { token, user } = db.devLogin({
      username: 'dessy_chef',
      displayName: 'Chef Dessy',
    });
    expect(user.username).toBe('dessy_chef');
    expect(user.displayName).toBe('Chef Dessy');
    expect(db.getUserByToken(token)?.id).toBe(user.id);

    db.logout(token);
    expect(db.getUserByToken(token)).toBeNull();
  });

  it('prunes old sessions per user during devLogin to keep at most 5 recent sessions', () => {
    const tokens = [];
    for (let i = 0; i < 8; i++) {
      tokens.push(db.devLogin({ username: 'alice' }).token);
    }
    const bobToken = db.devLogin({ username: 'bob' }).token;

    // First 3 tokens for alice should have been pruned; last 5 should remain valid
    for (let i = 0; i < 3; i++) {
      expect(db.getUserByToken(tokens[i])).toBeNull();
    }
    for (let i = 3; i < 8; i++) {
      expect(db.getUserByToken(tokens[i])?.username).toBe('alice');
    }
    // Bob's session should be unaffected
    expect(db.getUserByToken(bobToken)?.username).toBe('bob');
  });

  it('stores user recipes, fork lineage, and automatic recipe trails isolated per user', () => {
    const chefA = db.devLogin({ username: 'alice' }).user;
    const chefB = db.devLogin({ username: 'bob' }).user;

    const first = db.createRecipe(chefA.id, {
      title: 'Caramelized Onion Skillet v1',
      tags: ['Comfort'],
      actualLog: ['[0:01] Cut Yellow Onion (diced).', '[0:10] Set Copper Skillet to Low.'],
      realLifeRecipe: {
        prepTimeMin: 5,
        cookTimeMin: 30,
        servings: 2,
        ingredients: ['1 medium onion Yellow Onion, diced', '2 tbsp Unsalted Butter'],
        steps: ['Cook onions slowly in butter on low heat.'],
      },
      evaluation: {
        macros: { calories: 245, proteinG: 1.5, fatG: 22.8, carbsG: 10.3, sugarG: 4.6, sodiumMg: 200 },
        flavor: { savory: 25, sweet: 40, salty: 20, acid: 0, bitter: 0, richness: 30 },
        score: 88,
        ratingLabel: "Chef's Kiss",
        chefNotes: ['Beautifully caramelized onions.'],
      },
      pantrySnapshot: [{ defId: 'yellow_onion', quantity: 1 }],
    });

    // Fork into v2
    const second = db.createRecipe(chefA.id, {
      title: 'Caramelized Onion Skillet v2 (+Lemon)',
      parentRecipeId: first.recipe.id,
      tags: ['Comfort', 'Caramelized'],
      actualLog: ['[0:01] Forked v1', '[0:25] Added lemon finish'],
      evaluation: {
        macros: { calories: 250, proteinG: 1.6, fatG: 22.8, carbsG: 11, sugarG: 4.8, sodiumMg: 210 },
        flavor: { savory: 25, sweet: 40, salty: 20, acid: 22, bitter: 0, richness: 30 },
        score: 94,
        ratingLabel: 'Michelin-Worthy',
        chefNotes: ['Great fat-and-acid balance.'],
      },
    });

    expect(second.recipe.parentRecipeId).toBe(first.recipe.id);
    expect(second.trail.outcome).toBe('forked');

    const recipesA = db.listRecipes(chefA.id);
    const trailsA = db.listTrails(chefA.id);
    expect(recipesA).toHaveLength(2);
    expect(trailsA).toHaveLength(2);
    expect(db.listRecipes(chefB.id)).toHaveLength(0);

    const statsA = db.getUserStats(chefA.id);
    expect(statsA.recipeCount).toBe(2);
    expect(statsA.trailCount).toBe(2);
    expect(statsA.bestScore).toBe(94);

    // Log a standalone experiment trail
    const exp = db.createTrail(chefA.id, {
      dishTitle: 'High Heat Garlic Test',
      outcome: 'experiment',
      score: 42,
      ratingLabel: 'Needs Tweaking',
      actionLog: ['[0:02] Set heat to High', '[0:40] Garlic burned'],
      hadBurntBits: true,
    });
    expect(exp.hadBurntBits).toBe(true);
    expect(db.listTrails(chefA.id)).toHaveLength(3);
  });
});
