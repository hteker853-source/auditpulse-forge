import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-module.mjs';

process.env.AUDITPULSE_SIGNING_KEY = 'k'.repeat(40);
const { mod: v, mock } = await loadModule('src/validator.js', 'validator');
const { mod: r } = await loadModule('src/resolvers/index.js', 'resolvers');
const { on, json, reset } = mock;
const ISSUE = { key: 'MVD-1', fields: { summary: 'Change X', description: null, status: { name: 'In Progress' }, labels: [], attachment: [], project: { key: 'MVD' }, assignee: null, issuetype: { name: 'Task' } } };
beforeEach(() => {
  reset();
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/issue\/MVD-1\/remotelink/, () => json(200, []));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, ISSUE));
});

test('validator: an issue without evidence is refused with a readable message', async () => {
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(404, {}));
  const out = await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.equal(out.result, false);
  assert.match(out.errorMessage, /AuditPulse release gate: MVD-1 is not audit ready/);
});
test('validator fails closed when Jira cannot be read', async () => {
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(500, {}));
  const out = await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.equal(out.result, false); assert.match(out.errorMessage, /blocked/);
});
test('validator fails closed for a malformed issue key', async () => {
  const out = await v.validateReleaseTransition({ issue: { key: 'x" OR 1=1' } });
  assert.equal(out.result, false);
});
test('validator retries a transient 503 on the evidence read before deciding', async () => {
  let n = 0;
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => (n++ === 0 ? json(503, {}) : json(404, {})));
  const out = await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.match(out.errorMessage, /not audit ready/); assert.ok(n >= 2);
});
test('resolver getIssueAudit without any issue key answers with an error, not a crash', async () => {
  assert.deepEqual(await r.handler.getIssueAudit({ context: {}, payload: {} }), { error: 'No Jira issue key found in context.' });
});
test('resolvers reject incomplete payloads', async () => {
  await assert.rejects(r.handler.linkSop({ context: {}, payload: { issueKey: 'MVD-1' } }), /Missing issueKey or sopUrl/);
  await assert.rejects(r.handler.recordSignoff({ context: {}, payload: {} }), /Missing issueKey or evidenceType/);
  await assert.rejects(r.handler.createRemediationTask({ context: {}, payload: { issueKey: 'MVD-1' } }), /Missing issueKey or controlName/);
});
test('saveProjectConfig is refused for non-administrators', async () => {
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: false } } }));
  await assert.rejects(r.handler.saveProjectConfig({ context: {}, payload: { projectKey: 'MVD', releaseGateThreshold: 90 } }), /Only Jira Project Administrators/);
});
test('getMacroMatrix returns a readable error instead of throwing on bad access', async () => {
  on('POST', /\/search\/jql/, () => json(403, {}));
  const out = await r.handler.getMacroMatrix({ payload: { projectKey: 'mvd' } });
  assert.match(out.error, /403/);
});

test('validator allows transition when a valid break-glass override is sealed for the issue', async () => {
  const { sealChain } = await import('../src/services/seal.js');
  const { changeFingerprint } = await import('../src/services/complianceEngine.js');
  reset();
  const assignedIssue = { ...ISSUE, fields: { ...ISSUE.fields, assignee: { accountId: 'dev-1', displayName: 'Dev' } } };
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/issue\/MVD-1\/remotelink/, () => json(200, []));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, assignedIssue));
  const rec = {
    id: 'bg1', type: 'break_glass', verdict: 'OVERRIDE', safetyClass: '', downgradeApproved: false,
    evidenceRef: 'EMERGENCY_BREAK_GLASS', approverId: 'admin-1', approverName: 'Admin',
    note: 'SEV-1 hotfix for clinical alert service; post-release verification in MVD-99.',
    fingerprint: changeFingerprint(assignedIssue), timestamp: new Date().toISOString(),
    v: 3, assigneeAtSign: 'dev-1', reporterAtSign: null, sopSnapshot: '',
  };
  const sealed = sealChain('MVD-1', [rec], process.env.AUDITPULSE_SIGNING_KEY, 'k1', 'https://x.atlassian.net');
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(200, { value: { records: sealed } }));
  const out = await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.equal(out.result, true);
});

