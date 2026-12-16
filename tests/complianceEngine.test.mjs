import assert from 'node:assert/strict';
import { evaluateIssue, aggregateProjectAudit } from '../src/services/complianceEngine.js';

// Test 1: Fully compliant Class C issue scores 100 and AUDIT_READY
const compliantIssue = {
  key: 'MED-1',
  fields: {
    summary: 'Implement dual-channel occlusion pressure sensor watchdog',
    description: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Safety Class: Class C (IEC 62304 Clause 5.5). Risk Reference: HAZ-042 Occlusion Detection Latency. Full hardware-in-the-loop verification planned.',
            },
          ],
        },
      ],
    },
    labels: ['iec-62304', 'class-c', 'qa-verified'],
    status: { name: 'Done' },
    priority: { name: 'High' },
    comment: {
      comments: [
        {
          id: '1',
          author: { displayName: 'Lead Engineer' },
          body: 'Peer Review Approved: Static analysis and failover timing verified.',
        },
        {
          id: '2',
          author: { displayName: 'QA Lead' },
          body: 'QA Verification Passed: HIL suite 120/120 green.',
        },
      ],
    },
    subtasks: [],
    attachment: [],
  },
};

const res1 = evaluateIssue({
  issue: compliantIssue,
  remoteLinks: [{ object: { url: 'https://site.atlassian.net/wiki/spaces/MEDCOMP/pages/1', title: 'SOP-SW-014' } }],
});
assert.equal(res1.score, 100);
assert.equal(res1.grade, 'AUDIT_READY');
assert.equal(res1.missingControls.length, 0);

// Test 2: Incomplete issue is BLOCKED with exact missing controls
const blockedIssue = {
  key: 'MED-3',
  fields: {
    summary: 'Modify insulin bolus dose-rate safety ceiling algorithm',
    description: 'Adjust ceiling from 25 to 20 U/hr.',
    labels: ['release-2.4'],
    status: { name: 'In Progress' },
    comment: { comments: [] },
    subtasks: [],
    attachment: [],
  },
};
const res2 = evaluateIssue({ issue: blockedIssue, remoteLinks: [] });
assert.equal(res2.score, 0);
assert.equal(res2.grade, 'BLOCKED');
assert.equal(res2.missingControls.length, 5);

// Test 3: Teamwork Graph Confluence page satisfies SOP linkage control
const res3 = evaluateIssue({
  issue: blockedIssue,
  remoteLinks: [],
  teamworkGraph: {
    status: 'connected',
    relatedPages: [{ id: '99', title: 'SOP-SW-014: Change Control', url: 'https://site.atlassian.net/wiki/pages/99' }],
    relatedIssues: [],
  },
});
assert.equal(res3.score, 25);
assert.equal(res3.linkedSops.length, 1);
assert.equal(res3.linkedSops[0].source, 'Teamwork Graph');

// Test 4: Project aggregation blocks release gate when any issue is BLOCKED
const agg = aggregateProjectAudit('MED', [res1, res2], 85);
assert.equal(agg.totalIssues, 2);
assert.equal(agg.averageScore, 50);
assert.equal(agg.releaseGatePassed, false);
assert.equal(agg.blockedCount, 1);

console.log('ALL 4 AUDITPULSE COMPLIANCE ENGINE TESTS PASSED!');
