import assert from 'node:assert/strict';
import test from 'node:test';
import endpoint from '../api/push-test.js';

test('private test uses the Vercel fetch entry and is unavailable on other origins',async()=>{
 assert.equal(typeof endpoint.fetch,'function');
 const response=await endpoint.fetch(new Request('https://unconfigured.invalid/api/push-test'));
 assert.equal(response.status,404);
});
