const m = (globalThis.__kvsMock ||= new Map());
export const kvs = { get: async (k) => m.get(k), set: async (k, v, o) => { if (o?.keyPolicy === 'FAIL_IF_EXISTS' && m.has(k)) { const e = new Error('Key already exists'); e.code = 'KEY_ALREADY_EXISTS'; throw e; } m.set(k, v); }, delete: async (k) => { m.delete(k); } };
