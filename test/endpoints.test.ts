import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicOrigin} from '../src/endpoints.js';
test('public endpoints permit a distinct HTTPS staging origin',()=>{
  assert.equal(publicOrigin('https://os-stg.dailey.cloud/', 'https://mcp.dailey.cloud'), 'https://os-stg.dailey.cloud');
  assert.equal(publicOrigin(undefined,'https://mcp.dailey.cloud'), 'https://mcp.dailey.cloud');
});
test('public endpoints reject insecure, credential-bearing and path-dependent discovery',()=>{
  for(const value of ['http://example.com','https://user:secret@example.com','https://example.com/mcp','https://example.com/?token=x','https://example.com/#x']) {
    assert.throws(()=>publicOrigin(value,'https://mcp.dailey.cloud'));
  }
});
