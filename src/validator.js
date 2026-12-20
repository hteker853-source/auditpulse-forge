import { auditSingleIssue, isOutOfGateScope } from './services/atlassianClient';

/**
 * Jira workflow validator: the release gate that actually blocks. A project administrator adds it
 * to a transition (for example "Done"). It evaluates the issue live on every attempt and fails
 * closed: if the evidence cannot be read, the transition is refused.
 */
export const validateReleaseTransition = async ({ issue }) => {
  // Edits made on the transition screen are not stored yet, so the evidence cannot be checked against them.
  if (issue?.modifiedFields && ['summary', 'description'].some((f) => f in issue.modifiedFields)) {
    return { result: false, errorMessage: 'AuditPulse release gate: save the summary or description change first, then have it reviewed and transition again.' };
  }
  try {
    if (await isOutOfGateScope(issue.key)) return { result: true };
    const audit = await auditSingleIssue(issue.key, { useAsApp: true });
    if (audit.grade === 'AUDIT_READY' || audit.breakGlassActive) return { result: true };
    const missing = audit.missingControls.map((c) => c.name).join(', ');
    return {
      result: false,
      errorMessage: `AuditPulse release gate: ${issue.key} is not audit ready (${audit.score}/100). Missing: ${missing}.`,
    };
  } catch (err) {
    console.error(`[AuditPulse validator] ${issue?.key}: ${err?.message}`);
    return { result: false, errorMessage: 'AuditPulse could not verify the evidence, so the transition is blocked. Try again or contact your Jira admin.' };
  }
};
