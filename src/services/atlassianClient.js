import crypto from 'node:crypto';
import { kvs } from '@forge/kvs';
import { sealRecord, sealChain, verifyChain } from './seal';
import { withRetry } from './retry';
import { normIssueKey, normProjectKey, cleanText, clampThreshold } from './inputs';
import api, { route } from '@forge/api';
import {
  fpMatches,
  evaluateIssue,
  aggregateProjectAudit,
  changeFingerprint,
  resolveSafetyClass,
  sopSnapshotFor,
  SOP_LABELS,
  SAFETY_CLASSES,
  extractAdfText,
} from './complianceEngine';

const getClient = (useAsApp = false) => withRetry(useAsApp ? api.asApp() : api.asUser());

/**
 * Fetches current authenticated Jira user identity for Segregation of Duties checks.
 */
export async function fetchCurrentUser() {
  const res = await withRetry(api.asUser()).requestJira(route`/rest/api/3/myself`);
  if (!res.ok) return { accountId: null, displayName: 'Team Member' };
  const u = await res.json();
  return { accountId: u.accountId || null, displayName: u.displayName || 'Team Member' };
}

/**
 * Checks whether the current user has ADMINISTER_PROJECTS permission on the project.
 */
export async function checkProjectAdmin(projectKey) {
  const res = await withRetry(api.asUser())
    .requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`);
  if (!res.ok) return false;
  const data = await res.json();
  return Boolean(data?.permissions?.ADMINISTER_PROJECTS?.havePermission);
}

/** Whether the calling user holds a Jira project permission (evaluated as that user, never as the app). */
export async function hasProjectPermission(projectKey, permission) {
  const res = await withRetry(api.asUser()).requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permission}`);
  if (!res.ok) return false;
  return Boolean((await res.json())?.permissions?.[permission]?.havePermission);
}

const ISSUE_FIELDS = 'summary,description,status,priority,assignee,reporter,labels,attachment,project';

/**
 * Sign-off records live in a Jira issue property written by the app (asApp) and sealed with an
 * HMAC key that only the app holds (Forge encrypted variable). Why not Forge storage: storage is
 * per installation, so a Rovo/MCP call routed through the Confluence installation could not see
 * what was signed in Jira. A user can edit issue properties by REST, but cannot forge a record:
 * a record whose seal does not verify is ignored and counted as tampered.
 */
const SIGNOFF_PROP = 'auditpulse.signoffs';
const sealKey = () => {
  const k = process.env.AUDITPULSE_SIGNING_KEY;
  if (!k || k.length < 24) throw new Error('AuditPulse signing key is not configured; nothing can be signed or trusted.');
  return k;
};
const currentKid = () => process.env.AUDITPULSE_KEY_ID || 'k1';
/** Key rotation: set AUDITPULSE_KEY_ID to a new id and AUDITPULSE_SIGNING_KEY to the new key; keep the old key as
 *  AUDITPULSE_SIGNING_KEY_PREV with AUDITPULSE_KEY_ID_PREV so existing records still verify until they are re-sealed. */
const keyFor = (kid) => {
  if (kid === currentKid()) return sealKey();
  const prev = process.env.AUDITPULSE_SIGNING_KEY_PREV;
  if (prev && kid && kid === process.env.AUDITPULSE_KEY_ID_PREV) return prev;
  return null;
};
export { sealRecord };

/** Reads and verifies the sign-off chain. `broken` is true when the stored history was tampered with or deleted. */
export async function readSignoffs(issueKey, siteId = '') {
  const res = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/properties/${SIGNOFF_PROP}`);
  if (res.status === 404) {
    const head = await kvs.get(`audit:head:${issueKey}`);
    if (head) {
      console.warn(`[AuditPulse] sign-off property of ${issueKey} was deleted while an anchor exists; failing closed.`);
      return { records: [], broken: true, raw: null };
    }
    return { records: [], broken: false, raw: null };
  }
  if (!res.ok) throw new Error(`Cannot read sign-offs of ${issueKey}: ${res.status}`);
  const list = (await res.json())?.value?.records;
  sealKey(); // fail closed when the key is missing
  const resolvedSite = siteId || (Array.isArray(list) && list.some((r) => r?.v >= 3) ? await siteOrigin(withRetry(api.asApp())) : '');
  const { ok, records } = verifyChain(issueKey, list, keyFor, resolvedSite);
  if (!ok) {
    console.warn(`[AuditPulse] sign-off chain of ${issueKey} is broken; all its evidence is ignored.`);
    return { records: [], broken: true, raw: list };
  }
  // Anchor kept in app storage (not in the Jira property): detects deletion of the newest records.
  const head = await kvs.get(`audit:head:${issueKey}`);
  if (head && (records.length < head.seq || records[head.seq - 1]?.seal !== head.seal)) {
    console.warn(`[AuditPulse] sign-off history of ${issueKey} was truncated or replaced; its evidence is ignored.`);
    return { records: [], broken: true, raw: list };
  }
  return { records, broken: false, raw: list };
}

export async function getIssueSignoffs(issueKey, siteId = '') {
  return (await readSignoffs(issueKey, siteId)).records;
}

/** Jira rejects issue property values above 32768 characters. */
const PROPERTY_LIMIT = 32768;

/** Keeps a copy of a tampered history so a later sign-off cannot silently erase the trace. */
async function quarantine(issueKey, raw) {
  const prop = `${SIGNOFF_PROP}.quarantine`;
  const cur = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/properties/${prop}`);
  const entries = cur.ok ? ((await cur.json())?.value?.entries || []) : [];
  const json = JSON.stringify(raw);
  // A copy too large for one property is kept as its digest, size and beginning, so a junk value cannot block the restart.
  entries.push(json.length <= PROPERTY_LIMIT / 2
    ? { at: new Date().toISOString(), raw }
    : { at: new Date().toISOString(), truncated: true, length: json.length, sha256: crypto.createHash('sha256').update(json).digest('hex'), head: json.slice(0, 4000) });
  let kept = entries.slice(-5);
  while (kept.length > 1 && JSON.stringify({ entries: kept }).length > PROPERTY_LIMIT) kept = kept.slice(1);
  const put = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/properties/${prop}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: kept }),
  });
  if (!put.ok) throw new Error(`The evidence history of ${issueKey} is broken and could not be quarantined (${put.status}); nothing was signed.`);
}

