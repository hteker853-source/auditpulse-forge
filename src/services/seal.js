import crypto from 'node:crypto';

/** Fields covered by the seal. Order matters: it is part of the signed message. */
export const SEAL_FIELDS = ['id', 'type', 'verdict', 'safetyClass', 'downgradeApproved', 'evidenceRef', 'approverId', 'approverName', 'note', 'fingerprint', 'timestamp', 'demo'];

export const sealRecord = (record, key) => {
  if (!key || key.length < 24) throw new Error('AuditPulse signing key is not configured; nothing can be signed or trusted.');
  return crypto.createHmac('sha256', key).update(JSON.stringify(SEAL_FIELDS.map((f) => record[f] ?? null))).digest('hex');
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
