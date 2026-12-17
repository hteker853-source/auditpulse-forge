# AuditPulse — a release gate that only accepts signed evidence

**Jira + Confluence app on Atlassian Forge for teams who ship under IEC 62304, ISO/IEC 27001 or SOC 2.**

Release audits fail on a familiar gap: the ticket says *"QA passed"*, and nobody can show who verified what, against which version of the change, or whether that person was independent. AuditPulse replaces that comment with a signed record, and can stop the Jira transition until the record exists.

**Demo video (2.5 min, includes a live recording of an external MCP client): https://youtu.be/9RN1Z7GyWFY**

![Release gate across a project](docs/screenshots/v6_release_gate.png)

## What makes a control pass

AuditPulse never infers approval from prose. Comments, attachment names and sub-task titles are shown to reviewers but score nothing.

| Control | Weight | Passes only when |
|---|---|---|
| Change justification | 15 | The description records the rationale |
| Risk and safety classification | 20 | A signed-in person recorded IEC 62304 class A, B or C |
| Approved procedure linked | 25 | A linked Confluence page on the same site carries the label `sop` or `approved-sop` |
| Independent peer review | 20 | Signed by someone other than the assignee |
| QA verification | 20 | Signed by someone other than the assignee, naming a test report or run |

And the rules that stop the usual workarounds:

- **Signatures are bound to the change.** Each one stores a fingerprint of the summary and description. Edit either and the signature is void.
- **A later FAIL revokes an earlier PASS** and blocks the change.
- **Segregation of duties.** The assignee cannot sign their own peer review or QA.
- **Class C needs two people.** Peer review and QA must be signed by different reviewers, and every control must pass.
- **The safety class cannot be quietly lowered.** Only a project administrator can downgrade it, and the downgrade is recorded.
- **No averaging.** The project gate passes only when *every* change is audit ready. A change is audit ready when its own score reaches the gate threshold (default 85, adjustable by a project admin; Class C needs 100 and two reviewers). The 0-100 number ranks gaps; it never lets a strong change cover for a weak one. If a scan is truncated, the gate fails.

| MVD-7 blocked (Class C, no SOP, failed QA) | MVD-4 needs evidence | MVD-1 audit ready (Class C, two reviewers) |
|---|---|---|
| ![Blocked](docs/screenshots/v6_panel_blocked.png) | ![Needs evidence](docs/screenshots/v6_panel_needs_evidence.png) | ![Ready](docs/screenshots/v6_panel_classc_ready.png) |

## The gate that actually blocks

`AuditPulse release gate` is a Jira **workflow validator** backed by a Forge function. Add it to any transition. It evaluates the issue live on every attempt and fails closed:

> AuditPulse release gate: MVD-7 is not audit ready (35/100). Missing: Approved Procedure Linked, Independent Peer Review, QA Verification.

This applies to the board, the issue view and the REST API alike.

## Evidence pack

One click publishes a Confluence page with the verdict, the traceability matrix, the full sign-off ledger (who, when, verdict, note, whether the signature is still current) and a SHA-256 digest of the scores and signatures. The page is a snapshot for auditors; the live records stay on the issue as tamper-evident Jira issue properties (see below).

![Evidence pack](docs/screenshots/v6_evidence_pack.png)

## Where the signed records live

Sign-offs are written by the app to a Jira issue property and sealed with an HMAC key that only the app holds (a Forge encrypted variable). Anyone with edit rights could rewrite the property over REST, but a record whose seal does not verify is ignored. We tested it: forged sign-offs written to an issue by plain REST changed nothing (score stayed 0, BLOCKED). We use issue properties rather than Forge storage because storage is per installation, so a Rovo or MCP call routed through the Confluence installation would not see what was signed in Jira.

## How it differs from approval apps

We did not test Marketplace apps side by side, so this is about mechanism, not a ranking. A workflow approval or named approver usually records *that* someone clicked. AuditPulse also ties each sign-off to a fingerprint of the change (edit the description and it is void), refuses self-approval (Class C needs two different people), ignores anything it did not seal, maps controls to IEC 62304 / ISO 27001 / SOC 2, blocks the Jira transition, and answers Rovo and MCP queries without being able to sign.

## Rovo and MCP

Rovo chat in Jira, agent answering for the sample project (screenshot from the live demo site): ![Rovo chat](docs/screenshots/v6_rovo_chat.png)

