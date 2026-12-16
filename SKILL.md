---
name: auditpulse-compliance
description: Regulatory compliance auditing and release readiness checks for Jira & Confluence via AuditPulse Atlassian MCP tools (IEC 62304, ISO/IEC 27001:2022, SOC 2 Type II).
---

# AuditPulse Compliance Skill (Atlassian MCP)

Use this skill when an engineer, QA lead, or compliance officer asks whether a Jira change or software release is ready for an **IEC 62304**, **ISO/IEC 27001:2022 (A.8.32)**, or **SOC 2 Type II (CC8.1)** audit.

## Available MCP Tools (via `auditpulse-mcp-server`)

1. **`evaluate-issue-compliance`** (`issueKey`)
   - Audits a single Jira issue across 5 weighted controls (Change Justification, Risk & Safety Classification, Confluence SOP Linkage, Independent Peer Review, QA Verification).
   - Returns exact readiness score (0–100), pass/fail grade, linked SOPs, and missing evidence items.
2. **`evaluate-project-readiness`** (`projectKey`)
   - Scans all issues in a Jira project, pulls Atlassian Teamwork Graph cross-product links, and evaluates the project Release Gate verdict.
3. **`create-evidence-subtask`** (`issueKey`, `controlName`)
   - Creates a blocking compliance remediation Task in Jira for a specific missing control.
4. **`generate-audit-pack`** (`projectKey`, `spaceKey?`)
   - Publishes an immutable, audit-ready Confluence Traceability Matrix page summarizing scores, linked SOPs, and gaps.

## Recommended Workflow
1. Call `evaluate-project-readiness` for the target project (e.g., `MED`).
2. Highlight any `BLOCKED` or `NEEDS_EVIDENCE` issues with their exact missing regulatory controls and clauses.
3. Offer to create remediation tasks via `create-evidence-subtask` or export the final Evidence Pack via `generate-audit-pack`.
