/**
 * AuditPulse compliance engine — deterministic, pure, no LLM.
 *
 * One rule governs the whole file: a control passes only on *structured, attributable evidence*.
 * Free-text comments, file names and sub-task titles never pass a control, because anyone can
 * write "QA passed". They are surfaced to reviewers as unverified mentions only.
 *
 * Evidence sources that count:
 *   - sign-off records written by the app to HMAC-sealed Jira issue properties (approver accountId, verdict, time,
 *     and a fingerprint of the change that was reviewed);
 *   - Confluence pages linked to the issue, on the same site, carrying an approved-SOP label.
 */
import { createHash } from 'node:crypto';

export const FRAMEWORKS = {
  IEC_62304: { id: 'IEC_62304', name: 'IEC 62304', fullName: 'IEC 62304 Medical Device Software Lifecycle' },
  ISO_27001: { id: 'ISO_27001', name: 'ISO 27001', fullName: 'ISO/IEC 27001:2022 Information Security' },
  SOC2_CC8: { id: 'SOC2_CC8', name: 'SOC 2 CC8.1', fullName: 'SOC 2 Change Management' },
};

export const SOP_LABELS = ['sop', 'approved-sop'];
export const SAFETY_CLASSES = ['CLASS A', 'CLASS B', 'CLASS C'];
export const MIN_JUSTIFICATION_CHARS = 60;
export const BREAK_GLASS_TTL_MS = 24 * 60 * 60 * 1000;

export function extractAdfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractAdfText).join(' ');
  let out = '';
  if (node.text) out += node.text;
  if (node.content) out += ' ' + extractAdfText(node.content);
  return out.replace(/\s+/g, ' ').trim();
}

/** Editor-generated ids that change without the content changing. */
const VOLATILE_ATTRS = new Set(['localId']);

