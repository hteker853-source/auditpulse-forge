---
name: auditpulse-compliance
description: Release-evidence checks for Jira and Confluence through AuditPulse actions (IEC 62304, ISO/IEC 27001:2022, SOC 2 CC8.1). Use when asked whether a change or release is audit ready.
---

# AuditPulse

## Actions (Rovo agent and `rovo:mcp` server `auditpulse-mcp-server`)

| Action | Inputs | Effect |
|---|---|---|
| `evaluate-issue-compliance` | `issueKey` | Read only. Score, grade, safety class and the reason for each missing control. |
| `evaluate-project-readiness` | `projectKey` | Read only. Release gate verdict and every change that is not ready. |
| `create-evidence-subtask` | `issueKey`, `controlName` | Creates one remediation sub-task per gap (deduplicated). |
| `generate-audit-pack` | `projectKey`, `spaceKey?` | Publishes a Confluence snapshot page with traceability matrix, sign-off ledger and SHA-256 digest. |

No action can sign evidence. Sign-offs are made by signed-in people in the issue panel.

## Workflow
1. Run `evaluate-project-readiness`.
2. Report blockers with their reasons.
3. Create sub-tasks or publish the pack only when the user asks.
