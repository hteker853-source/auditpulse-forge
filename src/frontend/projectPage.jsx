import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.250',
});

const kpiStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
  width: '210px',
});

const gradeAppearance = (grade) => {
  if (grade === 'AUDIT_READY') return 'success';
  if (grade === 'NEEDS_EVIDENCE') return 'moved';
  return 'removed';
};

const ProjectDashboard = () => {
  const [rovoOn, setRovoOn] = useState(false);
  useEffect(() => {
    rovo.isEnabled().then(setRovoOn, () => setRovoOn(false));
  }, []);
  const [summary, setSummary] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [selectedSpace, setSelectedSpace] = useState(null);
  const [statusFilter, setStatusFilter] = useState({ label: 'All statuses', value: 'ALL' });
  const [fixVersionInput, setFixVersionInput] = useState('');
  const [activeFixVersion, setActiveFixVersion] = useState('');
  const [thresholdInput, setThresholdInput] = useState('100');
  const [showLedger, setShowLedger] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [publishedPack, setPublishedPack] = useState(null);

  const loadDashboard = useCallback(async (versionOverride) => {
    const fv = typeof versionOverride === 'string' ? versionOverride : activeFixVersion;
    setLoading(true);
    setError('');
    try {
      const res = await invoke('getProjectAudit', fv ? { fixVersion: fv } : {});
      setSummary(res.summary);
      setIsAdmin(Boolean(res.isAdmin));
      setThresholdInput(String(res.summary?.releaseGateThreshold || 100));
      const spOpts = (res.spaces || []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }));
      setSpaces(spOpts);
      if (spOpts.length > 0) {
        setSelectedSpace((prev) => prev || spOpts.find((o) => o.value === 'MEDCOMP') || spOpts[0]);
      }
    } catch (e) {
      setError(e?.message || 'Failed to load project audit readiness.');
    } finally {
      setLoading(false);
    }
  }, [activeFixVersion]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handlePublishPack = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const pack = await invoke('publishAuditPack', {
        projectKey: summary?.projectKey,
        spaceKey: selectedSpace?.value || '',
      });
      setPublishedPack(pack);
      setNotice(`Published Audit Evidence Pack "${pack.title}" (SHA-256: ${pack.digest}) to Confluence space ${pack.spaceKey}.`);
    } catch (e) {
      setError(e?.message || 'Failed to publish Audit Evidence Pack.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await invoke('loadDemoScenario', { projectKey: summary?.projectKey });
      setNotice(`Sample MedVantage scenario ready: ${r.total} changes (${r.created} newly created) and sample procedures in Confluence space ${r.space}. Sign-offs on them belong to clearly labelled sample reviewers. If fewer than ${r.total} rows show, press Refresh Scan: Jira indexes new issues within a few seconds.`);
      await loadDashboard();
    } catch (e) {
      setError(e?.message || 'Failed to load the sample scenario.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFix = async (issueKey, control) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await invoke('createRemediationTask', {
        issueKey,
        controlName: control.name,
        standardClause: control.standard,
      });
      if (res.duplicate) {
        setNotice(`Remediation item ${res.createdKey} already exists for ${issueKey} (${control.name}).`);
      } else {
        setNotice(`Created ${res.createdType || 'remediation'} ${res.createdKey} for ${issueKey} (${control.name}).`);
      }
      await loadDashboard();
    } catch (e) {
      setError(e?.message || 'Failed to create remediation item.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveThreshold = async () => {
    const parsed = Number(thresholdInput);
    if (!Number.isFinite(parsed) || parsed < 85 || parsed > 100) {
      setError('Release gate threshold must be a number between 85 and 100.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await invoke('saveProjectConfig', {
        projectKey: summary?.projectKey,
        releaseGateThreshold: Math.round(parsed),
      });
      setSummary(updated);
      setNotice(`Release gate threshold updated to ${updated.releaseGateThreshold}%.`);
    } catch (e) {
      setError(e?.message || 'Failed to save configuration.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !summary) {
    return (
      <Box xcss={cardStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="large" label="Scanning changes, signed evidence and linked procedures" />
          <Text>Scanning changes, signed evidence and linked procedures…</Text>
        </Inline>
      </Box>
    );
  }

  if (error && !summary) {
    return (
      <SectionMessage appearance="error" title="Unable to Load AuditPulse Dashboard">
        <Text>{error}</Text>
        <Button appearance="default" onClick={() => loadDashboard()}>Retry</Button>
      </SectionMessage>
    );
  }

  const chartData = [
    ['IEC 62304', summary.frameworkAverages?.IEC_62304 || 0, 'Compliance %'],
    ['ISO 27001', summary.frameworkAverages?.ISO_27001 || 0, 'Compliance %'],
    ['SOC 2 CC8.1', summary.frameworkAverages?.SOC2_CC8 || 0, 'Compliance %'],
  ];

  const tableHead = {
    cells: [
      { key: 'key', content: 'Issue', width: 11 },
      { key: 'cls', content: 'Class', width: 10 },
      { key: 'summary', content: 'Change Summary', width: 25 },
      { key: 'score', content: 'Score', width: 11 },
      { key: 'status', content: 'Audit Status', width: 13 },
      { key: 'sops', content: 'Linked SOPs', width: 12 },
      { key: 'gaps', content: 'Missing Evidence & Quick Fix', width: 18 },
    ],
  };

  const filteredIssues = (summary.issues || []).filter((iss) => {
    const f = statusFilter?.value || 'ALL';
    if (f === 'BLOCKED') return iss.grade === 'BLOCKED';
    if (f === 'NEEDS_EVIDENCE') return iss.grade === 'NEEDS_EVIDENCE';
    if (f === 'AUDIT_READY') return iss.grade === 'AUDIT_READY';
    if (f === 'CLASS_C') return iss.isClassC;
    if (f === 'BREAK_GLASS') return iss.breakGlassActive;
    return true;
  });

  const tableRows = filteredIssues.map((iss) => ({
    key: iss.issueKey,
    cells: [
      { key: 'key', content: <Link href={`/browse/${iss.issueKey}`} openNewTab><Strong>{iss.issueKey}</Strong></Link> },
      {
        key: 'cls',
        content: (
          <Tag
            text={iss.safetyClass === 'UNCLASSIFIED' ? 'Unset' : iss.safetyClass}
            color={iss.isClassC ? 'red' : 'purple'}
          />
        ),
      },
      { key: 'summary', content: <Text>{iss.summary}</Text> },
      { key: 'score', content: <Text><Strong>{iss.score}%</Strong></Text> },
      {
        key: 'status',
        content: (
          <Lozenge appearance={iss.breakGlassActive ? 'moved' : gradeAppearance(iss.grade)} isBold>
            {iss.breakGlassActive ? 'BREAK-GLASS' : iss.grade.replace('_', ' ')}
          </Lozenge>
        ),
      },
      {
        key: 'sops',
        content: (
          <Text>
            {iss.linkedSops?.length ? iss.linkedSops.map((s) => `${s.title.split(':')[0]}${s.version != null ? ` v${s.version}` : ''}`).join(', ') : 'None'}
          </Text>
        ),
      },
      {
        key: 'gaps',
        content: iss.missingControls?.length ? (
          <Stack space="space.075">
            <Text>{iss.missingControls.map((m) => m.name).join(', ')}</Text>
            <Button
              appearance="subtle"
              spacing="compact"
              onClick={() => handleCreateFix(iss.issueKey, iss.missingControls[0])}
              isDisabled={busy}
            >
              Create Fix Sub-task ({iss.missingControls[0].name})
            </Button>
          </Stack>
        ) : (
          <Lozenge appearance="success">All Controls Passed</Lozenge>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.250">
      <Inline spread="space-between" alignBlock="center">
        <Stack space="space.050">
          <Heading as="h1">AuditPulse — Release Readiness ({summary.projectKey})</Heading>
          <Text>Continuous regulatory evidence traceability for IEC 62304, ISO/IEC 27001:2022, and SOC 2 Type II.</Text>
        </Stack>
        <Inline space="space.100" alignBlock="end">
          <Stack space="space.050">
            <Label labelFor="release-filter">Release / Fix Version (optional)</Label>
            <Textfield
              name="fixVersion"
              id="release-filter"
              placeholder="e.g. v2.4"
              value={fixVersionInput}
              onChange={(e) => setFixVersionInput(e.target.value)}
            />
          </Stack>
          <Button
            appearance="default"
            onClick={() => {
              const v = fixVersionInput.trim();
              setActiveFixVersion(v);
              loadDashboard(v);
            }}
            isDisabled={busy}
          >
            {fixVersionInput.trim() ? 'Filter Release' : 'Refresh Scan'}
          </Button>
          <Button appearance={summary.releaseGatePassed ? 'primary' : 'default'} onClick={handlePublishPack} isDisabled={busy || !isAdmin || spaces.length === 0}>
            Publish Confluence Audit Pack
          </Button>
        </Inline>
      </Inline>

      {/* Strict Release Gate Verdict */}
      <SectionMessage
        appearance={summary.releaseGatePassed ? 'confirmation' : 'warning'}
        title={
          summary.releaseGatePassed
            ? `Release gate passed: all ${summary.totalIssues} changes are audit ready`
            : `Release gate blocked. ${summary.releaseGateReason}`
        }
      >
        <Text>
          {summary.readyCount} of {summary.totalIssues} changes are audit-ready ({summary.totalMissingControls} control gap(s) remaining across IEC 62304, ISO 27001 A.8.32, and SOC 2 CC8.1).
        </Text>
        {rovoOn && (
              <Button
                appearance="default"
                onClick={() =>
                  rovo.open({
                    type: 'forge',
                    agentKey: 'auditpulse-compliance-agent',
                    agentName: 'AuditPulse Compliance Auditor',
                    prompt: `Can we ship project ${summary.projectKey}? Give the gate verdict, the blockers and the next steps.`,
                  })
                }
              >
                Ask AuditPulse in Rovo
              </Button>
            )}
        </SectionMessage>

      {summary.breakGlassCount > 0 && (
        <SectionMessage appearance="warning" title={`${summary.breakGlassCount} emergency break-glass override(s) active`}>
          <Text>Changes released under break-glass remain incomplete and require post-release review and QA sign-off.</Text>
        </SectionMessage>
      )}
      {(summary.issues || []).some((i) => (i.signoffs || []).some((r) => r.demo)) && (
        <SectionMessage appearance="information" title="Sample data on this page">
          <Text>Some sign-offs here come from clearly labelled sample reviewers loaded by the demo scenario. They are not an audit trail.</Text>
        </SectionMessage>
      )}

      {notice && (
        <SectionMessage appearance="confirmation" title="Action Completed">
          <Text>{notice}</Text>
          {publishedPack?.webui && (
            <Link href={`/wiki${publishedPack.webui}`} openNewTab>
              Open Published Confluence Audit Pack
            </Link>
          )}
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="Error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {/* KPI Row */}
      <Inline space="space.200" shouldWrap>
        <Box xcss={kpiStyle}>
          <Stack space="space.050">
            <Heading as="h2">Average score (info only)</Heading>
            <Text><Strong>{summary.averageScore}%</Strong></Text>
            <ProgressBar ariaLabel={`Average readiness score ${summary.averageScore} percent, information only`} value={summary.averageScore / 100} appearance={summary.releaseGatePassed ? 'success' : 'default'} />
            <Text>The gate never uses this average.</Text>
          </Stack>
        </Box>
        <Box xcss={kpiStyle}>
          <Stack space="space.050">
            <Heading as="h2">Audit-Ready Changes</Heading>
            <Text><Strong>{summary.readyCount} / {summary.totalIssues}</Strong></Text>
            <Lozenge appearance={summary.releaseGatePassed ? 'success' : 'default'}>
              {summary.releaseGatePassed ? 'All ready' : `${summary.totalIssues - summary.readyCount} not ready`}
            </Lozenge>
          </Stack>
        </Box>
        <Box xcss={kpiStyle}>
          <Stack space="space.050">
            <Heading as="h2">Blocked Changes</Heading>
            <Text><Strong>{summary.blockedCount}</Strong></Text>
            <Lozenge appearance={summary.blockedCount > 0 ? 'removed' : 'success'}>
              {summary.blockedCount > 0 ? 'Action Required' : 'Clear'}
            </Lozenge>
          </Stack>
        </Box>
        <Box xcss={kpiStyle}>
          <Stack space="space.050">
            <Heading as="h2">Approved Procedures</Heading>
            <Text><Strong>{summary.uniqueSopCount}</Strong></Text>
          </Stack>
        </Box>
      </Inline>

      <Tabs id="auditpulse-tabs">
        <TabList>
          <Tab>Traceability Matrix ({summary.totalIssues})</Tab>
          <Tab>Framework Compliance Analytics</Tab>
          <Tab>Audit Pack &amp; Gate Settings</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            {summary.issues.length === 0 ? (
              activeFixVersion ? (
                <SectionMessage appearance="information" title={`No issues match release "${activeFixVersion}"`}>
                  <Stack space="space.100">
                    <Text>No Jira changes in this project carry fixVersion "{activeFixVersion}". Clear the release filter to view all project changes.</Text>
                    <Button
                      appearance="primary"
                      onClick={() => {
                        setFixVersionInput('');
                        setActiveFixVersion('');
                        loadDashboard('');
                      }}
                      isDisabled={busy}
                    >
                      Clear Release Filter
                    </Button>
                  </Stack>
                </SectionMessage>
              ) : (
                <SectionMessage appearance="information" title="No Auditable Issues Found">
                  <Stack space="space.100">
                    <Text>Start in three steps: 1. Load the sample scenario (or create a Jira issue). 2. Assign a change to someone, link an approved Confluence procedure. 3. Have a second person record the sign-offs; the assignee cannot sign their own change.</Text>
                    <Button appearance="primary" onClick={handleLoadDemo} isDisabled={busy || !isAdmin || spaces.length === 0}>Load sample MedVantage scenario</Button>
                    {!isAdmin ? <Text>Only Jira Project Administrators can load the sample scenario.</Text> : null}
                    {spaces.length === 0 ? <Text>Create at least one Confluence space on this site first so sample SOP procedures can be published.</Text> : null}
                  </Stack>
                </SectionMessage>
              )
            ) : (
              <Stack space="space.150">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Box xcss={xcss({ width: '240px' })}>
                    <Stack space="space.050">
                      <Label labelFor="status-filter">Filter changes</Label>
                      <Select
                        id="status-filter"
                        value={statusFilter}
                        onChange={(val) => setStatusFilter(val)}
                        options={[
                          { label: `All (${summary.totalIssues})`, value: 'ALL' },
                          { label: `Blocked (${summary.blockedCount})`, value: 'BLOCKED' },
                          { label: `Needs Evidence (${summary.needsEvidenceCount})`, value: 'NEEDS_EVIDENCE' },
                          { label: `Audit Ready (${summary.readyCount})`, value: 'AUDIT_READY' },
                          { label: 'Class C only', value: 'CLASS_C' },
                          { label: `Break-Glass (${summary.breakGlassCount || 0})`, value: 'BREAK_GLASS' },
                        ]}
                      />
                    </Stack>
                  </Box>
                  <Text>Showing {filteredIssues.length} of {summary.totalIssues} changes</Text>
                </Inline>
                <DynamicTable head={tableHead} rows={tableRows} />
                <Text>
                  How scores work: five controls carry 15, 20, 25, 20 and 20 points (justification, risk classification, approved procedure, peer review, QA). The project gate has no average: it passes only when every change is Audit Ready. A change is Audit Ready when its score reaches the gate threshold (default 100; a project admin may lower it to 85 for Class A/B; Class C always needs 100), Blocked below 60 or when a record failed or breaks independence, otherwise Needs Evidence.
                </Text>
              </Stack>
            )}
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200" xcss={cardStyle}>
            <Stack space="space.200">
              <Heading as="h2">Compliance Coverage by Regulatory Standard</Heading>
              <BarChart
                data={chartData}
                xAccessor={0}
                yAccessor={1}
                colorAccessor={2}
                title="Regulatory Standard Readiness (%)"
              />
              <Text>
                <Strong>Text summary:</Strong> IEC 62304 {summary.frameworkAverages?.IEC_62304 ?? 0}% · ISO/IEC 27001 {summary.frameworkAverages?.ISO_27001 ?? 0}% · SOC 2 CC8.1 {summary.frameworkAverages?.SOC2_CC8 ?? 0}%.
              </Text>
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200" xcss={cardStyle}>
            <Stack space="space.200">
              <Heading as="h2">Confluence Audit Evidence Pack Publisher</Heading>
              <Stack space="space.050">
                <Label labelFor="target-space">Target Confluence Space</Label>
                <Select
                  id="target-space"
                  value={selectedSpace}
                  onChange={(val) => setSelectedSpace(val)}
                  options={spaces}
                />
              </Stack>
              <Button appearance="primary" onClick={handlePublishPack} isDisabled={busy || !isAdmin || spaces.length === 0}>
                Generate &amp; Publish Audit Evidence Pack
              </Button>
              {!isAdmin && <Text>Only Jira Project Administrators can publish an Audit Evidence Pack.</Text>}
              {spaces.length === 0 && <Text>Create at least one Confluence space on this site before publishing.</Text>}

              <Heading as="h2">Try it on an empty project</Heading>
              <Text>
                {isAdmin
                  ? 'Creates 8 sample changes with sample procedures and sample reviewers, so you can see Audit Ready, Needs Evidence and Blocked side by side. Safe to click twice.'
                  : 'Only Jira Project Administrators can load the sample scenario.'}
              </Text>
              <Button appearance="default" onClick={handleLoadDemo} isDisabled={busy || !isAdmin || spaces.length === 0}>
                Load sample MedVantage scenario
              </Button>

              <Heading as="h2">Release Gate Threshold (%)</Heading>
              <Text>
                {isAdmin
                  ? 'Project Admin access verified. Every change must reach this score to be audit ready. Class C changes always need 100. Note: Jira workflow validators enforce transitions on company-managed projects; team-managed projects still use this dashboard and Rovo/MCP gate checks.'
                  : 'Read-only: Only Jira Project Administrators can change the Release Gate threshold.'}
              </Text>
              <Inline space="space.150" alignBlock="end">
                <Stack space="space.050">
                  <Label labelFor="threshold">Score each change needs (85–100)</Label>
                  <Textfield
                    name="threshold"
                    id="threshold"
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    isDisabled={!isAdmin}
                  />
                </Stack>
                <Button appearance="default" onClick={handleSaveThreshold} isDisabled={busy || !isAdmin}>
                  Save Threshold
                </Button>
              </Inline>

              <Heading as="h2">Signed Evidence Ledger (Auditor Snapshot)</Heading>
              <Text>
                Inspect or copy the tamper-evident sign-off chain summary (issue keys, SHA-256 fingerprints, SOP snapshots, and HMAC seals) for external audit archives.
              </Text>
              <Button appearance="default" onClick={() => setShowLedger((v) => !v)}>
                {showLedger ? 'Hide Signed Ledger JSON' : 'Show Signed Ledger JSON'}
              </Button>
              {showLedger && (
                <CodeBlock
                  language="json"
                  text={JSON.stringify(
                    {
                      projectKey: summary.projectKey,
                      fixVersion: activeFixVersion || null,
                      releaseGateThreshold: summary.releaseGateThreshold,
                      releaseGatePassed: summary.releaseGatePassed,
                      exportedAt: new Date().toISOString(),
                      issues: (summary.issues || []).map((i) => ({
                        issueKey: i.issueKey,
                        safetyClass: i.safetyClass,
                        score: i.score,
                        grade: i.grade,
                        fingerprint: i.fingerprint,
                        sopSnapshot: i.sopSnapshot,
                        chainBroken: Boolean(i.chainBroken),
                        signoffCount: (i.signoffs || []).length,
                        latestSeal: (i.signoffs || []).slice(-1)[0]?.seal || null,
                      })),
                    },
                    null,
                    2
                  )}
                />
              )}
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ProjectDashboard />
  </React.StrictMode>
);
