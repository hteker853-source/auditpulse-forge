# AuditPulse — a release gate that only accepts signed evidence

**Jira + Confluence app on Atlassian Forge for teams who ship under IEC 62304, ISO/IEC 27001 or SOC 2.**

Release audits fail on a familiar gap: the ticket says *"QA passed"*, and nobody can show who verified what, against which version of the change, or whether that person was independent. AuditPulse replaces that comment with a signed record, and can stop the Jira transition until the record exists.

**Demo video (3:18, v16, English captions: live production Release Gate blocking MED-1 & allowing MED-2 with second signer account / independent agent test, live MCP client, forged-record test): https://youtu.be/w1xwsnJp3MQ**

![Release gate across a project](docs/screenshots/v10_release_gate.png)

## What makes a control pass

AuditPulse never infers approval from prose. Comments, attachment names and sub-task titles are shown to reviewers but score nothing.

| Control | Weight | Passes only when |
|---|---|---|
| Change justification | 15 | The description records the rationale |
| Risk and safety classification | 20 | A signed-in person recorded IEC 62304 class A, B or C |
| Approved procedure linked | 25 | A linked Confluence page on the same site carries the label `sop` or `approved-sop` |
| Independent peer review | 20 | Signed by someone other than the assignee and the reporter |
| QA verification | 20 | Signed by someone other than the assignee and the reporter, naming a test report or run |

And the rules that stop the usual workarounds:

- **Signatures are bound to the change and SOP version (v3).** Each sign-off stores a SHA-256 fingerprint of the summary and description plus a snapshot of the linked Confluence SOP page versions (`sopSnapshot`). Edit the ticket or publish a new SOP version and earlier sign-offs are automatically voided.
- **Per-site cryptographic isolation.** v3 records are sealed with a site-derived HKDF-SHA256 key (`siteOrigin`), rejecting chains replayed from another Jira site.
- **A later FAIL revokes an earlier PASS** and blocks the change.
- **Segregation of duties.** The assignee and the reporter (at signing time and at evaluation time) cannot sign their own peer review or QA, and neither can anyone the Jira changelog shows as an earlier assignee, so reassigning a change to a colleague does not turn its author into an independent reviewer.
- **Four eyes for every class.** Peer review and QA must be signed by different reviewers; Class C also needs every control to pass.
- **The safety class cannot be quietly lowered.** Only a project administrator can downgrade it, and the downgrade is recorded.
- **Audited emergency break-glass.** A project administrator can unblock an urgent hotfix transition with a ≥30-character justification sealed into the same v3 chain. A FAIL recorded afterwards cancels the override. Controls are never faked as passed, and post-release audit gaps remain flagged.
- **No averaging.** The project gate passes only when *every* change is audit ready. A change is audit ready when its own score reaches the gate threshold (default 100; a project admin may lower it to 85 for Class A/B; Class C always needs 100 and two reviewers). The 0-100 number ranks gaps; it never lets a strong change cover for a weak one. If a scan is truncated, the gate fails.

| MVD-7 blocked (Class C, no SOP, failed QA) | MVD-4 needs evidence | MVD-1 audit ready (Class C, two reviewers) |
|---|---|---|
| ![Blocked](docs/screenshots/v10_panel_blocked.png) | ![Needs evidence](docs/screenshots/v10_panel_needs_evidence.png) | ![Ready](docs/screenshots/v10_panel_audit_ready.png) |

## The gate that actually blocks

`AuditPulse release gate` is a Jira **workflow validator** backed by a Forge function. Add it to any transition of a **company-managed** project (Atlassian does not offer workflow validators in team-managed projects, which is why the panel demo above runs in a team-managed space and the blocked transition below was recorded in a company-managed one). It evaluates the issue live on every attempt and fails closed. This is the real Jira message, shown when someone drags MED-1 to Done:

![Transition failed: AuditPulse release gate](docs/screenshots/v10_gate_blocks_transition.png)

> AuditPulse release gate: MED-1 is not audit ready (40/100). Missing: Risk & Safety Classification, Independent Peer Review, QA Verification.

