# AuditPulse — Continuous Regulatory Evidence & Release Readiness for Atlassian Forge

> **Build with context. Ship with confidence.**
> Automated regulatory change-control traceability, real-time missing-evidence detection, Rovo compliance auditing, Atlassian MCP tools, and Teamwork Graph context for regulated industries (**IEC 62304**, **ISO/IEC 27001:2022**, **SOC 2 Type II**).

[![Runs on Atlassian](https://img.shields.io/badge/Runs%20on-Atlassian%20Forge-0052CC?style=flat-square)](https://developer.atlassian.com/platform/forge/)
[![License: MIT](https://img.shields.io/badge/License-MIT-00875A?style=flat-square)](LICENSE)
[![Codegeist 2026](https://img.shields.io/badge/Codegeist%202026-Specialized%20Industries-6554C0?style=flat-square)](https://codegeist2026.devpost.com/)

---

## 1. The Problem: Why Regulated Teams Dread Release Audits

Software teams in **medical devices (IEC 62304)**, **fintech & banking (SOC 2 Type II CC8.1)**, **enterprise security (ISO/IEC 27001:2022 Annex A.8.32)**, and **aerospace** already track work in Jira and document Standard Operating Procedures (SOPs) in Confluence. Yet before every clinical or financial release, QA and compliance engineers still spend **days or weeks manually hunting through tickets, comments, and wiki pages** to prove five things:

1. Does every change have a documented technical/clinical rationale?
2. Is a safety/risk classification (e.g., IEC 62304 Class A/B/C or ISO 14971 hazard ID) attached?
3. Is the change linked to a governing Confluence SOP?
4. Was an independent peer review sign-off recorded (segregation of duties)?
5. Is objective QA verification & test evidence present before deployment?

When a single Class C medical device change slips into a release candidate without SOP linkage or QA verification, the entire release stalls—or worse, fails an external audit.

---

## 2. The Solution: AuditPulse

**AuditPulse** turns connected Jira, Confluence, and Atlassian Teamwork Graph context into a **live, continuous compliance gate** directly inside Atlassian Cloud—with **$0 external server infrastructure** and **$0 Forge LLM API cost**.

### Core Capabilities

| Surface | Forge Module | What It Delivers |
|---|---|---|
| **Jira Issue Panel** | `jira:issuePanel` | Real-time **0–100 Readiness Score**, `AUDIT READY` / `NEEDS EVIDENCE` / `RELEASE BLOCKED` status, per-framework scores (**IEC 62304**, **ISO 27001**, **SOC 2 CC8.1**), control-by-control evidence table, **1-click Confluence SOP Search & Link**, **1-click Evidence Sign-off**, and **1-click Blocking Remediation Task** creation. |
| **Jira Project Dashboard** | `jira:projectPage` | Executive **Release Gate** verdict, KPI cards (Overall Readiness %, Audit-Ready count, Blocked count, Linked SOPs + live Teamwork Graph connection status), full project **Traceability Matrix**, **Framework Compliance BarChart**, configurable gate threshold (stored in Forge KVS), and **1-click Confluence Audit Evidence Pack Publisher**. |
| **Confluence Live Macro** | `macro` | Embeds a real-time **AuditPulse Traceability Matrix** inside any Confluence release page or QMS dashboard. |
| **Real-Time Event Triggers** | `trigger` | Listens to `avi:jira:created:issue` and `avi:jira:updated:issue`, automatically re-evaluating compliance and updating Forge KVS in the background. |
| **Rovo Compliance Auditor** | `rovo:agent` + `action` | Natural-language compliance auditing (*"Is project MED ready for an IEC 62304 and SOC 2 audit?"*) backed by 4 live backend tools. |
| **Atlassian MCP Server** | `rovo:mcp` + `SKILL.md` | Exposes all 4 AuditPulse compliance tools (`evaluate-issue-compliance`, `evaluate-project-readiness`, `create-evidence-subtask`, `generate-audit-pack`) via Atlassian's Model Context Protocol server to external AI coding assistants (Cursor, Claude, VS Code). |
| **Teamwork Graph Context** | `api.asUser().requestTeamworkGraph` | Traverses cross-product Jira issue ↔ Confluence SOP page relationships using granular Teamwork Graph scopes (`read:graph:issue:jira`, `read:graph:page:confluence`, `read:graph:user:atlassian`). |

---

## 3. Architecture

```mermaid
flowchart TD
    subgraph Atlassian["Atlassian Cloud (Runs on Atlassian — Serverless Forge)"]
        JPanel["Jira Issue Panel\n(UI Kit 2)"]
        JPage["Jira Project Dashboard\n(UI Kit 2 + BarChart)"]
        CMacro["Confluence Live Macro\n(UI Kit 2)"]
        Trigger["Jira Event Trigger\n(created / updated)"]
        Rovo["Rovo Agent\n(AuditPulse Compliance Auditor)"]
        MCP["Atlassian MCP Server\n(rovo:mcp + SKILL.md)"]
        Engine["Deterministic Compliance Engine\nIEC 62304 · ISO 27001 · SOC 2 CC8.1"]
        KVS[("Forge KVS\nAudit Snapshots & Gate Config")]
        TWG["Atlassian Teamwork Graph\nGraphQL API"]
        JiraAPI["Jira REST API v3"]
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

### Regulatory Control Scoring Model (Deterministic, Audit-Defensible)

Every Jira issue is evaluated deterministically against **5 weighted controls (100 points total)**—no hallucinated AI scores:

| # | Control | Standards & Clauses | Weight |
|---|---|---|---|
| 1 | **Change Justification & Scope** | SOC 2 CC8.1 · ISO 27001 A.8.32 | 15 pts |
| 2 | **Risk & Safety Classification** | IEC 62304 Clause 4.3 · ISO 14971 | 20 pts |
| 3 | **Confluence SOP / Policy Linkage** | IEC 62304 Clause 5.1 · ISO 27001 A.8.32 | 25 pts |
| 4 | **Independent Peer Review Sign-off** | SOC 2 CC8.1 · ISO 27001 A.8.25 | 20 pts |
| 5 | **QA Verification & Test Evidence** | IEC 62304 Clause 5.7 · SOC 2 CC8.1 | 20 pts |

- **85–100 pts:** `AUDIT READY`
- **60–84 pts:** `NEEDS EVIDENCE`
- **0–59 pts:** `RELEASE BLOCKED`

---

## 4. Target Scenario & Demo Walkthrough (MedVantage Diagnostics)

To demonstrate AuditPulse in a realistic regulated environment, we modeled **MedVantage Diagnostics** (a fictional Class B/C medical device software team building *InfusionOS v2.4*):

1. **Catch a Blocking Gap in Seconds:** Open issue `MED-3` (*"Modify insulin bolus dose-rate safety ceiling algorithm"*). AuditPulse immediately flags `RELEASE BLOCKED (15/100)` with 4 missing controls.
2. **One-Click Remediation:** Click **Link Confluence SOP** → search and attach `SOP-SW-014: IEC 62304 Software Change Control` → score jumps live. Click **Record Evidence Sign-off** or **Create Fix Task** to close remaining gaps.
3. **Executive Release Gate & Confluence Evidence Pack:** Open **AuditPulse Readiness** in the project tab bar → review Overall Readiness %, Framework Compliance BarChart, and live `TWG: connected` status → click **Publish Confluence Audit Pack** to generate a complete, timestamped Confluence Traceability Matrix page in one click.
4. **Rovo Agent & Atlassian MCP:** Ask AuditPulse Compliance Auditor in Rovo (*"Which changes in MED are blocking our IEC 62304 audit?"*) or connect external AI assistants via `rovo:mcp` and [`SKILL.md`](SKILL.md).

---

## 5. Installation & Judge Testing Instructions

### Option A: One-Click Installation (Recommended for Judges)
1. Open the **Shareable Forge Installation Link** provided on the Devpost submission page.
2. Select your test Atlassian Cloud site and install AuditPulse into **both Jira and Confluence**.
3. Open any Jira issue → click the **Apps** icon next to the issue title → select **AuditPulse Compliance** → click **Allow access** (one-time OAuth consent).
4. Open your Jira project → click **AuditPulse Readiness** in the project navigation bar (or under **More**) to view the Release Readiness Dashboard and click **Publish Confluence Audit Pack**.
5. In Confluence, type `/AuditPulse Traceability Matrix` on any page to embed the live matrix macro.

### Option B: Build & Deploy from Source
```bash
git clone https://github.com/hteker853-source/auditpulse-forge.git
cd auditpulse-forge
npm install
npm test                    # Runs deterministic compliance engine unit tests
forge lint                  # Validates manifest & scopes (0 errors)
forge deploy -e production
forge install -e production --product jira --site <your-site>.atlassian.net
forge install -e production --product confluence --site <your-site>.atlassian.net
```

---

## 6. Alignment with Codegeist 2026 Judging Criteria & Bonus Prizes

- **Technological Implementation:** Full serverless Forge architecture (`nodejs26.x`, Runs on Atlassian eligible) uniting 7 Forge modules (`jira:issuePanel`, `jira:projectPage`, `macro`, `trigger`, `rovo:agent`, `action`, `rovo:mcp`), Forge KVS, Jira v3 + Confluence v2 REST APIs, and live Teamwork Graph GraphQL queries.
- **Design:** Native Atlassian Design System UI Kit 2 (`DynamicTable`, `BarChart`, `ProgressBar`, `Lozenge`, `SectionMessage`, `Modal`, `Tabs`) that feels indistinguishable from a first-party Atlassian product.
- **Potential Impact:** Eliminates manual pre-audit spreadsheet chasing for regulated healthcare, fintech, and enterprise security teams—directly aligned with Atlassian Marketplace's highest-value B2B compliance segment.
- **Innovation:** Deterministic, audit-defensible regulatory scoring paired with Rovo Agent reasoning, external MCP tooling (`SKILL.md`), and live Teamwork Graph context at **$0 Forge LLM cost**.
- **Bonus Prizes Targeted:**
  - **Best Agents – Rovo/Assignable agents** (`rovo:agent` + 4 live `action` tools)
  - **Best app with Atlassian MCP** (`rovo:mcp` server + open-source [`SKILL.md`](SKILL.md))
  - **Best apps with Teamwork Graph integration** (`api.asUser().requestTeamworkGraph` with granular `read:graph:*` scopes)

---

## License

MIT © 2026 Halil Teker
