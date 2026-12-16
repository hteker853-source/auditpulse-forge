/**
 * AuditPulse Deterministic Regulatory Compliance Engine ($0 Forge LLM cost).
 * Evaluates Jira issues against IEC 62304, ISO/IEC 27001:2022, and SOC 2 Type II.
 */

export const FRAMEWORKS = {
  IEC_62304: {
    id: 'IEC_62304',
    name: 'IEC 62304',
    fullName: 'IEC 62304 Medical Device Software Lifecycle',
    clause: 'Clauses 4.3, 5.1, 5.5, 5.7',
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

/**
 * Evaluates a single Jira issue + remote links + Teamwork Graph context.
 */
export function evaluateIssue({ issue, remoteLinks = [], teamworkGraph = null }) {
  const key = issue?.key || 'UNKNOWN';
  const fields = issue?.fields || {};
  const summary = fields.summary || '';
  const descriptionText = extractAdfText(fields.description);
  const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
  const statusName = fields.status?.name || 'Unknown';
  const priorityName = fields.priority?.name || 'Medium';
  const assigneeName = fields.assignee?.displayName || 'Unassigned';
  const comments = (fields.comment?.comments || []).map((c) => ({
    id: c.id,
    author: c.author?.displayName || 'Team Member',
    created: c.created,
    text: extractAdfText(c.body),
  }));
  const subtasks = (fields.subtasks || []).map((st) => ({
    key: st.key,
    summary: st.fields?.summary || '',
    status: st.fields?.status?.name || '',
  }));
  const attachments = fields.attachment || [];

  const combinedText = `${summary}\n${descriptionText}\n${labels.join(' ')}`;

  // 1. Change Justification & Scope (15 pts)
  const hasJustification = descriptionText.length >= 60;
  const justificationEvidence = hasJustification
    ? `Documented change rationale (${descriptionText.length} chars) in issue description.`
    : 'Description is too brief (<60 chars) to satisfy formal change rationale.';

  // 2. Risk & Safety Classification (20 pts)
  const riskMatch = combinedText.match(
    /(class\s*[abc]|safety\s*class|haz-\d+|sec-\d+|aud-\d+|risk\s*(level|ref|assessment|impact)|iec\s*62304)/i
  );
  const hasRiskLabel = labels.some((l) =>
    ['class-a', 'class-b', 'class-c', 'low-risk', 'high-risk', 'risk-assessed'].includes(l)
  );
  const hasRiskClass = Boolean(riskMatch || hasRiskLabel);
  const riskEvidence = hasRiskClass
    ? `Identified classification/risk reference: "${riskMatch ? riskMatch[0] : labels.find((l) => l.includes('class') || l.includes('risk'))}".`
    : 'No safety class (Class A/B/C) or hazard/risk reference (HAZ-/SEC-) found.';

  // 3. Confluence SOP / Procedure Linkage (25 pts)
  const linkedSops = [];
  for (const rl of remoteLinks) {
    const url = rl?.object?.url || '';
    const title = rl?.object?.title || url;
    if (
      url.includes('/wiki/') ||
      title.toLowerCase().includes('sop') ||
      title.toLowerCase().includes('policy') ||
      title.toLowerCase().includes('confluence')
    ) {
      linkedSops.push({ title, url, source: 'Jira Remote Link' });
    }
  }
  if (teamworkGraph?.relatedPages?.length) {
    for (const p of teamworkGraph.relatedPages) {
      if (!linkedSops.some((s) => s.title === p.title)) {
        linkedSops.push({
          title: p.title,
          url: p.url || '',
          source: 'Teamwork Graph',
        });
      }
    }
  }
  const hasSopLink = linkedSops.length > 0;
  const sopEvidence = hasSopLink
    ? `Linked to ${linkedSops.length} procedure(s): ${linkedSops.map((s) => s.title).join(', ')}.`
    : 'No Confluence SOP or change management policy linked to this issue.';

  // 4. Independent Peer Review Sign-off (20 pts)
  const peerComment = comments.find((c) =>
    /(peer\s*review|code\s*review|security\s*architecture\s*review|review\s*approved|lgtm|approved\s*by)/i.test(
      c.text
    )
  );
  const peerSubtaskDone = subtasks.find(
    (st) =>
      /(peer\s*review|code\s*review)/i.test(st.summary) &&
      /(done|approved|closed|resolved)/i.test(st.status)
  );
  const hasPeerReview = Boolean(peerComment || peerSubtaskDone || labels.includes('peer-reviewed'));
  const peerEvidence = peerComment
    ? `Signed off by ${peerComment.author}: "${peerComment.text.slice(0, 95)}..."`
    : peerSubtaskDone
    ? `Completed review sub-task ${peerSubtaskDone.key}.`
    : labels.includes('peer-reviewed')
    ? 'Marked with peer-reviewed label.'
    : 'No independent peer review approval recorded in comments or sub-tasks.';

  // 5. QA Verification & Test Evidence (20 pts)
  const qaComment = comments.find((c) =>
    /(qa\s*verification|verification\s*passed|test\s*suite|test\s*report|penetration\s*scan|stress\s*test|qa\s*sign-off|verified)/i.test(
      c.text
    )
  );
  const qaSubtaskDone = subtasks.find(
    (st) =>
      /(qa|verification|test|validation)/i.test(st.summary) &&
      /(done|approved|closed|resolved|passed)/i.test(st.status)
  );
  const hasQaEvidence = Boolean(
    qaComment || qaSubtaskDone || labels.includes('qa-verified') || attachments.length > 0
  );
  const qaEvidence = qaComment
    ? `Verified by ${qaComment.author}: "${qaComment.text.slice(0, 95)}..."`
    : qaSubtaskDone
    ? `Completed QA sub-task ${qaSubtaskDone.key}.`
    : attachments.length > 0
    ? `${attachments.length} verification attachment(s) present.`
    : labels.includes('qa-verified')
    ? 'Marked with qa-verified label.'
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
      standard: 'IEC 62304 Clause 5.1 / ISO 27001 A.8.32',
      frameworks: ['IEC_62304', 'ISO_27001', 'SOC2_CC8'],
      weight: 25,
      passed: hasSopLink,
      evidence: sopEvidence,
      remediationType: 'sop',
    },
    {
      id: 'peer_review',
      name: 'Independent Peer Review Sign-off',
      standard: 'SOC 2 CC8.1 / ISO 27001 A.8.25',
      frameworks: ['SOC2_CC8', 'ISO_27001'],
      weight: 20,
      passed: hasPeerReview,
      evidence: peerEvidence,
      remediationType: 'signoff',
    },
    {
      id: 'qa_verification',
      name: 'QA Verification & Test Evidence',
      standard: 'IEC 62304 Clause 5.7 / SOC 2 CC8.1',
      frameworks: ['IEC_62304', 'SOC2_CC8'],
      weight: 20,
      passed: hasQaEvidence,
      evidence: qaEvidence,
      remediationType: 'subtask',
    },
  ];

  const score = controls.reduce((acc, c) => acc + (c.passed ? c.weight : 0), 0);
  const grade = score >= 85 ? 'AUDIT_READY' : score >= 60 ? 'NEEDS_EVIDENCE' : 'BLOCKED';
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
    labels,
    score,
    grade,
    controls,
    missingControls,
    linkedSops,
    subtasks,
    frameworkScores,
    teamworkGraph: teamworkGraph || { status: 'unavailable', relatedPages: [], relatedIssues: [] },
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Aggregates project-wide audit readiness across evaluated issues.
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
      totalMissingControls: 0,
      linkedSopCount: 0,
      releaseGatePassed: false,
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
  const totalMissingControls = issueAudits.reduce((a, i) => a + i.missingControls.length, 0);
  const linkedSopCount = issueAudits.reduce((a, i) => a + i.linkedSops.length, 0);

  const frameworkAverages = {};
  for (const fwKey of Object.keys(FRAMEWORKS)) {
    frameworkAverages[fwKey] = Math.round(
      issueAudits.reduce((a, i) => a + (i.frameworkScores?.[fwKey] || 0), 0) / total
    );
  }

  const releaseGatePassed = avgScore >= releaseGateThreshold && blockedCount === 0;

  return {
    projectKey,
    totalIssues: total,
    averageScore: avgScore,
    readyCount,
    needsEvidenceCount,
    blockedCount,
    totalMissingControls,
    linkedSopCount,
    releaseGatePassed,
    releaseGateThreshold,
    frameworkAverages,
    issues: issueAudits,
    evaluatedAt: new Date().toISOString(),
  };
}
