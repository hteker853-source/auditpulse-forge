---
name: auditpulse-compliance
description: Release-evidence checks for Jira and Confluence through AuditPulse actions (IEC 62304, ISO/IEC 27001:2022, SOC 2 CC8.1). Use when asked whether a change or release is audit ready.
---

# AuditPulse

## Actions (Rovo agent and `rovo:mcp` server `auditpulse-mcp-server`)

| Action | Inputs | Effect |
|---|---|---|
| `evaluate-issue-compliance` | `issueKey` | Read only. Score, grade, safety class, break-glass/chain status, and the reason for each missing control. |
| `evaluate-project-readiness` | `projectKey`, `fixVersion?` | Read only. Release gate verdict (optionally scoped to a Jira `fixVersion`) and every change that is not ready. |
| `suggest-approved-sops` | `issueKey?`, `query?` | Read only. Searches Confluence for approved SOP pages (`sop` / `approved-sop`) relevant to a Jira change so a human reviewer can link the governing procedure. |
| `create-evidence-subtask` | `issueKey`, `controlName` | Creates one remediation sub-task per gap (deduplicated). |
| `generate-audit-pack` | `projectKey`, `spaceKey?`, `fixVersion?` | Publishes a Confluence snapshot page with traceability matrix, sign-off ledger and SHA-256 digest (optionally scoped to a `fixVersion`). |

No action can sign evidence or authorize break-glass overrides. Sign-offs are made by signed-in people in the issue panel.

## Workflow
1. Run `evaluate-project-readiness` (passing `fixVersion` when scoping a specific release).
2. Report blockers with their reasons. For changes missing a Confluence SOP link, run `suggest-approved-sops` to recommend candidate approved procedures.
3. Create sub-tasks or publish the pack only when the user asks.