This applies to the board, the issue view and the REST API alike. For a Jira user without Confluence read permission, only the linked page's id, version and labels are used, read with app identity (`asApp()`), so the issue panel and sign-off snapshot match the workflow release gate. The page title is shown to that user as *Restricted procedure*, and page bodies are never read.

### Binding the Release Gate to a Jira Workflow (Admin / Judge Guide)

1. Ensure AuditPulse (**`production`** environment) is installed in both **Jira** and **Confluence** on the same site.
2. Open a **company-managed** Jira Software project (Atlassian does not expose Forge workflow validators in team-managed projects).
3. Go to **Project Settings → Workflows** and click **Edit** on the active workflow (e.g., `Software Simplified Workflow for Project <KEY>`).
4. Click the target release transition (e.g., **Done**), open **Validators → Add validator**, and select **AuditPulse release gate** (module key: `auditpulse-release-gate`, **`production`** environment).
5. Click **Add** and **Publish Draft**. Every transition attempt to **Done** (board, issue view, or REST API) is now evaluated live against `evaluateIssue()`.

> **Known installation note:** Jira Cloud binds workflow validator rules to a specific Forge environment ARI (`development` vs `production`). If a `development` installation is later uninstalled, any workflow validator rule that was bound to `development` breaks (*"validator `auditpulse-release-gate` could not be found"*) until rebound to the **`production`** environment's `AuditPulse release gate` module. Always bind the **`production`** validator on live or judging sites.

## Evidence pack

One click publishes a Confluence page with the verdict, the traceability matrix, the full sign-off ledger (who, when, verdict, note, whether the signature is still current) and a SHA-256 digest of the scores and signatures. The page is a snapshot for auditors; the live records stay on the issue as tamper-evident Jira issue properties (see below).

![Evidence pack (captured on an earlier build)](docs/screenshots/v6_evidence_pack.png)

## Where the signed records live

Sign-offs are written by the app to a Jira issue property and sealed with an HMAC key that only the app holds (a Forge encrypted variable). Anyone with edit rights could rewrite the property over REST, but a record whose seal does not verify is ignored. We tested it: forged sign-offs written to an issue by plain REST changed nothing (score stayed 0, BLOCKED). We use issue properties rather than Forge storage because storage is per installation, so a Rovo or MCP call routed through the Confluence installation would not see what was signed in Jira.

## How it differs from native validators and approval apps

We did not run paid side-by-side benchmarks against commercial Marketplace apps, so the table below compares documented architectural mechanisms rather than claiming a product ranking:

| Mechanism | Jira native workflow validators / JSM approvals | Typical Marketplace approval / e-signature apps | AuditPulse |
|---|---|---|---|
| Blocks Jira transition live | Yes (field/permission checks) | Varies (some are status-only) | **Yes** (`jira:workflowValidator`, fail-closed) |
| Voids approval if ticket text changes | No | Often manual re-approval | **Automatic** (SHA-256 summary+description fingerprint) |
| Voids approval if linked Confluence SOP updates | No | Rarely | **Automatic** (v3 `sopSnapshot` version binding) |
| Enforces four-eyes + assignee independence | Manual workflow rules | Configurable in some paid tiers | **Built-in** (peer ≠ QA, neither the assignee nor the reporter) |
| Tamper-evident chain + per-site HKDF key | No | Varies (often external DB/egress) | **Yes** (HMAC-SHA256 chain, HKDF site key, rollback anchor, zero egress) |
| Audited emergency break-glass | Manual transition bypass | Varies | **Yes** (Project Admin only, ≥30-char sealed justification, no fake score) |
| Rovo Agent & MCP (read/remediate, never sign) | No | Rare | **Yes** (`rovo:agent` + `rovo:mcp`, signing strictly human-only) |
| Runs 100% on Forge with zero external egress | Native | Often external SaaS servers | **Yes** (verified by manifest test) |

## Rovo and MCP

Rovo chat in Jira, agent answering for the sample project (screenshot from the live demo site): ![Rovo chat](docs/screenshots/v10_rovo_chat.png)

Video script and what is real footage vs typeset: [docs/video_script.md](docs/video_script.md). Marketplace-readiness drafts: [docs/PRIVACY.md](docs/PRIVACY.md), [docs/SUPPORT.md](docs/SUPPORT.md).

