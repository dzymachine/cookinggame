import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const AVATAR_PALETTE = [
  '#d9482a',
  '#25684b',
  '#d9822b',
  '#6c4f99',
  '#2c7a8c',
  '#b8486e',
];

function pickAvatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function openKitchenDb(dbPath = path.join(process.cwd(), 'data', 'mise_en_place.sqlite')) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      avatar_color TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_recipe_id TEXT,
      title TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      screenshot_data_url TEXT NOT NULL DEFAULT '',
      actual_log_json TEXT NOT NULL,
      real_life_recipe_json TEXT NOT NULL,
      evaluation_json TEXT NOT NULL,
      pantry_snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recipe_trails (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
      parent_recipe_id TEXT,
      dish_title TEXT NOT NULL,
      outcome TEXT NOT NULL,
      score INTEGER NOT NULL,
      rating_label TEXT NOT NULL,
      action_count INTEGER NOT NULL,
      action_log_json TEXT NOT NULL,
      macros_json TEXT NOT NULL,
      had_burnt_bits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_recipes_user ON recipes(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trails_user ON recipe_trails(user_id, created_at DESC);
  `);

  function mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      avatarColor: row.avatar_color,
      bio: row.bio,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    };
  }

  function mapRecipe(row) {
    return {
      id: row.id,
      userId: row.user_id,
      parentRecipeId: row.parent_recipe_id || undefined,
      title: row.title,
      tags: JSON.parse(row.tags_json),
      screenshotDataUrl: row.screenshot_data_url || '',
      actualLog: JSON.parse(row.actual_log_json),
      realLifeRecipe: JSON.parse(row.real_life_recipe_json),
      evaluation: JSON.parse(row.evaluation_json),
      pantrySnapshot: JSON.parse(row.pantry_snapshot_json),
      createdAt: row.created_at,
    };
  }

  function mapTrail(row) {
    return {
      id: row.id,
      userId: row.user_id,
      recipeId: row.recipe_id || undefined,
      parentRecipeId: row.parent_recipe_id || undefined,
      dishTitle: row.dish_title,
      outcome: row.outcome,
      score: row.score,
      ratingLabel: row.rating_label,
      actionCount: row.action_count,
      actionLog: JSON.parse(row.action_log_json),
      macros: JSON.parse(row.macros_json),
      hadBurntBits: Boolean(row.had_burnt_bits),
      createdAt: row.created_at,
    };
  }

  // Seed default Demo Chef profile if empty so first-time Dev Login is instant
  const existingCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (existingCount === 0) {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, display_name, avatar_color, bio, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'user_demo_chef',
      'chef_demo',
      'Chef Soleil',
      '#d9482a',
      'Creative kitchen tester experimenting with slow-caramelized sauces.',
      now,
      now
    );
  }

  return {
    close() {
      db.close();
    },

    getHealth() {
      const usersCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
      const recipesCount = db.prepare('SELECT COUNT(*) as c FROM recipes').get().c;
      const trailsCount = db.prepare('SELECT COUNT(*) as c FROM recipe_trails').get().c;
      return { ok: true, engine: 'node:sqlite', usersCount, recipesCount, trailsCount };
    },

    listUsers() {
      const rows = db
        .prepare('SELECT * FROM users ORDER BY last_login_at DESC LIMIT 20')
        .all();
      return rows.map(mapUser);
    },

    devLogin({ username, displayName }) {
      const cleanUsername = String(username || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
      if (!cleanUsername || cleanUsername.length < 2) {
        throw new Error('Username must be at least 2 letters or numbers.');
      }
      const now = new Date().toISOString();
      let row = db
        .prepare('SELECT * FROM users WHERE username = ?')
        .get(cleanUsername);

      if (!row) {
        const id = `user_${crypto.randomBytes(6).toString('hex')}`;
        const label = (displayName && String(displayName).trim()) || cleanUsername;
        const color = pickAvatarColor(cleanUsername);
        db.prepare(
          `INSERT INTO users (id, username, display_name, avatar_color, bio, created_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(id, cleanUsername, label, color, 'Home kitchen creative chef.', now, now);
        row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      } else {
        db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
        row = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
      }

      const token = `dev_${crypto.randomBytes(18).toString('hex')}`;
      db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(
        token,
        row.id,
        now
      );

      // Prune sessions older than 30 days and keep at most the 5 most recent per user
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND created_at < ?').run(row.id, cutoff);
      db.prepare(
        `DELETE FROM sessions
         WHERE user_id = ?
           AND token NOT IN (
             SELECT token FROM sessions
             WHERE user_id = ?
             ORDER BY created_at DESC, rowid DESC
             LIMIT 5
           )`
      ).run(row.id, row.id);

      return { token, user: mapUser(row) };
    },

    getUserByToken(token) {
      if (!token) return null;
      const row = db
        .prepare(
          `SELECT u.* FROM users u
           JOIN sessions s ON s.user_id = u.id
           WHERE s.token = ?`
        )
        .get(token);
      return mapUser(row);
    },

    getUserStats(userId) {
      const recipeCount = db
        .prepare('SELECT COUNT(*) as c FROM recipes WHERE user_id = ?')
        .get(userId).c;
      const trailStats = db
        .prepare(
          `SELECT COUNT(*) as c, COALESCE(ROUND(AVG(score)), 0) as avgScore, COALESCE(MAX(score), 0) as bestScore
           FROM recipe_trails WHERE user_id = ?`
        )
        .get(userId);
      return {
        recipeCount,
        trailCount: trailStats.c,
        avgScore: trailStats.avgScore,
        bestScore: trailStats.bestScore,
      };
    },

    logout(token) {
      if (!token) return;
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    },

    listRecipes(userId) {
      const rows = db
        .prepare('SELECT * FROM recipes WHERE user_id = ? ORDER BY created_at DESC')
        .all(userId);
      return rows.map(mapRecipe);
    },

    createRecipe(userId, payload) {
      const now = new Date().toISOString();
      const id = payload.id || `recipe_${crypto.randomBytes(6).toString('hex')}`;
      const parentRecipeId = payload.parentRecipeId || null;
      const title = String(payload.title || 'House Creation').trim() || 'House Creation';
      const tags = Array.isArray(payload.tags) ? payload.tags : [];
      const actualLog = Array.isArray(payload.actualLog) ? payload.actualLog : [];
      const realLifeRecipe = payload.realLifeRecipe || {
        prepTimeMin: 5,
        cookTimeMin: 5,
        servings: 2,
        ingredients: [],
        steps: [],
      };
      const evaluation = payload.evaluation || {
        macros: { calories: 0, proteinG: 0, fatG: 0, carbsG: 0, sugarG: 0, sodiumMg: 0 },
        flavor: { savory: 0, sweet: 0, salty: 0, acid: 0, bitter: 0, richness: 0 },
        score: 0,
        ratingLabel: 'Home Cook',
        chefNotes: [],
      };
      const pantrySnapshot = Array.isArray(payload.pantrySnapshot)
        ? payload.pantrySnapshot
        : [];
      const screenshotDataUrl = String(payload.screenshotDataUrl || '');

      db.prepare(
        `INSERT INTO recipes (
          id, user_id, parent_recipe_id, title, tags_json, screenshot_data_url,
          actual_log_json, real_life_recipe_json, evaluation_json, pantry_snapshot_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        userId,
        parentRecipeId,
        title,
        JSON.stringify(tags),
        screenshotDataUrl,
        JSON.stringify(actualLog),
        JSON.stringify(realLifeRecipe),
        JSON.stringify(evaluation),
        JSON.stringify(pantrySnapshot),
        now
      );

      // Automatically record linked recipe trail entry
      const trailId = `trail_${crypto.randomBytes(6).toString('hex')}`;
      db.prepare(
        `INSERT INTO recipe_trails (
          id, user_id, recipe_id, parent_recipe_id, dish_title, outcome,
          score, rating_label, action_count, action_log_json, macros_json, had_burnt_bits, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        trailId,
        userId,
        id,
        parentRecipeId,
        title,
        parentRecipeId ? 'forked' : 'saved',
        Math.round(evaluation.score ?? 0),
        String(evaluation.ratingLabel ?? 'Home Cook'),
        actualLog.length,
        JSON.stringify(actualLog),
        JSON.stringify(evaluation.macros ?? {}),
        payload.hadBurntBits ? 1 : 0,
        now
      );

      const savedRow = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
      const trailRow = db.prepare('SELECT * FROM recipe_trails WHERE id = ?').get(trailId);
      return { recipe: mapRecipe(savedRow), trail: mapTrail(trailRow) };
    },

    deleteRecipe(userId, recipeId) {
      const result = db
        .prepare('DELETE FROM recipes WHERE id = ? AND user_id = ?')
        .run(recipeId, userId);
      return result.changes > 0;
    },

    listTrails(userId) {
      const rows = db
        .prepare('SELECT * FROM recipe_trails WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
        .all(userId);
      return rows.map(mapTrail);
    },

    createTrail(userId, payload) {
      const now = new Date().toISOString();
      const id = `trail_${crypto.randomBytes(6).toString('hex')}`;
      const actionLog = Array.isArray(payload.actionLog) ? payload.actionLog : [];
      db.prepare(
        `INSERT INTO recipe_trails (
          id, user_id, recipe_id, parent_recipe_id, dish_title, outcome,
          score, rating_label, action_count, action_log_json, macros_json, had_burnt_bits, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        userId,
        payload.recipeId || null,
        payload.parentRecipeId || null,
        String(payload.dishTitle || 'Kitchen Experiment'),
        String(payload.outcome || 'experiment'),
        Math.round(payload.score ?? 0),
        String(payload.ratingLabel || 'Experiment'),
        actionLog.length,
        JSON.stringify(actionLog),
        JSON.stringify(payload.macros || {}),
        payload.hadBurntBits ? 1 : 0,
        now
      );
      const row = db.prepare('SELECT * FROM recipe_trails WHERE id = ?').get(id);
      return mapTrail(row);
    },
  };
}
