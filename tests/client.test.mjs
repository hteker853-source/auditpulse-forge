import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './helpers/load-client.mjs';

process.env.AUDITPULSE_SIGNING_KEY = 'k'.repeat(40);
const { client, mock } = await loadClient();
const { on, json, reset, state } = mock;

// A tiny fake Jira: one issue, one property store, a permission switch, a user.
let props, perms, assignee, history;
const ISSUE = () => ({ key: 'MVD-1', fields: { summary: 'Change X', description: null, status: { name: 'In Progress' }, labels: [], attachment: [], project: { key: 'MVD' }, assignee: assignee ? { accountId: assignee } : null } });
beforeEach(() => {
  reset(); globalThis.__kvsMock.clear(); props = null; perms = { ADMINISTER_PROJECTS: false, CREATE_ISSUES: true, EDIT_ISSUES: true }; assignee = 'u-dev'; history = []; state.user = { accountId: 'u-reviewer', displayName: 'Reviewer' };
  on('GET', /\/myself$/, () => json(200, state.user));
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/issue\/MVD-1\/remotelink/, () => json(200, []));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, ISSUE()));
  on('GET', /\/issue\/MVD-1\/properties\/auditpulse\.signoffs$/, () => (props ? json(200, { value: props }) : json(404, {})));
  on('PUT', /\/issue\/MVD-1\/properties\/auditpulse\.signoffs$/, (p, o) => { props = JSON.parse(o.body); return json(200, {}); });
  on('GET', /\/issue\/MVD-1\/changelog/, () => json(200, { values: history, isLast: true }));
  on('POST', /\/issue\/MVD-1\/comment$/, () => json(201, {}));
  on('GET', /\/mypermissions\?/, (p) => { const k = /permissions=(\w+)/.exec(p)[1]; return json(200, { permissions: { [k]: { havePermission: !!perms[k] } } }); });
});
const sign = (type = 'peer_review', extra = {}) => client.recordEvidenceSignoff('mvd-1', type, 'Reviewed the diff and the design.', extra);

test('a valid sign-off is stored as a sealed, chained record bound to the issue', async () => {
  await sign();
  assert.equal(props.records.length, 1);
  const r = props.records[0];
  assert.equal(r.issueKey, 'MVD-1'); assert.equal(r.seq, 1); assert.equal(r.prev, ''); assert.match(r.seal, /^[0-9a-f]{64}$/);
  assert.equal((await client.getIssueSignoffs('MVD-1')).length, 1);
});

test('segregation of duties: the assignee cannot sign their own change', async () => {
  assignee = 'u-reviewer';
  await assert.rejects(sign(), /Segregation of duties/);
  assert.equal(props, null);
});

test('input rules: short note, bad verdict, unknown type, missing QA reference, bad key', async () => {
  await assert.rejects(client.recordEvidenceSignoff('MVD-1', 'peer_review', 'short'), /at least 10/);
  await assert.rejects(sign('peer_review', { verdict: 'MAYBE' }), /PASS or FAIL/);
  await assert.rejects(client.recordEvidenceSignoff('MVD-1', 'magic', 'long enough note here'), /Unknown sign-off type/);
  await assert.rejects(sign('qa_verification'), /test report/);
  await assert.rejects(client.recordEvidenceSignoff('MVD-1" OR 1=1', 'peer_review', 'long enough note here'), /valid Jira issue key/);
});

test('lowering the safety class needs a project administrator; raising does not', async () => {
  await sign('risk_classification', { safetyClass: 'CLASS B' });
  await sign('risk_classification', { safetyClass: 'CLASS C' });
  await assert.rejects(sign('risk_classification', { safetyClass: 'CLASS A' }), /Only a project administrator/);
  perms.ADMINISTER_PROJECTS = true;
  await sign('risk_classification', { safetyClass: 'CLASS A' });
  assert.equal(props.records.at(-1).downgradeApproved, true);
});

test('tampering with the stored property: edited, moved or truncated-in-the-middle records are ignored', async () => {
  await sign(); await sign('qa_verification', { evidenceRef: 'TR-1' });
  props.records[0].verdict = 'FAIL';
  assert.deepEqual(await client.getIssueSignoffs('MVD-1'), []);
  props = null; globalThis.__kvsMock.clear(); await sign(); await sign('qa_verification', { evidenceRef: 'TR-1' });
  props.records.shift();
  assert.deepEqual(await client.getIssueSignoffs('MVD-1'), []);
});

test('a lost update is retried so a sign-off is never silently dropped', async () => {
  let first = true;
  state.handlers = state.handlers.filter((h) => !(h.method === 'PUT'));
  on('PUT', /properties\/auditpulse\.signoffs$/, (p, o) => { if (first) { first = false; return json(200, {}); } props = JSON.parse(o.body); return json(200, {}); });
  await sign();
  assert.equal(props.records.length, 1);
});