test('panel getIssueAudit and releaseGateValidator report the exact same score for the same issue', async () => {
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(404, {}));
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: false } } }));
  const panelOut = await r.handler.getIssueAudit({ context: { extension: { issue: { key: 'MVD-1' } } }, payload: {} });
  const gateOut = await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.equal(gateOut.result, false);
  assert.ok(typeof panelOut.score === 'number');
  assert.match(gateOut.errorMessage, new RegExp(`\\(${panelOut.score}/100\\)`), `Validator message "${gateOut.errorMessage}" must report panel score (${panelOut.score}/100)`);
});

test('Jira-only reviewer without Confluence access sees the same SOP, valid sign-offs (80/100), and passes gate after signing Peer Review', async () => {
  const { sealChain } = await import('../src/services/seal.js');
  const { changeFingerprint } = await import('../src/services/complianceEngine.js');
  reset();
  const med2 = {
    key: 'MED-2',
    fields: {
      summary: 'Upgrade TLS 1.3 cipher suite',
      description: 'Detailed regulatory change justification exceeding sixty characters to satisfy SOC 2 CC8.1 and ISO 27001 A.8.32.',
      status: { name: 'Backlog' },
      labels: ['class-b'],
      attachment: [],
      project: { key: 'MED' },
      assignee: { accountId: 'dev-1', displayName: 'Developer' },
      reporter: { accountId: 'pm-1', displayName: 'Product Manager' },
      issuetype: { name: 'Task' },
    },
  };
  const fp = changeFingerprint(med2);
  let storedRecords = sealChain('MED-2', [
    {
      id: 'r1', type: 'risk_classification', verdict: 'PASS', safetyClass: 'CLASS B', downgradeApproved: false,
      evidenceRef: '', approverId: 'owner-1', approverName: 'Owner', note: 'Assessed as Class B.',
      fingerprint: fp, timestamp: new Date().toISOString(), v: 3, assigneeAtSign: 'dev-1', reporterAtSign: 'pm-1', sopSnapshot: '524289:v1',
    },
    {
      id: 'r2', type: 'qa_verification', verdict: 'PASS', safetyClass: '', downgradeApproved: false,
      evidenceRef: 'TLS-SCAN-2026', approverId: 'owner-1', approverName: 'Owner', note: 'TLS 1.3 scan passed.',
      fingerprint: fp, timestamp: new Date().toISOString(), v: 3, assigneeAtSign: 'dev-1', reporterAtSign: 'pm-1', sopSnapshot: '524289:v1',
    },
  ], process.env.AUDITPULSE_SIGNING_KEY, 'k1', 'https://x.atlassian.net');

  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/myself$/, () => json(200, { accountId: 'reviewer-2', displayName: 'Second Signer' }));
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { EDIT_ISSUES: { havePermission: true }, ADMINISTER_PROJECTS: { havePermission: false } } }));
  on('GET', /\/issue\/MED-2\?fields=/, () => json(200, med2));
  on('GET', /\/issue\/MED-2\/remotelink/, () => json(200, [{ object: { url: 'https://x.atlassian.net/wiki/spaces/MEDCOMP/pages/524289/SOP-SEC-008', title: 'SOP-SEC-008' } }]));
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(200, { value: { records: storedRecords } }));
  on('PUT', /\/properties\/auditpulse\.signoffs$/, (_p, opts) => { storedRecords = JSON.parse(opts.body).records; return json(200, {}); });
  on('GET', /\/issue\/MED-2\/changelog/, () => json(200, { values: [], isLast: true }));
  on('POST', /\/issue\/MED-2\/comment$/, () => json(201, { id: 'c1' }));
  // Simulate Jira-only reviewer: asUser Confluence calls return 403/404, while asApp succeeds
  on('GET', /\/wiki\/api\/v2\/pages\/524289\/labels$/, (_p, _o, who) =>
    who === 'user' ? json(403, {}) : json(200, { results: [{ name: 'approved-sop' }] })
  );
  on('GET', /\/wiki\/api\/v2\/pages\/524289$/, (_p, _o, who) =>
    who === 'user' ? json(404, {}) : json(200, { id: '524289', title: 'Secret Confluence Title', status: 'current', version: { number: 1 }, _links: { webui: '/spaces/MEDCOMP/pages/524289' } })
  );

  // Before Peer Review: panel (asUser) and gate (asApp) both see 80/100 and ONLY Independent Peer Review missing
  const panelBefore = await r.handler.getIssueAudit({ context: { extension: { issue: { key: 'MED-2' } }, accountId: 'reviewer-2' }, payload: {} });
  const gateBefore = await v.validateReleaseTransition({ issue: { key: 'MED-2' } });
  assert.equal(panelBefore.score, 80);
  // A page the viewer cannot read in Confluence shows the Jira remote link label + page id, never the Confluence-only title
  assert.equal(panelBefore.linkedSops[0].title, 'SOP-SEC-008 — Restricted procedure (page 524289)');
  assert.doesNotMatch(panelBefore.linkedSops[0].title, /Secret Confluence Title/);
  const sopControl = panelBefore.controls.find((c) => c.id === 'sop_linkage');
  assert.match(sopControl.evidence, /SOP-SEC-008/);
  assert.match(sopControl.evidence, /page 524289/);
  assert.deepEqual(panelBefore.missingControls.map((c) => c.name), ['Independent Peer Review']);
  assert.equal(gateBefore.result, false);
  assert.match(gateBefore.errorMessage, /\(80\/100\)/);

  // Second reviewer signs Independent Peer Review -> binds sopSnapshot 524289:v1 -> 100/100 -> gate allows Done
  const afterSign = await r.handler.recordSignoff({
    context: { extension: { issue: { key: 'MED-2' } }, accountId: 'reviewer-2' },
    payload: { evidenceType: 'peer_review', verdict: 'PASS', note: 'Verified TLS 1.3 cipher suite, SOP linkage, risk class, and QA scan.' },
  });
  assert.equal(afterSign.score, 100);
  assert.equal(afterSign.grade, 'AUDIT_READY');
  assert.equal(storedRecords.at(-1).sopSnapshot, '524289:v1');

  const gateAfter = await v.validateReleaseTransition({ issue: { key: 'MED-2' } });
  assert.equal(gateAfter.result, true);
});

