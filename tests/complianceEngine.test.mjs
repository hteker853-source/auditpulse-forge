import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIssue, aggregateProjectAudit, changeFingerprint, legacyFingerprint, fpMatches, resolveSafetyClass } from '../src/services/complianceEngine.js';

const issue = (over = {}) => ({
  key: over.key || 'MED-1',
  fields: {
    summary: 'Dual-channel occlusion watchdog',
    description: over.description ?? 'Replace the single pressure watchdog with a dual-channel design to close hazard HAZ-042.',
    labels: over.labels || [],
    assignee: over.assignee === undefined ? { accountId: 'author', displayName: 'Ada' } : over.assignee,
    comment: { comments: over.comments || [] },
    subtasks: over.subtasks || [],
    attachment: over.attachment || [],
  },
});

const sign = (target, type, extra = {}) => ({
  type,
  verdict: 'PASS',
  approverId: type === 'qa_verification' ? 'qa' : 'lead',
  approverName: type === 'qa_verification' ? 'Quinn' : 'Lee',
  note: 'Reviewed and accepted.',
  evidenceRef: type === 'qa_verification' ? 'HIL run 491' : '',
  safetyClass: type === 'risk_classification' ? 'CLASS C' : '',
  timestamp: '2026-12-17T10:00:00Z',
  fingerprint: changeFingerprint(target),
  ...extra,
});

const sop = [{ id: '10', title: 'SOP-SW-014 Change Control', url: 'https://x.atlassian.net/wiki/10', labels: ['approved-sop'] }];
const allSigned = (i) => [sign(i, 'risk_classification'), sign(i, 'peer_review'), sign(i, 'qa_verification')];
const run = (i, over = {}) => evaluateIssue({ issue: i, signoffs: allSigned(i), linkedPages: sop, ...over });
const control = (r, id) => r.controls.find((c) => c.id === id);

test('fully evidenced Class C change is audit ready', () => {
  const r = run(issue());
  assert.equal(r.score, 100);
  assert.equal(r.grade, 'AUDIT_READY');
});

test('free text, attachments and sub-task titles never pass a control', () => {
  const i = issue({
    comments: ['Peer review approved', 'QA verification passed', 'This was never approved by security'].map((body) => ({ author: { accountId: 'x' }, body })),
    attachment: [{ filename: 'QA-verification-report.pdf' }, { filename: 'verification-failed.log' }],
    subtasks: [{ key: 'MED-9', fields: { summary: 'Peer review not done', status: { name: 'Done' } } }],
  });
  const r = evaluateIssue({ issue: i, linkedPages: sop });
  assert.equal(control(r, 'peer_review').passed, false);
  assert.equal(control(r, 'qa_verification').passed, false);
  assert.equal(control(r, 'risk_classification').passed, false);
});

test('a later FAIL revokes an earlier PASS and blocks', () => {
  const i = issue();
  const r = evaluateIssue({ issue: i, linkedPages: sop, signoffs: [...allSigned(i), sign(i, 'qa_verification', { verdict: 'FAIL' })] });
  assert.equal(control(r, 'qa_verification').passed, false);
  assert.equal(r.grade, 'BLOCKED');
});

test('editing the change after approval voids the signatures', () => {
  const before = issue();
  const after = issue({ description: 'Now also rewrites the dose calculation module, which nobody has reviewed at all.' });
  const r = evaluateIssue({ issue: after, linkedPages: sop, signoffs: allSigned(before) });
  assert.equal(control(r, 'peer_review').passed, false);
  assert.match(control(r, 'peer_review').evidence, /void/);
});

test('assignee cannot approve their own change, peer or QA', () => {
  const i = issue();
  for (const type of ['peer_review', 'qa_verification']) {
    const r = evaluateIssue({ issue: i, linkedPages: sop, signoffs: [...allSigned(i), sign(i, type, { approverId: 'author' })] });
    assert.equal(control(r, type).passed, false);
    assert.equal(r.grade, 'BLOCKED');
  }
});

test('unassigned change cannot show independence', () => {
  assert.equal(control(run(issue({ assignee: null })), 'peer_review').passed, false);
});

