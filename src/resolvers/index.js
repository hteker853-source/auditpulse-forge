import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import {
  auditSingleIssue,
  auditProject,
  searchConfluenceSops,
  linkSopToIssue,
  recordEvidenceSignoff,
  createRemediationTask,
  listConfluenceSpaces,
  publishConfluenceAuditPack,
} from '../services/atlassianClient';

const resolver = new Resolver();

resolver.define('getIssueAudit', async ({ context, payload }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  if (!issueKey) {
    return { error: 'No Jira issue key found in context.' };
  }
  return auditSingleIssue(issueKey);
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
  const { evidenceType, note } = payload || {};
  if (!issueKey || !evidenceType) {
    throw new Error('Missing issueKey or evidenceType');
  }
  return recordEvidenceSignoff(issueKey, evidenceType, note);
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
  const projectKey = payload?.projectKey || context?.extension?.project?.key || 'MED';
  const [summary, spaces] = await Promise.all([
    auditProject(projectKey),
    listConfluenceSpaces(),
  ]);
  return { summary, spaces };
});

resolver.define('publishAuditPack', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key || 'MED';
  const spaceKey = payload?.spaceKey || '';
  return publishConfluenceAuditPack(projectKey, spaceKey);
});

resolver.define('saveProjectConfig', async ({ context, payload }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key || 'MED';
  const threshold = Math.max(50, Math.min(100, Number(payload?.releaseGateThreshold || 85)));
  await kvs.set(`audit:config:${projectKey}`, { releaseGateThreshold: threshold });
  return auditProject(projectKey);
});

resolver.define('getMacroMatrix', async ({ payload }) => {
  const projectKey = (payload?.projectKey || 'MED').trim().toUpperCase();
  try {
    // Live evaluation using user context; falls back to cached KVS snapshot if needed
    return await auditProject(projectKey);
  } catch (err) {
    const cached = await kvs.get(`audit:project:${projectKey}`);
    if (cached) return cached;
    return { error: err?.message || `Unable to load audit matrix for ${projectKey}` };
  }
});

export const handler = resolver.getDefinitions();
