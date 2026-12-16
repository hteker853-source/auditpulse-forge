import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { evaluateIssue, aggregateProjectAudit } from './complianceEngine';

const getClient = (useAsApp = false) => (useAsApp ? api.asApp() : api.asUser());

/**
 * Fetches Teamwork Graph context via Atlassian's Teamwork Graph GraphQL API.
 * Gracefully degrades if the site does not yet have graph edges populated.
 */
export async function fetchTeamworkGraphContext(issueKey, useAsApp = false) {
  if (useAsApp) {
    // Teamwork Graph API requires user context (.asUser())
    return { status: 'user_context_required', relatedPages: [], relatedIssues: [] };
  }
  try {
    const query = `
      query AuditPulseGraphContext {
        viewer {
          name
          contributedToConfluencePages(first: 10) {
            nodes {
              id
              title
              url
            }
          }
          contributedToJiraIssues(first: 10) {
            nodes {
              key
              title
            }
          }
        }
      }
    `;
    const res = await api.asUser().requestTeamworkGraph(query);
    if (res?.errors?.length) {
      console.warn('Teamwork Graph returned errors:', JSON.stringify(res.errors).slice(0, 200));
      return { status: 'connected_partial', relatedPages: [], relatedIssues: [], note: res.errors[0]?.message };
    }
    const viewer = res?.data?.viewer;
    const pages = (viewer?.contributedToConfluencePages?.nodes || []).filter((p) =>
      p?.title && /(sop|policy|iec|iso|soc|audit|release|verification)/i.test(p.title)
    );
    const issues = (viewer?.contributedToJiraIssues?.nodes || []).filter((i) => i?.key && i.key !== issueKey);
    return {
      status: 'connected',
      viewerName: viewer?.name || 'Active User',
      relatedPages: pages.slice(0, 5),
      relatedIssues: issues.slice(0, 5),
    };
  } catch (err) {
    console.warn('Teamwork Graph unavailable or not enabled on site:', err?.message);
    return { status: 'fallback', relatedPages: [], relatedIssues: [], note: err?.message || 'Graph unavailable' };
  }
}

/**
 * Fetches a single Jira issue + remote links, runs the compliance engine, and caches in Forge KVS.
 */
export async function auditSingleIssue(issueKey, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);

  const [issueRes, linksRes, twg] = await Promise.all([
    client.requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,assignee,labels,comment,subtasks,attachment,project`
    ),
    client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`),
    fetchTeamworkGraphContext(issueKey, useAsApp),
  ]);

  if (!issueRes.ok) {
    const errText = await issueRes.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${issueRes.status} ${errText.slice(0, 200)}`);
  }

  const issue = await issueRes.json();
  const remoteLinks = linksRes.ok ? await linksRes.json() : [];

  const result = evaluateIssue({ issue, remoteLinks, teamworkGraph: twg });

  // Cache in Forge KVS for fast macro/dashboard reads and historical trail
  try {
    await kvs.set(`audit:issue:${issueKey}`, result);
  } catch (e) {
    console.warn('KVS write warning:', e?.message);
  }

  return result;
}

/**
 * Evaluates all non-subtask issues in a Jira project and stores the project summary in Forge KVS.
 */
export async function auditProject(projectKey, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const jql = `project = "${projectKey}" AND issuetype != Sub-task ORDER BY key ASC`;

  const searchRes = await client.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      maxResults: 30,
      fields: ['summary', 'description', 'status', 'priority', 'assignee', 'labels', 'comment', 'subtasks', 'attachment'],
    }),
  });

  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`Jira JQL search failed for ${projectKey}: ${searchRes.status} ${errText.slice(0, 200)}`);
  }

  const searchData = await searchRes.json();
  const issues = searchData.issues || [];
  const twg = await fetchTeamworkGraphContext(projectKey, useAsApp);

  const audits = await Promise.all(
    issues.map(async (issue) => {
      let remoteLinks = [];
      try {
        const lr = await client.requestJira(route`/rest/api/3/issue/${issue.key}/remotelink`);
        if (lr.ok) remoteLinks = await lr.json();
      } catch (_) {}
      const evaluated = evaluateIssue({ issue, remoteLinks, teamworkGraph: twg });
      try {
        await kvs.set(`audit:issue:${issue.key}`, evaluated);
      } catch (_) {}
      return evaluated;
    })
  );

  let threshold = 85;
  try {
    const cfg = await kvs.get(`audit:config:${projectKey}`);
    if (cfg?.releaseGateThreshold) threshold = Number(cfg.releaseGateThreshold);
  } catch (_) {}

  const summary = aggregateProjectAudit(projectKey, audits, threshold);
  summary.teamworkGraphStatus = twg.status;
  summary.teamworkGraphPages = twg.relatedPages || [];

  try {
    await kvs.set(`audit:project:${projectKey}`, summary);
  } catch (_) {}

  return summary;
}

/**
 * Searches Confluence for SOP/policy pages to offer one-click SOP linkage.
 */
export async function searchConfluenceSops(queryText = '', { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const cql = queryText.trim()
    ? `type = "page" AND title ~ "${queryText.trim().replace(/"/g, '')}"`
    : `type = "page" ORDER BY lastmodified DESC`;

  const res = await client.requestConfluence(
    route`/wiki/rest/api/content/search?cql=${cql}&limit=15`
  );
  if (!res.ok) {
    throw new Error(`Confluence search failed: ${res.status}`);
  }
  const data = await res.json();
  const baseUrl = data?._links?.base || '';
  return (data.results || []).map((p) => ({
    id: p.id,
    title: p.title,
    url: `${baseUrl}${p._links?.webui || ''}`,
  }));
}

