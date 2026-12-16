/**
 * AuditPulse Deterministic Regulatory Compliance Engine ($0 Forge LLM cost).
 * Evaluates Jira changes against:
 * - IEC 62304 (Medical Device Software Lifecycle — Clauses 4.3, 5.5, 5.7, 6.2, 8.2)
 * - ISO/IEC 27001:2022 (Annex A.8.25 Secure Development, A.8.32 Change Management)
 * - SOC 2 Type II (Trust Services Criteria CC8.1 Change Authorization & Segregation of Duties)
 */

export const FRAMEWORKS = {
  IEC_62304: {
    id: 'IEC_62304',
    name: 'IEC 62304',
    fullName: 'IEC 62304 Medical Device Software Lifecycle',
    clause: 'Clauses 4.3, 5.5, 5.7, 6.2, 8.2',
  },
  ISO_27001: {
    id: 'ISO_27001',
    name: 'ISO 27001',
    fullName: 'ISO/IEC 27001:2022 Information Security',
    clause: 'Annex A.8.25 & A.8.32',
  },
  SOC2_CC8: {
    id: 'SOC2_CC8',
    name: 'SOC 2 CC8.1',
    fullName: 'SOC 2 Type II Change Management',
    clause: 'Trust Services Criteria CC8.1',
  },
};

const ZERO_FAIL_RE = /\b(?:0|zero|no)\s+(?:failed|failures?|errors?|defects?|criticals?|highs?)\b/gi;

const NEGATION_RE =
  /\b(did\s+not\s+pass|not\s+passed|not\s+verified|not\s+approved|failed|failing|failures?|missing|pending|requested|todo|needs?\s+(?:peer\s*review|qa|verification|sop|review)|without\s+(?:qa|review|verification)|unverified|rejected|incomplete|unresolved)\b/i;

const SOP_TITLE_RE =
  /\b(sop[-_][a-z]{2,5}[-_]\d{2,4}|standard\s+operating\s+procedure|change\s+management\s+policy|verification\s*(?:&|and)\s*validation\s*protocol|release\s+gate\s+checklist)\b/i;

/**
 * Safely extracts plain text from Jira ADF (Atlassian Document Format) or string.
 */
export function extractAdfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractAdfText).join(' ');
  let out = '';
  if (node.text) out += node.text;
  if (node.content) out += ' ' + extractAdfText(node.content);
  return out.replace(/\s+/g, ' ').trim();
}

const CLASS_RANK = { 'CLASS A': 1, 'CLASS B': 2, 'CLASS C': 3 };

/**
 * Detects explicit IEC 62304 safety class (Class A, B, or C) from text, labels, or structured sign-offs.
 * Monotonic safety rule: structured sign-offs may elevate or set a class, but NEVER downgrade an existing Class C/B label.
 */
export function detectSafetyClass(combinedText, labels = [], signoffs = []) {
  const candidates = [];
  const structuredRisk = [...signoffs].reverse().find((s) => s.type === 'risk_classification' && s.safetyClass);
  if (structuredRisk?.safetyClass) {
    const norm = structuredRisk.safetyClass.toUpperCase().trim();
    if (CLASS_RANK[norm]) candidates.push(norm);
  }

  const lowerLabels = labels.map((l) => String(l).toLowerCase());
  if (lowerLabels.includes('class-c')) candidates.push('CLASS C');
  if (lowerLabels.includes('class-b')) candidates.push('CLASS B');
  if (lowerLabels.includes('class-a')) candidates.push('CLASS A');

  // Strict prose match: requires "safety class C", "risk class B", "IEC 62304 Class C" (never matches "base class a bit")
  const m = combinedText.match(/\b(?:safety|risk|iec\s*62304)\s+class\s*[:\-]?\s*([abc])\b/i);
  if (m) candidates.push(`CLASS ${m[1].toUpperCase()}`);

  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => CLASS_RANK[b] - CLASS_RANK[a])[0];
}

/**
 * Checks whether a comment is a genuine positive approval/verification (never negated/pending).
 * Strips explicit zero-failure phrases ("0 failed", "no failures") before negation screening.
 */
