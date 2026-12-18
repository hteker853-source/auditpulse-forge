import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-module.mjs';

process.env.AUDITPULSE_SIGNING_KEY = 'k'.repeat(40);
const { mod: idx, mock } = await loadModule('src/index.js', 'index-rovo');
const { on, json, reset } = mock;

const ISSUE = {
  key: 'MVD-1',
  fields: {
    summary: 'Watchdog update',
    description: null,
    status: { name: 'In Progress' },
    labels: [],
    attachment: [],
    project: { key: 'MVD' },
    assignee: { accountId: 'dev-1', displayName: 'Dev' },
    reporter: { accountId: 'rep-1', displayName: 'Rep' },
    issuetype: { name: 'Task' },
  },
};

beforeEach(() => {
  reset();
  globalThis.__kvsMock.clear();
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/issue\/MVD-1\/remotelink/, () => json(200, []));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, ISSUE));
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(404, {}));
  on('POST', /\/search\/jql$/, () => json(200, { issues: [ISSUE] }));
});

test('rovoEvaluateIssue returns missingControls, chainBroken, and breakGlassActive', async () => {
  const missingKey = await idx.rovoEvaluateIssue({});
  assert.match(missingKey.error, /specify a Jira issue key/);
  const out = await idx.rovoEvaluateIssue({ issueKey: 'MVD-1' });
  assert.equal(out.issueKey, 'MVD-1');
  assert.equal(out.chainBroken, false);
  assert.equal(out.breakGlassActive, false);
  assert.ok(out.missingControls.length >= 4);
});

test('rovoEvaluateProject returns gateRule, counts, and blockingIssues with breakGlass/chainBroken fields', async () => {
  const missingKey = await idx.rovoEvaluateProject({});
  assert.match(missingKey.error, /specify a Jira project key/);
  const out = await idx.rovoEvaluateProject({ projectKey: 'MVD' });
  assert.equal(out.releaseGatePassed, false);
  assert.match(out.gateRule, /Average score never passes/);
  assert.equal(out.counts.total, 1);
  assert.equal(out.blockingIssues.length, 1);
  assert.equal(out.blockingIssues[0].chainBroken, false);
  assert.equal(out.blockingIssues[0].breakGlassActive, false);
});

test('rovoCreateRemediation validates inputs and enforces CREATE_ISSUES permission', async () => {
  const bad = await idx.rovoCreateRemediation({ issueKey: 'MVD-1' });
  assert.match(bad.error, /required/);
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { CREATE_ISSUES: { havePermission: false } } }));
  await assert.rejects(idx.rovoCreateRemediation({ issueKey: 'MVD-1', controlName: 'QA Verification' }), /permission to create issues/);
});

test('rovoGenerateAuditPack validates inputs and enforces ADMINISTER_PROJECTS permission', async () => {
  const bad = await idx.rovoGenerateAuditPack({});
  assert.match(bad.error, /specify a Jira project key/);
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: false } } }));
  await assert.rejects(idx.rovoGenerateAuditPack({ projectKey: 'MVD' }), /Only a Jira Project Administrator/);
});
