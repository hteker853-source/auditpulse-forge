# Demo video v12: script and captions

**Video v12:** https://youtu.be/VErBzcrt3bs · **3 min 46 s** (< 5 min limit) · English narration with burned-in captions.

**Honest note on footage:** The project dashboard, issue panel, Rovo chat, and both live production Release Gate transitions (`MED-1` blocked at `40/100` and `MED-2` allowed to `Done` at `100/100 Class B`, with `Independent Peer Review` signed by a second signer account during an independent agent test) are real screen captures of the live Forge demo sites (account names and e-mail addresses masked). The two gate transitions and the admin, MCP and tamper scenes were recorded on an earlier build; the MCP and tamper clips say so on screen. The MCP scene is a live real-time recording of the external client (`docs/evidence/mcp_client.py`) running against the production app (`docs/evidence/transcript_recorded_run.txt` covers the 4 core tools; `suggest-approved-sops` was added subsequently with unit tests). The tamper scene is a live recording of writing a forged sign-off via Jira REST and showing the panel's HMAC tamper-detection banner.

1. **Title card** — AuditPulse is a release gate for Jira that only accepts signed, attributable evidence.
2. **Problem card** — In regulated software, the ticket says QA passed. Nobody can show who verified what, against which version of the change, or whether that person was independent. AuditPulse replaces that comment with a signed record.
3. **Project Readiness Dashboard (`frames_dash`)** — One-click MedVantage sample scenario: 8 changes (3 Audit Ready, 3 Needs Evidence, 2 Blocked). Project gate passes only when every change passes; average is info-only.
4. **Issue Panel (`frames_panel_MVD-7`)** — Five structured controls; comments and attachments never count; assignee cannot sign their own change.
5. **LIVE Production Release Gate — BLOCKS `MED-1` (`frames_med1_block`)** — On `auditpulse-dev26.atlassian.net`, attempting `Backlog → Done` on `MED-1` (`40/100`) is refused live by Jira's production `auditpulse-release-gate` validator, naming the exact missing controls; `MED-1` stays in `Backlog`.
6. **LIVE Production Release Gate — ALLOWS `MED-2` (`frames_med2_allow`)** — `MED-2` (`CLASS B`, `SOP-SEC-008 v1`, signed Risk & QA, plus `Independent Peer Review PASS` by a second signer account during an independent agent test) reaches `100/100 AUDIT READY`; transitioning `Backlog → Done` is allowed immediately.
7. **Rovo Agent (`frames_rovo`)** — `AuditPulse Compliance Auditor` answers release readiness in Rovo chat; strictly unable to sign.
8. **MCP Admin Enablement (`admin_mcp_after_masked.png`)** — Site admin enables MCP tools under Connected apps.
9. **Live External MCP Client (`rec/mcp_live.webm`)** — Real-time OAuth + tool listing + live production evaluation matching the dashboard.
10. **Tamper Detection (`rec/tamper_live.mp4`)** — Forged record written via plain Jira REST fails HMAC verification; evidence is ignored and quarantined.
11. **Closing card** — Install into Jira + Confluence → Load sample MedVantage scenario → github.com/hteker853-source/auditpulse-forge.


**v12 adds:** the core loop on sample issue MVD-8 (link SOP, sign the safety classification, edit the description, signature void), recorded on the current build.
