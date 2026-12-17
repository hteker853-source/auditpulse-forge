// Minimal in-memory stand-in for @forge/api: routes are matched by regex, calls are recorded.
export const state = (globalThis.__forgeMock ||= { calls: [], handlers: [], user: { accountId: "u-reviewer", displayName: "Reviewer" } });
export const route = (s, ...v) => s.reduce((a, p, i) => a + p + (i < v.length ? String(v[i]) : ''), '');
export const reset = () => { state.calls = []; state.handlers = []; };
export const on = (method, re, fn) => state.handlers.push({ method, re, fn });
const respond = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body, text: async () => JSON.stringify(body) });
export const json = respond;
const call = (who) => async (path, opts = {}) => {
  const method = opts.method || 'GET';
  state.calls.push({ who, method, path, body: opts.body });
  const h = state.handlers.find((x) => x.method === method && x.re.test(path));
  if (!h) return respond(404, {});
  return h.fn(path, opts, who);
};
const api = { asUser: () => ({ requestJira: call('user'), requestConfluence: call('user') }), asApp: () => ({ requestJira: call('app'), requestConfluence: call('app') }) };
export default api;
