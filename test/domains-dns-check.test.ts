import { test } from 'node:test';
import assert from 'node:assert';

// A CNAME to the project address can verify and still not load, so the DNS
// check must only present the A records as expected.
test('dailey_domains dns_check expects A records, not a CNAME', async (t) => {
  t.mock.module('../src/api.js', {
    namedExports: {
      apiRequest: async () => ({ ok: true, status: 200, data: {
        domain: 'app.example.com', expected_cname: 'my-app.dailey.cloud', expected_a_records: ['192.0.2.1', '192.0.2.2'],
        actual_cname: ['old.example.net'], actual_a_records: [], matched: false, match_type: null, cloudflare_proxied: false, hint: 'h',
      } }),
      formatError: (res: any) => JSON.stringify(res),
      textResult: (text: string) => ({ content: [{ type: 'text' as const, text }] }),
      isValidProjectId: () => true,
      invalidProjectIdResult: (id: string) => ({ content: [{ type: 'text' as const, text: id }] }),
    },
  });
  const { registerDomainTools } = await import('../src/tools/domains.js?t=dns-check');
  let handler: (args: any) => Promise<{ content: Array<{ text: string }> }>;
  registerDomainTools({ tool: (_n: string, _d: string, _s: unknown, h: any) => { handler = h; } } as any);
  const text = (await handler!({ project_id: 'p', action: 'dns_check', domain: 'app.example.com' })).content[0].text;

  assert.match(text, /Expected A: +192\.0\.2\.1, 192\.0\.2\.2/);
  assert.match(text, /Actual CNAME: +old\.example\.net/);
  assert.doesNotMatch(text, /Expected CNAME|my-app\.dailey\.cloud/);
});
