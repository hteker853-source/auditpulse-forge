import test from 'node:test';
import assert from 'node:assert/strict';
import { sealRecord, verifyRecord } from '../src/services/seal.js';

const KEY = 'k'.repeat(40);
const rec = () => ({
  id: 'r1', type: 'peer_review', verdict: 'PASS', safetyClass: '', downgradeApproved: false, evidenceRef: '',
  approverId: '712020:abc', approverName: 'Real Reviewer', note: 'Reviewed the diff and design.',
  fingerprint: 'abcd1234abcd1234', timestamp: '2026-12-17T10:00:00.000Z',
});
const sealed = (r = rec()) => ({ ...r, seal: sealRecord(r, KEY) });

test('a sealed record verifies, also after a JSON round trip', () => {
  assert.equal(verifyRecord(JSON.parse(JSON.stringify(sealed())), KEY), true);
});

test('changing any covered field invalidates the seal', () => {
  for (const [f, v] of [['verdict', 'FAIL'], ['approverId', '712020:other'], ['note', 'edited'], ['fingerprint', 'ffff'], ['type', 'qa_verification'], ['timestamp', '2026-01-01T00:00:00Z'], ['demo', true]]) {
    const r = sealed(); r[f] = v;
    assert.equal(verifyRecord(r, KEY), false, `field ${f} must be covered`);
  }
});

test('forged, missing, malformed and wrong-key seals are all rejected', () => {
  assert.equal(verifyRecord({ ...rec(), seal: '00'.repeat(32) }, KEY), false);
  assert.equal(verifyRecord(rec(), KEY), false);
  assert.equal(verifyRecord({ ...rec(), seal: 'not-hex' }, KEY), false);
  assert.equal(verifyRecord(sealed(), 'x'.repeat(40)), false);
  assert.equal(verifyRecord(null, KEY), false);
});

test('without a proper key nothing can be sealed and nothing verifies', () => {
  assert.throws(() => sealRecord(rec(), ''), /signing key/);
  assert.throws(() => sealRecord(rec(), 'short'), /signing key/);
  assert.equal(verifyRecord(sealed(), ''), false);
});
