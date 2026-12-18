import { auditSingleIssue } from './services/atlassianClient';

/**
 * Jira workflow validator: the release gate that actually blocks. A project administrator adds it
 * to a transition (for example "Done"). It evaluates the issue live on every attempt and fails
 * closed: if the evidence cannot be read, the transition is refused.
 */
export const validateReleaseTransition = async ({ issue }) => {
  try {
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
