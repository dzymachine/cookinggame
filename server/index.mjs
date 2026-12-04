import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openKitchenDb } from './db.mjs';
import { validateCulinaryGraph } from '../src/sim/culinaryGraph.ts';

const DEFAULT_PORT = Number(process.env.API_PORT || 3001);
const DEFAULT_DB_PATH = process.env.KITCHEN_DB_PATH || undefined;
const DEFAULT_GRAPH_PATH = fileURLToPath(
  new URL('../src/sim/culinaryGraph.json', import.meta.url)
);

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 8 * 1024 * 1024) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

export function createApiServer({
  dbPath = DEFAULT_DB_PATH,
  graphPath = process.env.KITCHEN_GRAPH_PATH || DEFAULT_GRAPH_PATH,
  port = DEFAULT_PORT,
} = {}) {
  const db = openKitchenDb(dbPath);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://localhost:${port}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, db.getHealth());
      }

      if (req.method === 'GET' && pathname === '/api/dev/culinary-graph') {
        const raw = await fs.readFile(graphPath, 'utf8');
        const graph = JSON.parse(raw);
        return sendJson(res, 200, graph);
      }

      if (req.method === 'PUT' && pathname === '/api/dev/culinary-graph') {
        const body = await readJsonBody(req);
        const candidate =
          body &&
          typeof body === 'object' &&
          !Array.isArray(body) &&
          'graph' in body &&
          !('nodes' in body)
            ? body.graph
            : body;
        const validation = validateCulinaryGraph(candidate);
        if (!validation.valid) {
          return sendJson(res, 400, {
            valid: false,
            error: validation.errors[0] || 'Culinary graph validation failed.',
            errors: validation.errors,
          });
        }
        const formatted = `${JSON.stringify(candidate, null, 2)}\n`;
        await fs.writeFile(graphPath, formatted, 'utf8');
        return sendJson(res, 200, {
          ok: true,
          valid: true,
          errors: [],
          graph: candidate,
        });
      }

      if (req.method === 'GET' && pathname === '/api/auth/users') {
        return sendJson(res, 200, { users: db.listUsers() });
      }

      if (req.method === 'POST' && pathname === '/api/auth/dev-login') {
        const body = await readJsonBody(req);
        const session = db.devLogin(body);
        const stats = db.getUserStats(session.user.id);
        return sendJson(res, 200, { ...session, stats });
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const token = getBearerToken(req);
        db.logout(token);
        return sendJson(res, 200, { ok: true });
      }

      // Authenticated routes below
      const token = getBearerToken(req);
      const user = db.getUserByToken(token);
      if (!user) {
        return sendJson(res, 401, { error: 'Not signed in. Please complete Dev Login.' });
      }

      if (req.method === 'GET' && pathname === '/api/auth/me') {
        return sendJson(res, 200, { user, stats: db.getUserStats(user.id) });
      }

      if (req.method === 'GET' && pathname === '/api/recipes') {
        return sendJson(res, 200, { recipes: db.listRecipes(user.id) });
      }

      if (req.method === 'POST' && pathname === '/api/recipes') {
        const body = await readJsonBody(req);
        const created = db.createRecipe(user.id, body);
        return sendJson(res, 201, {
          ...created,
          stats: db.getUserStats(user.id),
        });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/recipes/')) {
        const id = decodeURIComponent(pathname.slice('/api/recipes/'.length));
        const deleted = db.deleteRecipe(user.id, id);
        return sendJson(res, deleted ? 200 : 404, {
          deleted,
          stats: db.getUserStats(user.id),
        });
      }

      if (req.method === 'GET' && pathname === '/api/trails') {
        return sendJson(res, 200, { trails: db.listTrails(user.id) });
      }

      if (req.method === 'POST' && pathname === '/api/trails') {
        const body = await readJsonBody(req);
        const trail = db.createTrail(user.id, body);
        return sendJson(res, 201, {
          trail,
          stats: db.getUserStats(user.id),
        });
      }

      return sendJson(res, 404, { error: `Unknown route: ${req.method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Unexpected server error' });
    }
  });

  server.on('close', () => {
    db.close();
  });

  return { server, db };
}

const isMainModule = (() => {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(path.resolve(process.argv[1])) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
})();

if (isMainModule) {
  const { server } = createApiServer();
  server.listen(DEFAULT_PORT, '127.0.0.1', () => {
    console.log(`[mise-api] SQLite API ready on http://127.0.0.1:${DEFAULT_PORT}`);
  });
}
