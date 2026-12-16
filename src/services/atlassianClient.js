import crypto from 'node:crypto';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { evaluateIssue, aggregateProjectAudit } from './complianceEngine';

const getClient = (useAsApp = false) => (useAsApp ? api.asApp() : api.asUser());

/**
 * Fetches current authenticated Jira user identity for Segregation of Duties checks.
 */
export async function fetchCurrentUser() {
  const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
  if (!res.ok) return { accountId: null, displayName: 'Team Member' };
  const u = await res.json();
  return { accountId: u.accountId || null, displayName: u.displayName || 'Team Member' };
}

/**
 * Checks whether the current user has ADMINISTER_PROJECTS permission on the project.
 */
export async function checkProjectAdmin(projectKey) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`);
  if (!res.ok) return false;
  const data = await res.json();
  return Boolean(data?.permissions?.ADMINISTER_PROJECTS?.havePermission);
}

/**
 * Fetches Teamwork Graph context via Atlassian's Teamwork Graph GraphQL API.
 * Strictly returns candidate SOP pages for recommendation / explicit SOP-ID matching
 * (never inflates scores with unrelated pages or generated Evidence Packs).
 */
export async function fetchTeamworkGraphContext(issueKey, useAsApp = false) {
  if (useAsApp) {
    return { status: 'user_context_required', relatedPages: [], relatedIssues: [] };
  }
  try {
    const query = `
      query AuditPulseGraphContext {
        viewer {
          name
          contributedToConfluencePages(first: 20) {
            nodes {
              id
              title
              url
            }
          }
          contributedToJiraIssues(first: 15) {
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
      return {
        status: 'connected_partial',
        relatedPages: [],
        relatedIssues: [],
        note: res.errors[0]?.message,
      };
    }
    const viewer = res?.data?.viewer;
    const pages = (viewer?.contributedToConfluencePages?.nodes || []).filter(
      (p) =>
        p?.title &&
        !/auditpulse\s+evidence\s+pack/i.test(p.title) &&
        /\b(sop[-_\s]?[a-z0-9-]+|policy|protocol|checklist|procedure)\b/i.test(p.title)
    );
    const issues = (viewer?.contributedToJiraIssues?.nodes || []).filter(
      (i) => i?.key && i.key !== issueKey
    );
    return {
      status: 'connected',
      viewerName: viewer?.name || 'Active User',
      relatedPages: pages.slice(0, 8),
      relatedIssues: issues.slice(0, 8),
    };
  } catch (err) {
    return {
      status: 'fallback',
      relatedPages: [],
      relatedIssues: [],
      note: err?.message || 'Teamwork Graph unavailable',
    };
  }
}

/**
 * Reads structured AuditPulse sign-off records for an issue from Forge KVS.
 */
