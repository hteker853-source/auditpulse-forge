# AuditPulse — privacy statement (Marketplace-readiness draft)

**What the app stores.** Sign-off records (who signed, their Atlassian account id and display name, verdict, note, timestamp, change fingerprint) in a Jira issue property `auditpulse.signoffs` on the issue itself, and the project's release-gate threshold plus a chain-head anchor in Forge app storage. Besides that, signer names and notes are written where your team can read them: a Jira comment for each sign-off event that posts one, a quarantine property that keeps a copy of a broken history, and the evidence-pack page an administrator publishes in Confluence. Nothing else is persisted.

**What leaves your Atlassian site.** Nothing. The app declares no external egress (`permissions.external` is empty, enforced by `tests/manifest.test.mjs`); it only calls Jira and Confluence REST APIs of the same site through Forge.

**Who can read it.** Anyone who can view the issue can see its sign-off records, like any Jira issue property. The signing key is held in an encrypted Forge variable and is never logged or returned.

**Personal data.** Account id and display name of signers, because attributable sign-off is the product. The app does not collect e-mail addresses, does not profile users and contains no analytics or telemetry.

**Retention and deletion.** Records live and die with the Jira issue. Uninstalling the app removes app storage; issue properties stay on the issues until the issues are deleted (Forge Atlassian-hosted storage and Jira data follow Atlassian's data-residency and deletion rules). A site admin can delete the properties through the Jira REST API.

**Rovo and MCP.** The five agent actions / MCP tools only read evidence, suggest approved procedures, create a remediation sub-task, or publish an evidence page. None can sign. MCP exposure is off until a site admin enables it per installation.

*Status: draft for a future Marketplace listing; not legal advice.*
