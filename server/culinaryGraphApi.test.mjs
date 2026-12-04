import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiServer } from './index.mjs';

describe('Dev Culinary Graph API (/api/dev/culinary-graph)', () => {
  let tmpDir;
  let graphPath;
  let server;
  let baseUrl;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-graph-api-'));
    graphPath = path.join(tmpDir, 'culinaryGraph.json');
    fs.copyFileSync(
      path.resolve(process.cwd(), 'src/sim/culinaryGraph.json'),
      graphPath
    );

    const created = createApiServer({
      dbPath: ':memory:',
      graphPath,
      port: 0,
    });
    server = created.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves culinaryGraph.json on GET, rejects cycles with HTTP 400 on PUT, and writes valid updates to disk', async () => {
    const getRes = await fetch(`${baseUrl}/api/dev/culinary-graph`);
    expect(getRes.status).toBe(200);
    const graph = await getRes.json();
    expect(graph.nodes.map((n) => n.id)).toContain('egg:omelette');

    // Attempt PUT with cycle: must return 400 and leave file untouched
    const beforeRaw = fs.readFileSync(graphPath, 'utf8');
    const cyclicGraph = {
      ...graph,
      formEdges: [
        ...graph.formEdges,
        {
          id: 'bad_cycle',
          defId: 'egg',
          fromForm: 'whisked',
          toForm: 'intact',
          trigger: 'stir',
          minWhiskProgress: 0.2,
        },
      ],
    };

    const badRes = await fetch(`${baseUrl}/api/dev/culinary-graph`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cyclicGraph),
    });
    expect(badRes.status).toBe(400);
    const badBody = await badRes.json();
    expect(badBody.valid).toBe(false);
    expect(badBody.errors.some((e) => e.includes('Cycle detected'))).toBe(true);
    expect(fs.readFileSync(graphPath, 'utf8')).toBe(beforeRaw);

    // Valid edit succeeds with HTTP 200 and writes formatted JSON to disk
    const updatedGraph = {
      ...graph,
      dishTransformRules: graph.dishTransformRules.map((r) =>
        r.id === 'omelette' ? { ...r, scoreBonus: 9 } : r
      ),
    };
    const okRes = await fetch(`${baseUrl}/api/dev/culinary-graph`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedGraph),
    });
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.valid).toBe(true);

    const written = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
    expect(
      written.dishTransformRules.find((r) => r.id === 'omelette').scoreBonus
    ).toBe(9);
  });
});
