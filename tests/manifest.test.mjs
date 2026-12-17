import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('no Rovo action or MCP tool can sign: only the four read/remediate/publish handlers are exposed', () => {
  const actionFns = [...manifest.matchAll(/function:\s*(\w+)/g)].map((m) => m[1]);
  assert.ok(actionFns.length >= 4);
  for (const fn of actionFns) assert.doesNotMatch(fn, /sign/i, `${fn} must not be a signing path`);
  assert.doesNotMatch(index, /recordEvidenceSignoff|recordSignoff/, 'index.js (Rovo/MCP handlers) must never import the signing function');
});

test('the app declares no external egress and no delete/admin scopes', () => {
  assert.doesNotMatch(manifest, /external:\s*\n\s*fetch/);
  assert.doesNotMatch(manifest, /delete:|manage:|admin:/i);
});