/** Stable serialisation of an ADF node, keeping what a reader sees or follows: text, marks (link targets), media, cards, mentions, dates. */
const canonicalAdf = (node) => {
  if (Array.isArray(node)) return `[${node.map(canonicalAdf).join(',')}]`;
  if (node && typeof node === 'object') {
    const keys = Object.keys(node).filter((k) => !VOLATILE_ATTRS.has(k) && node[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalAdf(node[k])}`).join(',')}}`;
  }
  return JSON.stringify(node ?? null);
};

/** What a reviewer actually approved: SHA-256 of summary + the whole description document. "c2:" marks this format. */
export function changeFingerprint(issue) {
  const f = issue?.fields || {};
  return `c2:${createHash('sha256').update(`${f.summary || ''}\n${canonicalAdf(f.description ?? null)}`).digest('hex')}`;
}

/** Text-only fingerprint used by records signed before "c2:"; kept so those signatures can still be checked. */
export function legacyFingerprint(issue) {
  const f = issue?.fields || {};
  const text = `${f.summary || ''}\n${extractAdfText(f.description)}`;
  return createHash('sha256').update(text).digest('hex');
}

/** Matches both full 64-char SHA-256 fingerprints and legacy 16-char v1/v2 fingerprints. */
export const fpMatches = (recorded, current, legacy = '') => {
  if (!recorded) return false;
  if (recorded.startsWith('c2:')) return recorded === current;
  return recorded === legacy || (recorded.length === 16 && legacy.startsWith(recorded));
};

const rank = (cls) => SAFETY_CLASSES.indexOf(cls) + 1;
const latest = (records, type) => records.filter((r) => r.type === type).at(-1) || null;
const day = (iso) => String(iso || '').slice(0, 10);

/**
 * Safety class: the highest class ever recorded or labelled wins, unless a later record was
 * explicitly approved as a downgrade by a project administrator.
 */
export function resolveSafetyClass(signoffs = [], labels = []) {
  let current = null;
  for (const r of signoffs) {
    if (r.type !== 'risk_classification' || (r.verdict && r.verdict !== 'PASS') || !rank(r.safetyClass)) continue;
    if (rank(r.safetyClass) >= rank(current) || r.downgradeApproved === true) current = r.safetyClass;
  }
  const downgraded = signoffs.some((r) => r.type === 'risk_classification' && (!r.verdict || r.verdict === 'PASS') && r.downgradeApproved === true);
  if (!downgraded) {
    for (const l of labels) {
      const m = String(l).toLowerCase().match(/^class-([abc])$/);
      if (m && rank(`CLASS ${m[1].toUpperCase()}`) > rank(current)) current = `CLASS ${m[1].toUpperCase()}`;
    }
  }
  return current;
}

/** Deterministic snapshot of linked approved SOP page IDs and versions, bound into v3 sign-offs. */
export function sopSnapshotFor(sops = []) {
  return [...sops]
    .map((s) => (s.version != null ? `${s.id}:v${s.version}` : String(s.id)))
    .sort()
    .join(',');
}

/** Checks the latest record of a type. A newer FAIL always revokes an older PASS. */
function reviewState(record, fingerprint, currentSopSnapshot = '', legacy = '') {
  if (!record) return { ok: false, reason: 'none' };
  if (record.verdict !== 'PASS') return { ok: false, reason: 'failed' };
  if (!record.approverId) return { ok: false, reason: 'anonymous' };
  if (!fpMatches(record.fingerprint, fingerprint, legacy)) return { ok: false, reason: 'stale' };
  if (record.v >= 3 && record.sopSnapshot !== undefined && record.sopSnapshot !== currentSopSnapshot) {
    return { ok: false, reason: 'sop_changed' };
  }
  return { ok: true, reason: 'ok' };
}

function reviewEvidence(label, record, state) {
  switch (state.reason) {
    case 'failed':
      return `${label} FAILED by ${record.approverName} (${day(record.timestamp)}): "${record.note}"`;
    case 'stale':
      return `${label} by ${record.approverName} (${day(record.timestamp)}) is void: the summary or description changed after it was signed.`;
    case 'sop_changed':
      return `${label} by ${record.approverName} (${day(record.timestamp)}) is void: a linked approved procedure changed version after it was signed.`;
    case 'anonymous':
      return `${label} record has no identified approver.`;
    case 'ok':
      return `${label} by ${record.approverName} (${day(record.timestamp)}): "${record.note}"`;
    default:
      return `No signed ${label.toLowerCase()} on record.`;
  }
}

/**
 * @param issue        Jira issue (REST v3 shape)
 * @param signoffs     chronological sign-off records (sealed issue property, verified before they get here)
 * @param linkedPages  Confluence pages linked to the issue, resolved on this site: {id,title,url,labels}
 * @param relatedPages optional page suggestions — never scored (currently not populated; Teamwork Graph is not used)
 * @param threshold    minimum score for AUDIT_READY on non-Class-C changes (85–100)
 */
export function evaluateIssue({ issue, signoffs = [], linkedPages = [], relatedPages = [], threshold = 100 }) {
  const fields = issue?.fields || {};
  const description = extractAdfText(fields.description);
  const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
  // Records written by the sample-data loader only count on issues that carry the demo label.
  signoffs = (signoffs || []).filter((r) => !r.demo || labels.includes('auditpulse-demo'));
  const assigneeId = fields.assignee?.accountId || null;
  const reporterId = fields.reporter?.accountId || null;
  const fingerprint = changeFingerprint(issue);
  const textFingerprint = legacyFingerprint(issue);
  const safetyClass = resolveSafetyClass(signoffs, labels);
  const isClassC = safetyClass === 'CLASS C';

  const hasJustification = description.length >= MIN_JUSTIFICATION_CHARS;

  const sops = linkedPages.filter((p) => (p.labels || []).some((l) => SOP_LABELS.includes(String(l).toLowerCase())));
  const currentSopSnapshot = sopSnapshotFor(sops);

  const risk = latest(signoffs, 'risk_classification');
  const riskState = reviewState(risk, fingerprint, currentSopSnapshot, textFingerprint);

  // Peer review and QA must come from someone other than the assignee and the reporter (segregation of duties).
  let sodViolation = false;
  const independent = (record, state, label) => {
    if (!state.ok) return { passed: false, evidence: reviewEvidence(label, record, state) };
    if (!assigneeId) {
      return { passed: false, evidence: `${label} signed, but the issue has no assignee so independence cannot be shown.` };
    }
    if (record.approverId === assigneeId || (record.assigneeAtSign && record.approverId === record.assigneeAtSign)) {
      sodViolation = true;
      return { passed: false, sod: true, evidence: `Segregation of duties: ${record.approverName} is the assignee and cannot approve their own change.` };
    }
    if (record.approverId === reporterId || (record.reporterAtSign && record.approverId === record.reporterAtSign)) {
      sodViolation = true;
      return { passed: false, sod: true, evidence: `Segregation of duties: ${record.approverName} reported this change and cannot approve it.` };
    }
    return { passed: true, evidence: reviewEvidence(label, record, state) };
  };

  const peer = latest(signoffs, 'peer_review');
  const peerResult = independent(peer, reviewState(peer, fingerprint, currentSopSnapshot, textFingerprint), 'Peer review');

  const qa = latest(signoffs, 'qa_verification');
  let qaResult = independent(qa, reviewState(qa, fingerprint, currentSopSnapshot, textFingerprint), 'QA verification');
  if (qaResult.passed && !String(qa.evidenceRef || '').trim()) {
    qaResult = { passed: false, evidence: 'QA sign-off does not name a test report or run.' };
  }
  if (qaResult.passed && peerResult.passed && qa.approverId === peer.approverId) {
    qaResult = { passed: false, evidence: 'Peer review and QA must be two different people (four-eyes): both were signed by the same person.' };
  }
  if (qaResult.passed) qaResult.evidence += ` [evidence: ${qa.evidenceRef}]`;

  const controls = [
    {
      id: 'change_justification',
      name: 'Change Justification',
      standard: 'SOC 2 CC8.1 · ISO 27001 A.8.32',
      frameworks: ['SOC2_CC8', 'ISO_27001'],
      weight: 15,
      passed: hasJustification,
      evidence: hasJustification
        ? `Description records the rationale (${description.length} characters).`
        : `Description is shorter than ${MIN_JUSTIFICATION_CHARS} characters.`,
      remediationType: 'edit',
    },
    {
      id: 'risk_classification',
      name: 'Risk & Safety Classification',
      standard: 'IEC 62304 cl. 4.3 · ISO 14971',
      frameworks: ['IEC_62304'],
      weight: 20,
      passed: riskState.ok,
      evidence: riskState.ok
        ? `${safetyClass} — ${reviewEvidence('Classification', risk, riskState)}`
        : reviewEvidence('Classification', risk, riskState),
      remediationType: 'signoff',
    },
    {
      id: 'sop_linkage',
      name: 'Approved Procedure Linked',
      standard: 'IEC 62304 cl. 5.1 & 8.2 · ISO 27001 A.8.32',
      frameworks: ['IEC_62304', 'ISO_27001', 'SOC2_CC8'],
      weight: 25,
      passed: sops.length > 0,
      evidence: sops.length
        ? `Linked: ${sops.map((s) => {
          const parts = [];
          if (s.id && !String(s.title || '').includes(`page ${s.id}`)) parts.push(`page ${s.id}`);
          if (s.version != null) parts.push(`v${s.version}`);
          return parts.length ? `${s.title} (${parts.join(', ')})` : s.title;
        }).join(', ')}.`
        : linkedPages.length
          ? `${linkedPages.length} linked page(s), none labelled "${SOP_LABELS.join('" or "')}".`
          : 'No approved Confluence procedure linked to this issue.',
      remediationType: 'sop',
    },
    {
      id: 'peer_review',
      name: 'Independent Peer Review',
      standard: 'SOC 2 CC8.1 · ISO 27001 A.8.25',
      frameworks: ['SOC2_CC8', 'ISO_27001'],
      weight: 20,
      passed: peerResult.passed,
      sodViolation: Boolean(peerResult.sod),
      evidence: peerResult.evidence,
      remediationType: 'signoff',
    },
    {
      id: 'qa_verification',
      name: 'QA Verification',
      standard: 'IEC 62304 cl. 5.5–5.7 · SOC 2 CC8.1',
      frameworks: ['IEC_62304', 'SOC2_CC8'],
      weight: 20,
      passed: qaResult.passed,
      sodViolation: Boolean(qaResult.sod),
      evidence: qaResult.evidence,
      remediationType: 'signoff',
    },
  ];

  const score = controls.reduce((a, c) => a + (c.passed ? c.weight : 0), 0);
  const rejected = [peer, qa].some((r) => r && r.verdict !== 'PASS');
  const ready = !sodViolation && !rejected && (isClassC ? score === 100 : score >= threshold);
  const grade = ready ? 'AUDIT_READY' : sodViolation || rejected || score < 60 ? 'BLOCKED' : 'NEEDS_EVIDENCE';

  const bg = latest(signoffs, 'break_glass');
  const bgTs = bg?.timestamp ? Date.parse(bg.timestamp) : NaN;
  const bgAgeMs = Number.isFinite(bgTs) ? Date.now() - bgTs : NaN;
  const bgExpired = Boolean(bg && (!Number.isFinite(bgAgeMs) || bgAgeMs < 0 || bgAgeMs > BREAK_GLASS_TTL_MS));
  const bgNotSelf = Boolean(bg && assigneeId && bg.approverId !== assigneeId && (!bg.assigneeAtSign || bg.approverId !== bg.assigneeAtSign));
  const bgNotReporter = Boolean(bg && bg.approverId !== reporterId && (!bg.reporterAtSign || bg.approverId !== bg.reporterAtSign));
  const bgOverruled = Boolean(bg && signoffs.slice(signoffs.lastIndexOf(bg) + 1).some((r) => r.verdict === 'FAIL'));
  const bgSopOk = Boolean(bg && (bg.v < 3 || bg.sopSnapshot === undefined || bg.sopSnapshot === currentSopSnapshot));
  const breakGlassActive = Boolean(
    bg && bg.verdict === 'OVERRIDE' && bg.approverId && fpMatches(bg.fingerprint, fingerprint, textFingerprint) && bgNotSelf && bgNotReporter && bgSopOk && !bgOverruled && !bgExpired && !ready
  );
  const breakGlass = breakGlassActive
    ? {
        approverId: bg.approverId,
        approverName: bg.approverName,
        timestamp: bg.timestamp,
        expiresAt: Number.isFinite(bgTs) ? new Date(bgTs + BREAK_GLASS_TTL_MS).toISOString() : null,
        note: bg.note,
      }
    : null;

  const frameworkScores = {};
  for (const key of Object.keys(FRAMEWORKS)) {
    const own = controls.filter((c) => c.frameworks.includes(key));
    frameworkScores[key] = Math.round(
      (own.reduce((a, c) => a + (c.passed ? c.weight : 0), 0) / own.reduce((a, c) => a + c.weight, 0)) * 100
    );
  }

  const unverifiedMentions = (fields.attachment || []).map((a) => a.filename).filter(Boolean);

  return {
    issueKey: issue?.key || 'UNKNOWN',
    summary: fields.summary || '',
    status: fields.status?.name || 'Unknown',
    priority: fields.priority?.name || 'Medium',
    assignee: fields.assignee?.displayName || 'Unassigned',
    assigneeId,
    reporterId,
    safetyClass: safetyClass || 'UNCLASSIFIED',
    // False when the class comes only from a Jira label: the UI says so next to the value.
    safetyClassSigned: signoffs.some((r) => r.type === 'risk_classification' && (!r.verdict || r.verdict === 'PASS') && r.safetyClass === safetyClass),
    isClassC,
    fingerprint,
    legacyFingerprint: textFingerprint,
    sopSnapshot: currentSopSnapshot,
    score,
    grade,
    breakGlassActive,
    breakGlass,
    controls,
    missingControls: controls.filter((c) => !c.passed),
    linkedSops: sops.map((s) => ({ id: s.id, title: s.title, url: s.url, version: s.version ?? null })),
    suggestedPages: relatedPages.filter((p) => !linkedPages.some((l) => String(l.id) === String(p.id))),
    unverifiedMentions,
    signoffs,
    frameworkScores,
    evaluatedAt: new Date().toISOString(),
  };
}

/** Release gate: every change in scope must be AUDIT_READY. Averages never hide a failing change. */
export function aggregateProjectAudit(projectKey, audits = [], threshold = 100) {
  const total = audits.length;
  const count = (g) => audits.filter((a) => a.grade === g).length;
  const breakGlassCount = audits.filter((a) => a.breakGlassActive).length;
  const notReady = audits.filter((a) => a.grade !== 'AUDIT_READY');
  const frameworkAverages = {};
  for (const key of Object.keys(FRAMEWORKS)) {
    frameworkAverages[key] = total
      ? Math.round(audits.reduce((a, i) => a + (i.frameworkScores?.[key] || 0), 0) / total)
      : 0;
  }
  return {
    projectKey,
    totalIssues: total,
    averageScore: total ? Math.round(audits.reduce((a, i) => a + i.score, 0) / total) : 0,
    readyCount: count('AUDIT_READY'),
    needsEvidenceCount: count('NEEDS_EVIDENCE'),
    blockedCount: count('BLOCKED'),
    breakGlassCount,
    totalMissingControls: audits.reduce((a, i) => a + i.missingControls.length, 0),
    uniqueSopCount: new Set(audits.flatMap((a) => a.linkedSops.map((s) => String(s.id)))).size,
    releaseGatePassed: total > 0 && notReady.length === 0,
    releaseGateReason: !total
      ? 'No auditable changes found.'
      : notReady.length
        ? `${notReady.length} of ${total} changes are not audit ready: ${notReady.slice(0, 6).map((a) => a.issueKey).join(', ')}${notReady.length > 6 ? ` and ${notReady.length - 6} more` : ''}.`
        : `All ${total} changes are audit ready.`,
    releaseGateThreshold: threshold,
    frameworkAverages,
    issues: audits,
    evaluatedAt: new Date().toISOString(),
  };
}