const LOCK_TRIES = 8;
/** One writer per issue at a time (KVS create-if-absent with a TTL, so a crashed writer cannot block for long). */
async function withIssueLock(issueKey, fn) {
  const key = `audit:lock:${issueKey}`;
  let locked = false;
  for (let i = 0; i < LOCK_TRIES && !locked; i++) {
    try {
      await kvs.set(key, { at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 30, unit: 'SECONDS' } });
      locked = true;
    } catch (err) {
      if (err?.code !== 'KEY_ALREADY_EXISTS' && !/already exists/i.test(String(err?.message))) throw err;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
  if (!locked) throw new Error('Another sign-off is being written on this issue; please try again in a few seconds.');
  try {
    return await fn();
  } finally {
    await kvs.delete(key).catch(() => {});
  }
}

/** Appends one record to the chain as it is now. The history is never replaced by an empty list. */
async function appendRecord(issueKey, record, origin, canRestart) {
  return withIssueLock(issueKey, async () => {
    const chain = await readSignoffs(issueKey, origin);
    if (chain.broken) {
      if (!(await canRestart())) {
        throw new Error('Evidence history of this issue is broken or tampered with. Only a Jira Project Administrator can inspect and restart the chain.');
      }
      if (chain.raw) await quarantine(issueKey, chain.raw);
    }
    let base = chain.records;
    for (let attempt = 0; ; attempt++) {
      await saveIssueSignoffs(issueKey, [...base, record], origin);
      const after = await readSignoffs(issueKey, origin);
      if (!after.broken && after.records.some((r) => r.id === record.id)) break;
      // Retry only when nothing can be lost: either a verified newer chain, or the stored list is still a prefix of ours.
      const onlyOurs = (after.raw || []).every((r, i) => base[i]?.seal === r.seal);
      if (attempt >= 2 || (after.broken && !onlyOurs)) {
        throw new Error('Another record was written at the same moment; nothing was overwritten. Please try again.');
      }
      if (!after.broken) base = after.records;
    }
    return chain.broken;
  });
}

export async function saveIssueSignoffs(issueKey, records, siteId = '') {
  const resolvedSite = siteId || (records.some((r) => r?.v >= 3) ? await siteOrigin(withRetry(api.asApp())) : '');
  const sealed = sealChain(issueKey, records, sealKey(), currentKid(), resolvedSite);
  const body = JSON.stringify({ records: sealed });
  if (body.length > PROPERTY_LIMIT) {
    throw new Error(`The sign-off history of ${issueKey} is full (Jira stores at most ${PROPERTY_LIMIT} characters per issue). Nothing was recorded; continue the review on a follow-up issue.`);
  }
  const res = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/properties/${SIGNOFF_PROP}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (!res.ok) throw new Error(`Could not store the sign-off for ${issueKey}: ${res.status}`);
  const last = sealed[sealed.length - 1];
  if (last) await kvs.set(`audit:head:${issueKey}`, { seq: sealed.length, seal: last.seal });
  return sealed;
}

const CONFIG_PROP = 'auditpulse.projectConfig';
const sealConfig = (projectKey, releaseGateThreshold, rev) =>
  crypto.createHmac('sha256', sealKey()).update(`cfg:${projectKey}:${releaseGateThreshold}${rev ? `:${rev}` : ''}`).digest('hex');

async function findProjectAnchorIssue(client, projectKey) {
  const res = await client.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql: `project = "${projectKey}" ORDER BY key ASC`, maxResults: 1, fields: ['summary'] }),
  });
  if (!res.ok) return null;
  return (await res.json())?.issues?.[0]?.key || null;
}

/**
 * Shared gate threshold across Jira, Confluence Macro, Rovo and MCP without adding admin scopes:
 * reads the HMAC-sealed Jira issue property on the project's earliest issue (`ORDER BY key ASC`)
 * first so Jira, Confluence, Rovo and MCP never see a stale KVS value across installations,
 * updating Forge KVS as a fallback cache.
 */
export async function getThreshold(projectKey) {
  try {
    const client = withRetry(api.asApp());
    const anchor = await findProjectAnchorIssue(client, projectKey);
    if (anchor) {
      const res = await client.requestJira(route`/rest/api/3/issue/${anchor}/properties/${CONFIG_PROP}`);
      if (res.ok) {
        const val = (await res.json())?.value;
        const t = clampThreshold(val?.releaseGateThreshold);
        if (val?.seal && typeof val.seal === 'string' && /^[0-9a-f]{64}$/.test(val.seal)) {
          const rev = Number(val.rev) || 0;
          const expected = sealConfig(projectKey, t, rev);
          const known = Number((await kvs.get(`audit:config:${projectKey}`))?.rev) || 0;
          if (rev >= known && crypto.timingSafeEqual(Buffer.from(val.seal, 'hex'), Buffer.from(expected, 'hex'))) {
            await kvs.set(`audit:config:${projectKey}`, { releaseGateThreshold: t, rev }).catch(() => {});
            return t;
          }
        }
        // Property exists on Jira anchor issue but its HMAC seal is invalid — fail closed to 100.
        return 100;
      }
    }
  } catch {
    // Fall back to local KVS cache
  }
  const cfg = await kvs.get(`audit:config:${projectKey}`);
  if (cfg?.releaseGateThreshold != null) return clampThreshold(cfg.releaseGateThreshold);
  return 100;
}