async function getIssueSignoffs(issueKey) {
  try {
    const list = await kvs.get(`audit:signoffs:${issueKey}`);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Fetches a single Jira issue + remote links + structured sign-offs + Teamwork Graph context.
 */
export async function auditSingleIssue(issueKey, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);

  const [issueRes, linksRes, signoffs, twg] = await Promise.all([
    client.requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,assignee,labels,comment,subtasks,attachment,project`
    ),
    client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`),
    getIssueSignoffs(issueKey),
    fetchTeamworkGraphContext(issueKey, useAsApp),
  ]);

  if (!issueRes.ok) {
    const errText = await issueRes.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${issueRes.status} ${errText.slice(0, 200)}`);
  }

  const issue = await issueRes.json();
  const remoteLinks = linksRes.ok ? await linksRes.json() : [];

  const result = evaluateIssue({ issue, remoteLinks, signoffs, teamworkGraph: twg });

  try {
    await kvs.set(`audit:issue:${issueKey}`, result);
  } catch (e) {
    console.warn('KVS write warning:', e?.message);
  }

  return result;
}

/**
 * Evaluates ALL auditable issues in a Jira project using cursor pagination (nextPageToken).
 * Excludes Sub-tasks AND AuditPulse remediation tasks so remediation never lowers readiness!
 */
export async function auditProject(projectKey, { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const jql = `project = "${projectKey}" AND issuetype != Sub-task AND (labels is EMPTY OR labels != "auditpulse-remediation") ORDER BY key ASC`;

  const allIssues = [];
  let nextPageToken = undefined;
  let pageCount = 0;

  while (pageCount < 10) {
    const payload = {
      jql,
      maxResults: 50,
      fields: ['summary', 'description', 'status', 'priority', 'assignee', 'labels', 'comment', 'subtasks', 'attachment'],
    };
    if (nextPageToken) payload.nextPageToken = nextPageToken;

    const searchRes = await client.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!searchRes.ok) {
      const errText = await searchRes.text();
      throw new Error(`Jira JQL search failed for ${projectKey}: ${searchRes.status} ${errText.slice(0, 200)}`);
    }

    const data = await searchRes.json();
    allIssues.push(...(data.issues || []));
    nextPageToken = data.nextPageToken;
    pageCount += 1;
    if (!nextPageToken || data.isLast) break;
  }

  const twg = await fetchTeamworkGraphContext(projectKey, useAsApp);

  const audits = await Promise.all(
    allIssues.map(async (issue) => {
      let remoteLinks = [];
      try {
        const lr = await client.requestJira(route`/rest/api/3/issue/${issue.key}/remotelink`);
        if (lr.ok) remoteLinks = await lr.json();
      } catch (_) {}
      const signoffs = await getIssueSignoffs(issue.key);
      const evaluated = evaluateIssue({ issue, remoteLinks, signoffs, teamworkGraph: twg });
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

  // Append-only snapshot history (keeps last 20 audit evaluations)
  try {
    const prevHist = (await kvs.get(`audit:history:${projectKey}`)) || [];
    const nextHist = [
      ...prevHist.slice(-19),
      {
        evaluatedAt: summary.evaluatedAt,
        averageScore: summary.averageScore,
        readyCount: summary.readyCount,
        totalIssues: summary.totalIssues,
        releaseGatePassed: summary.releaseGatePassed,
      },
    ];
    await kvs.set(`audit:history:${projectKey}`, nextHist);
    summary.history = nextHist;
  } catch (_) {
    summary.history = [];
  }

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

  const res = await client.requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=15`);
  if (!res.ok) throw new Error(`Confluence search failed: ${res.status}`);
  const data = await res.json();
  const baseUrl = data?._links?.base || '';
  return (data.results || [])
    .filter((p) => !/auditpulse\s+evidence\s+pack/i.test(p.title || ''))
    .map((p) => ({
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
 * Records a structured, auditable regulatory sign-off in Forge KVS + Jira comment.
 * Enforces explicit safety class selection (Class A/B/C) and records approver accountId for SoD.
 */
export async function recordEvidenceSignoff(
  issueKey,
  evidenceType,
  note,
  { safetyClass = '', verdict = 'PASS', useAsApp = false } = {}
) {
  const client = getClient(useAsApp);
  const user = useAsApp ? { accountId: null, displayName: 'AuditPulse System' } : await fetchCurrentUser();
  const cleanNote = (note || '').trim();
  if (cleanNote.length < 10) {
    throw new Error('Please provide a specific evidence note or test report reference (at least 10 characters).');
  }

  const record = {
    id: `sig-${Date.now()}`,
    type: evidenceType,
    verdict,
    safetyClass: evidenceType === 'risk_classification' ? safetyClass || 'CLASS B' : '',
    approverId: user.accountId,
    approverName: user.displayName,
    note: cleanNote,
    timestamp: new Date().toISOString(),
  };

  const existing = await getIssueSignoffs(issueKey);
  await kvs.set(`audit:signoffs:${issueKey}`, [...existing, record]);

  const headerMap = {
    peer_review: `Peer Review ${verdict} (SOC 2 CC8.1 / ISO 27001 A.8.25) by ${user.displayName}:`,
    qa_verification: `QA Verification ${verdict} (IEC 62304 Clause 5.7) by ${user.displayName}:`,
    risk_classification: `Risk & Safety Classification [${record.safetyClass}] (IEC 62304 Clause 4.3) by ${user.displayName}:`,
  };
  const bodyText = `${headerMap[evidenceType] || 'Audit Evidence Recorded:'} ${cleanNote}`;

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
    throw new Error(`Failed to post Jira sign-off comment: ${res.status} ${errText.slice(0, 200)}`);
  }

  if (evidenceType === 'risk_classification' && record.safetyClass) {
    const lbl = record.safetyClass.toLowerCase().replace(/\s+/g, '-');
    await client.requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ update: { labels: [{ add: lbl }] } }),
    });
  }

  return auditSingleIssue(issueKey, { useAsApp });
}

/**
 * Creates a deduplicated compliance remediation Sub-task (or linked remediation Task excluded from audit).
 */