Video script and what is real footage vs typeset: [docs/video_script.md](docs/video_script.md). Marketplace-readiness drafts: [docs/PRIVACY.md](docs/PRIVACY.md), [docs/SUPPORT.md](docs/SUPPORT.md).

Verified live on a Forge demo site (Jira + Confluence installed): the `AuditPulse Compliance Auditor` agent answers in Rovo chat by calling the project-readiness action, and an external MCP client completed OAuth against `https://mcp.atlassian.com/forge/<appId>`, listed the four tools and called `evaluate-project-readiness`; it returned the same 3 ready / 3 needs-evidence / 2 blocked as the dashboard. Honest history: our first external runs returned empty tool lists and then all-blocked numbers, because sign-offs lived in per-installation Forge storage and the call was routed through the Confluence installation; moving them to sealed issue properties fixed it. A clean single session now calls all four tools (`docs/evidence/transcript_clean_run.txt`). A site admin must first enable *Connected apps → AuditPulse → Expose tools to MCP-compatible apps* (per installation).

The same four actions are exposed to a Rovo agent (`rovo:agent`) and as an MCP server (`rovo:mcp`): evaluate an issue, evaluate a project, create remediation sub-tasks, publish the evidence pack. **None of them can sign anything.** An assistant can tell you what is missing; only a person can attest to it. See [SKILL.md](SKILL.md).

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

**Fastest path (about two minutes).** Install into Jira and Confluence, open any empty Jira software project, choose the **AuditPulse Readiness** tab → **Audit Pack & Gate Settings** → **Load sample MedVantage scenario** (needs project admin, and at least one Confluence space to hold the sample procedures; create any space first on a brand-new site). You get eight changes in every state: three Audit Ready, three Needs Evidence, two Blocked. The sample sign-offs belong to clearly labelled *sample* reviewers; nobody is signed in on your behalf.

**By hand.**

1. Open the installation link supplied with the submission and install into **Jira** and **Confluence** on a test site.
2. In Confluence, create a page for a procedure and add the label `approved-sop`.
3. In Jira, open an issue, choose **Apps → AuditPulse Compliance**, and link the procedure.
4. Assign the issue to someone else, then record risk classification, peer review and QA.
5. Add the **AuditPulse release gate** validator to your *Done* transition (Space settings → Workflows) and try to move an incomplete issue.

A free Jira developer site has room for the two or three users needed to see the independence rules.

## Develop

```bash
npm install
npm test                      # 54 tests (Node >= 22): engine, seal chain, client, validator, resolvers, retry, manifest
forge deploy -e development
forge install -e development  # once for Jira, once for Confluence
```

Teamwork Graph: not used. Related-page suggestions are not claimed; evidence comes only from signed records and labelled Confluence pages.

Scopes: read/write Jira work (including issue properties), read Jira users, app storage (gate threshold), read Confluence pages and labels, search Confluence, and write pages (only for the evidence pack).

## Accessibility

Checked on 2026-12-17 against WCAG 2.0/2.1/2.2 A and AA rules with axe-core 4.x, run on the live Jira project page and on the issue panel of the demo site (the app renders natively in the Jira page, so axe sees its DOM):

- First run found **1 serious issue**: the average-score progress bar had no accessible name. Fixed (`ariaLabel`), re-run: **0 violations** on the project page and **0 violations** on the issue panel.
- Status is never colour-only: every lozenge carries its text (AUDIT READY, NEEDS EVIDENCE, BLOCKED, PASS, MISSING). Controls are standard Atlassian UI Kit buttons, tabs and tables, which bring keyboard focus handling and visible focus from the platform.
- **Not done:** no manual screen-reader pass and no scripted keyboard-only walkthrough; axe finds roughly a third of WCAG problems at best. Contrast of UI Kit lozenges is Atlassian's, not ours. The control table is wide; on narrow panels it wraps.

## Security & Privacy

What we checked on 2026-12-17, and what we found:

