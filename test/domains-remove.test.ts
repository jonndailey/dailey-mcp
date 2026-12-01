import { test } from 'node:test';
import assert from 'node:assert';

// Regression coverage for 2026-12-01: `dailey_domains remove` always failed with
// "Error (400): hostname is required" because apiRequest dropped the body on
// DELETE. The tool now sends the hostname in the query string AND the body, and
// apiRequest sends DELETE bodies.

const PID = 'c59a028c-5739-4b99-bda5-d26c8bb04af4';

function makeFakeServer() {
  const handlers = new Map<string, (args: any) => Promise<{ content: Array<{ type: 'text'; text: string }> }>>();
  const server = {
    tool: (name: string, _desc: string, _schema: unknown, h: (args: any) => any) => {
      handlers.set(name, h);
    },
  };
  return { server, getHandler: (name: string) => handlers.get(name)! };
}

test('dailey_domains remove sends the hostname in the query string and the body', async (t) => {
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  t.mock.module('../src/api.js', {
    namedExports: {
      apiRequest: async (method: string, path: string, body?: any) => {
        calls.push({ method, path, body });
        return { ok: true, status: 200, data: { deleted: true } };
      },
      formatError: (res: any) => JSON.stringify(res),
      textResult: (text: string) => ({ content: [{ type: 'text' as const, text }] }),
      isValidProjectId: () => true,
      invalidProjectIdResult: (id: string) => ({ content: [{ type: 'text' as const, text: `invalid project id: ${id}` }] }),
    },
  });

  const { registerDomainTools } = await import('../src/tools/domains.js?t=remove');
  const { server, getHandler } = makeFakeServer();
  registerDomainTools(server as any);

  const result = await getHandler('dailey_domains')({ project_id: PID, action: 'remove', domain: 'old.example.com' });

  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].method, 'DELETE');
  assert.strictEqual(calls[0].path, `/projects/${PID}/domains?hostname=old.example.com`);
  assert.deepStrictEqual(calls[0].body, { hostname: 'old.example.com' });
  assert.match(result.content[0].text, /old\.example\.com removed/);
});

test('apiRequest sends the JSON body on DELETE', async (t) => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ deleted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  process.env.DAILEY_API_TOKEN = process.env.DAILEY_API_TOKEN || 'test-token';

  const { apiRequest } = await import('../src/api.js?t=delete-body');
  const res = await apiRequest('DELETE', `/projects/${PID}/domains`, { hostname: 'old.example.com' });

  assert.strictEqual(res.ok, true);
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].init.method, 'DELETE');
  assert.strictEqual(seen[0].init.body, JSON.stringify({ hostname: 'old.example.com' }));
});
