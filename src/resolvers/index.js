import Resolver from '@forge/resolver';
import {
  auditSingleIssue,
  auditProject,
  checkProjectAdmin,
  searchConfluenceSops,
  linkSopToIssue,
  recordEvidenceSignoff,
  recordBreakGlassOverride,
  createRemediationTask,
  listConfluenceSpaces,
  publishConfluenceAuditPack,
  loadDemoScenario,
  setThreshold,
} from '../services/atlassianClient';
import { clampThreshold } from '../services/inputs';

const resolver = new Resolver();

resolver.define('getIssueAudit', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  if (!issueKey) {
    return { error: 'No Jira issue key found in context.' };
  }
  const audit = await auditSingleIssue(issueKey);
  const projectKey = issueKey.split('-')[0];
  const isAdmin = await checkProjectAdmin(projectKey).catch(() => false);
  return { ...audit, isAdmin, currentUserAccountId: context?.accountId || null };
});

resolver.define('searchSops', async ({ payload }) => {
  const query = payload?.query || '';
  return searchConfluenceSops(query);
});

resolver.define('linkSop', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const { sopUrl, sopTitle } = payload || {};
  if (!issueKey || !sopUrl) {
    throw new Error('Missing issueKey or sopUrl');
  }
  return linkSopToIssue(issueKey, sopUrl, sopTitle || 'Confluence SOP');
});

resolver.define('recordSignoff', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const { evidenceType, note, safetyClass, verdict, evidenceRef, reviewed } = payload || {};
  if (!issueKey || !evidenceType) {
    throw new Error('Missing issueKey or evidenceType');
  }
  return recordEvidenceSignoff(issueKey, evidenceType, note, {
    safetyClass: safetyClass || '',
    verdict: verdict || 'PASS',
    evidenceRef: evidenceRef || '',
    reviewed: reviewed || null,
  });
});

resolver.define('recordBreakGlass', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const { justification, reviewed } = payload || {};
  if (!issueKey || !justification) {
    throw new Error('Missing issueKey or justification');
  }
  const audit = await recordBreakGlassOverride(issueKey, justification, { reviewed: reviewed || null });
  return { ...audit, isAdmin: true };
});

resolver.define('createRemediationTask', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const { controlName, standardClause } = payload || {};
  if (!issueKey || !controlName) {
    throw new Error('Missing issueKey or controlName');
  }
  return createRemediationTask(issueKey, controlName, standardClause);
});

resolver.define('getProjectAudit', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  const fixVersion = payload?.fixVersion || '';
  const [summary, spaces, isAdmin] = await Promise.all([
    auditProject(projectKey, { fixVersion }),
    listConfluenceSpaces(),
    checkProjectAdmin(projectKey),
  ]);
  return { summary, spaces, isAdmin };
});

resolver.define('publishAuditPack', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  const spaceKey = payload?.spaceKey || '';
  const fixVersion = payload?.fixVersion || '';
  return publishConfluenceAuditPack(projectKey, spaceKey, { fixVersion });
});

resolver.define('loadDemoScenario', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  return loadDemoScenario(projectKey);
});

resolver.define('saveProjectConfig', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  const isAdmin = await checkProjectAdmin(projectKey);
  if (!isAdmin) {
    throw new Error('Only Jira Project Administrators can modify Release Gate thresholds.');
  }
  const threshold = clampThreshold(payload?.releaseGateThreshold);
  await setThreshold(projectKey, threshold);
  return auditProject(projectKey, { fixVersion: payload?.fixVersion || '' });
});

resolver.define('getMacroMatrix', async ({ payload }) => {
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase(); // validated again inside auditProject
  const fixVersion = String(payload?.fixVersion || '').trim();
  // Always evaluate live under the viewing user's permissions — never leak another user's cached data
  try {
    return await auditProject(projectKey, { fixVersion });
  } catch (err) {
    return {
      error: `Unable to load live compliance matrix for project ${projectKey}. Verify you have Browse Projects permission. (${err?.message || 'Access denied'})`,
    };
  }
});

export const handler = resolver.getDefinitions();
