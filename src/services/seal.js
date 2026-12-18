import crypto from 'node:crypto';

/**
 * Fields covered by the seal. Order matters: it is part of the signed message.
 * `issueKey` binds a record to one issue (no copy-paste to another issue), `seq` and `prev`
 * chain the records (no deletion from the middle, no reordering), `kid` names the signing key.
 */
export const SEAL_FIELDS = ['id', 'type', 'verdict', 'safetyClass', 'downgradeApproved', 'evidenceRef', 'approverId', 'approverName', 'note', 'fingerprint', 'timestamp', 'demo', 'issueKey', 'seq', 'prev', 'kid'];
/** Records written from v2 on also seal who was assignee/reporter at signing time. */
export const SEAL_FIELDS_V2 = [...SEAL_FIELDS, 'v', 'assigneeAtSign', 'reporterAtSign'];
/** Records written from v3 on also seal the linked approved SOP version snapshot and use a site-derived HKDF key. */
export const SEAL_FIELDS_V3 = [...SEAL_FIELDS_V2, 'sopSnapshot'];
export const MAX_RECORDS = 200;

const HKDF_SALT = Buffer.from('auditpulse:site-key:v1', 'utf8');

/** Derives a site-isolated 32-byte HMAC key (as hex) from the master secret and site identifier via HKDF-SHA256. */
export const deriveSiteKey = (masterKey, siteId) => {
  if (!masterKey || masterKey.length < 24) throw new Error('AuditPulse signing key is not configured; nothing can be signed or trusted.');
  if (!siteId || typeof siteId !== 'string') throw new Error('Site identifier is required to derive a site signing key.');
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(masterKey, 'utf8'), HKDF_SALT, Buffer.from(siteId, 'utf8'), 32)).toString('hex');
};

const fieldsFor = (record) => {
  if (record?.v === 3) return SEAL_FIELDS_V3;
  if (record?.v === 2) return SEAL_FIELDS_V2;
  return SEAL_FIELDS;
};

export const sealRecord = (record, key) => {
  if (!key || key.length < 24) throw new Error('AuditPulse signing key is not configured; nothing can be signed or trusted.');
  return crypto.createHmac('sha256', key).update(JSON.stringify(fieldsFor(record).map((f) => record[f] ?? null))).digest('hex');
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

/** Seals a list of records as one chain for one issue. v3 records use a site-derived HKDF key when siteId is given. */
export const sealChain = (issueKey, records, key, kid, siteId = '') => {
  if (records.length > MAX_RECORDS) throw new Error(`Too many sign-offs on ${issueKey} (limit ${MAX_RECORDS}).`);
  const siteKey = siteId ? deriveSiteKey(key, siteId) : key;
  let prev = '';
  return records.map((r, i) => {
    const { seal: _old, ...rest } = r;
    const next = { ...rest, issueKey, seq: i + 1, prev, kid };
    const effectiveKey = next.v >= 3 && siteId ? siteKey : key;
    next.seal = sealRecord(next, effectiveKey);
    prev = next.seal;
    return next;
  });
};

/**
 * Returns the records only if the whole chain is intact: every seal valid under the key named by
 * its kid (and site-derived HKDF key for v3 records when siteId is provided), bound to this issue,
 * numbered 1..n, each pointing at the previous seal. Any break returns `ok: false` and no records (fail closed).
 */
export const verifyChain = (issueKey, list, keyFor, siteId = '') => {
  if (!Array.isArray(list) || list.length === 0) return { ok: true, records: [] };
  let prev = '';
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const baseKey = keyFor(r?.kid);
    if (!baseKey) return { ok: false, records: [], brokenAt: i + 1 };
    // Fail closed for v3 records if siteId is missing — never fall back to raw master key.
    if (r?.v >= 3 && !siteId) return { ok: false, records: [], brokenAt: i + 1 };
    const effectiveKey = r?.v >= 3 ? deriveSiteKey(baseKey, siteId) : baseKey;
    if (!verifyRecord(r, effectiveKey) || r.issueKey !== issueKey || r.seq !== i + 1 || r.prev !== prev) {
      return { ok: false, records: [], brokenAt: i + 1 };
    }
    prev = r.seal;
  }
  return { ok: true, records: list };
};
