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
  assert.match(out.gateRule, /No project average is used/);
  assert.equal(out.counts.total, 1);
  assert.equal(out.blockingIssues.length, 1);
  assert.equal(out.blockingIssues[0].chainBroken, false);
  assert.equal(out.blockingIssues[0].breakGlassActive, false);
});

test('rovoCreateRemediation validates inputs and returns structured error when CREATE_ISSUES denied', async () => {
  const bad = await idx.rovoCreateRemediation({ issueKey: 'MVD-1' });
  assert.match(bad.error, /required/);
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { CREATE_ISSUES: { havePermission: false } } }));
  const denied = await idx.rovoCreateRemediation({ issueKey: 'MVD-1', controlName: 'QA Verification' });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /permission to create issues/);
});

test('rovoGenerateAuditPack validates inputs and returns structured error when ADMINISTER_PROJECTS denied', async () => {
  const bad = await idx.rovoGenerateAuditPack({});
  assert.match(bad.error, /specify a Jira project key/);
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: false } } }));
  const denied = await idx.rovoGenerateAuditPack({ projectKey: 'MVD' });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Only a Jira Project Administrator/);
});

test('rovoEvaluateIssue returns structured error instead of throwing on Jira 403/500', async () => {
  reset();
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(403, {}));
  const out = await idx.rovoEvaluateIssue({ issueKey: 'MVD-1' });
  assert.equal(out.ok, false);
  assert.ok(out.error.length > 0);
});

test('rovoEvaluateProject returns structured error on Jira search failure', async () => {
  reset();
  on('POST', /\/search\/jql$/, () => json(403, {}));
  const out = await idx.rovoEvaluateProject({ projectKey: 'MVD', fixVersion: 'v2.4' });
  assert.equal(out.ok, false);
  assert.ok(out.error.length > 0);
});

test('rovoSuggestSops searches approved Confluence SOPs for an issue without signing', async () => {
  on('GET', /\/wiki\/rest\/api\/content\/search/, () =>
    json(200, { results: [{ id: '101', title: 'SOP-04 Watchdog Verification', _links: { webui: '/spaces/QA/pages/101' } }] })
  );
  const out = await idx.rovoSuggestSops({ issueKey: 'MVD-1' });
  assert.equal(out.ok, true);
  assert.equal(out.issueKey, 'MVD-1');
  assert.equal(out.candidates.length, 1);
  assert.match(out.note, /human-only/);
});
