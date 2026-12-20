import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield,
  xcss,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
});

const gradeAppearance = (grade) => {
  if (grade === 'AUDIT_READY') return 'success';
  if (grade === 'NEEDS_EVIDENCE') return 'moved';
  return 'removed';
};

const MacroApp = () => {
  const [projectKey, setProjectKey] = useState('');
  const [fixVersion, setFixVersion] = useState('');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadMatrix = useCallback(async (keyToLoad, verToLoad = '') => {
    setLoading(true);
    setError('');
    try {
      const res = await invoke('getMacroMatrix', { projectKey: keyToLoad, fixVersion: verToLoad });
      if (res?.error) setError(res.error);
      else setSummary(res);
    } catch (e) {
      setError(e?.message || 'Failed to load traceability matrix.');
    } finally {
      setLoading(false);
    }
  }, []);

  const context = useProductContext();
  useEffect(() => {
    const configured = context?.extension?.config?.projectKey;
    if (configured) {
      setProjectKey(configured);
      loadMatrix(configured);
    }
  }, [context?.extension?.config?.projectKey, loadMatrix]);

  const head = {
    cells: [
      { key: 'key', content: 'Issue' },
      { key: 'cls', content: 'Class' },
      { key: 'summary', content: 'Change Summary' },
      { key: 'score', content: 'Score' },
      { key: 'status', content: 'Audit Status' },
      { key: 'sops', content: 'Linked SOPs' },
      { key: 'gaps', content: 'Missing Controls' },
    ],
  };

  const rows = (summary?.issues || []).map((iss) => ({
    key: iss.issueKey,
    cells: [
      { key: 'key', content: <Link href={`/browse/${iss.issueKey}`} openNewTab><Strong>{iss.issueKey}</Strong></Link> },
      { key: 'cls', content: <Text>{iss.safetyClass === 'UNCLASSIFIED' ? 'Unset' : `${iss.safetyClass}${iss.safetyClassSigned ? '' : ' (label)'}`}</Text> },
      { key: 'summary', content: <Text>{iss.summary}</Text> },
      { key: 'score', content: <Text><Strong>{iss.score}/100</Strong></Text> },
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
        content: <Text>{iss.linkedSops?.length ? iss.linkedSops.map((s) => `${s.title}${s.version != null ? ` (v${s.version})` : ''}`).join(', ') : 'None'}</Text>,
      },
      {
        key: 'gaps',
        content: <Text>{iss.missingControls?.length ? iss.missingControls.map((m) => m.name).join(', ') : 'Audit Ready'}</Text>,
      },
    ],
  }));

  return (
    <Box xcss={cardStyle}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Stack space="space.050">
            <Heading as="h3">AuditPulse Live Traceability Matrix</Heading>
            <Text>Real-time IEC 62304, ISO 27001 A.8.32 &amp; SOC 2 CC8.1 evidence status synced from Jira.</Text>
          </Stack>
          <Inline space="space.100" alignBlock="end">
            <Stack space="space.050">
              <Label labelFor="macro-project">Jira Project Key</Label>
              <Textfield
                name="projectKey"
                id="macro-project"
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value)}
              />
            </Stack>
            <Stack space="space.050">
              <Label labelFor="macro-version">Fix Version (optional)</Label>
              <Textfield
                name="fixVersion"
                id="macro-version"
                value={fixVersion}
                onChange={(e) => setFixVersion(e.target.value)}
              />
            </Stack>
            <Button appearance="primary" onClick={() => loadMatrix(projectKey, fixVersion)} isDisabled={loading || !projectKey.trim()}>
              Refresh
            </Button>
          </Inline>
        </Inline>

        {loading ? (
          <Inline space="space.100" alignBlock="center">
            <Spinner size="medium" label={`Syncing compliance matrix for ${projectKey}`} />
            <Text>Syncing compliance matrix for {projectKey}...</Text>
          </Inline>
        ) : error ? (
          <SectionMessage appearance="warning" title="Matrix Load Notice">
            <Text>{error}</Text>
          </SectionMessage>
        ) : summary ? (
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Text>
                <Strong>Project {summary.projectKey} Readiness:</Strong> {summary.readyCount}/{summary.totalIssues} Audit-Ready (info avg: {summary.averageScore}%)
              </Text>
              <Lozenge appearance={summary.releaseGatePassed ? 'success' : 'removed'} isBold>
                {summary.releaseGatePassed ? 'RELEASE GATE PASSED' : 'RELEASE GATE BLOCKED'}
              </Lozenge>
            </Inline>
            <ProgressBar ariaLabel={`Average readiness score ${summary.averageScore} percent, information only`} value={summary.averageScore / 100} appearance={summary.releaseGatePassed ? 'success' : 'default'} />
            {summary.issues?.length === 0 ? (
              <SectionMessage appearance="information" title="No auditable issues">
                <Text>No non-subtask issues were found in project {summary.projectKey}.</Text>
              </SectionMessage>
            ) : (
              <DynamicTable head={head} rows={rows} />
            )}
          </Stack>
        ) : (
          <Text>Enter a Jira project key and press Refresh.</Text>
        )}
      </Stack>
    </Box>
  );
};

/** Shown when an editor configures the macro, so readers see the matrix without typing a key. */
const Config = () => (
  <Stack space="space.050">
    <Label labelFor="projectKey">Jira project key</Label>
    <Textfield id="projectKey" name="projectKey" />
  </Stack>
);

ForgeReconciler.render(
  <React.StrictMode>
    <MacroApp />
  </React.StrictMode>
);

ForgeReconciler.addConfig(<Config />);
