import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tag,
  TagGroup,
  Text,
  TextArea,
  Textfield,
  xcss,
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

const metricBoxStyle = xcss({
  backgroundColor: 'color.background.neutral.subtle',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

const gradeAppearance = (grade) => {
  if (grade === 'AUDIT_READY') return 'success';
  if (grade === 'NEEDS_EVIDENCE') return 'moved';
  return 'removed';
};

const gradeLabel = (grade) => {
  if (grade === 'AUDIT_READY') return 'AUDIT READY';
  if (grade === 'NEEDS_EVIDENCE') return 'NEEDS EVIDENCE';
  return 'RELEASE BLOCKED';
};

const App = () => {
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Link SOP Modal state
  const [sopModalOpen, setSopModalOpen] = useState(false);
  const [sopQuery, setSopQuery] = useState('SOP');
  const [sopResults, setSopResults] = useState([]);
  const [sopLoading, setSopLoading] = useState(false);

  // Record Sign-off Modal state
  const [signoffModalOpen, setSignoffModalOpen] = useState(false);
  const [signoffType, setSignoffType] = useState({ label: 'Peer Review Approved (SOC 2 CC8.1)', value: 'peer_review' });
  const [signoffNote, setSignoffNote] = useState('');

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await invoke('getIssueAudit');
      if (res?.error) setError(res.error);
      else setAudit(res);
    } catch (e) {
      setError(e?.message || 'Failed to evaluate issue compliance.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAudit();
  }, [loadAudit]);

  const openSopModal = async () => {
    setSopModalOpen(true);
    setSopLoading(true);
    try {
      const pages = await invoke('searchSops', { query: sopQuery });
      setSopResults(pages || []);
    } catch (e) {
      setError(e?.message || 'Failed to search Confluence SOPs.');
    } finally {
      setSopLoading(false);
    }
  };

  const handleSearchSops = async () => {
    setSopLoading(true);
    try {
      const pages = await invoke('searchSops', { query: sopQuery });
      setSopResults(pages || []);
    } catch (e) {
      setError(e?.message || 'Confluence SOP search failed.');
    } finally {
      setSopLoading(false);
    }
  };

  const handleLinkSop = async (page) => {
    setBusy(true);
    setNotice('');
    try {
      const updated = await invoke('linkSop', { sopUrl: page.url, sopTitle: page.title });
      setAudit(updated);
      setSopModalOpen(false);
      setNotice(`Linked "${page.title}" — readiness score updated to ${updated.score}/100.`);
    } catch (e) {
      setError(e?.message || 'Failed to link SOP.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordSignoff = async () => {
    setBusy(true);
    setNotice('');
    try {
      const updated = await invoke('recordSignoff', {
        evidenceType: signoffType?.value || 'peer_review',
        note: signoffNote || 'Verified against regulatory checklist.',
      });
      setAudit(updated);
      setSignoffModalOpen(false);
      setSignoffNote('');
      setNotice(`Sign-off recorded — readiness score updated to ${updated.score}/100.`);
    } catch (e) {
      setError(e?.message || 'Failed to record sign-off.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRemediation = async (control) => {
    setBusy(true);
    setNotice('');
    try {
      const res = await invoke('createRemediationTask', {
        controlName: control.name,
        standardClause: control.standard,
      });
      setNotice(`Created blocking remediation task ${res.createdKey} for "${control.name}".`);
    } catch (e) {
      setError(e?.message || 'Failed to create remediation task.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Box xcss={cardStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" />
          <Text>AuditPulse is evaluating regulatory controls &amp; Teamwork Graph links...</Text>
        </Inline>
      </Box>
    );
  }

  if (error && !audit) {
    return (
      <SectionMessage appearance="error" title="AuditPulse Evaluation Error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  const head = {
    cells: [
      { key: 'control', content: 'Regulatory Control' },
      { key: 'standard', content: 'Standard / Clause' },
      { key: 'status', content: 'Status' },
      { key: 'evidence', content: 'Evidence & Action' },
    ],
  };

  const rows = (audit?.controls || []).map((c) => ({
    key: c.id,
    cells: [
      {
        key: 'control',
        content: (
          <Stack space="space.050">
            <Text><Strong>{c.name}</Strong></Text>
            <Text>Weight: {c.weight} pts</Text>
          </Stack>
        ),
      },
      { key: 'standard', content: <Text>{c.standard}</Text> },
      {
        key: 'status',
        content: (
          <Lozenge appearance={c.passed ? 'success' : 'removed'} isBold>
            {c.passed ? 'PASS' : 'MISSING'}
          </Lozenge>
        ),
      },
      {
        key: 'evidence',
        content: (
          <Stack space="space.100">
            <Text>{c.evidence}</Text>
            {!c.passed && (
              <Inline space="space.100">
                {c.remediationType === 'sop' && (
                  <Button appearance="primary" spacing="compact" onClick={openSopModal} isDisabled={busy}>
                    Link Confluence SOP
                  </Button>
                )}
                {c.remediationType === 'signoff' && (
                  <Button
                    appearance="primary"
                    spacing="compact"
                    onClick={() => {
                      setSignoffType({
                        label: c.id === 'risk_classification'
                          ? 'Risk & Safety Classification (IEC 62304)'
                          : 'Peer Review Approved (SOC 2 CC8.1)',
                        value: c.id === 'risk_classification' ? 'risk_classification' : 'peer_review',
                      });
                      setSignoffModalOpen(true);
                    }}
                    isDisabled={busy}
                  >
                    Record Sign-off
                  </Button>
                )}
                <Button
                  appearance="subtle"
                  spacing="compact"
                  onClick={() => handleCreateRemediation(c)}
                  isDisabled={busy}
                >
                  Create Fix Task
                </Button>
              </Inline>
            )}
          </Stack>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      {notice && (
        <SectionMessage appearance="confirmation" title="Compliance Updated">
          <Text>{notice}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="warning" title="Notice">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {/* Header Score Card */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center">
            <Inline space="space.100" alignBlock="center">
              <Heading as="h3">AuditPulse Readiness</Heading>
              <Lozenge appearance={gradeAppearance(audit.grade)} isBold>
                {gradeLabel(audit.grade)}
              </Lozenge>
            </Inline>
            <Inline space="space.100" alignBlock="center">
              <Text><Strong>{audit.score} / 100</Strong></Text>
              <Badge appearance={audit.score >= 85 ? 'added' : audit.score >= 60 ? 'primary' : 'important'}>
                {audit.missingControls.length} gaps
              </Badge>
            </Inline>
          </Inline>

          <ProgressBar
            value={audit.score / 100}
            appearance={audit.score >= 85 ? 'success' : 'default'}
            ariaLabel="Compliance readiness score"
          />

          <Inline space="space.150" alignBlock="center">
            <Box xcss={metricBoxStyle}>
              <Text><Strong>IEC 62304:</Strong> {audit.frameworkScores?.IEC_62304 ?? 0}%</Text>
            </Box>
            <Box xcss={metricBoxStyle}>
              <Text><Strong>ISO 27001:</Strong> {audit.frameworkScores?.ISO_27001 ?? 0}%</Text>
            </Box>
            <Box xcss={metricBoxStyle}>
              <Text><Strong>SOC 2 CC8.1:</Strong> {audit.frameworkScores?.SOC2_CC8 ?? 0}%</Text>
            </Box>
          </Inline>

          <ButtonGroup>
            <Button appearance="primary" onClick={openSopModal} isDisabled={busy}>
              Link Confluence SOP
            </Button>
            <Button appearance="default" onClick={() => setSignoffModalOpen(true)} isDisabled={busy}>
              Record Evidence Sign-off
            </Button>
            <Button appearance="subtle" onClick={loadAudit} isDisabled={busy}>
              Re-evaluate
            </Button>
          </ButtonGroup>
        </Stack>
      </Box>

      {/* Controls Matrix */}
      <DynamicTable head={head} rows={rows} isRankable={false} />

      {/* Linked SOPs & Teamwork Graph Context */}
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center">
            <Heading as="h4">Connected Procedures &amp; Teamwork Graph Context</Heading>
            <Lozenge appearance={audit.teamworkGraph?.status === 'connected' ? 'inprogress' : 'default'}>
              TWG: {audit.teamworkGraph?.status || 'active'}
            </Lozenge>
          </Inline>
          {audit.linkedSops?.length > 0 ? (
            <Stack space="space.050">
              {audit.linkedSops.map((sop, idx) => (
                <Inline key={idx} space="space.100" alignBlock="center">
                  <Tag text={sop.source} color="blue" />
                  {sop.url ? (
                    <Link href={sop.url} openNewTab>{sop.title}</Link>
                  ) : (
                    <Text>{sop.title}</Text>
                  )}
                </Inline>
              ))}
            </Stack>
          ) : (
            <Text>No Confluence SOPs linked yet. Click "Link Confluence SOP" above to attach a governing procedure.</Text>
          )}
          <TagGroup>
            <Tag text="IEC 62304" color="purple" />
            <Tag text="ISO/IEC 27001:2022" color="teal" />
            <Tag text="SOC 2 Type II CC8.1" color="green" />
          </TagGroup>
        </Stack>
      </Box>

      {/* Link SOP Modal */}
      <ModalTransition>
        {sopModalOpen && (
          <Modal onClose={() => setSopModalOpen(false)} width="large">
            <ModalHeader>
              <ModalTitle>Link Governing Confluence SOP</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Inline space="space.100" alignBlock="end">
                  <Textfield
                    name="sopQuery"
                    label="Search Confluence SOPs"
                    value={sopQuery}
                    onChange={(e) => setSopQuery(e.target.value)}
                  />
                  <Button appearance="primary" onClick={handleSearchSops} isDisabled={sopLoading}>
                    Search
                  </Button>
                </Inline>
                {sopLoading ? (
                  <Spinner size="medium" />
                ) : sopResults.length === 0 ? (
                  <Text>No matching Confluence pages found. Try searching for "SOP" or leave blank.</Text>
                ) : (
                  <Stack space="space.100">
                    {sopResults.map((p) => (
                      <Box key={p.id} xcss={metricBoxStyle}>
                        <Inline spread="space-between" alignBlock="center">
                          <Text><Strong>{p.title}</Strong></Text>
                          <Button appearance="primary" spacing="compact" onClick={() => handleLinkSop(p)} isDisabled={busy}>
                            Link SOP
                          </Button>
                        </Inline>
                      </Box>
                    ))}
                  </Stack>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setSopModalOpen(false)}>Close</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>

      {/* Record Sign-off Modal */}
      <ModalTransition>
        {signoffModalOpen && (
          <Modal onClose={() => setSignoffModalOpen(false)}>
            <ModalHeader>
              <ModalTitle>Record Regulatory Sign-off Evidence</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Select
                  label="Evidence Control Type"
                  value={signoffType}
                  onChange={(val) => setSignoffType(val)}
                  options={[
                    { label: 'Peer Review Approved (SOC 2 CC8.1 / ISO 27001 A.8.25)', value: 'peer_review' },
                    { label: 'QA Verification Passed (IEC 62304 Clause 5.7)', value: 'qa_verification' },
                    { label: 'Risk & Safety Classification (IEC 62304 Clause 4.3)', value: 'risk_classification' },
                  ]}
                />
                <TextArea
                  label="Objective Evidence / Test Report Reference"
                  placeholder="e.g., Regression suite #491 passed (142/142 cases). Independent code review verified."
                  value={signoffNote}
                  onChange={(e) => setSignoffNote(e.target.value)}
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setSignoffModalOpen(false)}>Cancel</Button>
              <Button appearance="primary" onClick={handleRecordSignoff} isDisabled={busy}>
                Save Audit Evidence
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