Verified live on a Forge demo site (Jira + Confluence installed): the `AuditPulse Compliance Auditor` agent answers in Rovo chat by calling the project-readiness action, and an external MCP client completed OAuth against `https://mcp.atlassian.com/forge/<appId>`, listed the tools and called `evaluate-project-readiness`; it returned the same 3 ready / 3 needs-evidence / 2 blocked as the dashboard. Honest history: our first external runs returned empty tool lists and then all-blocked numbers, because sign-offs lived in per-installation Forge storage and the call was routed through the Confluence installation; moving them to sealed issue properties fixed it. The recorded single-session MCP transcript (`docs/evidence/transcript_clean_run.txt`) calls the four core tools (`evaluate-issue-compliance`, `evaluate-project-readiness`, `create-evidence-subtask`, `generate-audit-pack`); the fifth tool (`suggest-approved-sops`) was added subsequently and verified with unit tests. A site admin must first enable *Connected apps → AuditPulse → Expose tools to MCP-compatible apps* (per installation).

The same five actions are exposed to a Rovo agent (`rovo:agent`) and as an MCP server (`rovo:mcp`): evaluate an issue, evaluate a project, suggest approved Confluence SOPs, create remediation sub-tasks, and publish the evidence pack. **None of them can sign anything.** An assistant can tell you what is missing; only a person can attest to it. See [SKILL.md](SKILL.md).

## Architecture

```mermaid
flowchart LR
  subgraph Jira
    P[Issue panel] --> R[Resolver]
    B[Project page] --> R
    W[Workflow validator]
  end
  subgraph Confluence
    M[Traceability macro] --> R
    S[(SOP pages with approved-sop label)]
    E[(Evidence pack page)]
  end
  A[Rovo agent / MCP client] --> X[Actions]
  R --> G[Compliance engine, pure and deterministic]
  W --> G
  X --> G
  G --> K[(Sealed issue properties: signed records)]
  G --> S
  R --> E
  X --> E
```

The engine (`src/services/complianceEngine.js`) is a pure function with no LLM and no network calls, so the same evidence always produces the same verdict. Data stays on Atlassian: the app declares no external egress.

## Install and try it

**Fastest path (about two minutes).** Install into **Jira** and **Confluence**, open an empty **company-managed** Jira software project (workflow validators are only available on company-managed projects), choose the **AuditPulse Readiness** tab → **Load sample MedVantage scenario** (needs project admin, and at least one Confluence space to hold the sample procedures; create any space first on a brand-new site). You get eight changes in every state: three Audit Ready, three Needs Evidence, two Blocked. The sample sign-offs belong to clearly labelled *sample* reviewers; nobody is signed in on your behalf.

**By hand.**

1. Open the installation link supplied with the submission and install into **Jira** and **Confluence** on a test site.
2. In Confluence, create a page for a procedure and add the label `approved-sop`.
3. In Jira, open an issue, choose **Apps → AuditPulse Compliance**, and link the procedure.
4. Assign the issue to someone else, then record risk classification, peer review and QA.
5. Add the **AuditPulse release gate** validator to your *Done* transition (**Project Settings → Workflows**) and try to move an incomplete issue.

Reaching 100 by hand takes the change's assignee and reporter (one person or two) plus a peer reviewer and a different QA signer (a free developer site has room). With fewer, use the sample issues.

## Develop

```bash
npm install
npm test                      # 96 tests (Node >= 22): engine, seal/HKDF chain, shared threshold, 404 anchor, EDIT_ISSUES, break-glass TTL/NaN/unassigned, Jira-only reviewer SOP fallback, safety-class PASS/alignment, Confluence URL validation, client, Rovo/MCP handlers, validator, resolvers, retry, manifest
forge deploy -e development
forge install -e development  # once for Jira, once for Confluence
```

Teamwork Graph: not used. Related-page suggestions are not claimed; evidence comes only from signed records and labelled Confluence pages.

Scopes: read/write Jira work (including issue properties), read Jira users, app storage (gate threshold), read Confluence pages and labels, search Confluence, and write pages (only for the evidence pack).

