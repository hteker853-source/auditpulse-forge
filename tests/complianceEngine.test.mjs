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

console.log('ALL 11 STRICT AUDITPULSE COMPLIANCE ENGINE TESTS PASSED!');
