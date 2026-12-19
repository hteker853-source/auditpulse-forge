import { handler } from './resolvers';
import {
  auditSingleIssue,
  auditProject,
  createRemediationTask,
  publishConfluenceAuditPack,
  searchConfluenceSops,
} from './services/atlassianClient';
export { validateReleaseTransition } from './validator';

export { handler };

/**
 * Rovo Agent & Atlassian MCP Tool 1: Evaluate a single Jira issue.
 */
export const rovoEvaluateIssue = async (payload) => {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return { ok: false, error: 'Please specify a Jira issue key (e.g., MED-3).' };
  }
  try {
    const result = await auditSingleIssue(issueKey);
    return {
      ok: true,
      issueKey: result.issueKey,
      summary: result.summary,
      score: result.score,
      grade: result.grade,
      chainBroken: Boolean(result.chainBroken),
      breakGlassActive: Boolean(result.breakGlassActive),
      breakGlass: result.breakGlass || null,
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
  } catch (err) {
    return { ok: false, error: err?.message || `Unable to evaluate ${issueKey}.` };
  }
};

/**
 * Rovo Agent & Atlassian MCP Tool 2: Evaluate an entire Jira project's release audit readiness.
 */
export const rovoEvaluateProject = async (payload) => {
  const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
  if (!projectKey) return { ok: false, error: 'Please specify a Jira project key.' };
  const fixVersion = payload?.fixVersion || '';
  try {
    const summary = await auditProject(projectKey, { fixVersion });
    return {
      ok: true,
      projectKey: summary.projectKey,
      fixVersion: fixVersion || null,
      gateRule: `Every change must individually reach threshold ${summary.releaseGateThreshold}/100 (Class C always 100/100). No project average is used.`,
      releaseGatePassed: summary.releaseGatePassed,
      releaseGateReason: summary.releaseGateReason,
      releaseGateThreshold: summary.releaseGateThreshold,
      counts: {
        total: summary.totalIssues,
        auditReady: summary.readyCount,
        needsEvidence: summary.needsEvidenceCount,
        blocked: summary.blockedCount,
        breakGlassOverrides: summary.breakGlassCount || 0,
      },
      blockingIssues: summary.issues
        .filter((i) => i.grade !== 'AUDIT_READY')
        .map((i) => ({
          issueKey: i.issueKey,
          summary: i.summary,
          score: i.score,
          grade: i.grade,
          chainBroken: Boolean(i.chainBroken),
          breakGlassActive: Boolean(i.breakGlassActive),
          breakGlass: i.breakGlass || null,
          safetyClass: i.safetyClass,
          missingControls: i.missingControls.map((m) => ({ name: m.name, reason: m.evidence })),
        })),
    };
  } catch (err) {
    return { ok: false, error: err?.message || `Unable to evaluate project ${projectKey}.` };
  }
};

/**
 * Rovo Agent & Atlassian MCP Tool 3: Create a compliance remediation task for a missing control.
 */
export const rovoCreateRemediation = async (payload) => {
  const issueKey = payload?.issueKey;
  const controlName = payload?.controlName;
  if (!issueKey || !controlName) {
    return { ok: false, error: 'Both issueKey and controlName are required.' };
  }
  try {
    return await createRemediationTask(issueKey, controlName);
  } catch (err) {
    return { ok: false, error: err?.message || `Unable to create remediation task for ${issueKey}.` };
  }
};

/**
 * Rovo Agent & Atlassian MCP Tool 4: Publish a Confluence Audit Evidence Pack page.
 */
export const rovoGenerateAuditPack = async (payload) => {
  const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
  if (!projectKey) return { ok: false, error: 'Please specify a Jira project key.' };
  const spaceKey = payload?.spaceKey || '';
  const fixVersion = payload?.fixVersion || '';
  try {
    return await publishConfluenceAuditPack(projectKey, spaceKey, { fixVersion });
  } catch (err) {
    return { ok: false, error: err?.message || `Unable to publish audit pack for ${projectKey}.` };
  }
};

/**
 * Rovo Agent & Atlassian MCP Tool 5: Suggest approved Confluence SOP candidates for a Jira issue.
 * Read-only recommendation — linking and signing remain explicit human actions.
 */
export const rovoSuggestSops = async (payload) => {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  const explicitQuery = String(payload?.query || '').trim();
  if (!issueKey && !explicitQuery) {
    return { ok: false, error: 'Provide either an issueKey (e.g., MED-3) or a search query.' };
  }
  try {
    let query = explicitQuery;
    let alreadyLinked = [];
    if (issueKey) {
      const audit = await auditSingleIssue(issueKey);
      alreadyLinked = (audit.linkedSops || []).map((s) => s.title);
      if (!query) {
        const stop = new Set(['with', 'from', 'that', 'this', 'into', 'for', 'and', 'the', 'update', 'change', 'fix']);
        const words = String(audit.summary || '')
          .replace(/[^a-zA-Z0-9\s-]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !stop.has(w.toLowerCase()));
        query = words.slice(0, 2).join(' ');
      }
    }
    let candidates = await searchConfluenceSops(query);
    // A title match on the issue summary is often empty; then list every approved SOP instead.
    if (!explicitQuery && query && !(candidates || []).length) {
      query = '';
      candidates = await searchConfluenceSops('');
    }
    return {
      ok: true,
      issueKey: issueKey || null,
      queryUsed: query || '(all approved SOPs)',
      alreadyLinked,
      candidates: (candidates || []).slice(0, 8),
      note: 'Review and link the governing SOP from the Jira issue panel; sign-offs remain human-only.',
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Unable to search approved Confluence SOPs.' };
  }
};
