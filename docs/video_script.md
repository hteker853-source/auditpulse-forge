# Demo video v12: script and captions

**Video v16:** https://youtu.be/hJTMYYuxn4w · **3 min 23 s** (< 5 min limit) · English narration with burned-in captions.

Local cut v19 (media/auditpulse_demo_v19.mp4): gate scenes are recorded from the current build (20 Dec); the dashboard, panel, core-loop, MCP and forged-record footage is older and the last one is labelled so on screen. The YouTube link above stays on v16 until v19 is uploaded.

1. **Title card** — AuditPulse is a release gate for Jira that only accepts signed, attributable evidence.
2. **Problem card** — In regulated software, the ticket says QA passed. Nobody can show who verified what, against which version of the change, or whether that person was independent. AuditPulse replaces that comment with a signed record.
3. **Project Readiness Dashboard (`frames_dash`)** — One-click MedVantage sample scenario: 8 changes (3 Audit Ready, 3 Needs Evidence, 2 Blocked). Project gate passes only when every change passes; average is info-only.
4. **Issue Panel (`frames_panel_MVD-7`)** — Five structured controls; comments and attachments never count; assignee cannot sign their own change.
5. **LIVE Production Release Gate — BLOCKS `MED-1` (`frames_med1_block`)** — On `auditpulse-dev26.atlassian.net`, attempting `Backlog → Done` on `MED-1` (`40/100`) is refused live by Jira's production `auditpulse-release-gate` validator, naming the exact missing controls; `MED-1` stays in `Backlog`.
6. **Self-review is refused (`frames_med2_selfblock`)** — `MED-2` (`80/100`): its QA sign-off was made by the reporter, so it does not count and Jira refuses the move to `Done`.
7. **The gate allows (`frames_med9_allow`)** — `MED-9` (`100/100`), the same change raised by another account, with QA and peer review signed by accounts that neither reported nor own it.
7. **Rovo Agent (`frames_rovo`)** — `AuditPulse Compliance Auditor` answers release readiness in Rovo chat; strictly unable to sign.
8. **MCP Admin Enablement (`admin_mcp_after_masked.png`)** — Site admin enables MCP tools under Connected apps.
9. **Live External MCP Client (`rec/mcp_live.webm`)** — Real-time OAuth + tool listing + live production evaluation matching the dashboard.
10. **Tamper Detection (`rec/tamper_live.mp4`)** — Forged record written via plain Jira REST fails HMAC verification; evidence is ignored and quarantined.
11. **Closing card** — Install into Jira + Confluence → Load sample MedVantage scenario → github.com/hteker853-source/auditpulse-forge.


**Core loop (current build):** the core loop on the new sample issue MVD-11 (link SOP, sign the safety classification, edit the description, signature void), recorded on the current build.
