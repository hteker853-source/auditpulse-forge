# Demo video: script and captions

Video (Unlisted): https://youtu.be/GvEO-CB6OWo · about 3 min 30 s · narration by a synthetic voice (Chatterbox, open model, generated on a Colab GPU).

Honest note on the footage: the dashboard, issue-panel and Rovo scenes are real screen captures of the live demo site (sped up where it waits for the page). The MCP scene is a live recording in real time: the external client (`docs/evidence/mcp_client.py`) runs against the production app while a browser records its streaming output (recorder: `video/rec_mcp.py`; log of that run: `docs/evidence/transcript_recorded_run.txt`). The tamper scene is still a typeset card of `docs/evidence/tamper_test.txt`.

1. **dash** — This is the project page on a Forge demo site, filled by the one-click sample scenario. Eight changes: three are audit ready, three need evidence, two are blocked. The project passes the release gate only when every change passes. The average is shown for information and never used.
2. **panel** — Open a change. Five controls, each with its evidence. This insulin dose change is blocked. The QA record is a failure, signed by a sample QA lead. No approved procedure is linked, and there is no peer review. Comments and attachments never count, and the assignee cannot sign their own change.
3. **rovo** — The same engine is available in Rovo. In Rovo chat I ask the AuditPulse Compliance Auditor: can we ship project MVD? It calls the project readiness action and answers: rejected, sixty nine percent, five of eight changes not ready. The same numbers as the dashboard. The agent can tell you what is missing, but it cannot sign anything.
4. **admin** — For the Atlassian MCP server, a site admin turns on tools for the app, per installation, under Connected apps.
5. **mcp** — Then any MCP client can connect. This external client completes OAuth, lists the four tools, and calls all of them in one session. The verdict matches the dashboard: three ready, three needing evidence, two blocked. It can also create a remediation sub-task and publish the evidence pack. This is a live recording, in real time, of the client running against the production app.
6. **tamper** — Can a user cheat by writing records by hand? Sign-offs are sealed with a key that only the app holds. Forged records written with plain Jira REST are ignored, and the change stays blocked.