test('safety class source is signed risk_classification (then class-[abc] label, never description prose); admin downgrade to CLASS B preserves Peer Review & QA at 100/100', async () => {
  const { evaluateIssue, resolveSafetyClass, changeFingerprint } = await import('../src/services/complianceEngine.js');
  const issue = {
    key: 'MED-2',
    fields: {
      summary: 'Upgrade TLS 1.3 cipher suite',
      description: 'Safety Class: Class B (IEC 62304). Transport encryption hardening with detailed regulatory rationale.',
      status: { name: 'Backlog' },
      labels: ['class-b'],
      assignee: { accountId: 'dev-1', displayName: 'Dev' },
      reporter: { accountId: 'pm-1', displayName: 'Product Manager' },
    },
  };
  const fp = changeFingerprint(issue);
  const linkedPages = [{ id: '524289', title: 'SOP-SEC-008', url: 'https://x.atlassian.net/wiki/524289', version: 1, labels: ['approved-sop'] }];
  const baseSignoffs = [
    { id: '1', type: 'risk_classification', verdict: 'PASS', safetyClass: 'CLASS C', downgradeApproved: false, approverId: 'owner-1', approverName: 'Owner', note: 'Initial C.', fingerprint: fp, timestamp: '2026-12-19T18:00:00Z', v: 3, sopSnapshot: '524289:v1' },
    { id: '2', type: 'qa_verification', verdict: 'PASS', evidenceRef: 'TLS-SCAN', approverId: 'owner-1', approverName: 'Owner', note: 'TLS 1.3 scan passed.', fingerprint: fp, timestamp: '2026-12-19T18:05:00Z', v: 3, sopSnapshot: '524289:v1' },
    { id: '3', type: 'peer_review', verdict: 'PASS', approverId: 'reviewer-2', approverName: 'Second Signer', note: 'Independent peer review verified.', fingerprint: fp, timestamp: '2026-12-19T18:10:00Z', v: 3, sopSnapshot: '524289:v1' },
  ];
  // Signed CLASS C overrides class-b label and description prose
  assert.equal(resolveSafetyClass(baseSignoffs, issue.fields.labels), 'CLASS C');
  // Project Admin downgrade to CLASS B aligns panel with label/description without voiding QA or Peer Review
  const withDowngrade = [
    ...baseSignoffs,
    { id: '4', type: 'risk_classification', verdict: 'PASS', safetyClass: 'CLASS B', downgradeApproved: true, approverId: 'owner-1', approverName: 'Owner', note: 'Aligned to Class B per SEC-019.', fingerprint: fp, timestamp: '2026-12-19T22:30:00Z', v: 3, sopSnapshot: '524289:v1' },
  ];
  const audit = evaluateIssue({ issue, signoffs: withDowngrade, linkedPages, threshold: 100 });
  assert.equal(audit.safetyClass, 'CLASS B');
  assert.equal(audit.score, 100);
  assert.equal(audit.grade, 'AUDIT_READY');
  assert.equal(audit.missingControls.length, 0);
});