export async function setThreshold(projectKey, releaseGateThreshold) {
  const t = clampThreshold(releaseGateThreshold);
  const rev = Date.now();
  await kvs.set(`audit:config:${projectKey}`, { releaseGateThreshold: t, rev });
  try {
    const client = withRetry(api.asApp());
    const anchor = await findProjectAnchorIssue(client, projectKey);
    if (anchor) {
      const body = { projectKey, releaseGateThreshold: t, rev, seal: sealConfig(projectKey, t, rev), updatedAt: new Date().toISOString() };
      const put = await client.requestJira(route`/rest/api/3/issue/${anchor}/properties/${CONFIG_PROP}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!put.ok) throw new Error(`HTTP ${put.status}`);
    }
  } catch (err) {
    throw new Error(`The threshold could not be stored on the project, so Jira and Confluence may disagree. Save it again. (${err?.message})`);
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

async function siteOrigin(client) {
  const res = await client.requestJira(route`/rest/api/3/serverInfo`);
  if (!res.ok) throw new Error(`Cannot read site URL: ${res.status}`);
  return new URL((await res.json()).baseUrl).origin;
}

/** Confluence page id behind a Jira remote link, only if the link points at this site. */
export function samesitePageId(url, origin) {
  try {
    const u = new URL(url);
    if (u.origin !== origin || !u.pathname.startsWith('/wiki/')) return null;
    return u.pathname.match(/\/pages\/(\d+)/)?.[1] || u.searchParams.get('pageId');
  } catch {
    return null; // not a URL: not a link to this site
  }
}

/**
 * Resolves linked pages in Confluence itself: the link title is never trusted.
 * Falls back to asApp() for compliance metadata (id, title, version, labels — never body content)
 * when the viewing Jira user lacks a Confluence seat or space read permission (HTTP 401/403/404),
 * so the issue panel and sign-off sopSnapshot always match the asApp() workflow release gate.
 */
async function fetchLinkedPages(client, issueKey, origin, useAsApp = false, cache = null, { strict = false } = {}) {
  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  if (!res.ok) throw new Error(`Cannot read links of ${issueKey}: ${res.status}`);
  const rawLinks = await res.json();
  const linkTitles = new Map();
  const ids = [];
  for (const l of rawLinks) {
    const pid = samesitePageId(l?.object?.url, origin);
    if (!pid) continue;
    if (!linkTitles.has(pid)) {
      ids.push(pid);
      linkTitles.set(pid, String(l?.object?.title || '').trim());
    } else if (!linkTitles.get(pid) && l?.object?.title) {
      linkTitles.set(pid, String(l.object.title).trim());
    }
  }
  const appClient = useAsApp ? null : withRetry(api.asApp());
  const isAuthOrHidden = (r) => !r || r.status === 401 || r.status === 403 || r.status === 404;
  const resolvePage = async (id) => {
    let pageRes = null;
    let labelRes = null;
    try {
      [pageRes, labelRes] = await Promise.all([
        withRetry(client).requestConfluence(route`/wiki/api/v2/pages/${id}`),
        withRetry(client).requestConfluence(route`/wiki/api/v2/pages/${id}/labels`),
      ]);
    } catch {
      pageRes = null;
      labelRes = null;
    }
    let restricted = false;
    if (appClient && (isAuthOrHidden(pageRes) || isAuthOrHidden(labelRes))) {
      restricted = true;
      [pageRes, labelRes] = await Promise.all([
        withRetry(appClient).requestConfluence(route`/wiki/api/v2/pages/${id}`),
        withRetry(appClient).requestConfluence(route`/wiki/api/v2/pages/${id}/labels`),
      ]);
    }
    const transient = (r) => !r || r.status === 429 || r.status >= 500;
    // An unanswered lookup must never read as "no procedure" or "version changed": stop and say so.
    if (transient(pageRes) || transient(labelRes)) throw new Error(strict
      ? 'Confluence is not answering for a linked procedure, so nothing was signed. Try again.'
      : 'Confluence is not answering for a linked procedure, so readiness could not be checked. Try again.');
    if (!pageRes?.ok || !labelRes?.ok) return null;
    const page = await pageRes.json();
    if (page.status !== 'current') return null;
    const jiraLinkTitle = linkTitles.get(id) || '';
    const restrictedTitle = jiraLinkTitle
      ? `${jiraLinkTitle} — Restricted procedure (page ${page.id})`
      : `Restricted procedure (page ${page.id})`;
    return {
      id: page.id,
      title: restricted ? restrictedTitle : page.title,
      url: restricted ? `${origin}/wiki/pages/viewpage.action?pageId=${page.id}` : `${origin}/wiki${page._links?.webui || ''}`,
      version: page.version?.number ?? null,
      labels: ((await labelRes.json()).results || []).map((l) => l.name),
    };
  };
  const pages = await mapLimit(ids.slice(0, 20), 4, (id) => {
    if (!cache) return resolvePage(id);
    if (!cache.has(id)) cache.set(id, resolvePage(id));
    return cache.get(id);
  });
  return pages.filter(Boolean);
}

async function evaluateFetched(client, issue, origin, threshold, useAsApp = false, cache = null) {
  const [chain, linkedPages] = await Promise.all([
    readSignoffs(issue.key, origin),
    fetchLinkedPages(client, issue.key, origin, useAsApp, cache),
  ]);
  const audit = evaluateIssue({ issue, signoffs: chain.records, linkedPages, threshold });
  return chain.broken ? { ...audit, chainBroken: true } : audit;
}

async function fetchIssue(client, issueKey) {
  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`);
  if (!res.ok) throw new Error(`Failed to fetch Jira issue ${issueKey}: ${res.status}`);
  return res.json();
}

/** Evaluates one issue live. Nothing is read from a cache. */
export async function auditSingleIssue(rawIssueKey, { useAsApp = false } = {}) {
  const issueKey = normIssueKey(rawIssueKey);
  const client = getClient(useAsApp);
  const [issue, origin] = await Promise.all([fetchIssue(client, issueKey), siteOrigin(client)]);
  const threshold = await getThreshold(issue.fields.project.key);
  return evaluateFetched(client, issue, origin, threshold, useAsApp);
}

const REMEDIATION_LABEL = 'auditpulse-remediation';
const REMEDIATION_PROP = 'auditpulse.remediation';
/** Covers the item as AuditPulse wrote it: rewritten into real work, it is gated again. */
const sealRemediation = (issue) => crypto.createHmac('sha256', sealKey()).update(`rem:${issue.key}:${changeFingerprint(issue)}`).digest('hex');

async function markRemediation(issueKey) {
  const res = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description`);
  if (!res.ok) return; // unmarked items stay in the gate
  const issue = { key: issueKey, fields: (await res.json()).fields };
  await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/properties/${REMEDIATION_PROP}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seal: sealRemediation(issue) }),
  });
}

async function isAppRemediation(issue) {
  const res = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issue.key}/properties/${REMEDIATION_PROP}`);
  return res.ok && (await res.json())?.value?.seal === sealRemediation(issue);
}

/** Sub-tasks and sealed remediation items are outside the gate, in the validator exactly as in the project scan. */
export async function isOutOfGateScope(issueKey) {
  const res = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,issuetype,labels`);
  if (!res.ok) return false; // unreadable: evaluate it, which fails closed
  const issue = { key: issueKey, fields: (await res.json()).fields || {} };
  if (issue.fields.issuetype?.subtask === true) {
    // A change converted into a sub-task stays inside the gate; only items born as sub-tasks are outside it.
    const history = await withRetry(api.asApp()).requestJira(route`/rest/api/3/issue/${issueKey}/changelog?maxResults=100`);
    if (!history.ok) return false;
    const log = await history.json();
    return log.isLast !== false && !(log.values || []).some((h) => (h.items || []).some((i) => i.field === 'issuetype'));
  }
  return (issue.fields.labels || []).includes(REMEDIATION_LABEL) && isAppRemediation(issue);
}

/**
 * Evaluates every change in a project (cursor pagination). Sub-tasks and AuditPulse remediation
 * items are out of scope. If the scan is truncated the release gate fails closed.
 */
export async function auditProject(rawProjectKey, { useAsApp = false, fixVersion = '' } = {}) {
  const projectKey = normProjectKey(rawProjectKey);
  const client = getClient(useAsApp);
  const cleanVer = cleanText(fixVersion, 80).replace(/["\\]/g, '').trim();
  const verClause = cleanVer ? ` AND fixVersion = "${cleanVer}"` : '';
  const jql = `project = "${projectKey}"${verClause} AND issuetype not in subTaskIssueTypes() ORDER BY key ASC`;

  const issues = [];
  let nextPageToken;
  let truncated = false;
  for (let page = 0; ; page++) {
    const res = await client.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, maxResults: 50, fields: ISSUE_FIELDS.split(','), ...(nextPageToken && { nextPageToken }) }),
    });
    if (!res.ok) throw new Error(`Jira search failed for ${projectKey}: ${res.status}`);
    const data = await res.json();
    issues.push(...(data.issues || []));
    nextPageToken = data.nextPageToken;
    if (!nextPageToken) break;
    if (page >= 5) {
      truncated = true;
      break;
    }
  }

  const [origin, threshold] = await Promise.all([siteOrigin(client), getThreshold(projectKey)]);
  const inScope = [];
  for (const issue of issues) {
    const labelled = (issue.fields?.labels || []).includes(REMEDIATION_LABEL);
    if (!(labelled && (await isAppRemediation(issue)))) inScope.push(issue);
  }
  const pageCache = new Map();
  const audits = await mapLimit(inScope, 8, (issue) => evaluateFetched(client, issue, origin, threshold, useAsApp, pageCache));
  const summary = aggregateProjectAudit(projectKey, audits, threshold);
  if (truncated) {
    summary.releaseGatePassed = false;
    summary.releaseGateReason = `Only the first ${issues.length} changes were scanned, so the gate cannot pass. Narrow the project scope.`;
  }
  return summary;
}

/** Lists approved procedures (pages labelled sop / approved-sop) for one-click linking. */
export async function searchConfluenceSops(queryText = '', { useAsApp = false } = {}) {
  const client = getClient(useAsApp);
  const q = String(queryText).replace(/["\\]/g, ' ').trim();
  const cql = `type = page AND label in ("sop","approved-sop")${q ? ` AND title ~ "${q}"` : ''}`;
  const res = await client.requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=15`);
  if (!res.ok) throw new Error(`Confluence search failed: ${res.status}`);
  const data = await res.json();
  const base = data?._links?.base || '';
  return (data.results || []).map((p) => ({ id: p.id, title: p.title, url: `${base}${p._links?.webui || ''}` }));
}