test('without a signing key nothing is signed and nothing is trusted', async () => {
  const k = process.env.AUDITPULSE_SIGNING_KEY; delete process.env.AUDITPULSE_SIGNING_KEY;
  try { await assert.rejects(sign(), /signing key is not configured/); } finally { process.env.AUDITPULSE_SIGNING_KEY = k; }
});

test('write actions check the caller\'s own permissions', async () => {
  perms.CREATE_ISSUES = false;
  await assert.rejects(client.createRemediationTask('MVD-1', 'QA Verification'), /permission to create issues/);
  await assert.rejects(client.publishConfluenceAuditPack('MVD'), /Only a Jira Project Administrator/);
  assert.equal(state.calls.some((c) => c.method === 'POST' && /\/issue$/.test(c.path)), false);
});

test('threshold: only a project admin may change it, and it is clamped', async () => {
  assert.equal(await client.getThreshold('MVD'), 100);
  await client.setThreshold('MVD', 90);
  assert.equal(await client.getThreshold('MVD'), 90);
  await client.setThreshold('MVD', 50);
  assert.equal(await client.getThreshold('MVD'), 85);
  await client.setThreshold('MVD', 150);
  assert.equal(await client.getThreshold('MVD'), 100);
});

test('foreign or malformed SOP links do not resolve to a page id', () => {
  const o = 'https://x.atlassian.net';
  assert.equal(client.samesitePageId('https://x.atlassian.net/wiki/spaces/A/pages/123/T', o), '123');
  assert.equal(client.samesitePageId('https://evil.example/wiki/spaces/A/pages/123/T', o), null);
  assert.equal(client.samesitePageId('https://x.atlassian.net/other/pages/123', o), null);
  assert.equal(client.samesitePageId('not a url', o), null);
});

test('rollback anchor: deleting the newest sign-off (a recent FAIL) makes the issue evidence be ignored', async () => {
  await sign(); await sign('qa_verification', { evidenceRef: 'TR-1', verdict: 'FAIL' });
  assert.equal((await client.getIssueSignoffs('MVD-1')).length, 2);
  props.records.pop();                                   // attacker removes the newest record directly in Jira
  assert.deepEqual(await client.getIssueSignoffs('MVD-1'), []);
});
test('rollback anchor does not disturb normal appends', async () => {
  await sign(); await sign('qa_verification', { evidenceRef: 'TR-1' }); await sign('risk_classification', { safetyClass: 'CLASS B' });
  assert.equal((await client.getIssueSignoffs('MVD-1')).length, 3);
});

test('a broken history is quarantined before a new sign-off, and the audit flags it', async () => {
  const quarantined = [];
  mock.on('PUT', /\/properties\/auditpulse\.signoffs\.quarantine$/, (p, o) => { quarantined.push(JSON.parse(o.body)); return json(200, {}); });
  mock.on('GET', /\/properties\/auditpulse\.signoffs\.quarantine$/, () => json(404, {}));
  await sign(); await sign('qa_verification', { evidenceRef: 'TR-1' });
  props.records[0].verdict = 'FAIL';                       // tamper
  const audit = await client.auditSingleIssue('MVD-1');
  assert.equal(audit.chainBroken, true);
  await assert.rejects(sign('peer_review'), /Only a Jira Project Administrator/);
  perms.ADMINISTER_PROJECTS = true;
  await sign('peer_review');                               // admin restarts chain after quarantine
  assert.equal(quarantined.length, 1); assert.equal(quarantined[0].entries[0].raw.length, 2);
  assert.equal(props.records.length, 1);                   // fresh chain
});

test('break-glass override requires project admin and >=30 char justification, sealed as v3', async () => {
  await assert.rejects(client.recordBreakGlassOverride('MVD-1', 'short'), /at least 30 characters/);
  await assert.rejects(client.recordBreakGlassOverride('MVD-1', 'Emergency hotfix for patient safety incident #42; post-release audit planned.'), /Only a Jira Project Administrator/);
  perms.ADMINISTER_PROJECTS = true;
  assignee = 'u-reviewer';
  await assert.rejects(client.recordBreakGlassOverride('MVD-1', 'Emergency hotfix for patient safety incident #42; post-release audit planned.'), /own assigned issue/);
  assignee = 'u-dev';
  const audit = await client.recordBreakGlassOverride('MVD-1', 'Emergency hotfix for patient safety incident #42; post-release audit planned.');
  assert.equal(audit.breakGlassActive, true);
  assert.equal(props.records.at(-1).type, 'break_glass');
  assert.equal(props.records.at(-1).v, 3);
});

test('read-only user without EDIT_ISSUES cannot record a sign-off', async () => {
  perms.EDIT_ISSUES = false;
  await assert.rejects(sign(), /Edit Issues permission/);
  assert.equal(props, null);
});

