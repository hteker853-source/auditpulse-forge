import crypto from 'node:crypto';

/**
 * Fields covered by the seal. Order matters: it is part of the signed message.
 * `issueKey` binds a record to one issue (no copy-paste to another issue), `seq` and `prev`
 * chain the records (no deletion from the middle, no reordering), `kid` names the signing key.
 */
export const SEAL_FIELDS = ['id', 'type', 'verdict', 'safetyClass', 'downgradeApproved', 'evidenceRef', 'approverId', 'approverName', 'note', 'fingerprint', 'timestamp', 'demo', 'issueKey', 'seq', 'prev', 'kid'];
/** Records written from this version on carry v:2, which also seals who was assignee/reporter at signing time. */
export const SEAL_FIELDS_V2 = [...SEAL_FIELDS, 'v', 'assigneeAtSign', 'reporterAtSign'];
export const MAX_RECORDS = 200;

export const sealRecord = (record, key) => {
  if (!key || key.length < 24) throw new Error('AuditPulse signing key is not configured; nothing can be signed or trusted.');
  return crypto.createHmac('sha256', key).update(JSON.stringify((record.v === 2 ? SEAL_FIELDS_V2 : SEAL_FIELDS).map((f) => record[f] ?? null))).digest('hex');
};

/** True only if the record carries a seal that matches its content under this key. */
export const verifyRecord = (record, key) => {
  try {
    if (!record?.seal || !/^[0-9a-f]{64}$/.test(record.seal)) return false;
    return crypto.timingSafeEqual(Buffer.from(record.seal, 'hex'), Buffer.from(sealRecord(record, key), 'hex'));
  } catch {
    return false;
  }
};

/** Seals a list of records as one chain for one issue. Callers pass records they already trust. */
export const sealChain = (issueKey, records, key, kid) => {
  if (records.length > MAX_RECORDS) throw new Error(`Too many sign-offs on ${issueKey} (limit ${MAX_RECORDS}).`);
  let prev = '';
  return records.map((r, i) => {
    const { seal: _old, ...rest } = r;
    const next = { ...rest, issueKey, seq: i + 1, prev, kid };
    next.seal = sealRecord(next, key);
    prev = next.seal;
    return next;
  });
};

/**
 * Returns the records only if the whole chain is intact: every seal valid under the key named by
 * its kid, bound to this issue, numbered 1..n, each pointing at the previous seal. Any break
 * (forged, edited, moved, reordered or deleted-from-the-middle record) returns `ok: false`
 * and no records: the gate then sees no evidence at all (fail closed).
 * Known limit: deleting the newest records leaves a valid shorter chain; see README.
 */
export const verifyChain = (issueKey, list, keyFor) => {
  if (!Array.isArray(list) || list.length === 0) return { ok: true, records: [] };
  let prev = '';
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const key = keyFor(r?.kid);
    if (!key || !verifyRecord(r, key) || r.issueKey !== issueKey || r.seq !== i + 1 || r.prev !== prev) return { ok: false, records: [], brokenAt: i + 1 };
    prev = r.seal;
  }
  return { ok: true, records: list };
};
