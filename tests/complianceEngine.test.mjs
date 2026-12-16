import assert from 'node:assert/strict';
import { evaluateIssue, aggregateProjectAudit } from '../src/services/complianceEngine.js';

function makeIssue(overrides = {}) {
  return {
    key: overrides.key || 'MED-1',
    fields: {
      summary: overrides.summary || 'Implement dual-channel occlusion pressure sensor watchdog',
      description:
        overrides.description ??
        'Safety Class: Class C (IEC 62304 Clause 5.5). Risk Reference: HAZ-042 Occlusion Detection Latency. Automated HIL verification planned.',
      labels: overrides.labels || ['iec-62304', 'class-c'],
      status: { name: overrides.status || 'In Progress' },
      priority: { name: 'High' },
      assignee: overrides.assignee || { accountId: 'user-author', displayName: 'Dev Engineer' },
      comment: { comments: overrides.comments || [] },
      subtasks: overrides.subtasks || [],
      attachment: overrides.attachment || [],
    },
  };
}

// 1. Fully compliant Class C issue scores 100 and AUDIT_READY
const fullPass = evaluateIssue({
  issue: makeIssue({
    comments: [
      { id: '1', author: { accountId: 'u2', displayName: 'Lead Eng' }, body: 'Peer Review Approved: failover timing verified.' },
      { id: '2', author: { accountId: 'u3', displayName: 'QA Lead' }, body: 'QA Verification Passed: HIL suite 120/120 green.' },
    ],
  }),
  remoteLinks: [{ object: { url: 'https://site.atlassian.net/wiki/spaces/MEDCOMP/pages/1', title: 'SOP-SW-014: Change Control' } }],
});
assert.equal(fullPass.score, 100);
assert.equal(fullPass.grade, 'AUDIT_READY');
assert.equal(fullPass.isClassC, true);

// 2. Negated phrases MUST NOT pass QA or Peer Review!
const negated = evaluateIssue({
  issue: makeIssue({
    key: 'MED-NEG',
    comments: [
      { id: '1', author: { displayName: 'Dev' }, body: 'Peer review requested — not approved yet.' },
      { id: '2', author: { displayName: 'QA' }, body: 'QA verification failed on boundary test #4; test report missing.' },
    ],
  }),
  remoteLinks: [],
});
assert.equal(negated.controls.find((c) => c.id === 'peer_review').passed, false);
assert.equal(negated.controls.find((c) => c.id === 'qa_verification').passed, false);

// 3. Generic /wiki/ link or AuditPulse Evidence Pack MUST NOT pass SOP linkage
const fakeLinks = evaluateIssue({
  issue: makeIssue({ key: 'MED-FAKE' }),
  remoteLinks: [
    { object: { url: 'https://site.atlassian.net/wiki/spaces/TEAM/pages/99', title: 'Team Lunch Notes' } },
    { object: { url: 'https://site.atlassian.net/wiki/spaces/MEDCOMP/pages/100', title: 'AuditPulse Evidence Pack — MED' } },
  ],
});
assert.equal(fakeLinks.controls.find((c) => c.id === 'sop_linkage').passed, false);

// 4. Generic attachment (e.g., screenshot.png) MUST NOT pass QA verification
const randomAttachment = evaluateIssue({
  issue: makeIssue({ key: 'MED-ATT', attachment: [{ filename: 'ui-mockup.png' }] }),
});
assert.equal(randomAttachment.controls.find((c) => c.id === 'qa_verification').passed, false);

// 5. Evidence attachment (e.g., QA-test-report.pdf) DOES pass QA verification
const realAttachment = evaluateIssue({
  issue: makeIssue({ key: 'MED-ATT2', attachment: [{ filename: 'QA-verification-report-v2.pdf' }] }),
});
assert.equal(realAttachment.controls.find((c) => c.id === 'qa_verification').passed, true);

