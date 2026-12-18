import test from 'node:test';
import assert from 'node:assert/strict';
import { sealRecord, verifyRecord, sealChain, verifyChain, MAX_RECORDS } from '../src/services/seal.js';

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

const keyFor = (kid) => (kid === 'k1' ? KEY : kid === 'old' ? 'o'.repeat(40) : null);
const chain = (issue = 'MVD-1', n = 3) => sealChain(issue, Array.from({ length: n }, (_, i) => ({ ...rec(), id: 'r' + i })), KEY, 'k1');

test('an intact chain verifies and survives a JSON round trip', () => {
  const c = JSON.parse(JSON.stringify(chain()));
  const v = verifyChain('MVD-1', c, keyFor);
  assert.equal(v.ok, true); assert.equal(v.records.length, 3);
});

test('a record copied to another issue breaks the chain (replay)', () => {
  assert.equal(verifyChain('MVD-2', chain('MVD-1'), keyFor).ok, false);
});

test('deleting a record from the middle, or reordering, breaks the chain (rollback)', () => {
  const c = chain();
  assert.equal(verifyChain('MVD-1', [c[0], c[2]], keyFor).ok, false);
  assert.equal(verifyChain('MVD-1', [c[1], c[0], c[2]], keyFor).ok, false);
  assert.equal(verifyChain('MVD-1', [c[1], c[2]], keyFor).ok, false);
});

test('a broken chain yields no records at all (fail closed), a forged extra record too', () => {
  const c = chain(); c[1].verdict = 'FAIL';
  assert.deepEqual(verifyChain('MVD-1', c, keyFor).records, []);
  assert.equal(verifyChain('MVD-1', [...chain(), { ...rec(), seq: 4, seal: '00'.repeat(32) }], keyFor).ok, false);
});

test('the chain alone cannot see dropped newest records (the app-storage anchor does; see client tests)', () => {
  assert.equal(verifyChain('MVD-1', chain().slice(0, 2), keyFor).ok, true);
});

test('key rotation: records sealed under an older key id still verify; unknown key ids do not', () => {
  const old = sealChain('MVD-1', [rec()], 'o'.repeat(40), 'old');
  assert.equal(verifyChain('MVD-1', old, keyFor).ok, true);
  assert.equal(verifyChain('MVD-1', sealChain('MVD-1', [rec()], KEY, 'zzz'), keyFor).ok, false);
});

test('re-sealing an existing chain after appending keeps it valid; the size limit is enforced', () => {
  const grown = sealChain('MVD-1', [...chain(), { ...rec(), id: 'new' }], KEY, 'k1');
  assert.equal(verifyChain('MVD-1', grown, keyFor).records.length, 4);
  assert.throws(() => sealChain('MVD-1', Array.from({ length: MAX_RECORDS + 1 }, () => rec()), KEY, 'k1'));
});

test('v2 records seal who was assignee and reporter at signing time', async () => {
  const { sealRecord } = await import('../src/services/seal.js');
  const key = 'k'.repeat(32);
  const base = { id: 'a', type: 'qa_verification', verdict: 'PASS', approverId: 'u1', approverName: 'U', note: 'ok ok ok ok ok', fingerprint: 'f', timestamp: 't', issueKey: 'X-1', seq: 1, prev: '', kid: 'k1', v: 2, assigneeAtSign: 'dev', reporterAtSign: 'rep' };
  const s = sealRecord(base, key);
  assert.notEqual(sealRecord({ ...base, assigneeAtSign: 'other' }, key), s);
  assert.notEqual(sealRecord({ ...base, reporterAtSign: 'other' }, key), s);
  // records written before v2 keep verifying under their own field list
  const { v: _v, assigneeAtSign: _a, reporterAtSign: _r, ...legacy } = base;
  assert.equal(sealRecord(legacy, key), sealRecord({ ...legacy, assigneeAtSign: 'x' }, key));
});

test('v3 records seal sopSnapshot and use site-derived HKDF keys (cross-site replay rejected)', async () => {
  const { deriveSiteKey, sealChain, verifyChain } = await import('../src/services/seal.js');
  const kA = deriveSiteKey(KEY, 'https://site-a.atlassian.net');
  const kB = deriveSiteKey(KEY, 'https://site-b.atlassian.net');
  assert.notEqual(kA, kB);
  assert.equal(kA, deriveSiteKey(KEY, 'https://site-a.atlassian.net'));

  const v3Rec = { ...rec(), v: 3, assigneeAtSign: 'dev', reporterAtSign: 'rep', sopSnapshot: '101:v2' };
  const c = sealChain('MVD-1', [v3Rec], KEY, 'k1', 'https://site-a.atlassian.net');
  assert.equal(verifyChain('MVD-1', c, keyFor, 'https://site-a.atlassian.net').ok, true);
  // Copied to another site: HKDF key mismatch fails closed
  assert.equal(verifyChain('MVD-1', c, keyFor, 'https://site-b.atlassian.net').ok, false);
  // Tampering with sopSnapshot breaks the seal
  const tampered = JSON.parse(JSON.stringify(c));
  tampered[0].sopSnapshot = '101:v3';
  assert.equal(verifyChain('MVD-1', tampered, keyFor, 'https://site-a.atlassian.net').ok, false);
  // Mixed chain: legacy v2 + new v3 both verify on the same site
  const mixed = sealChain('MVD-1', [{ ...rec(), id: 'old1', v: 2, assigneeAtSign: 'dev', reporterAtSign: 'rep' }, v3Rec], KEY, 'k1', 'https://site-a.atlassian.net');
  assert.equal(verifyChain('MVD-1', mixed, keyFor, 'https://site-a.atlassian.net').ok, true);
});