/** Links a Confluence page to a Jira issue. Only same-site HTTPS URLs are accepted; whether it counts is decided by its label. */
export async function linkSopToIssue(rawIssueKey, sopUrl, sopTitle, { useAsApp = false } = {}) {
  const issueKey = normIssueKey(rawIssueKey);
  sopTitle = cleanText(sopTitle, 200) || 'Confluence SOP';
  const client = getClient(useAsApp);
  const origin = await siteOrigin(client);
  let parsed;
  try {
    parsed = new URL(String(sopUrl || '').trim());
  } catch {
    throw new Error('SOP link must be a valid HTTPS URL on this Atlassian site.');
  }
  if (parsed.protocol !== 'https:' || (origin && parsed.origin !== origin)) {
    throw new Error('Only HTTPS Confluence pages on this Atlassian site can be linked as SOPs.');
  }
  const cleanUrl = parsed.toString();
  if (origin && !samesitePageId(cleanUrl, origin)) {
    throw new Error('SOP link must point to a Confluence page (/wiki/.../pages/<id>) on this Atlassian site.');
  }
  const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ globalId: `auditpulse=${cleanUrl}`, object: { url: cleanUrl, title: sopTitle } }),
  });
  if (!res.ok) throw new Error(`Failed to link procedure: ${res.status}`);
  return auditSingleIssue(issueKey, { useAsApp });
}