// 6. Segregation of Duties: assignee CANNOT self-approve structured peer review
const selfApproved = evaluateIssue({
  issue: makeIssue({ key: 'MED-SOD', assignee: { accountId: 'user-author', displayName: 'Dev Engineer' } }),
  signoffs: [
    {
      type: 'peer_review',
      verdict: 'PASS',
      approverId: 'user-author',
      approverName: 'Dev Engineer',
      note: 'Looks good to me',
      timestamp: '2026-12-16T20:00:00Z',
    },
  ],
});
assert.equal(selfApproved.controls.find((c) => c.id === 'peer_review').passed, false);
assert.equal(selfApproved.controls.find((c) => c.id === 'peer_review').sodViolation, true);

// 7. Independent reviewer structured sign-off PASSES peer review
const independentReview = evaluateIssue({
  issue: makeIssue({ key: 'MED-SOD-OK', assignee: { accountId: 'user-author', displayName: 'Dev Engineer' } }),
  signoffs: [
    {
      type: 'peer_review',
      verdict: 'PASS',
      approverId: 'user-reviewer-2',
      approverName: 'Principal Reviewer',
      note: 'Independent static analysis verified',
      timestamp: '2026-12-16T20:00:00Z',
    },
  ],
});
assert.equal(independentReview.controls.find((c) => c.id === 'peer_review').passed, true);

// 8. Teamwork Graph MUST NOT inflate scores for unrelated issues
const unrelatedTwg = evaluateIssue({
  issue: makeIssue({ key: 'MED-TWG1', description: 'Short change description with no SOP reference mentioned at all in text.' }),
  remoteLinks: [],
  teamworkGraph: {
    status: 'connected',
    relatedPages: [{ id: '1', title: 'SOP-SW-014: Change Control', url: 'https://site/wiki/1' }],
    relatedIssues: [],
  },
});
assert.equal(unrelatedTwg.controls.find((c) => c.id === 'sop_linkage').passed, false);
assert.equal(unrelatedTwg.twgRecommendations.length, 1);

// 9. Teamwork Graph DOES match when issue explicitly references SOP-SW-014
const matchedTwg = evaluateIssue({
  issue: makeIssue({
    key: 'MED-TWG2',
    description: 'Safety Class: Class B change governed by SOP-SW-014 change control requirements and full testing.',
  }),
  remoteLinks: [],
  teamworkGraph: {
    status: 'connected',
    relatedPages: [{ id: '1', title: 'SOP-SW-014: Change Control', url: 'https://site/wiki/1' }],
    relatedIssues: [],
  },
});
assert.equal(matchedTwg.controls.find((c) => c.id === 'sop_linkage').passed, true);
assert.equal(matchedTwg.linkedSops[0].source, 'Teamwork Graph Match');

// 10. Strict Class C Release Gate: Class C with score 80 (missing QA) MUST BLOCK release gate!
const classCMissingQa = evaluateIssue({
  issue: makeIssue({
    key: 'MED-C80',
    labels: ['class-c'],
    comments: [{ id: '1', author: { displayName: 'Rev' }, body: 'Peer Review Approved by Principal.' }],
  }),
  remoteLinks: [{ object: { url: 'https://site.atlassian.net/wiki/spaces/MEDCOMP/pages/1', title: 'SOP-SW-014' } }],
});
assert.equal(classCMissingQa.score, 80);
assert.equal(classCMissingQa.grade, 'NEEDS_EVIDENCE');
const gateCheck = aggregateProjectAudit('MED', [fullPass, classCMissingQa], 85);
assert.equal(gateCheck.averageScore, 90);
assert.equal(gateCheck.releaseGatePassed, false);
assert.equal(gateCheck.unverifiedClassCCount, 1);

// 11. Unique SOP counting (same SOP linked on 2 issues counts as 1 unique SOP, not 2!)
assert.equal(gateCheck.uniqueSopCount, 1);