test('validator (useAsApp=true) does not issue redundant double Confluence calls on a genuinely missing 404 SOP page', async () => {
  reset();
  let pageCalls = 0;
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, ISSUE));
  on('GET', /\/issue\/MVD-1\/remotelink/, () => json(200, [{ object: { url: 'https://x.atlassian.net/wiki/spaces/MED/pages/99999/Deleted', title: 'Deleted' } }]));
  on('GET', /\/properties\/auditpulse\.signoffs$/, () => json(404, {}));
  on('GET', /\/wiki\/api\/v2\/pages\/99999$/, () => { pageCalls++; return json(404, {}); });
  on('GET', /\/wiki\/api\/v2\/pages\/99999\/labels$/, () => json(404, {}));
  await v.validateReleaseTransition({ issue: { key: 'MVD-1' } });
  assert.equal(pageCalls, 1, 'asApp validator must not retry a 404 page a second time as asApp');
});

test('resolveSafetyClass ignores FAIL risk_classification verdicts and break-glass fails closed on malformed NaN timestamp', async () => {
  const { evaluateIssue, resolveSafetyClass, changeFingerprint } = await import('../src/services/complianceEngine.js');
  const issue = { ...ISSUE, fields: { ...ISSUE.fields, labels: ['class-c'], assignee: { accountId: 'dev-1' } } };
  const fp = changeFingerprint(issue);
  const failDowngrade = [{ id: '1', type: 'risk_classification', verdict: 'FAIL', safetyClass: 'CLASS A', downgradeApproved: true, approverId: 'admin-1', fingerprint: fp, timestamp: new Date().toISOString(), v: 3, sopSnapshot: '' }];
  assert.equal(resolveSafetyClass(failDowngrade, ['class-c']), 'CLASS C');
  const badBg = [{ id: '2', type: 'break_glass', verdict: 'OVERRIDE', approverId: 'admin-1', approverName: 'Admin', note: 'x'.repeat(40), fingerprint: fp, timestamp: 'not-a-valid-date', v: 3, assigneeAtSign: 'dev-1', sopSnapshot: '' }];
  const audit = evaluateIssue({ issue, signoffs: badBg, linkedPages: [], threshold: 100 });
  assert.equal(audit.breakGlassActive, false, 'Malformed NaN break-glass timestamp must fail closed');
});

test('recordBreakGlass rejects unassigned issues so an unusable override is never written', async () => {
  on('GET', /\/myself$/, () => json(200, { accountId: 'admin-1', displayName: 'Admin' }));
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: true } } }));
  await assert.rejects(
    r.handler.recordBreakGlass({ context: { extension: { issue: { key: 'MVD-1' } } }, payload: { justification: 'SEV-1 urgent hotfix with post-release verification tracked in MVD-99.' } }),
    /Assign the issue/
  );
});

test('linkSop rejects same-origin non-Confluence URLs (e.g., Jira issue links)', async () => {
  await assert.rejects(
    r.handler.linkSop({ context: { extension: { issue: { key: 'MVD-1' } } }, payload: { sopUrl: 'https://x.atlassian.net/browse/MVD-2', sopTitle: 'Not a Confluence page' } }),
    /Confluence page/
  );
});