test('Class C needs two different reviewers', () => {
  const i = issue();
  const r = evaluateIssue({ issue: i, linkedPages: sop, signoffs: [...allSigned(i), sign(i, 'qa_verification', { approverId: 'lead' })] });
  assert.equal(control(r, 'qa_verification').passed, false);
});

test('QA without a named test report does not pass', () => {
  const i = issue();
  const r = evaluateIssue({ issue: i, linkedPages: sop, signoffs: [...allSigned(i), sign(i, 'qa_verification', { evidenceRef: '  ' })] });
  assert.equal(control(r, 'qa_verification').passed, false);
});

test('a linked page only counts when it carries an SOP label', () => {
  const r = run(issue(), { linkedPages: [{ id: '2', title: 'SOP-LUNCH-01', labels: [] }] });
  assert.equal(control(r, 'sop_linkage').passed, false);
});

test('Class C is never downgraded without an approved downgrade', () => {
  const c = { type: 'risk_classification', safetyClass: 'CLASS C' };
  const a = { type: 'risk_classification', safetyClass: 'CLASS A' };
  assert.equal(resolveSafetyClass([c, a]), 'CLASS C');
  assert.equal(resolveSafetyClass([a], ['class-c']), 'CLASS C');
  assert.equal(resolveSafetyClass([c, { ...a, downgradeApproved: true }], ['class-c']), 'CLASS A');
});

test('prose never sets a safety class', () => {
  assert.equal(evaluateIssue({ issue: issue({ description: 'Refactor the base class a bit, safety class C mentioned in passing here.' }) }).safetyClass, 'UNCLASSIFIED');
});

test('release gate fails if any single change is not ready, whatever the average', () => {
  const good = run(issue());
  const bad = evaluateIssue({ issue: issue({ key: 'MED-2' }) });
  const g = aggregateProjectAudit('MED', [good, good, good, good, good, good, good, good, good, bad]);
  assert.equal(g.releaseGatePassed, false);
  assert.match(g.releaseGateReason, /MED-2/);
  assert.equal(aggregateProjectAudit('MED', [good]).releaseGatePassed, true);
  assert.equal(aggregateProjectAudit('MED', []).releaseGatePassed, false);
});

test('suggested pages never add to the score', () => {
  const r = evaluateIssue({ issue: issue(), relatedPages: [{ id: '5', title: 'SOP-QA-001' }] });
  assert.equal(control(r, 'sop_linkage').passed, false);
  assert.equal(r.suggestedPages.length, 1);
});

test('four-eyes: peer review and QA by the same person never pass, for every safety class', () => {
  const i = issue({ labels: [] });
  const same = [sign(i, 'risk_classification', { safetyClass: 'CLASS B' }), sign(i, 'peer_review', { approverId: 'x', approverName: 'X' }), sign(i, 'qa_verification', { approverId: 'x', approverName: 'X' })];
  const r = evaluateIssue({ issue: i, signoffs: same, linkedPages: sop });
  assert.notEqual(r.grade, 'AUDIT_READY');
  assert.match(control(r, 'qa_verification').evidence, /two different people/);
});

test('records from the sample-data loader count only on issues labelled auditpulse-demo', () => {
  const plain = issue({ labels: [] });
  const demo = allSigned(plain).map((r) => ({ ...r, demo: true }));
  assert.notEqual(evaluateIssue({ issue: plain, signoffs: demo, linkedPages: sop }).grade, 'AUDIT_READY');
  const labelled = issue({ labels: ['auditpulse-demo'] });
  const demo2 = allSigned(labelled).map((r) => ({ ...r, demo: true }));
  assert.equal(evaluateIssue({ issue: labelled, signoffs: demo2, linkedPages: sop }).grade, 'AUDIT_READY');
});