- **Sub-tasks are outside the project gate and the workflow validator.** "Every change" means every non-sub-task issue; do real changes as issues, not sub-tasks.
- **Records are bound to the issue key and site address.** Moving an issue, renaming a project key or changing the site URL makes its earlier signatures fail verification; they must be signed again.
- **Jira size limit.** The sign-off chain lives in one issue property (32,768 characters): roughly 20 to 40 records per issue depending on note length. When it is full, nothing more is recorded and the app says so.
- **Gate visibility.** The project gate evaluates the issues the calling user can see; with issue security levels, hidden issues are not counted.

## Accessibility

Checked on 2026-12-20 with axe-core against WCAG 2.0/2.1/2.2 A and AA rules on the live demo site: project page, issue panel and the open sign-off dialog, **0 violations** on all three. Form fields have visible labels tied to their controls, and every status is written as text, not colour alone.

**Not done:** no manual screen-reader pass and no scripted keyboard-only walkthrough; automated checks find only part of WCAG problems. The Confluence macro was not measured in this run.

## Security & Privacy

No external network egress (enforced by a manifest test) · least-privilege scopes (no admin or delete scope) · HMAC-sealed, chained sign-offs with a rollback anchor, a quarantine copy of any tampered history, and four-eyes (peer review and QA by different people, never the assignee or reporter) · input validation on every key and text field · 8 high `npm audit` findings, all one transitive `prosemirror-view` advisory inside Forge UI packages, listed rather than hidden · secret scan of the full git history: no findings.

Every check, the trust model and the remaining limits (app-held HMAC key vs. personal PKI, evidence-pack digest is only a hint) are in [docs/SECURITY.md](docs/SECURITY.md); a draft privacy statement is in [docs/PRIVACY.md](docs/PRIVACY.md).

## Limits

- Any Confluence page on the site labelled `sop` or `approved-sop` counts as an approved procedure, including a page its author labelled themselves. Teams should restrict who can label pages in their procedure space; an administrator-configured list of approved spaces is not built yet.
- The rollback anchor lives in app storage, which is per installation. A check that runs through the Confluence installation (macro, or an MCP call routed there) can verify each record but cannot notice that the newest records were removed; the Jira panel and the workflow validator can.
- Large projects have not been load tested; use the `fixVersion` scope to keep scans small.
- The gate threshold is stored as an HMAC-sealed Jira issue property (`auditpulse.projectConfig` on the project's earliest issue, avoiding extra admin scopes) and read from Jira first (with Forge KVS as fallback cache), so Jira, Confluence macros, Rovo and MCP never see a stale threshold across installations.
- A project scan stops after about 300 changes and then fails the gate rather than passing on partial data; optional `fixVersion` release scoping is exposed directly in the Jira project page, the Confluence macro, and Rovo/MCP (`evaluate-project-readiness`) to narrow large projects cleanly.
- Tests run the real client, validator, resolver and Rovo/MCP handler code against an in-memory fake of Jira (`tests/helpers`); they do not call a live Jira. The client retries HTTP 429/502/503/504 and network errors up to three times with a bounded backoff (`src/services/retry.js`).
- The CI workflow is in `docs/ci/github-actions-ci.yml` (the push token cannot create workflow files); copy it to `.github/workflows/` to enable it.
- AuditPulse supports audit preparation. It does not certify compliance, and clause references are navigation aids that your quality team should map to its own procedures.
- It does not judge the *content* of a test report; it records who accepted it and when.
- The signature fingerprint covers summary, description, and linked SOP versions (`sopSnapshot`), not attachments or linked code.
- The default gate threshold is 100 (strict). A project admin may lower it to as little as 85, which lets a Class A/B change be audit ready while only the 15-point Change Justification is missing; Class C always needs 100.
- No real external customer or auditor has used the app yet; live end-to-end Release Gate verification on `auditpulse-dev26.atlassian.net` (`MED-1` blocked at `40/100`; `MED-2` `CLASS B` allowed to `Done` at `100/100`) used a second signer account (independent agent test). On the live demo site (`auditpulse-dev26.atlassian.net`), the app owner account was added to the `MED` `Administrators` project role to authorize the Project Admin safety-class alignment (`CLASS C → CLASS B`).

## License

MIT. MedVantage Diagnostics and all demo records are fictional.