function isPositiveMatch(text, positiveRe) {
  if (!text || !positiveRe.test(text)) return false;
  const sanitized = text.replace(ZERO_FAIL_RE, '');
  if (NEGATION_RE.test(sanitized)) return false;
  return true;
}

/**
 * Evaluates a single Jira issue + remote links + structured KVS sign-offs + Teamwork Graph context.
 */
export function evaluateIssue({ issue, remoteLinks = [], signoffs = [], teamworkGraph = null }) {
  const key = issue?.key || 'UNKNOWN';
  const fields = issue?.fields || {};
  const summary = fields.summary || '';
  const descriptionText = extractAdfText(fields.description);
  const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
  const statusName = fields.status?.name || 'Unknown';
  const priorityName = fields.priority?.name || 'Medium';
  const assigneeId = fields.assignee?.accountId || null;
  const assigneeName = fields.assignee?.displayName || 'Unassigned';

  const comments = (fields.comment?.comments || []).map((c) => ({
    id: c.id,
    authorId: c.author?.accountId || null,
    author: c.author?.displayName || 'Team Member',
    created: c.created,
    text: extractAdfText(c.body),
  }));

  const subtasks = (fields.subtasks || []).map((st) => ({
    key: st.key,
    summary: st.fields?.summary || '',
    status: st.fields?.status?.name || '',
  }));

  const attachments = (fields.attachment || []).filter((a) =>
    /(?:^|[-_.\s/])(?:test[-_]?report|qa[-_]?report|qa[-_]?evidence|verification|validation|hil[-_]?report|junit|pytest|coverage[-_]?report|sbom|pentest|security[-_]?scan|audit[-_]?report)(?:$|[-_.\s])/i.test(
      a?.filename || ''
    )
  );

  const combinedText = `${summary}\n${descriptionText}\n${labels.join(' ')}`;
  const safetyClass = detectSafetyClass(combinedText, labels, signoffs);
  const isClassC = safetyClass === 'CLASS C';

  // 1. Change Justification & Scope (15 pts)
  const hasJustification = descriptionText.length >= 60;
  const justificationEvidence = hasJustification
    ? `Documented change rationale (${descriptionText.length} chars) in issue description.`
    : 'Description is too brief (<60 chars) to satisfy formal change rationale.';

  // 2. Risk & Safety Classification (20 pts)
  const riskRefMatch = combinedText.match(/\b(haz-\d+|sec-\d+|aud-\d+|iso\s*14971)\b/i);
  const structuredRisk = [...signoffs].reverse().find((s) => s.type === 'risk_classification' && s.verdict === 'PASS');
  const hasRiskClass = Boolean(safetyClass || riskRefMatch || structuredRisk);
  const riskEvidence = structuredRisk
    ? `${structuredRisk.safetyClass || 'Risk Assessed'} recorded by ${structuredRisk.approverName} (${structuredRisk.timestamp.slice(0, 10)}): "${structuredRisk.note}"`
    : safetyClass
    ? `Safety classification identified: ${safetyClass}${riskRefMatch ? ` (${riskRefMatch[0].toUpperCase()})` : ''}.`
    : riskRefMatch
    ? `Hazard/risk reference identified: ${riskRefMatch[0].toUpperCase()}.`
    : 'No safety class (Class A/B/C) or hazard/risk reference (HAZ-/SEC-/AUD-) found.';

  // 3. Confluence SOP / Procedure Linkage (25 pts)
  // Strict rule: ONLY issue-specific remote links to governing SOPs count (never generic viewer pages or Evidence Packs!).
  const linkedSops = [];
  for (const rl of remoteLinks) {
    const url = rl?.object?.url || '';
    const title = rl?.object?.title || url;
    if (/auditpulse\s+evidence\s+pack/i.test(title)) continue;
    const isConfluenceSop =
      (url.includes('/wiki/') && SOP_TITLE_RE.test(title)) ||
      (url.includes('/wiki/') && title.includes('(AuditPulse SOP)'));
    if (isConfluenceSop) {
      linkedSops.push({ title, url, source: 'Jira Remote Link' });
    }
  }

  // Teamwork Graph: only match pages explicitly referenced by SOP ID in the issue text/links,
  // and keep remaining TWG pages as "Recommended Procedures" without inflating the score!
  const mentionedSopIds = (combinedText.match(/\bSOP-[A-Z]{2,4}-\d{2,4}\b/gi) || []).map((s) => s.toUpperCase());
  const twgRecommendations = [];
  if (teamworkGraph?.relatedPages?.length) {
    for (const p of teamworkGraph.relatedPages) {
      if (!p?.title || /auditpulse\s+evidence\s+pack/i.test(p.title)) continue;
      const matchesMentionedSop = mentionedSopIds.some((id) => p.title.toUpperCase().includes(id));
      if (matchesMentionedSop && !linkedSops.some((s) => s.title === p.title)) {
        linkedSops.push({ title: p.title, url: p.url || '', source: 'Teamwork Graph Match' });
      } else if (SOP_TITLE_RE.test(p.title) && !linkedSops.some((s) => s.title === p.title)) {
        twgRecommendations.push({ title: p.title, url: p.url || '', source: 'Teamwork Graph' });
      }
    }
  }

  const hasSopLink = linkedSops.length > 0;
  const sopEvidence = hasSopLink
    ? `Linked to ${linkedSops.length} governing procedure(s): ${linkedSops.map((s) => s.title).join(', ')}.`
    : twgRecommendations.length > 0
    ? `No SOP linked yet. Teamwork Graph found ${twgRecommendations.length} candidate SOP(s) in Confluence.`
    : 'No governing Confluence SOP linked to this issue.';

  // 4. Independent Peer Review Sign-off (20 pts) — enforces Segregation of Duties!
  const structuredPeer = [...signoffs].reverse().find((s) => s.type === 'peer_review' && s.verdict === 'PASS');
  const peerPositiveRe = /\b(peer\s*review\s*(?:approved|passed|completed|signed\s*off)|code\s*review\s*(?:approved|passed|completed)|security\s*architecture\s*review\s*(?:approved|signed\s*off)|approved\s+by\s+[a-z])/i;
  const matchingPeerComments = comments.filter((c) => isPositiveMatch(c.text, peerPositiveRe));
  const independentPeerComment = matchingPeerComments.find(
    (c) => !(assigneeId && c.authorId && assigneeId === c.authorId)
  );
  const selfPeerComment = !independentPeerComment
    ? matchingPeerComments.find((c) => assigneeId && c.authorId && assigneeId === c.authorId)
    : null;
  const peerSubtaskDone = subtasks.find(
    (st) =>
      /(peer\s*review|code\s*review)/i.test(st.summary) &&
      /(done|approved|closed|resolved)/i.test(st.status)
  );

  let sodViolation = false;
  let hasPeerReview = false;
  let peerEvidence = 'No independent peer review approval recorded.';

  if (structuredPeer) {
    if (assigneeId && structuredPeer.approverId && assigneeId === structuredPeer.approverId) {
      sodViolation = true;
      hasPeerReview = false;
      peerEvidence = `Segregation of Duties violation: assignee (${structuredPeer.approverName}) cannot self-approve peer review (SOC 2 CC8.1).`;
    } else {
      hasPeerReview = true;
      peerEvidence = `Independent peer review by ${structuredPeer.approverName} (${structuredPeer.timestamp.slice(0, 10)}): "${structuredPeer.note}"`;
    }
  } else if (independentPeerComment) {
    hasPeerReview = true;
    peerEvidence = `Independent review signed off by ${independentPeerComment.author}: "${independentPeerComment.text.slice(0, 95)}"`;
  } else if (selfPeerComment) {
    sodViolation = true;
    hasPeerReview = false;
    peerEvidence = `Segregation of Duties violation: assignee (${selfPeerComment.author}) cannot self-approve peer review via comment (SOC 2 CC8.1).`;
  } else if (peerSubtaskDone) {
    hasPeerReview = true;
    peerEvidence = `Completed review sub-task ${peerSubtaskDone.key}.`;
  }

  // 5. QA Verification & Test Evidence (20 pts) — rejects negated/failed phrases!
  const structuredQa = [...signoffs].reverse().find((s) => s.type === 'qa_verification' && s.verdict === 'PASS');
  const qaPositiveRe = /\b(qa\s*verification\s*(?:passed|complete|approved)|verification\s*passed|test\s*suite\s*(?:passed|executed|green)|penetration\s*scan.*0\s*high|stress\s*tests?\s*confirmed|qa\s*sign-off\s*complete)\b/i;
  const qaComment = comments.find((c) => isPositiveMatch(c.text, qaPositiveRe));
  const qaSubtaskDone = subtasks.find(
    (st) =>
      /(qa|verification|validation|test\s*evidence)/i.test(st.summary) &&
      /(done|approved|closed|resolved|passed)/i.test(st.status)
  );

  const hasQaEvidence = Boolean(structuredQa || qaComment || qaSubtaskDone || attachments.length > 0);
  const qaEvidence = structuredQa
    ? `QA verified by ${structuredQa.approverName} (${structuredQa.timestamp.slice(0, 10)}): "${structuredQa.note}"`
    : qaComment
    ? `Verified by ${qaComment.author}: "${qaComment.text.slice(0, 95)}"`
    : qaSubtaskDone
    ? `Completed QA sub-task ${qaSubtaskDone.key}.`
    : attachments.length > 0
    ? `${attachments.length} verification evidence attachment(s): ${attachments.map((a) => a.filename).join(', ')}.`
    : 'Missing objective QA verification test results or sign-off evidence.';

  const controls = [
    {
      id: 'change_justification',
      name: 'Change Justification & Scope',
      standard: 'SOC 2 CC8.1 / ISO 27001 A.8.32',
      frameworks: ['SOC2_CC8', 'ISO_27001'],
      weight: 15,
      passed: hasJustification,
      evidence: justificationEvidence,
      remediationType: 'subtask',
    },
    {
      id: 'risk_classification',
      name: 'Risk & Safety Classification',
      standard: 'IEC 62304 Clause 4.3 / ISO 14971',
      frameworks: ['IEC_62304'],
      weight: 20,
      passed: hasRiskClass,
      evidence: riskEvidence,
      remediationType: 'signoff',
    },
    {
      id: 'sop_linkage',
      name: 'Confluence SOP / Policy Linkage',
      standard: 'IEC 62304 Clauses 6.2 & 8.2 / ISO 27001 A.8.32',
      frameworks: ['IEC_62304', 'ISO_27001', 'SOC2_CC8'],
      weight: 25,
      passed: hasSopLink,
      evidence: sopEvidence,
      remediationType: 'sop',
    },
    {
      id: 'peer_review',
      name: 'Independent Peer Review Sign-off',
      standard: 'SOC 2 CC8.1 (SoD) / ISO 27001 A.8.25',
      frameworks: ['SOC2_CC8', 'ISO_27001'],
      weight: 20,
      passed: hasPeerReview,
      sodViolation,
      evidence: peerEvidence,
      remediationType: 'signoff',
    },
    {
      id: 'qa_verification',
      name: 'QA Verification & Test Evidence',
      standard: 'IEC 62304 Clauses 5.5 & 5.7 / SOC 2 CC8.1',
      frameworks: ['IEC_62304', 'SOC2_CC8'],
      weight: 20,
      passed: hasQaEvidence,
      evidence: qaEvidence,
      remediationType: 'signoff',
    },
  ];

  const score = controls.reduce((acc, c) => acc + (c.passed ? c.weight : 0), 0);
  // Strict Class C rule: any Class C medical-device change with missing controls cannot be AUDIT_READY
  const grade =
    score >= 85 && (!isClassC || score === 100)
      ? 'AUDIT_READY'
      : score >= 60 && !sodViolation
      ? 'NEEDS_EVIDENCE'
      : 'BLOCKED';
  const missingControls = controls.filter((c) => !c.passed);

  const frameworkScores = {};
  for (const fwKey of Object.keys(FRAMEWORKS)) {
    const fwControls = controls.filter((c) => c.frameworks.includes(fwKey));
    const totalW = fwControls.reduce((a, c) => a + c.weight, 0) || 1;
    const passW = fwControls.reduce((a, c) => a + (c.passed ? c.weight : 0), 0);
    frameworkScores[fwKey] = Math.round((passW / totalW) * 100);
  }

  return {
    issueKey: key,
    summary,
    status: statusName,
    priority: priorityName,
    assignee: assigneeName,
    assigneeId,
    safetyClass: safetyClass || 'UNCLASSIFIED',
    isClassC,
    labels,
    score,
    grade,
    controls,
    missingControls,
    linkedSops,
    twgRecommendations,
    subtasks,
    signoffs,
    frameworkScores,
    teamworkGraph: teamworkGraph || { status: 'unavailable', relatedPages: [], relatedIssues: [] },
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Aggregates project-wide audit readiness across evaluated issues.
 * Strict Release Gate:
 * 1) At least 1 issue scanned
 * 2) Average score >= releaseGateThreshold
 * 3) Zero BLOCKED issues
 * 4) Zero Class C issues with any missing control (score < 100)
 */