test('v3 sign-offs are voided when a linked approved SOP version changes or is added after signing', () => {
  const i = issue();
  const sopV1 = [{ id: '1', title: 'SOP-1', url: 'https://x/wiki/pages/1', labels: ['approved-sop'], version: 1 }];
  const sopV2 = [{ id: '1', title: 'SOP-1', url: 'https://x/wiki/pages/1', labels: ['approved-sop'], version: 2 }];
  const s = allSigned(i).map((r) => ({ ...r, v: 3, sopSnapshot: '1:v1' }));
  assert.equal(evaluateIssue({ issue: i, signoffs: s, linkedPages: sopV1 }).grade, 'AUDIT_READY');
  const afterUpdate = evaluateIssue({ issue: i, signoffs: s, linkedPages: sopV2 });
  assert.notEqual(afterUpdate.grade, 'AUDIT_READY');
  assert.match(control(afterUpdate, 'peer_review').evidence, /changed version/);
  // Signed before any SOP was linked (empty sopSnapshot ""), then SOP linked afterward -> must void
  const preSop = allSigned(i).map((r) => ({ ...r, v: 3, sopSnapshot: '' }));
  const afterLink = evaluateIssue({ issue: i, signoffs: preSop, linkedPages: sopV1 });
  assert.notEqual(afterLink.grade, 'AUDIT_READY');
  assert.match(control(afterLink, 'peer_review').evidence, /changed version/);
});

test('emergency break-glass override enforces 24h TTL, non-self SoD, and voids on edit', () => {
  const i = issue();
  const nowIso = new Date().toISOString();
  const bg = { type: 'break_glass', verdict: 'OVERRIDE', approverId: 'admin1', approverName: 'Admin', note: 'SEV-1 hotfix for infusion pump watchdog; post-release review tracked in MED-99.', fingerprint: changeFingerprint(i), timestamp: nowIso, v: 3, sopSnapshot: '' };
  const r = evaluateIssue({ issue: i, signoffs: [bg], linkedPages: [] });
  assert.equal(r.breakGlassActive, true);
  assert.notEqual(r.grade, 'AUDIT_READY');
  assert.ok(r.score < 100);
  // Editing the issue invalidates the break-glass override
  const edited = issue({ description: 'Tampered description after break-glass override was recorded for this issue.' });
  assert.equal(evaluateIssue({ issue: edited, signoffs: [bg], linkedPages: [] }).breakGlassActive, false);
  // Expired (>24h) break-glass override does not pass
  const expired = { ...bg, timestamp: new Date(Date.now() - 25 * 3600 * 1000).toISOString() };
  assert.equal(evaluateIssue({ issue: i, signoffs: [expired], linkedPages: [] }).breakGlassActive, false);
  // Unassigned issue cannot use break-glass (prevents unassigning own issue to self-bypass)
  assert.equal(evaluateIssue({ issue: issue({ assignee: null }), signoffs: [bg], linkedPages: [] }).breakGlassActive, false);
});

test('a FAIL recorded after a break-glass override revokes the override', () => {
  const i = issue();
  const bg = sign(i, 'break_glass', { verdict: 'OVERRIDE', approverId: 'admin', timestamp: new Date().toISOString() });
  const open = evaluateIssue({ issue: i, signoffs: [bg], linkedPages: sop });
  assert.equal(open.breakGlassActive, true);
  const failed = evaluateIssue({ issue: i, signoffs: [bg, sign(i, 'qa_verification', { verdict: 'FAIL' })], linkedPages: sop });
  assert.equal(failed.breakGlassActive, false);
});

test('the fingerprint covers link targets and media, ignores editor ids, and old text-only signatures still match', () => {
  const doc = (href, localId) => ({ fields: { summary: 's', description: { type: 'doc', content: [{ type: 'paragraph', attrs: { localId }, content: [{ type: 'text', text: 'spec', marks: [{ type: 'link', attrs: { href } }] }] }] } } });
  const a = doc('https://example.test/v1', 'x');
  assert.notEqual(changeFingerprint(a), changeFingerprint(doc('https://example.test/v2', 'x')));
  assert.equal(changeFingerprint(a), changeFingerprint(doc('https://example.test/v1', 'y')));
  assert.equal(fpMatches(legacyFingerprint(a), changeFingerprint(a), legacyFingerprint(a)), true);
  assert.equal(fpMatches(changeFingerprint(a), changeFingerprint(doc('https://example.test/v2', 'x')), legacyFingerprint(a)), false);
});