/** True if the Jira changelog shows this account as an earlier assignee or reporter. Fails closed when it cannot be read. */
async function wasEverAssigneeOrReporter(client, issueKey, accountId) {
  for (let startAt = 0, page = 0; page < 20; page++) {
    const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${startAt}&maxResults=100`);
    if (!res.ok) throw new Error(`Cannot read the history of ${issueKey}, so independence cannot be shown: ${res.status}`);
    const data = await res.json();
    const values = data.values || [];
    if (values.some((h) => (h.items || []).some((i) => (i.field === 'assignee' || i.field === 'reporter') && (i.from === accountId || i.to === accountId)))) return true;
    startAt += values.length;
    if (data.isLast !== false || !values.length) return false;
  }
  throw new Error(`The history of ${issueKey} is too long to check independence.`);
}

/** What the auditor's ledger says about one record: the same rules the gate applies. */
export function ledgerState(audit, record, index) {
  if (!fpMatches(record.fingerprint, audit.fingerprint, audit.legacyFingerprint)) return 'Void (change edited)';
  if (record.v >= 3 && record.sopSnapshot !== undefined && record.sopSnapshot !== audit.sopSnapshot) return 'Void (SOP version changed)';
  if (record.type === 'break_glass') return audit.breakGlassActive ? 'Emergency override active (24h)' : 'Emergency override not in force';
  if (audit.signoffs.slice(index + 1).some((r) => r.type === record.type)) return 'Superseded by a later record';
  if (record.type !== 'risk_classification' && record.approverId && (record.approverId === audit.assigneeId || record.approverId === record.assigneeAtSign)) {
    return 'Not counted (signer is the assignee)';
  }
  if (record.type !== 'risk_classification' && record.approverId && (record.approverId === audit.reporterId || record.approverId === record.reporterAtSign)) {
    return 'Not counted (signer is the reporter)';
  }
  return record.verdict === 'PASS' ? 'Current' : 'Current (FAIL)';
}

/** A signature must cover what the signer saw: refuse if the change or its procedures moved since the panel was loaded. */
function assertStillReviewed(reviewed, issue, linkedPages) {
  if (!reviewed) return;
  const approved = linkedPages.filter((p) => (p.labels || []).some((l) => SOP_LABELS.includes(String(l).toLowerCase())));
  if (reviewed.fingerprint !== changeFingerprint(issue) || (reviewed.sopSnapshot || '') !== sopSnapshotFor(approved)) {
    throw new Error('The change or a linked procedure changed after you opened it, so nothing was signed. Refresh, review it again, then sign.');
  }
}

const SIGNOFF_TYPES = ['peer_review', 'qa_verification', 'risk_classification'];

/**
 * Records an attributable sign-off for the change as it reads right now. Only a signed-in person
 * can sign: no Rovo or MCP action exposes this function.
 */
export async function recordEvidenceSignoff(rawIssueKey, evidenceType, note, { safetyClass = '', verdict = 'PASS', evidenceRef = '', reviewed = null } = {}) {
  const issueKey = normIssueKey(rawIssueKey);
  if (!SIGNOFF_TYPES.includes(evidenceType)) throw new Error('Unknown sign-off type.');
  if (!['PASS', 'FAIL'].includes(verdict)) throw new Error('Verdict must be PASS or FAIL.');
  const cleanNote = String(note || '').trim().slice(0, 1000);
  const cleanRef = String(evidenceRef || '').trim().slice(0, 300);
  if (cleanNote.length < 10) throw new Error('Add an evidence note of at least 10 characters.');
  if (evidenceType === 'qa_verification' && verdict === 'PASS' && cleanRef.length < 3) {
    throw new Error('Name the test report or test run that backs this QA sign-off.');
  }
  if (evidenceType === 'risk_classification' && !SAFETY_CLASSES.includes(safetyClass)) {
    throw new Error('Choose safety class A, B or C.');
  }

  const client = getClient(false);
  const [user, issue, origin] = await Promise.all([fetchCurrentUser(), fetchIssue(client, issueKey), siteOrigin(client)]);
  if (!user.accountId) throw new Error('Your identity could not be verified, so nothing was signed.');
  if (!(await hasProjectPermission(issue.fields.project.key, 'EDIT_ISSUES'))) {
    throw new Error(`You need Edit Issues permission in ${issue.fields.project.key} to record a sign-off.`);
  }
  if (evidenceType !== 'risk_classification' && issue.fields.assignee?.accountId === user.accountId) {
    throw new Error('Segregation of duties: the assignee cannot sign off their own change.');
  }
  if (evidenceType !== 'risk_classification' && issue.fields.reporter?.accountId === user.accountId) {
    throw new Error('Segregation of duties: the reporter cannot sign off a change they raised.');
  }
  if (evidenceType !== 'risk_classification' && (await wasEverAssigneeOrReporter(client, issueKey, user.accountId))) {
    throw new Error('Segregation of duties: you were the reporter or an assignee of this change earlier, so you cannot review it.');
  }

  const [chain, linkedPages] = await Promise.all([readSignoffs(issueKey, origin), fetchLinkedPages(client, issueKey, origin, undefined, undefined, { strict: true })]);
  assertStillReviewed(reviewed, issue, linkedPages);
  if (chain.broken) {
    if (!(await checkProjectAdmin(issue.fields.project.key))) {
      throw new Error('Evidence history of this issue is broken or tampered with. Only a Jira Project Administrator can inspect and restart the chain.');
    }
  }
  const existing = chain.records;
  let downgradeApproved = false;
  if (evidenceType === 'risk_classification') {
    const current = resolveSafetyClass(existing, issue.fields.labels);
    if (current && SAFETY_CLASSES.indexOf(safetyClass) < SAFETY_CLASSES.indexOf(current)) {
      if (issue.fields.assignee?.accountId && issue.fields.assignee.accountId === user.accountId) {
        throw new Error('Segregation of duties: the assignee cannot lower the safety class on their own change.');
      }
      if (!(await checkProjectAdmin(issue.fields.project.key))) {
        throw new Error(`Only a project administrator can lower the safety class from ${current} to ${safetyClass}.`);
      }
      downgradeApproved = true;
    }
  }

  const approvedSops = linkedPages.filter((p) => (p.labels || []).some((l) => SOP_LABELS.includes(String(l).toLowerCase())));
  const sopSnapshot = sopSnapshotFor(approvedSops);

  const record = {
    id: crypto.randomUUID(),
    type: evidenceType,
    verdict,
    safetyClass: evidenceType === 'risk_classification' ? safetyClass : '',
    downgradeApproved,
    evidenceRef: cleanRef,
    approverId: user.accountId,
    approverName: user.displayName,
    note: cleanNote,
    fingerprint: changeFingerprint(issue),
    timestamp: new Date().toISOString(),
    v: 3,
    assigneeAtSign: issue.fields.assignee?.accountId || null,
    reporterAtSign: issue.fields.reporter?.accountId || null,
    sopSnapshot,
  };
  const recovered = await appendRecord(issueKey, record, origin, () => checkProjectAdmin(issue.fields.project.key));

  // A readable trace in the issue history. The comment itself is never counted as evidence.
  const label = { peer_review: 'Peer review', qa_verification: 'QA verification', risk_classification: `Risk classification ${record.safetyClass}` }[evidenceType];
  const recoveryPrefix = recovered ? '[CHAIN RECOVERY by Project Admin] ' : '';
  await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `AuditPulse: ${recoveryPrefix}${label} ${verdict} signed by ${user.displayName}. ${cleanNote}` }] }] },
    }),
  });

  return auditSingleIssue(issueKey);
}

/**
 * Emergency break-glass override: lets a Jira Project Administrator unblock a single transition
 * with a mandatory justification (>= 30 chars). Sealed into the same tamper-evident chain (v3)
 * and posted to issue comments. Does NOT fake control scores; post-release audit remains required.
 */
export async function recordBreakGlassOverride(rawIssueKey, justification, { reviewed = null } = {}) {
  const issueKey = normIssueKey(rawIssueKey);
  const cleanNote = String(justification || '').trim().slice(0, 1000);
  if (cleanNote.length < 30) {
    throw new Error('Break-glass override requires a justification of at least 30 characters (incident ID, risk, and post-release remediation plan).');
  }
  const client = getClient(false);
  const [user, issue, origin] = await Promise.all([fetchCurrentUser(), fetchIssue(client, issueKey), siteOrigin(client)]);
  if (!user.accountId) throw new Error('Your identity could not be verified, so nothing was recorded.');
  if (!(await checkProjectAdmin(issue.fields.project.key))) {
    throw new Error('Only a Jira Project Administrator can authorize an emergency break-glass override.');
  }
  if (!issue.fields.assignee?.accountId) {
    throw new Error('Assign the issue to a developer before authorizing a break-glass override so independence can be verified.');
  }
  if (issue.fields.assignee.accountId === user.accountId) {
    throw new Error('Segregation of duties: an administrator cannot authorize a break-glass override on their own assigned issue.');
  }

  if (issue.fields.reporter?.accountId === user.accountId) {
    throw new Error('Segregation of duties: an administrator cannot authorize a break-glass override on a change they reported.');
  }

  const [chain, linkedPages] = await Promise.all([readSignoffs(issueKey, origin), fetchLinkedPages(client, issueKey, origin, undefined, undefined, { strict: true })]);
  assertStillReviewed(reviewed, issue, linkedPages);
  const approvedSops = linkedPages.filter((p) => (p.labels || []).some((l) => SOP_LABELS.includes(String(l).toLowerCase())));

  if (await wasEverAssigneeOrReporter(client, issueKey, user.accountId)) {
    throw new Error('Segregation of duties: you were the reporter or an assignee of this change earlier, so you cannot override its gate.');
  }
  const record = {
    id: crypto.randomUUID(),
    type: 'break_glass',
    verdict: 'OVERRIDE',
    safetyClass: '',
    downgradeApproved: false,
    evidenceRef: 'EMERGENCY_BREAK_GLASS',
    approverId: user.accountId,
    approverName: user.displayName,
    note: cleanNote,
    fingerprint: changeFingerprint(issue),
    timestamp: new Date().toISOString(),
    v: 3,
    assigneeAtSign: issue.fields.assignee?.accountId || null,
    reporterAtSign: issue.fields.reporter?.accountId || null,
    sopSnapshot: sopSnapshotFor(approvedSops),
  };

  const recoveredByOverride = await appendRecord(issueKey, record, origin, async () => true);

  await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: `${recoveredByOverride ? '[CHAIN RECOVERY by Project Admin] ' : ''}AuditPulse [BREAK-GLASS OVERRIDE]: Emergency transition authorized by ${user.displayName}. Post-release remediation required. Justification: ${cleanNote}` }] }],
      },
    }),
  });

  return auditSingleIssue(issueKey);
}

/**
 * Creates a deduplicated compliance remediation Sub-task (or linked remediation Task excluded from audit).
 */
export async function createRemediationTask(
  rawIssueKey,
  rawControlName,
  rawStandardClause = 'IEC 62304 / SOC 2 CC8.1',
  { useAsApp = false } = {}
) {
  const issueKey = normIssueKey(rawIssueKey);
  const controlName = cleanText(rawControlName, 120);
  if (controlName.length < 3) throw new Error('Name the missing control (at least 3 characters).');
  const standardClause = cleanText(rawStandardClause, 120) || 'IEC 62304 / SOC 2 CC8.1';
  const client = getClient(useAsApp);
  const projectKey = issueKey.split('-')[0];
  if (!useAsApp && !(await hasProjectPermission(projectKey, 'CREATE_ISSUES'))) {
    throw new Error(`You do not have permission to create issues in ${projectKey}.`);
  }
  const expectedSummary = `[AuditPulse Remediation] ${controlName} for ${issueKey}`;
  const parent = await client.requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  if (!parent.ok) throw new Error(`${issueKey} was not found, so no remediation item was created (${parent.status}).`);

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
                  text: `Automated compliance remediation sub-task generated by AuditPulse for ${issueKey}. Standard: ${standardClause}. Sign the matching evidence in the AuditPulse panel; attachments and comments do not count.`,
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
    await markRemediation(created.key);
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
export async function publishConfluenceAuditPack(rawProjectKey, preferredSpaceKey = '', { useAsApp = false, fixVersion = '' } = {}) {
  const projectKey = normProjectKey(rawProjectKey);
  preferredSpaceKey = cleanText(preferredSpaceKey, 40);
  if (!useAsApp && !(await checkProjectAdmin(projectKey))) {
    throw new Error('Only a Jira Project Administrator can publish the audit evidence pack.');
  }
  const client = getClient(useAsApp);
  const summary = await auditProject(projectKey, { useAsApp, fixVersion });
  const spaces = await listConfluenceSpaces({ useAsApp });

  let targetSpace = preferredSpaceKey ? spaces.find((s) => s.key.toUpperCase() === preferredSpaceKey.toUpperCase()) : spaces[0];
  if (!targetSpace && preferredSpaceKey) {
    const found = await client.requestConfluence(route`/wiki/api/v2/spaces?keys=${preferredSpaceKey}`);
    targetSpace = found.ok ? (await found.json()).results?.[0] : null;
    if (!targetSpace) throw new Error(`Confluence space "${preferredSpaceKey}" was not found, so nothing was published.`);
  }

  if (!targetSpace) {
    throw new Error('No Confluence space available to publish Audit Evidence Pack.');
  }

  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const scope = cleanText(fixVersion, 80) ? `release ${cleanText(fixVersion, 80)}` : 'all changes';
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ projectKey, scope, timestamp, issues: summary.issues.map((i) => [i.issueKey, i.score, i.grade, i.fingerprint, i.signoffs]) }))
    .digest('hex');

  const gateText = summary.releaseGatePassed ? 'PASSED' : `BLOCKED — ${summary.releaseGateReason}`;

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
      const statusLabel = iss.breakGlassActive
        ? 'Break-Glass Override'
        : iss.grade === 'AUDIT_READY'
          ? 'Audit Ready'
          : iss.grade === 'NEEDS_EVIDENCE'
            ? 'Needs Evidence'
            : 'Blocked';
      return `<tr><td><strong>${esc(iss.issueKey)}</strong></td><td>${esc(iss.safetyClass)}</td><td>${esc(iss.summary)}</td><td><strong>${iss.score}/100</strong></td><td>${esc(statusLabel)}</td><td>${sops}</td><td>${gaps}</td></tr>`;
    })
    .join('');

  const tampered = summary.issues.filter((i) => i.chainBroken).map((i) => i.issueKey);
  const ledger = summary.issues
    .flatMap((i) =>
      i.signoffs.map((g, n) => ({ key: i.issueKey, stateText: ledgerState(i, g, n), ...g }))
    )
    .map(
      (g) =>
        `<tr><td>${esc(g.key)}</td><td>${esc(g.type.replace(/_/g, ' '))} ${esc(g.safetyClass)}</td><td>${esc(g.verdict)}</td><td>${esc(g.approverName)}</td><td>${esc(g.timestamp)}</td><td>${esc(g.note)} ${esc(g.evidenceRef)}</td><td>${esc(g.stateText)}</td></tr>`
    )
    .join('');

  const tamperHtml = tampered.length
    ? `<p><strong>WARNING — evidence history tampered or broken on: ${esc(tampered.join(', '))}. No sign-off of these issues is counted or listed below.</strong></p>`
    : '';

  const storageHtml = `
    <h1>AuditPulse Regulatory Evidence Pack — Project ${esc(projectKey)} (${esc(scope)})</h1>
    <p><strong>Generated:</strong> ${esc(timestamp)} | <strong>Snapshot SHA-256:</strong> <code>${esc(digest)}</code></p>
    <p><strong>Release Gate Verdict:</strong> ${esc(gateText)}</p>
    ${tamperHtml}
    <h2>1. Executive Compliance Summary</h2>
    <table>
      <tbody>
        <tr><th>Audit-Ready</th><th>Needs Evidence</th><th>Blocked</th><th>Unique SOPs</th><th>IEC 62304</th><th>ISO 27001</th><th>SOC 2 CC8.1</th></tr>
        <tr>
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
    <h2>3. Sign-off Ledger</h2>
    <table><tbody><tr><th>Issue</th><th>Sign-off</th><th>Verdict</th><th>Signer</th><th>Time (UTC)</th><th>Note / evidence</th><th>State</th></tr>${ledger}</tbody></table>
    <p><em>Generated by AuditPulse. The digest covers every score and sign-off record at generation time. This page is a snapshot; the live tamper-evident records stay on each Jira issue as HMAC-sealed properties.</em></p>
  `.trim();

  const title = `AuditPulse Evidence Pack — ${projectKey}, ${scope} (${timestamp})`;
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

/* ------------------------------------------------------------------------------------------
 * Sample scenario loader ("Load sample MedVantage scenario").
 * It exists so a reviewer can see every grade in two clicks on an empty project. Sign-offs it
 * writes are attributed to clearly labelled SAMPLE reviewers (approverId "demo:…", record.demo =
 * true), never to the person who clicked: nobody's name is signed without them signing.
 * ---------------------------------------------------------------------------------------- */
const DEMO_LABEL = 'auditpulse-demo';
const DEMO_REVIEWERS = {
  risk: { id: 'demo:risk-officer', name: 'Dana Reyes (sample risk officer)' },
  peer: { id: 'demo:peer-reviewer', name: 'Sam Okafor (sample peer reviewer)' },
  qa: { id: 'demo:qa-lead', name: 'Priya Nair (sample QA lead)' },
};
const DEMO_SOPS = [
  ['SOP-SW-014: IEC 62304 Software Change Control & Risk Classification (sample)', '<h2>Purpose</h2><p>Sample procedure: change control and safety classification per IEC 62304 cl. 5.1–5.8.</p>'],
  ['SOP-SEC-008: Change Management Policy, ISO 27001 A.8.32 and SOC 2 CC8.1 (sample)', '<h2>Control objective</h2><p>Sample procedure: authorised, reviewed and verified change before production.</p>'],
];
const DEMO_ISSUES = [
  { s: 'Implement dual-channel occlusion pressure sensor watchdog', cls: 'CLASS C', sop: 0, steps: ['risk', 'peer', 'qa'], d: 'Safety Class C. Hazard HAZ-042 occlusion detection latency. Independent watchdog channel must trip in under 200 ms.', ref: 'HIL suite #482, 120/120 passed' },
  { s: 'Upgrade TLS 1.3 cipher suite for clinical telemetry gateway', cls: 'CLASS B', sop: 1, steps: ['risk', 'peer', 'qa'], d: 'Safety Class B. Enforce TLS 1.3 with ECDHE-RSA-AES256-GCM-SHA384 and disable the legacy 1.1/1.2 fallback.', ref: 'Pen-test report SEC-2026-031' },
  { s: 'Add tamper-evident SHA-256 audit log hash chain', cls: 'CLASS B', sop: 1, steps: ['risk', 'peer', 'qa'], d: 'Safety Class B. Append a SHA-256 chain digest to every infusion event so any altered record is rejected.', ref: 'Tamper suite 48/48 cases' },
  { s: 'Patch patient EHR FHIR export authentication token rotation', cls: 'CLASS B', sop: 1, steps: ['risk', 'peer'], d: 'Safety Class B. Rotate 15-minute JWTs for the FHIR export endpoint to prevent token replay.' },
  { s: 'Configure automated SBOM vulnerability scanning in release pipeline', cls: 'CLASS B', sop: 0, steps: ['risk'], d: 'Safety Class B. Scan third-party SOUP components for known CVEs on every release build.' },
  { s: 'Refactor bedside alarm volume persistence across power cycles', cls: 'CLASS C', sop: 0, steps: ['risk', 'qa'], d: 'Safety Class C. Persist the minimum clinical alarm volume (65 dBA) across unexpected power cycles.', ref: '500 power-cycle stress runs' },
  { s: 'Modify insulin bolus dose-rate safety ceiling algorithm', cls: 'CLASS C', sop: null, steps: ['risk', 'qafail'], d: 'Lower the pediatric continuous bolus ceiling from 25 U/hr to 20 U/hr. Pending verification.' },
  { s: 'Update battery thermal cutoff firmware threshold', cls: null, sop: null, steps: [], d: 'Lower cutoff 62C to 58C.' },
];

export async function loadDemoScenario(projectKey) {
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey || '')) throw new Error('A valid Jira project key is required.');
  if (!(await checkProjectAdmin(projectKey))) throw new Error('Only a Jira Project Administrator can load the sample scenario.');
  const client = getClient(false);
  const me = await fetchCurrentUser();
  const json = { Accept: 'application/json', 'Content-Type': 'application/json' };

  // issue type
  const metaRes = await client.requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (!metaRes.ok) throw new Error(`Cannot read issue types: ${metaRes.status}`);
  const meta = await metaRes.json();
  const types = meta.issueTypes || meta.values || [];
  const itype = types.find((t) => !t.subtask) || types[0];
  if (!itype) throw new Error('This project has no issue type that can be created.');

  // procedures (idempotent by title)
  const spRes = await client.requestConfluence(route`/wiki/api/v2/spaces?limit=50&status=current`);
  if (!spRes.ok) throw new Error(`Cannot list Confluence spaces: ${spRes.status}`);
  const spaces = (await spRes.json()).results || [];
  const space = spaces.find((s) => s.key === 'MEDCOMP') || spaces.find((s) => s.type === 'global') || spaces[0];
  if (!space) throw new Error('Create any Confluence space first (Confluence → Spaces → Create space), then press the button again. The sample procedures are written into it.');
  const origin = await siteOrigin(client);
  const sopUrls = [];
  for (const [title, html] of DEMO_SOPS) {
    let page;
    const make = await client.requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ spaceId: String(space.id), status: 'current', title, body: { representation: 'storage', value: html } }),
    });
    if (make.ok) page = await make.json();
    else {
      const found = await client.requestConfluence(route`/wiki/api/v2/spaces/${space.id}/pages?title=${title}&limit=1`);
      page = found.ok ? (await found.json()).results?.[0] : null;
    }
    if (!page) throw new Error(`Could not create or find sample procedure "${title.slice(0, 20)}…".`);
    await client.requestConfluence(route`/wiki/rest/api/content/${page.id}/label`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify([{ prefix: 'global', name: 'approved-sop' }]),
    });
    sopUrls.push({ title, url: `${origin}/wiki${page._links?.webui || `/spaces/${space.key}/pages/${page.id}`}` });
  }

  // issues (idempotent by summary)
  const jql = `project = "${projectKey}" AND labels = "${DEMO_LABEL}"`;
  const ex = await client.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: json, body: JSON.stringify({ jql, maxResults: 50, fields: ['summary'] }),
  });
  const existing = new Map(ex.ok ? ((await ex.json()).issues || []).map((i) => [i.fields.summary, i.key]) : []);
  const adf = (t) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
  let created = 0;
  let n = 0;
  for (const it of DEMO_ISSUES) {
    n += 1;
    let key = existing.get(it.s);
    const isNew = !key;
    if (!key) {
      const body = (withAssignee) => JSON.stringify({
        fields: { project: { key: projectKey }, issuetype: { id: itype.id }, summary: it.s, description: adf(it.d), labels: [DEMO_LABEL], ...(withAssignee && me.accountId ? { assignee: { accountId: me.accountId } } : {}) },
      });
      let r = await client.requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: json, body: body(true) });
      if (!r.ok) r = await client.requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: json, body: body(false) });
      if (!r.ok) throw new Error(`Could not create sample issue ${n}: ${r.status}`);
      key = (await r.json()).key;
      created += 1;
    }
    if (it.sop !== null) {
      await client.requestJira(route`/rest/api/3/issue/${key}/remotelink`, {
        method: 'POST', headers: json,
        body: JSON.stringify({ globalId: `auditpulse=${sopUrls[it.sop].url}`, object: { url: sopUrls[it.sop].url, title: sopUrls[it.sop].title } }),
      });
    }
    const chain = await readSignoffs(key);
    if (chain.broken || chain.records.length) continue;
    const issue = await fetchIssue(client, key);
    if (!isNew && extractAdfText(issue.fields.description) !== extractAdfText(adf(it.d))) continue;
    const fingerprint = changeFingerprint(issue);
    // Sample signatures are bound to the procedure version too, so editing a sample SOP voids them like real ones.
    const linked = await fetchLinkedPages(client, key, origin);
    const sopSnapshot = sopSnapshotFor(linked.filter((p) => (p.labels || []).some((l) => SOP_LABELS.includes(String(l).toLowerCase()))));
    const now = Date.now();
    const rec = (type, who, extra, minsAgo) => ({
      id: crypto.randomUUID(), type, verdict: 'PASS', safetyClass: '', downgradeApproved: false, evidenceRef: '',
      approverId: who.id, approverName: who.name, note: 'Sample record loaded by AuditPulse demo scenario.',
      fingerprint, timestamp: new Date(now - minsAgo * 60000).toISOString(), demo: true, v: 3, sopSnapshot, assigneeAtSign: issue.fields.assignee?.accountId || null, reporterAtSign: issue.fields.reporter?.accountId || null, ...extra,
    });
    const records = [];
    if (it.steps.includes('risk')) records.push(rec('risk_classification', DEMO_REVIEWERS.risk, { safetyClass: it.cls, note: `Classified ${it.cls} after hazard analysis (sample).` }, 300));
    if (it.steps.includes('peer')) records.push(rec('peer_review', DEMO_REVIEWERS.peer, { note: 'Independent code and design review completed (sample).' }, 200));
    if (it.steps.includes('qa')) records.push(rec('qa_verification', DEMO_REVIEWERS.qa, { evidenceRef: it.ref, note: 'Verification run passed against the acceptance criteria (sample).' }, 100));
    if (it.steps.includes('qafail')) records.push(rec('qa_verification', DEMO_REVIEWERS.qa, { verdict: 'FAIL', note: 'Boundary test failed: ceiling exceeded at 22 U/hr (sample).' }, 60));
    if (records.length) await saveIssueSignoffs(key, records);
  }
  return { created, total: DEMO_ISSUES.length, space: space.key };
}
