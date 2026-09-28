import { test } from 'node:test';
import assert from 'node:assert/strict';

const PID = 'c4e22ca1-506c-4f4b-b574-34b51bfbd7c2';
for (const failure of ['none', 'create', 'deploy'] as const) {
  test(`image deploy: ${failure === 'none' ? 'accepted build' : failure + ' failure'}`, async (t) => {
    const calls: Array<{ method: string; path: string; body: any }> = [];
    t.mock.module('../src/api.js', { namedExports: {
      apiRequest: async (method: string, path: string, body: any) => {
        calls.push({ method, path, body });
        if (path === '/projects') {
          assert.equal(body.auto_deploy, false, 'creation must not start a competing build');
          return failure === 'create'
          ? { ok: false, status: 402, data: { error: 'capacity_exceeded' } }
          : { ok: true, data: { id: PID, name: 'Studio', slug: 'studio' } };
        }
        assert.equal(path, '/deploys', 'must use the account-authorized deploy endpoint');
        assert.deepEqual(body, { project_id: PID });
        return failure === 'deploy'
          ? { ok: false, status: 429, data: { error: 'deploy_rate_limit' } }
          : { ok: true, status: 202, data: { build_id: 'queued-build' } };
      },
      formatError: (r: any) => r.data.error,
      textResult: (text: string) => ({ content: [{ type: 'text', text }] }),
      isValidProjectId: () => true,
      invalidProjectIdResult: () => undefined,
    } });
    const { registerImageTools } = await import(`../src/tools/images.js?case=${failure}`);
    const handlers = new Map();
    registerImageTools({ tool: (name: string, _desc: any, _schema: any, handler: any) => handlers.set(name, handler) } as any);
    const output = await handlers.get('dailey_run_image')({ image: 'nginx:alpine', name: 'Studio' });
    const text = output.content[0].text;
    if (failure === 'create') {
      assert.equal(calls.length, 1);
      assert.match(text, /capacity_exceeded/);
    } else if (failure === 'deploy') {
      assert.match(text, /Deployment did not start/);
      assert.match(text, /deploy_rate_limit/);
      assert.match(text, new RegExp(`dailey_deploy with project_id=${PID}`));
      assert.doesNotMatch(text, /Deployed nginx|Deployment started/);
    } else {
      assert.match(text, /Deployment started/);
      assert.match(text, /queued-build/);
      assert.doesNotMatch(text, /^Deployed /);
    }
  });
}

test('image analysis uses the supported project analysis endpoint', async (t) => {
  t.mock.module('../src/api.js', { namedExports: {
    apiRequest: async (method: string, path: string, body: any) => {
      assert.equal(method, 'POST');
      assert.equal(path, '/projects/analyze');
      assert.deepEqual(body, { repo_url: 'nginx:alpine' });
      return { ok: true, data: { _isDockerImage: true, image: { port: 80 }, database: { needed: false } } };
    },
    formatError: () => 'failed',
    textResult: (text: string) => ({ content: [{ type: 'text', text }] }),
    isValidProjectId: () => true,
    invalidProjectIdResult: () => undefined,
  } });
  const { registerImageTools } = await import('../src/tools/images.js?case=analysis');
  const handlers = new Map();
  registerImageTools({ tool: (name: string, _desc: any, _schema: any, handler: any) => handlers.set(name, handler) } as any);
  const result = await handlers.get('dailey_inspect_image')({ image: 'nginx:alpine' });
  assert.match(result.content[0].text, /Ready to deploy/);
});