- **Network egress:** the app declares no external fetch domains. It talks only to Jira and Confluence through Forge's `asApp`/`asUser` APIs; nothing leaves Atlassian's infrastructure and no third-party service sees issue data.
- **Scopes (least privilege):** `read/write:jira-work` (read issues, create remediation sub-tasks, store sealed sign-off properties), `read:jira-user` (show who signed), Confluence read scopes (find approved SOPs) and `write:page:confluence` (publish the evidence pack only on request), `storage:app` (gate threshold). No admin, delete or user-management scope is requested.
- **Tamper resistance:** sign-offs are HMAC-SHA256 sealed with a key held in an encrypted Forge variable; forged or edited records are ignored (see `tests/seal.test.mjs` and `docs/evidence/tamper_test.txt`). The signing key is never logged or returned.
- **Evidence chain (replay and rollback):** every sealed record also covers the issue key, a sequence number, the previous record's seal and a key id. A record copied to another issue, an edited record, a reordered list or a record deleted from the middle breaks the chain, and then *all* evidence of that issue is ignored (fail closed, tested). **Rollback anchor:** after every write the app stores the chain head (length and last seal) in its own app storage, outside the Jira property. If the property is later truncated (for example the newest FAIL is deleted) or replaced by an older valid chain, the head no longer matches and all evidence of that issue is ignored (tested). **Remaining limit:** a person with access to the app's own storage (the app developer or a Forge admin tool, not a Jira user) could also rewrite that anchor, and issues sealed before this anchor existed (none in the demo after re-seeding) have no head until their next write.
- **Key rotation:** records carry a key id (`AUDITPULSE_KEY_ID`, default `k1`). To rotate, set the new key and a new id, and keep the old key as `AUDITPULSE_SIGNING_KEY_PREV` with `AUDITPULSE_KEY_ID_PREV`; old records verify until they are re-sealed by the next sign-off.
- **Concurrent signers:** the property is re-read after writing and the write is retried if another sign-off landed at the same moment (tested). Jira has no compare-and-set on properties, so this narrows the race rather than removing it.
- **Input validation:** issue and project keys are validated against Jira's key format before they reach JQL or a REST path; control names and notes are length-capped and stripped of control characters; the gate threshold is clamped to 85-100. Rovo/MCP write actions check the caller's own Jira permission (`CREATE_ISSUES` for remediation sub-tasks, project administrator for publishing the evidence pack).
- **Scope justification:** `read:jira-work` read issues, links, attachments; `write:jira-work` create remediation sub-tasks, remote links, comments and the sealed property; `read:jira-user` show who signed; `read:confluence-content.all`, `read:page:confluence`, `read:space:confluence`, `read:confluence-space.summary`, `search:confluence`, `read:label:confluence` find and verify approved SOPs (Forge needs both the classic and the granular names for the REST v1 search and the v2 page endpoints we call); `write:confluence-content` and `write:page:confluence` publish the evidence pack; `storage:app` keeps the gate threshold. Narrowing scopes would force every install to re-consent, so we keep them and list them here.
- **Authorisation:** only project administrators can load sample data or change the gate; Rovo and MCP can read and create sub-tasks but cannot sign.
- **Dependency scan (`npm audit --omit=dev`):** the `markdown-it` advisories were fixed with `npm audit fix`. One advisory remains (`prosemirror-view` XSS in paste handling), pulled in transitively by `@forge/react`; fixing it would downgrade the Forge UI package to a major version below the one we need. AuditPulse has no rich-text editor or paste handler, and UI Kit renders inside Atlassian's sandbox, so we judge it not reachable, but we list it rather than hide it.
- **Secrets in git history:** scanned the full history for key/token/password assignments with a pattern search: no findings. The repository uses the GitHub noreply address for commits.
- **Personal data:** the app stores only Atlassian account display names and ids in sign-off records, inside the customer's own Jira. Sample data uses invented names.

## Limits

- The gate threshold is stored per installation (Forge storage), so a Confluence installation of the app does not see a threshold set from Jira; sign-offs are not affected because they live in Jira issue properties.
- Jira calls have no retry/backoff beyond what Forge provides; a project scan stops after about 300 changes and then fails the gate rather than passing on partial data.
- Tests run the real client code against an in-memory fake of Jira (tests/helpers); they do not call a live Jira. The workflow validator and the resolvers are tested against the same fake; the Rovo/MCP action handlers have no direct tests (they call the same service functions and were exercised live, see docs/evidence). The client retries HTTP 429/502/503/504 and network errors up to three times with a bounded backoff (src/services/retry.js).
- The CI workflow is in docs/ci/github-actions-ci.yml (the push token cannot create workflow files); copy it to .github/workflows/ to enable it.

- AuditPulse supports audit preparation. It does not certify compliance, and clause references are navigation aids that your quality team should map to its own procedures.
- It does not judge the *content* of a test report; it records who accepted it and when.
- Project scans cover up to 300 changes; beyond that the gate fails rather than guess.
- The signature fingerprint covers summary and description, not attachments or linked code.

## License

MIT. MedVantage Diagnostics and all demo records are fictional.
