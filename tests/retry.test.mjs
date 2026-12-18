import test from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, waitFor } from '../src/services/retry.js';

const res = (status, retryAfter) => ({ status, ok: status < 300, headers: { get: (h) => (h === 'retry-after' ? retryAfter : null) } });
const seq = (...items) => { let i = 0; const calls = []; return { calls, fn: async (...a) => { calls.push(a); const x = items[Math.min(i++, items.length - 1)]; if (x instanceof Error) throw x; return x; } }; };
const noSleep = async () => {};

test('429 then 200 is retried and succeeds', async () => {
  const s = seq(res(429), res(200));
  const r = await withRetry({ requestJira: s.fn, requestConfluence: s.fn }, noSleep).requestJira('/x');
  assert.equal(r.status, 200); assert.equal(s.calls.length, 2);
});
test('a persistent 503 gives up after 3 tries and returns the last response (caller decides)', async () => {
  const s = seq(res(503));
  const r = await withRetry({ requestJira: s.fn, requestConfluence: s.fn }, noSleep).requestConfluence('/x');
  assert.equal(r.status, 503); assert.equal(s.calls.length, 3);
});
test('a thrown network error is retried, then re-thrown when it persists', async () => {
  const s = seq(new Error('ETIMEDOUT'), res(200));
  assert.equal((await withRetry({ requestJira: s.fn }, noSleep).requestJira('/x')).status, 200);
  const t = seq(new Error('ETIMEDOUT'));
  await assert.rejects(withRetry({ requestJira: t.fn }, noSleep).requestJira('/x'), /ETIMEDOUT/);
  assert.equal(t.calls.length, 3);
});
test('client errors (400, 403, 404) are never retried', async () => {
  for (const code of [400, 403, 404]) {
    const s = seq(res(code));
    assert.equal((await withRetry({ requestJira: s.fn }, noSleep).requestJira('/x')).status, code); assert.equal(s.calls.length, 1);
  }
});
test('non-idempotent POST requests are never retried on 503 (prevents duplicate comments/issues/pages)', async () => {
  let calls = 0;
  const client = withRetry({
    requestJira: async () => { calls++; return { status: 503 }; },
    requestConfluence: async () => { calls++; return { status: 503 }; },
  }, async () => {});
  const res = await client.requestJira('/rest/api/3/issue/MVD-1/comment', { method: 'POST' });
  assert.equal(res.status, 503);
  assert.equal(calls, 1);
  // Read-only JQL search POST is still retried
  let jqlCalls = 0;
  const c2 = withRetry({
    requestJira: async () => { jqlCalls++; return jqlCalls < 2 ? { status: 503 } : { status: 200 }; },
    requestConfluence: async () => ({ status: 200 }),
  }, async () => {});
  const res2 = await c2.requestJira('/rest/api/3/search/jql', { method: 'POST' });
  assert.equal(res2.status, 200);
  assert.equal(jqlCalls, 2);
});

test('Retry-After is honoured but capped at 2 s; default backoff doubles', () => {
  assert.equal(waitFor(res(429, '1'), 0), 1000);
  assert.equal(waitFor(res(429, '120'), 0), 2000);
  assert.equal(waitFor(res(429), 0), 300); assert.equal(waitFor(res(429), 1), 600);
});
