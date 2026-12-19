import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('no Rovo action or MCP tool can sign or authorize break-glass: only the five read/remediate/publish handlers are exposed', () => {
  const actionFns = [...manifest.matchAll(/function:\s*(\w+)/g)].map((m) => m[1]);
  assert.ok(actionFns.length >= 5);
  for (const fn of actionFns) assert.doesNotMatch(fn, /sign|breakglass/i, `${fn} must not be a signing or break-glass path`);
  assert.doesNotMatch(index, /recordEvidenceSignoff|recordSignoff|recordBreakGlassOverride|recordBreakGlass/, 'index.js (Rovo/MCP handlers) must never import signing or break-glass functions');
});

test('the app declares no external egress and no delete/admin scopes', () => {
  assert.doesNotMatch(manifest, /external:\s*\n\s*fetch/);
  assert.doesNotMatch(manifest, /delete:|manage:|admin:/i);
});

test('single issue panel and single complianceEngine score source prevent duplicate panels or divergent scores', () => {
  const issuePanels = [...manifest.matchAll(/jira:issuePanel:/g)];
  assert.equal(issuePanels.length, 1, 'manifest.yml must declare exactly one jira:issuePanel section');
  const panelKeys = [...manifest.matchAll(/key:\s*auditpulse-issue-panel/g)];
  assert.equal(panelKeys.length, 1, 'manifest.yml must declare auditpulse-issue-panel exactly once');
  const clientSrc = readFileSync(new URL('../src/services/atlassianClient.js', import.meta.url), 'utf8');
  const evalCalls = [...clientSrc.matchAll(/evaluateIssue\(/g)];
  assert.equal(evalCalls.length, 1, 'atlassianClient.js must have a single evaluateIssue() call site');
});

test('workflow validator module key is unique and bound to validateRelease (must point to production env ARI in Jira workflows)', () => {
  const validators = [...manifest.matchAll(/jira:workflowValidator:/g)];
  assert.equal(validators.length, 1, 'manifest.yml must declare exactly one jira:workflowValidator section');
  const keys = [...manifest.matchAll(/key:\s*auditpulse-release-gate/g)];
  assert.equal(keys.length, 1, 'auditpulse-release-gate module key must appear exactly once');
  assert.match(manifest, /key:\s*auditpulse-release-gate[\s\S]{0,220}function:\s*validateRelease/);
});
