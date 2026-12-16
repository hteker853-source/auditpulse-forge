# AuditPulse — Continuous Regulatory Evidence & Release Readiness for Atlassian Forge

> **Build with context. Ship with confidence.**
> Deterministic regulatory change-control traceability, strict Class C release-gate enforcement, Segregation of Duties (SoD) sign-offs, Rovo auditing, Atlassian MCP tools, and Teamwork Graph SOP recommendations for regulated teams (**IEC 62304**, **ISO/IEC 27001:2022**, **SOC 2 Type II**).

[![Runs on Atlassian](https://img.shields.io/badge/Runs%20on-Atlassian%20Forge-0052CC?style=flat-square)](https://developer.atlassian.com/platform/forge/)
[![License: MIT](https://img.shields.io/badge/License-MIT-00875A?style=flat-square)](LICENSE)
[![Unit Tests: 18/18 Passing](https://img.shields.io/badge/Compliance%20Tests-18%2F18%20Passing-00875A?style=flat-square)](tests/complianceEngine.test.mjs)

---

## Quick Links for Judges

- **One-Click Production Install Link (Jira + Confluence):** [Install AuditPulse via Atlassian Developer Console](https://developer.atlassian.com/console/install/4bc0d5cd-f91a-4ad3-831f-c7198a94a8ea?signature=AYABeFdKcIXAvuCK7LVc8xCiYdMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBXvhySDfH8jC%2FpTF4tsVNMgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDBqHadU20gFnUD4MuQIBEIA7teDBVLw6AeLERg5J8XQHp4iGvdqH5iBTCjB63zm%2BR2P%2B3jNWemDRk0VeP%2FxvyrP0ra2YVAck%2BS3dfu4AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG4PEm743FYT%2FvJb768n6UGAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMxug%2B9lViOu%2Fiej%2F0AgEQgDv2%2Fj1K4A8Wr5SO0o7GVKsAdBB1gSYBNiDjvqgy7jw%2FqTEJUJSVMnpMUpmtbUva3onWt2FIwD6dIU7fMAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfieI8Hji1ebWKJzIkWjUzkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxl3CU76jh63NcVxHsCARCAO0HkJ3Bu0m1X2teBXVRn7n%2Fladu8UHOlkrBSlNgIYHy3tfjyJGsmilpu5Kc1KtBcQnAbDwOFIMyIMo3IAgAAAAAMAAAQAAAAAAAAAAAAAAAAAC3lF3CZTL0fAloQs0gF3LL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJe6Kh9ijMMDevj%2F71shKfgvmUkQdLZCV%2Bq6yusU9Cq%2B3QBjn7xRnsloiZpb9qracnbWBsvLU0IYb7cym7o4mA7pB8%3D&product=jira)
- **Demo Video (<5 min):** https://youtu.be/YEJY-y_yRqk
- **MCP Agent Skill:** [`SKILL.md`](SKILL.md)

---

## 1. The Problem

Regulated engineering teams in **medical devices (IEC 62304)**, **financial services (SOC 2 Type II CC8.1)**, and **enterprise security (ISO/IEC 27001:2022 Annex A.8.32)** already track software changes in Jira and maintain Standard Operating Procedures (SOPs) in Confluence. Before every release, however, QA and compliance engineers spend hours per change manually auditing tickets, comments, and wiki pages to prove:

1. Documented change rationale and scope (`SOC 2 CC8.1` / `ISO 27001 A.8.32`)
2. Explicit safety/risk classification (`IEC 62304 Clause 4.3` / `ISO 14971`)
3. Verified linkage to a governing Confluence SOP (`IEC 62304 Clauses 6.2 & 8.2` / `ISO 27001 A.8.32`)
4. Independent peer review with **Segregation of Duties** (`SOC 2 CC8.1` / `ISO 27001 A.8.25`)
5. Objective QA verification & test evidence (`IEC 62304 Clauses 5.5 & 5.7` / `SOC 2 CC8.1`)

One unverified Class C change can block a clinical release or trigger a major audit finding.

---

## 2. Product Walkthrough & Screenshots

### Release Readiness Dashboard & Strict Class C Gate (`jira:projectPage`)
Scans **all** auditable project issues via Jira cursor pagination (`nextPageToken`), excludes AuditPulse remediation sub-tasks so remediation never lowers project readiness, enforces a **strict 100% control requirement on all Class C changes**, counts unique governing SOPs, and publishes a timestamped Confluence Audit Evidence Pack with a SHA-256 snapshot digest in one click.

![AuditPulse Project Dashboard](docs/screenshots/01_project_dashboard.png)

### Issue-Level Compliance Panel & 1-Click Remediation (`jira:issuePanel`)
Flags missing controls immediately (rejecting negated phrases like *"QA verification failed"* or *"peer review requested"*), enforces **Segregation of Duties** (assignees cannot self-approve structured peer reviews), surfaces **Teamwork Graph candidate SOPs** for 1-click attachment without inflating scores, and supports explicit **Class A / Class B / Class C** structured sign-offs.

![AuditPulse Issue Panel — Blocked](docs/screenshots/06_med3_blocked.png)
![AuditPulse Link Confluence SOP Modal](docs/screenshots/07_link_sop_modal.png)
![AuditPulse Issue Panel — Audit Ready](docs/screenshots/05_med1_audit_ready.png)

### One-Click Confluence Audit Evidence Pack & Analytics
![AuditPulse Framework Compliance Analytics](docs/screenshots/02_framework_analytics.png)
![AuditPulse Confluence Evidence Pack](docs/screenshots/04_confluence_audit_pack.png)

### Clean-Site Production Installation Verified (`auditpulse-clean26.atlassian.net`)
Verified via the Shareable Production Install Link on a brand-new Atlassian Cloud site (`auditpulse-clean26.atlassian.net` — Jira installation verified via `forge install list`, Version 2 Up-to-date):
![Clean Site Installation Proof](docs/screenshots/08_clean_site_install.png)

---

## 3. Architecture (Runs on Atlassian Forge, $0 Forge LLM Cost)

![AuditPulse Architecture Overview](docs/screenshots/architecture_overview.png)

```mermaid
flowchart TD
    subgraph Forge["Atlassian Cloud — Serverless Forge (nodejs26.x, arm64)"]
        JPanel["Jira Issue Panel\n(UI Kit 2)"]
        JPage["Jira Project Dashboard\n(UI Kit 2 + BarChart)"]
        CMacro["Confluence Live Macro\n(UI Kit 2)"]
        Trigger["Jira Event Trigger\n(created / updated)"]
        Rovo["Rovo Agent\n(AuditPulse Compliance Auditor)"]
        MCP["Atlassian MCP Server\n(rovo:mcp + SKILL.md)"]
        Engine["Deterministic Compliance Engine\nNegation-Proof · SoD · Class C Gate"]
        KVS[("Forge KVS\nStructured Sign-offs · History · Gate Config")]
        TWG["Teamwork Graph API\napi.asUser().requestTeamworkGraph()"]
        JiraAPI["Jira REST API v3\n(Cursor Paginated)"]
        ConfAPI["Confluence REST API v2"]
    end

    JPanel & JPage & CMacro --> Engine
    Trigger --> Engine
    Rovo & MCP --> Engine
    Engine --> JiraAPI
    Engine --> ConfAPI
    Engine --> TWG
    Engine --> KVS
```

### Regulatory Control Model (100 Points, Deterministic)

| # | Control | Standards & Clauses | Weight | Safeguards |
|---|---|---|---|---|
| 1 | **Change Justification & Scope** | SOC 2 CC8.1 · ISO 27001 A.8.32 | 15 pts | Minimum 60-character rationale |
| 2 | **Risk & Safety Classification** | IEC 62304 Clause 4.3 · ISO 14971 | 20 pts | Explicit Class A/B/C or HAZ-/SEC-/AUD- ID |
| 3 | **Confluence SOP Linkage** | IEC 62304 Clauses 6.2 & 8.2 · ISO 27001 A.8.32 | 25 pts | Governing SOP links only (excludes Evidence Packs & unrelated pages) |
| 4 | **Independent Peer Review** | SOC 2 CC8.1 (SoD) · ISO 27001 A.8.25 | 20 pts | Rejects negated comments; blocks assignee self-approval |
| 5 | **QA Verification Evidence** | IEC 62304 Clauses 5.5 & 5.7 · SOC 2 CC8.1 | 20 pts | Rejects failed/missing phrases; requires evidence-named attachments or pass record |

---

## 4. Judge Testing Instructions (Step-by-Step)

1. Open the **One-Click Production Install Link** above and install **AuditPulse** into **both Jira and Confluence** on your test site.
2. Open any Jira issue → click the **Apps** icon next to the issue title → select **AuditPulse Compliance** → click **Allow access**.
3. Click **Link Confluence SOP** to attach a governing procedure, or click **Record Structured Sign-off** to log a Class A/B/C risk classification, independent peer review, or QA verification record (note: if you are the issue assignee, self-approving Peer Review triggers a live **SoD FAIL** warning).
4. Click **Create Fix Sub-task** on any missing control and verify that remediation sub-tasks are deduplicated and excluded from the project's release-change count.
5. Open **AuditPulse Readiness** in the project tab bar (or under **More**) → review the Release Gate verdict, KPI cards, and Framework Analytics chart → click **Publish Confluence Audit Pack** to generate a timestamped Confluence Traceability Matrix page with a SHA-256 snapshot digest.
6. In Confluence, insert the `/AuditPulse Traceability Matrix` macro on any page to display live user-permission-scoped compliance status.

---

## 5. Build, Test & Deploy from Source

```bash
git clone https://github.com/hteker853-source/auditpulse-forge.git
cd auditpulse-forge
npm install
npm test                    # Runs 11 strict compliance engine unit tests
forge lint                  # Validates manifest & scopes (0 errors)
forge deploy -e production
```

---

## License

MIT © 2026 Halil Teker