/**
 * Links a Confluence SOP page to a Jira issue as a verified remote link.
 */
export async function linkSopToIssue(issueKey, sopUrl, sopTitle, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      object: {
        url: sopUrl,
        title: `${sopTitle} (AuditPulse SOP)`,
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to link SOP: ${res.status} ${errText.slice(0, 200)}`);
  }
  return auditSingleIssue(issueKey, { useAsApp });
}

/**
 * Records a structured regulatory sign-off comment (Peer Review, QA Verification, or Risk Classification).
 */
export async function recordEvidenceSignoff(issueKey, evidenceType, note, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const prefixes = {
    peer_review: 'Peer Review Approved (SOC 2 CC8.1 / ISO 27001 A.8.25):',
    qa_verification: 'QA Verification Passed (IEC 62304 Clause 5.7):',
    risk_classification: 'Risk & Safety Classification (IEC 62304 Clause 4.3): Class B —',
  };
  const bodyText = `${prefixes[evidenceType] || 'Audit Evidence Recorded:'} ${note || 'Verified via AuditPulse Compliance Panel.'}`;

  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: bodyText }] }],
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to record sign-off: ${res.status} ${errText.slice(0, 200)}`);
  }

  // If risk_classification, also append class-b label so risk check passes cleanly
  if (evidenceType === 'risk_classification') {
    await client.requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ update: { labels: [{ add: 'risk-assessed' }] } }),
    });
  }

  return auditSingleIssue(issueKey, { useAsApp });
}

/**
 * Creates a structured compliance remediation Task linked to the parent issue.
 */