test('404 rollback-anchor bypass: deleting the sign-off property via REST triggers broken=true', async () => {
  await sign();
  props = null; // simulates HTTP DELETE on auditpulse.signoffs property
  const audit = await client.auditSingleIssue('MVD-1');
  assert.equal(audit.chainBroken, true);
  assert.deepEqual(audit.signoffs, []);
});

test('shared threshold: mirrors HMAC-sealed threshold to Jira anchor issue property so Confluence/MCP see it even with empty KVS', async () => {
  let projCfg = null;
  on('POST', /\/search\/jql$/, () => json(200, { issues: [{ key: 'MVD-1' }] }));
  on('PUT', /\/issue\/MVD-1\/properties\/auditpulse\.projectConfig$/, (p, o) => { projCfg = JSON.parse(o.body); return json(200, {}); });
  on('GET', /\/issue\/MVD-1\/properties\/auditpulse\.projectConfig$/, () => (projCfg ? json(200, { value: projCfg }) : json(404, {})));
  await client.setThreshold('MVD', 92);
  assert.equal(projCfg.releaseGateThreshold, 92);
  // Simulate Confluence installation where local KVS is empty: must still read 92 from sealed Jira anchor issue property
  globalThis.__kvsMock.clear();
  assert.equal(await client.getThreshold('MVD'), 92);
  // Tampered anchor property is ignored (falls back to 100)
  projCfg.releaseGateThreshold = 85;
  assert.equal(await client.getThreshold('MVD'), 100);
});

test('an author cannot review their own change by reassigning it first', async () => {
  history = [{ items: [{ field: 'assignee', from: 'u-reviewer', to: 'u-dev' }] }];
  await assert.rejects(sign(), /assignee of this change earlier/);
  assert.equal(props, null);
  await sign('risk_classification', { safetyClass: 'CLASS B' });
});

test('concurrent sign-offs are serialised: both records survive', async () => {
  await sign('risk_classification', { safetyClass: 'CLASS B' });
  await Promise.all([sign(), sign('qa_verification', { evidenceRef: 'TR-1', verdict: 'FAIL' })]);
  assert.deepEqual(props.records.map((r) => r.type).sort(), ['peer_review', 'qa_verification', 'risk_classification']);
  assert.equal((await client.getIssueSignoffs('MVD-1')).length, 3);
});

test('a write that lands between save and re-read never erases the history', async () => {
  await sign('qa_verification', { evidenceRef: 'TR-1', verdict: 'FAIL' });
  const other = structuredClone(props);
  state.handlers = state.handlers.filter((h) => h.method !== 'PUT');
  on('PUT', /properties\/auditpulse\.signoffs$/, () => { props = structuredClone(other); return json(200, {}); });
  await assert.rejects(sign(), /at the same moment/);
  assert.equal(props.records[0].verdict, 'FAIL');
});

test('a hand-added remediation label does not hide a change from the project gate', async () => {
  on('GET', /\/issue\/MVD-1\/properties\/auditpulse\.remediation$/, () => json(404, {}));
  on('POST', /\/search\/jql$/, (p, o) => json(200, { issues: /ORDER BY key ASC/.test(o.body) ? [{ ...ISSUE(), fields: { ...ISSUE().fields, labels: ['auditpulse-remediation'] } }] : [] }));
  const summary = await client.auditProject('MVD');
  assert.equal(summary.totalIssues, 1);
  assert.equal(summary.releaseGatePassed, false);
});

test('publishing to an unknown space fails instead of using another space', async () => {
  perms.ADMINISTER_PROJECTS = true;
  on('POST', /\/search\/jql$/, () => json(200, { issues: [] }));
  on('GET', /\/wiki\/api\/v2\/spaces\?limit=25$/, () => json(200, { results: [{ id: '1', key: 'PUB', name: 'Public' }] }));
  on('GET', /\/wiki\/api\/v2\/spaces\?keys=/, () => json(200, { results: [] }));
  await assert.rejects(client.publishConfluenceAuditPack('MVD', 'SECRET'), /was not found/);
  assert.equal(state.calls.some((c) => c.method === 'POST' && /\/wiki\/api\/v2\/pages$/.test(c.path)), false);
});

test('an earlier assignee cannot override the gate with break-glass', async () => {
  perms.ADMINISTER_PROJECTS = true;
  history = [{ items: [{ field: 'assignee', from: 'u-reviewer', to: 'u-dev' }] }];
  await assert.rejects(client.recordBreakGlassOverride('MVD-1', 'INC-1 urgent hotfix, review follows within a day'), /assignee of this change earlier/);
  assert.equal(props, null);
});

test('nothing is signed when the change moved after the signer opened it', async () => {
  await assert.rejects(sign('risk_classification', { safetyClass: 'CLASS B', reviewed: { fingerprint: 'c2:old', sopSnapshot: '' } }), /changed after you opened it/);
  assert.equal(props, null);
});
