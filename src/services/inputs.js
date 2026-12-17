/** Input hygiene for keys that end up in JQL and REST paths. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;

export const normIssueKey = (v) => {
  const k = String(v ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(k)) throw new Error('That is not a valid Jira issue key (example: MVD-7).');
  return k;
};
export const normProjectKey = (v) => {
  const k = String(v ?? '').trim().toUpperCase();
  if (!PROJECT_KEY.test(k)) throw new Error('That is not a valid Jira project key (example: MVD).');
  return k;
};
export const cleanText = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
export const clampThreshold = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(85, Math.min(100, Math.round(n))) : 100;
};