export async function createRemediationTask(issueKey, controlName, standardClause = 'IEC 62304 / SOC 2 CC8.1', { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const projectKey = issueKey.split('-')[0];

  const createRes = await client.requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { name: 'Task' },
        summary: `[AuditPulse Remediation] ${controlName} for ${issueKey}`,
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `Automated compliance remediation task generated by AuditPulse for ${issueKey}. Required standard: ${standardClause}. Complete and attach objective evidence before release gate approval.`,
                },
              ],
            },
          ],
        },
        labels: ['auditpulse-remediation', 'compliance-gap'],
      },
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create remediation task: ${createRes.status} ${errText.slice(0, 200)}`);
  }
  const created = await createRes.json();

  // Link the new remediation task to the parent issue
  await client.requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: { name: 'Blocks' },
      inwardIssue: { key: created.key },
      outwardIssue: { key: issueKey },
    }),
  });

  return { createdKey: created.key, parentKey: issueKey, controlName };
}

/**
 * Lists Confluence spaces so users can choose where to publish the Audit Evidence Pack.
 */
export async function listConfluenceSpaces({ useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const res = await client.requestConfluence(route`/wiki/api/v2/spaces?limit=25`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map((sp) => ({ id: sp.id, key: sp.key, name: sp.name }));
}

/**
 * Publishes an audit-ready Confluence Traceability Matrix (Audit Evidence Pack) page.
 */
export async function publishConfluenceAuditPack(projectKey, preferredSpaceKey = '', { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const summary = await auditProject(projectKey, { useAsApp });
  const spaces = await listConfluenceSpaces({ useAsApp });

  const targetSpace =
    spaces.find((s) => preferredSpaceKey && s.key.toUpperCase() === preferredSpaceKey.toUpperCase()) ||
    spaces.find((s) => s.key === 'MEDCOMP') ||
    spaces[0];

  if (!targetSpace) {
    throw new Error('No Confluence space available to publish Audit Evidence Pack.');
  }

  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const gateText = summary.releaseGatePassed ? 'PASSED — SHIP WITH CONFIDENCE' : 'BLOCKED — EVIDENCE GAPS REMAIN';

  const esc = (str) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const rowsHtml = summary.issues
    .map((iss) => {
      const sops = iss.linkedSops.length ? iss.linkedSops.map((s) => esc(s.title)).join('<br/>') : '<em>None</em>';
      const gaps = iss.missingControls.length
        ? iss.missingControls.map((m) => esc(m.name)).join(', ')
        : 'None (Audit Ready)';
      const statusLabel = iss.grade === 'AUDIT_READY' ? 'Audit Ready' : iss.grade === 'NEEDS_EVIDENCE' ? 'Needs Evidence' : 'Blocked';
      return `<tr><td><strong>${esc(iss.issueKey)}</strong></td><td>${esc(iss.summary)}</td><td><strong>${iss.score}/100</strong></td><td>${esc(statusLabel)}</td><td>${sops}</td><td>${gaps}</td></tr>`;
    })
    .join('');

  const storageHtml = `
    <h1>AuditPulse Regulatory Evidence Pack — Project ${esc(projectKey)}</h1>
    <p><strong>Generated:</strong> ${esc(timestamp)} | <strong>Release Gate Verdict:</strong> ${esc(gateText)}</p>
    <h2>1. Executive Compliance Summary</h2>
    <table>
      <tbody>
        <tr><th>Overall Readiness Score</th><th>Audit-Ready Issues</th><th>Needs Evidence</th><th>Blocked Issues</th><th>IEC 62304</th><th>ISO 27001</th><th>SOC 2 CC8.1</th></tr>
        <tr>
          <td><strong>${summary.averageScore}%</strong></td>
          <td>${summary.readyCount} / ${summary.totalIssues}</td>
          <td>${summary.needsEvidenceCount}</td>
          <td>${summary.blockedCount}</td>
          <td>${summary.frameworkAverages.IEC_62304}%</td>
          <td>${summary.frameworkAverages.ISO_27001}%</td>
          <td>${summary.frameworkAverages.SOC2_CC8}%</td>
        </tr>
      </tbody>
    </table>
    <h2>2. End-to-End Traceability Matrix</h2>
    <table>
      <tbody>
        <tr><th>Issue Key</th><th>Change Summary</th><th>Score</th><th>Status</th><th>Linked Confluence SOPs</th><th>Missing Controls</th></tr>
        ${rowsHtml}
      </tbody>
    </table>
    <p><em>Generated automatically by AuditPulse for Atlassian Forge (IEC 62304, ISO/IEC 27001:2022 A.8.32, SOC 2 Type II CC8.1).</em></p>
  `.trim();

  const title = `AuditPulse Evidence Pack — ${projectKey} (${timestamp})`;
  const createRes = await client.requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId: String(targetSpace.id),
      status: 'current',
      title,
      body: { representation: 'storage', value: storageHtml },
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to publish Confluence Audit Pack: ${createRes.status} ${errText.slice(0, 200)}`);
  }

  const page = await createRes.json();
  return {
    pageId: page.id,
    title: page.title,
    spaceKey: targetSpace.key,
    webui: page._links?.webui || '',
    averageScore: summary.averageScore,
    releaseGatePassed: summary.releaseGatePassed,
  };
}