export function aggregateProjectAudit(projectKey, issueAudits = [], releaseGateThreshold = 85) {
  const total = issueAudits.length;
  if (total === 0) {
    return {
      projectKey,
      totalIssues: 0,
      averageScore: 0,
      readyCount: 0,
      needsEvidenceCount: 0,
      blockedCount: 0,
      unverifiedClassCCount: 0,
      totalMissingControls: 0,
      uniqueSopCount: 0,
      releaseGatePassed: false,
      releaseGateReason: 'No auditable changes found in project.',
      releaseGateThreshold,
      frameworkAverages: { IEC_62304: 0, ISO_27001: 0, SOC2_CC8: 0 },
      issues: [],
      evaluatedAt: new Date().toISOString(),
    };
  }

  const avgScore = Math.round(issueAudits.reduce((a, i) => a + i.score, 0) / total);
  const readyCount = issueAudits.filter((i) => i.grade === 'AUDIT_READY').length;
  const needsEvidenceCount = issueAudits.filter((i) => i.grade === 'NEEDS_EVIDENCE').length;
  const blockedCount = issueAudits.filter((i) => i.grade === 'BLOCKED').length;
  const unverifiedClassCCount = issueAudits.filter((i) => i.isClassC && i.score < 100).length;
  const totalMissingControls = issueAudits.reduce((a, i) => a + i.missingControls.length, 0);

  const uniqueSops = new Set();
  for (const iss of issueAudits) {
    for (const sop of iss.linkedSops || []) {
      uniqueSops.add((sop.url || sop.title).toLowerCase());
    }
  }

  const frameworkAverages = {};
  for (const fwKey of Object.keys(FRAMEWORKS)) {
    frameworkAverages[fwKey] = Math.round(
      issueAudits.reduce((a, i) => a + (i.frameworkScores?.[fwKey] || 0), 0) / total
    );
  }

  const reasons = [];
  if (blockedCount > 0) reasons.push(`${blockedCount} BLOCKED issue(s)`);
  if (unverifiedClassCCount > 0) reasons.push(`${unverifiedClassCCount} Class C issue(s) missing mandatory controls`);
  if (avgScore < releaseGateThreshold) reasons.push(`average score ${avgScore}% < ${releaseGateThreshold}% gate`);

  const releaseGatePassed = reasons.length === 0;
  const releaseGateReason = releaseGatePassed
    ? `All ${total} changes meet the ${releaseGateThreshold}% gate with zero blockers and 100% Class C verification.`
    : `Blocked by: ${reasons.join('; ')}.`;

  return {
    projectKey,
    totalIssues: total,
    averageScore: avgScore,
    readyCount,
    needsEvidenceCount,
    blockedCount,
    unverifiedClassCCount,
    totalMissingControls,
    uniqueSopCount: uniqueSops.size,
    releaseGatePassed,
    releaseGateReason,
    releaseGateThreshold,
    frameworkAverages,
    issues: issueAudits,
    evaluatedAt: new Date().toISOString(),
  };
}