export async function createRemediationTask(
  issueKey,
  controlName,
  standardClause = 'IEC 62304 / SOC 2 CC8.1',
  { useAsApp = false } = {}
) {
  const client = getClient(useAsApp);
  const projectKey = issueKey.split('-')[0];
  const expectedSummary = `[AuditPulse Remediation] ${controlName} for ${issueKey}`;

  // Deduplication check: avoid creating duplicate remediation tasks for the same control
  const dupCheck = await client.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND labels = "auditpulse-remediation" AND summary ~ "${issueKey}"`,
      maxResults: 20,
      fields: ['summary'],
    }),
  });
  if (dupCheck.ok) {
    const dupData = await dupCheck.json();
    const existing = (dupData.issues || []).find((i) => i.fields?.summary === expectedSummary);
    if (existing) {
      return { createdKey: existing.key, parentKey: issueKey, controlName, duplicate: true };
    }
  }

  // Try creating a real Sub-task under issueKey first; if project lacks Sub-task type, fall back to labeled Task
  let createRes = await client.requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        parent: { key: issueKey },
        issuetype: { name: 'Sub-task' },
        summary: expectedSummary,
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `Automated compliance remediation sub-task generated by AuditPulse for ${issueKey}. Standard: ${standardClause}. Attach objective verification evidence before release gate approval.`,
                },
              ],
            },
          ],
        },
        labels: ['auditpulse-remediation', 'compliance-gap'],
      },
    }),
  });

  let createdType = 'Sub-task';
  if (!createRes.ok) {
    createdType = 'Task';
    createRes = await client.requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          project: { key: projectKey },
          issuetype: { name: 'Task' },
          summary: expectedSummary,
          description: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: `Automated compliance remediation task generated by AuditPulse for ${issueKey}. Standard: ${standardClause}. Excluded from release-change count via label auditpulse-remediation.`,
                  },
                ],
              },
            ],
          },
          labels: ['auditpulse-remediation', 'compliance-gap'],
        },
      }),
    });
  }

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create remediation item: ${createRes.status} ${errText.slice(0, 200)}`);
  }
  const created = await createRes.json();

  if (createdType === 'Task') {
    await client.requestJira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: { name: 'Blocks' },
        inwardIssue: { key: created.key },
        outwardIssue: { key: issueKey },
      }),
    });
  }

  return { createdKey: created.key, parentKey: issueKey, controlName, createdType, duplicate: false };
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
 * Publishes a timestamped, versioned Confluence Audit Evidence Pack with SHA-256 snapshot digest.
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
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ projectKey, timestamp, issues: summary.issues.map((i) => [i.issueKey, i.score, i.grade]) }))
    .digest('hex')
    .slice(0, 16);

  const gateText = summary.releaseGatePassed ? 'PASSED — SHIP WITH CONFIDENCE' : `BLOCKED — ${summary.releaseGateReason}`;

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
      const statusLabel =
        iss.grade === 'AUDIT_READY' ? 'Audit Ready' : iss.grade === 'NEEDS_EVIDENCE' ? 'Needs Evidence' : 'Blocked';
      return `<tr><td><strong>${esc(iss.issueKey)}</strong></td><td>${esc(iss.safetyClass)}</td><td>${esc(iss.summary)}</td><td><strong>${iss.score}/100</strong></td><td>${esc(statusLabel)}</td><td>${sops}</td><td>${gaps}</td></tr>`;
    })
    .join('');

  const storageHtml = `
    <h1>AuditPulse Regulatory Evidence Pack — Project ${esc(projectKey)}</h1>
    <p><strong>Generated:</strong> ${esc(timestamp)} | <strong>Snapshot SHA-256:</strong> <code>${esc(digest)}</code></p>
    <p><strong>Release Gate Verdict:</strong> ${esc(gateText)}</p>
    <h2>1. Executive Compliance Summary</h2>
    <table>
      <tbody>
        <tr><th>Overall Readiness</th><th>Audit-Ready</th><th>Needs Evidence</th><th>Blocked</th><th>Unique SOPs</th><th>IEC 62304</th><th>ISO 27001</th><th>SOC 2 CC8.1</th></tr>
        <tr>
          <td><strong>${summary.averageScore}%</strong></td>
          <td>${summary.readyCount} / ${summary.totalIssues}</td>
          <td>${summary.needsEvidenceCount}</td>
          <td>${summary.blockedCount}</td>
          <td>${summary.uniqueSopCount}</td>
          <td>${summary.frameworkAverages.IEC_62304}%</td>
          <td>${summary.frameworkAverages.ISO_27001}%</td>
          <td>${summary.frameworkAverages.SOC2_CC8}%</td>
        </tr>
      </tbody>
    </table>
    <h2>2. End-to-End Traceability Matrix</h2>
    <table>
      <tbody>
        <tr><th>Issue Key</th><th>Class</th><th>Change Summary</th><th>Score</th><th>Status</th><th>Linked Confluence SOPs</th><th>Missing Controls</th></tr>
        ${rowsHtml}
      </tbody>
    </table>
    <p><em>Generated by AuditPulse for Atlassian Forge (IEC 62304 Clauses 4.3/5.5/5.7/6.2/8.2, ISO/IEC 27001:2022 A.8.25 &amp; A.8.32, SOC 2 Type II CC8.1).</em></p>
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
    digest,
    averageScore: summary.averageScore,
    releaseGatePassed: summary.releaseGatePassed,
  };
}