test('the gate never traps a sub-task, such as the remediation item the app creates itself', async () => {
  on('GET', /\/issue\/MVD-9\?fields=summary/, () => json(200, { fields: { issuetype: { subtask: true }, labels: [] } }));
  on('GET', /\/issue\/MVD-9\/changelog/, () => json(200, { isLast: true, values: [] }));
  assert.deepEqual(await v.validateReleaseTransition({ issue: { key: 'MVD-9' } }), { result: true });
});

test('a change converted into a sub-task stays inside the gate', async () => {
  on('GET', /\/issue\/MVD-11\?fields=summary/, () => json(200, { fields: { issuetype: { subtask: true }, labels: [] } }));
  on('GET', /\/issue\/MVD-11\/changelog/, () => json(200, { isLast: true, values: [{ items: [{ field: 'issuetype', fromString: 'Story', toString: 'Sub-task' }] }] }));
  const out = await v.validateReleaseTransition({ issue: { key: 'MVD-11' } });
  assert.equal(out.result, false);
});

test('the reporter cannot review their own change, even when someone else is the assignee', async () => {
  const { evaluateIssue, changeFingerprint } = await import('../src/services/complianceEngine.js');
  const issue = { ...ISSUE, fields: { ...ISSUE.fields, assignee: { accountId: 'dev-1' }, reporter: { accountId: 'author-1' } } };
  const sign = (type, approverId) => ({ id: type, type, verdict: 'PASS', evidenceRef: 'RUN-1', approverId, approverName: approverId, note: 'Reviewed carefully.', fingerprint: changeFingerprint(issue), timestamp: new Date().toISOString(), v: 3, assigneeAtSign: 'dev-1', reporterAtSign: 'author-1', sopSnapshot: '' });
  const own = evaluateIssue({ issue, signoffs: [sign('peer_review', 'author-1'), sign('qa_verification', 'qa-1')], linkedPages: [], threshold: 90 });
  const peer = own.controls.find((c) => c.id === 'peer_review');
  assert.equal(peer.passed, false);
  assert.match(peer.evidence, /reported this change/);
  // Changing the reporter field afterwards does not rescue the signature.
  const moved = { ...issue, fields: { ...issue.fields, reporter: { accountId: 'other-1' } } };
  assert.equal(evaluateIssue({ issue: moved, signoffs: [sign('peer_review', 'author-1')], linkedPages: [], threshold: 90 }).controls.find((c) => c.id === 'peer_review').passed, false);
});

test('the sign-off resolver refuses the reporter, and an account that was the reporter earlier', async () => {
  reset();
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/myself$/, () => json(200, { accountId: 'author-1', displayName: 'Author' }));
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { EDIT_ISSUES: { havePermission: true } } }));
  const call = () => r.handler.recordSignoff({ context: { extension: { issue: { key: 'MVD-1' } } }, payload: { evidenceType: 'peer_review', note: 'Reviewed the whole change.' } });
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, { ...ISSUE, fields: { ...ISSUE.fields, reporter: { accountId: 'author-1' } } }));
  await assert.rejects(call(), /reporter cannot sign off/);
  reset();
  on('GET', /\/serverInfo$/, () => json(200, { baseUrl: 'https://x.atlassian.net' }));
  on('GET', /\/myself$/, () => json(200, { accountId: 'author-1', displayName: 'Author' }));
  on('GET', /\/mypermissions\?/, () => json(200, { permissions: { EDIT_ISSUES: { havePermission: true } } }));
  on('GET', /\/issue\/MVD-1\?fields=/, () => json(200, { ...ISSUE, fields: { ...ISSUE.fields, reporter: { accountId: 'other-1' } } }));
  on('GET', /\/issue\/MVD-1\/changelog/, () => json(200, { isLast: true, values: [{ items: [{ field: 'reporter', from: 'author-1', to: 'other-1' }] }] }));
  await assert.rejects(call(), /reporter or an assignee of this change earlier/);
});
