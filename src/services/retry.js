// Wraps a Forge API client so transient failures (HTTP 429/502/503/504, or a thrown network/timeout error)
// are retried a few times with a short, bounded backoff. Writes are retried too; every write in AuditPulse
// is idempotent (property PUT replaces, task creation is de-duplicated by search first).
const RETRYABLE = new Set([429, 502, 503, 504]);
const MAX_TRIES = 3;
const MAX_WAIT_MS = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function waitFor(res, attempt) {
  const ra = Number(res?.headers?.get?.('retry-after'));
  const base = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 300 * 2 ** attempt;
  return Math.min(base, MAX_WAIT_MS);
}

async function attemptWithRetry(fn, sleepFn) {
  let last;
  for (let i = 0; i < MAX_TRIES; i++) {
    try {
      const res = await fn();
      if (!RETRYABLE.has(res.status) || i === MAX_TRIES - 1) return res;
      last = res;
      await sleepFn(waitFor(res, i));
    } catch (e) {
      if (i === MAX_TRIES - 1) throw e;
      await sleepFn(300 * 2 ** i);
    }
  }
  return last;
}

const isIdempotentRequest = (path, opts) => {
  const method = String(opts?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'PUT' || method === 'HEAD' || method === 'OPTIONS') return true;
  // Jira JQL search uses POST solely to avoid URL length limits and is strictly read-only.
  const urlStr = typeof path === 'string' ? path : String(path?.value_ || path?.value || '');
  return method === 'POST' && /\/search\/jql\b/.test(urlStr);
};

export function withRetry(client, sleepFn = sleep) {
  return {
    requestJira: (path, opts) =>
      isIdempotentRequest(path, opts)
        ? attemptWithRetry(() => client.requestJira(path, opts), sleepFn)
        : client.requestJira(path, opts),
    requestConfluence: (path, opts) =>
      isIdempotentRequest(path, opts)
        ? attemptWithRetry(() => client.requestConfluence(path, opts), sleepFn)
        : client.requestConfluence(path, opts),
  };
}
