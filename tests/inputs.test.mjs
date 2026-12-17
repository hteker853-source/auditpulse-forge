import test from 'node:test';
import assert from 'node:assert/strict';
import { normIssueKey, normProjectKey, cleanText, clampThreshold } from '../src/services/inputs.js';

test('issue and project keys are normalised and strictly validated', () => {
  assert.equal(normIssueKey(' mvd-7 '), 'MVD-7');
  assert.equal(normProjectKey('mvd'), 'MVD');
  for (const bad of ['', null, 'MVD', 'MVD-', '7-MVD', 'MVD-7" OR project is not EMPTY', 'M VD-1', "MVD-1'; DROP", 'A-1'.repeat(10)]) {
    assert.throws(() => normIssueKey(bad), /valid Jira issue key/, String(bad));
  }
  for (const bad of ['', 'M', 'MVD" OR 1=1', 'MVD-1', '../x']) assert.throws(() => normProjectKey(bad), /valid Jira project key/, bad);
});

test('threshold is clamped to 85..100 and NaN falls back to 100', () => {
  assert.equal(clampThreshold(NaN), 100); assert.equal(clampThreshold('abc'), 100); assert.equal(clampThreshold(undefined), 100);
  assert.equal(clampThreshold(50), 85); assert.equal(clampThreshold(150), 100); assert.equal(clampThreshold(92.6), 93);
});

test('cleanText strips control characters and caps the length', () => {
  assert.equal(cleanText('a\u0000b\nc', 10), 'a b c');
  assert.equal(cleanText('x'.repeat(500), 20).length, 20);
  assert.equal(cleanText(null), '');
});