// 12. Adversarial SoD bypass via comment: assignee commenting "Peer review approved" MUST FAIL!
const sodCommentBypass = evaluateIssue({
  issue: makeIssue({
    key: 'MED-SOD-C',
    assignee: { accountId: 'acc-dev-1', displayName: 'Alice Dev' },
    comments: [{ id: '1', author: { accountId: 'acc-dev-1', displayName: 'Alice Dev' }, body: 'Peer review approved by me.' }],
  }),
});
assert.equal(sodCommentBypass.controls.find((c) => c.id === 'peer_review').passed, false);
assert.equal(sodCommentBypass.controls.find((c) => c.id === 'peer_review').sodViolation, true);

// 13. Adversarial Class C downgrade: structured sign-off "Class A" MUST NOT downgrade existing class-c label!
const classCDowngrade = evaluateIssue({
  issue: makeIssue({ key: 'MED-DOWN', labels: ['class-c'] }),
  signoffs: [{ type: 'risk_classification', verdict: 'PASS', safetyClass: 'CLASS A', approverId: 'acc-1', approverName: 'User', timestamp: '2026-12-16T20:00:00Z', note: 'Trying downgrade' }],
});
assert.equal(classCDowngrade.safetyClass, 'CLASS C');
assert.equal(classCDowngrade.isClassC, true);

// 14. Adversarial QA failure phrase: "Test suite executed, 14 tests did not pass" MUST FAIL!
const didNotPassQa = evaluateIssue({
  issue: makeIssue({
    key: 'MED-FAIL14',
    comments: [{ id: '1', author: { accountId: 'acc-qa', displayName: 'QA' }, body: 'Test suite executed, 14 tests did not pass.' }],
  }),
});
assert.equal(didNotPassQa.controls.find((c) => c.id === 'qa_verification').passed, false);

// 15. Legitimate zero-failure QA phrase: "QA verification passed, 0 failed" MUST PASS!
const zeroFailQa = evaluateIssue({
  issue: makeIssue({
    key: 'MED-ZERO0',
    comments: [{ id: '1', author: { accountId: 'acc-qa', displayName: 'QA' }, body: 'QA verification passed, 0 failed across 142 cases.' }],
  }),
});
assert.equal(zeroFailQa.controls.find((c) => c.id === 'qa_verification').passed, true);

// 16. Adversarial SOP spoofing: non-wiki URL titled "sop-lunch" or "Sophie" MUST NOT pass!
const fakeSop = evaluateIssue({
  issue: makeIssue({ key: 'MED-FAKESOP' }),
  remoteLinks: [
    { object: { url: 'https://example.com/lunch', title: 'sop-lunch menu' } },
    { object: { url: 'https://site.atlassian.net/wiki/spaces/TEAM/pages/99', title: 'Sophie onboarding notes' } },
  ],
});
assert.equal(fakeSop.controls.find((c) => c.id === 'sop_linkage').passed, false);

// 17. Adversarial filename spoofing: "latest-contest.png" MUST NOT pass QA!
const fakeAttach = evaluateIssue({
  issue: makeIssue({ key: 'MED-FAKEATT', attachment: [{ filename: 'latest-contest.png' }] }),
});
assert.equal(fakeAttach.controls.find((c) => c.id === 'qa_verification').passed, false);

// 18. Adversarial prose class match: "Refactor the base class a bit" MUST NOT trigger Class A!
const proseClass = evaluateIssue({
  issue: makeIssue({
    key: 'MED-PROSE',
    labels: [],
    summary: 'Refactor the base class a bit for cleaner imports',
    description: 'Refactor the base class a bit across our utility modules to reduce circular dependencies in the build.',
  }),
});
assert.equal(proseClass.safetyClass, 'UNCLASSIFIED');
assert.equal(proseClass.controls.find((c) => c.id === 'risk_classification').passed, false);

console.log('ALL 18 STRICT & ADVERSARIAL AUDITPULSE COMPLIANCE ENGINE TESTS PASSED!');
