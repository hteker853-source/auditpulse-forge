import { handler } from './resolvers';
import {
  auditSingleIssue,
  auditProject,
  createRemediationTask,
  publishConfluenceAuditPack,
} from './services/atlassianClient';
export { validateReleaseTransition } from './validator';

export { handler };

/**
 * Automatic Jira event trigger: re-evaluates compliance whenever an issue is created or updated
 * and keeps Forge KVS synchronized in real time.
 */
export const issueTriggerHandler = async (event) => {
  const issueKey = event?.issue?.key;
  if (!issueKey) return { ok: false, reason: 'No issue key in event' };
  try {
    const result = await auditSingleIssue(issueKey, { useAsApp: true });
    console.log(
      `[AuditPulse Trigger] ${event?.eventType} ${issueKey} -> score=${result.score} grade=${result.grade} missing=${result.missingControls.length}`
    );
    return { ok: true, issueKey, score: result.score, grade: result.grade };
  } catch (err) {
    console.error(`[AuditPulse Trigger Error] ${issueKey}:`, err?.message);
    return { ok: false, error: err?.message };
  }
};

/**
 * Rovo Agent & Atlassian MCP Tool 1: Evaluate a single Jira issue.
 */
export const rovoEvaluateIssue = async (payload) => {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return { error: 'Please specify a Jira issue key (e.g., MED-3).' };
  }
  const result = await auditSingleIssue(issueKey);
  return {
    issueKey: result.issueKey,
    summary: result.summary,
    score: result.score,
    grade: result.grade,
    frameworkScores: result.frameworkScores,
    safetyClass: result.safetyClass,
    linkedSops: result.linkedSops,
    missingControls: result.missingControls.map((c) => ({
      name: c.name,
      standard: c.standard,
      weight: c.weight,
      reason: c.evidence,
    })),
    unverifiedAttachments: result.unverifiedMentions,
    evaluatedAt: result.evaluatedAt,
  };
};

/**
 * Rovo Agent & Atlassian MCP Tool 2: Evaluate an entire Jira project's release audit readiness.
 */
export const rovoEvaluateProject = async (payload) => {
  const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
  if (!projectKey) return { error: 'Please specify a Jira project key.' };
  console.log('[AuditPulse Rovo/MCP] evaluate-project-readiness', JSON.stringify({ projectKey, context: payload?.context ? Object.keys(payload.context) : null, cloudId: payload?.context?.cloudId, moduleKey: payload?.context?.moduleKey, installContext: payload?.context?.installContext }));
  const summary = await auditProject(projectKey);
  return {
    projectKey: summary.projectKey,
    averageScore: summary.averageScore,
    releaseGatePassed: summary.releaseGatePassed,
    releaseGateReason: summary.releaseGateReason,
    releaseGateThreshold: summary.releaseGateThreshold,
    counts: {
      total: summary.totalIssues,
      auditReady: summary.readyCount,
      needsEvidence: summary.needsEvidenceCount,
      blocked: summary.blockedCount,
    },
    frameworkAverages: summary.frameworkAverages,
    blockingIssues: summary.issues
      .filter((i) => i.grade !== 'AUDIT_READY')
      .map((i) => ({
        issueKey: i.issueKey,
        summary: i.summary,
        score: i.score,
        grade: i.grade,
        safetyClass: i.safetyClass,
        missingControls: i.missingControls.map((m) => ({ name: m.name, reason: m.evidence })),
      })),
  };
};

/**
 * Rovo Agent & Atlassian MCP Tool 3: Create a compliance remediation task for a missing control.
 */
export const rovoCreateRemediation = async (payload) => {
  const issueKey = payload?.issueKey;
  const controlName = payload?.controlName;
  if (!issueKey || !controlName) {
    return { error: 'Both issueKey and controlName are required.' };
  }
  return createRemediationTask(issueKey, controlName);
};

/**
 * Rovo Agent & Atlassian MCP Tool 4: Publish a Confluence Audit Evidence Pack page.
 */
export const rovoGenerateAuditPack = async (payload) => {
  const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
  if (!projectKey) return { error: 'Please specify a Jira project key.' };
  const spaceKey = payload?.spaceKey || '';
  return publishConfluenceAuditPack(projectKey, spaceKey);
};
