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
import { invoke, rovo } from '@forge/bridge';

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
  const [rovoOn, setRovoOn] = useState(false);
  useEffect(() => {
    rovo.isEnabled().then(setRovoOn, () => setRovoOn(false));
  }, []);
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Link SOP Modal state
  const [sopModalOpen, setSopModalOpen] = useState(false);
  const [sopQuery, setSopQuery] = useState('');
  const [sopResults, setSopResults] = useState([]);
  const [sopLoading, setSopLoading] = useState(false);

  // Record Sign-off Modal state
  const [signoffModalOpen, setSignoffModalOpen] = useState(false);
  const [signoffType, setSignoffType] = useState({
    label: 'Independent peer review',
    value: 'peer_review',
  });
  const [safetyClassOpt, setSafetyClassOpt] = useState({
    label: 'Class C — High Risk (Death or Serious Injury Possible)',
    value: 'CLASS C',
  });
  const [signoffNote, setSignoffNote] = useState('');
  const [verdictOpt, setVerdictOpt] = useState({ label: 'Pass', value: 'PASS' });
  const [evidenceRef, setEvidenceRef] = useState('');

  // Break-glass emergency override modal state (Project Admins only)
  const [bgModalOpen, setBgModalOpen] = useState(false);
  const [bgNote, setBgNote] = useState('');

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
    setError('');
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
    if ((signoffNote || '').trim().length < 10) {
      setError('Enter at least 10 characters of objective evidence or test report reference.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await invoke('recordSignoff', {
        evidenceType: signoffType?.value || 'peer_review',
        safetyClass: signoffType?.value === 'risk_classification' ? safetyClassOpt?.value : '',
        note: signoffNote.trim(),
        verdict: signoffType?.value === 'risk_classification' ? 'PASS' : verdictOpt.value,
        evidenceRef: evidenceRef.trim(),
      });
      setAudit(updated);
      setSignoffModalOpen(false);
      setSignoffNote('');
      setEvidenceRef('');
      setVerdictOpt({ label: 'Pass', value: 'PASS' });
      setNotice(`Structured sign-off recorded — readiness score updated to ${updated.score}/100.`);
    } catch (e) {
      setSignoffModalOpen(false);
      setError(e?.message || 'Failed to record sign-off.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRemediation = async (control) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await invoke('createRemediationTask', {
        controlName: control.name,
        standardClause: control.standard,
      });
      if (res.duplicate) {
        setNotice(`Remediation item ${res.createdKey} already exists for "${control.name}".`);
      } else {
        setNotice(`Created ${res.createdType || 'remediation'} ${res.createdKey} for "${control.name}".`);
      }
      await loadAudit();
    } catch (e) {
      setError(e?.message || 'Failed to create remediation item.');
    } finally {
      setBusy(false);
    }
  };

  const handleBreakGlass = async () => {
    if ((bgNote || '').trim().length < 30) {
      setError('Break-glass override requires at least 30 characters (incident ID, risk, and post-release remediation plan).');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await invoke('recordBreakGlass', { justification: bgNote.trim() });
      setAudit(updated);
      setBgModalOpen(false);
      setBgNote('');
      setNotice('Emergency break-glass override sealed into the audit chain. Transition is now unblocked; post-release remediation remains required.');
    } catch (e) {
      setBgModalOpen(false);
      setError(e?.message || 'Failed to record break-glass override.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Box xcss={cardStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" />
          <Text>Checking signed evidence and linked procedures…</Text>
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
      { key: 'control', content: 'Regulatory Control', width: 24 },
      { key: 'standard', content: 'Standard / Clause', width: 22 },
      { key: 'status', content: 'Status', width: 12 },
      { key: 'evidence', content: 'Evidence & Action', width: 42 },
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
            {c.passed ? 'PASS' : c.sodViolation ? 'SoD FAIL' : 'MISSING'}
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
                      const opts = {
                        risk_classification: { label: 'Risk & Safety Classification (IEC 62304)', value: 'risk_classification' },
                        peer_review: { label: 'Independent peer review', value: 'peer_review' },
                        qa_verification: { label: 'QA verification', value: 'qa_verification' },
                      };
                      setSignoffType(opts[c.id] || opts.peer_review);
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
                  Create Fix Sub-task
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

      {audit.chainBroken && (
        <SectionMessage appearance="error" title="Evidence history was tampered with">
          <Text>The stored sign-offs of this change do not verify (edited, reordered or truncated). All of its evidence is ignored until it is signed again; the old history was kept for the administrator.</Text>
        </SectionMessage>
      )}
      {audit.breakGlassActive && audit.breakGlass && (
        <SectionMessage appearance="warning" title="Emergency break-glass override active">
          <Text>
            Authorized by {audit.breakGlass.approverName} ({String(audit.breakGlass.timestamp || '').slice(0, 10)}). The release gate permits transition, but control gaps remain open for post-release audit: "{audit.breakGlass.note}"
          </Text>
        </SectionMessage>
      )}
      {/* Header Score Card */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center">
            <Inline space="space.100" alignBlock="center">
              <Heading as="h3">AuditPulse Readiness</Heading>
              <Lozenge appearance={audit.breakGlassActive ? 'moved' : gradeAppearance(audit.grade)} isBold>
                {audit.breakGlassActive ? 'BREAK-GLASS OVERRIDE' : gradeLabel(audit.grade)}
              </Lozenge>
              <Tag text={audit.safetyClass} color={audit.isClassC ? 'red' : 'purple'} />
            </Inline>
            <Inline space="space.100" alignBlock="center">
              <Text><Strong>{audit.score} / 100</Strong></Text>
              {audit.missingControls.length > 0 && (
                <Badge appearance="important">{audit.missingControls.length} gaps</Badge>
              )}
            </Inline>
          </Inline>

          <ProgressBar
            value={audit.score / 100}
            appearance={audit.grade === 'AUDIT_READY' ? 'success' : 'default'}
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

          {/* Single clear primary action based on the first missing control */}
          {(() => {
            const nextGap = (audit.missingControls || []).find((c) => c.remediationType === 'sop' || c.remediationType === 'signoff') || audit.missingControls?.[0];
            const openNextGap = () => {
              if (!nextGap) return;
              if (nextGap.remediationType === 'sop') { openSopModal(); return; }
              if (nextGap.remediationType === 'signoff') {
                const opts = {
                  risk_classification: { label: 'Risk & Safety Classification (IEC 62304)', value: 'risk_classification' },
                  peer_review: { label: 'Independent peer review', value: 'peer_review' },
                  qa_verification: { label: 'QA verification', value: 'qa_verification' },
                };
                setSignoffType(opts[nextGap.id] || opts.peer_review);
                setSignoffModalOpen(true);
              }
            };
            return (
              <Stack space="space.100">
                {nextGap && (
                  <Text><Strong>Next step:</Strong> {nextGap.name} — {nextGap.evidence}</Text>
                )}
                <ButtonGroup>
                  {nextGap && (nextGap.remediationType === 'sop' || nextGap.remediationType === 'signoff') ? (
                    <Button appearance="primary" onClick={openNextGap} isDisabled={busy}>
                      {nextGap.remediationType === 'sop' ? 'Link Approved SOP' : `Sign ${nextGap.name}`}
                    </Button>
                  ) : (
                    <Button appearance="primary" onClick={() => setSignoffModalOpen(true)} isDisabled={busy}>
                      Record Structured Sign-off
                    </Button>
                  )}
                  <Button appearance="default" onClick={openSopModal} isDisabled={busy}>
                    Link SOP
                  </Button>
                  <Button appearance="default" onClick={() => setSignoffModalOpen(true)} isDisabled={busy}>
                    Sign-off
                  </Button>
                  {rovoOn && (
                    <Button
                      appearance="default"
                      onClick={() =>
                        rovo.open({
                          type: 'forge',
                          agentKey: 'auditpulse-compliance-agent',
                          agentName: 'AuditPulse Compliance Auditor',
                          prompt: `Is ${audit.issueKey} ready to ship? List what is missing and who can close each gap.`,
                        })
                      }
                    >
                      Ask Rovo
                    </Button>
                  )}
                  {audit.isAdmin && audit.grade !== 'AUDIT_READY' && !audit.breakGlassActive && (
                    <Button appearance="warning" onClick={() => setBgModalOpen(true)} isDisabled={busy}>
                      Emergency Break-Glass
                    </Button>
                  )}
                  <Button appearance="subtle" onClick={loadAudit} isDisabled={busy}>
                    Refresh
                  </Button>
                </ButtonGroup>
              </Stack>
            );
          })()}
        </Stack>
      </Box>

      {/* Controls Matrix */}
      <DynamicTable head={head} rows={rows} isRankable={false} />

      {/* Linked procedures */}
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          <Heading as="h4">Approved procedures linked</Heading>
          {audit.linkedSops?.length > 0 ? (
            audit.linkedSops.map((sop) => (
              <Link key={sop.id} href={sop.url} openNewTab>
                {sop.title}{sop.version != null ? ` (v${sop.version})` : ''}
              </Link>
            ))
          ) : (
            <Text>None yet. Only Confluence pages on this site labelled “sop” or “approved-sop” count. v3 sign-offs are bound to the linked SOP version.</Text>
          )}
          {audit.unverifiedMentions?.length > 0 && (
            <Text>Attachments (for reviewers, not counted as sign-off): {audit.unverifiedMentions.join(', ')}</Text>
          )}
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
                  <Text>No matching Confluence SOP pages found. Only pages labelled “sop” or “approved-sop” are listed.</Text>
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

      {/* Record Structured Sign-off Modal */}
      <ModalTransition>
        {signoffModalOpen && (
          <Modal onClose={() => setSignoffModalOpen(false)}>
            <ModalHeader>
              <ModalTitle>Record sign-off</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>You are signing the change as it reads now. Editing its summary or description later voids the signature.</Text>
                <Select
                  label="Evidence Control Type"
                  value={signoffType}
                  onChange={(val) => setSignoffType(val)}
                  options={[
                    { label: 'Independent peer review', value: 'peer_review' },
                    { label: 'QA verification', value: 'qa_verification' },
                    { label: 'Risk & Safety Classification (IEC 62304 Clause 4.3)', value: 'risk_classification' },
                  ]}
                />
                {signoffType?.value === 'risk_classification' && (
                  <Select
                    label="IEC 62304 Software Safety Class"
                    value={safetyClassOpt}
                    onChange={(val) => setSafetyClassOpt(val)}
                    options={[
                      { label: 'Class A — Low Risk (No Injury Possible)', value: 'CLASS A' },
                      { label: 'Class B — Medium Risk (Non-Serious Injury Possible)', value: 'CLASS B' },
                      { label: 'Class C — High Risk (Death or Serious Injury Possible)', value: 'CLASS C' },
                    ]}
                  />
                )}
                {signoffType?.value !== 'risk_classification' && (
                  <Select
                    label="Verdict"
                    value={verdictOpt}
                    onChange={(val) => setVerdictOpt(val)}
                    options={[
                      { label: 'Pass', value: 'PASS' },
                      { label: 'Fail (revokes any earlier pass)', value: 'FAIL' },
                    ]}
                  />
                )}
                {signoffType?.value === 'qa_verification' && (
                  <Textfield
                    name="evidenceRef"
                    label="Test report or test run (required to pass)"
                    value={evidenceRef}
                    onChange={(e) => setEvidenceRef(e.target.value)}
                  />
                )}
                <TextArea
                  label="Evidence note (at least 10 characters)"
                  placeholder="e.g., HIL boundary suite #491 passed 120/120 cases; max latency 138ms."
                  value={signoffNote}
                  onChange={(e) => setSignoffNote(e.target.value)}
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setSignoffModalOpen(false)}>Cancel</Button>
              <Button appearance="primary" onClick={handleRecordSignoff} isDisabled={busy}>
                Sign
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>

      {/* Emergency Break-Glass Modal (Project Admin only) */}
      <ModalTransition>
        {bgModalOpen && (
          <Modal onClose={() => setBgModalOpen(false)}>
            <ModalHeader>
              <ModalTitle>Authorize Emergency Break-Glass Override</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <SectionMessage appearance="warning" title="Audited emergency bypass">
                  <Text>
                    Use only for urgent safety or security hotfixes. This unblocks the release gate for {audit.issueKey} without marking controls as passed. Your identity, timestamp, and justification are sealed into the tamper-evident chain and posted to issue comments. Editing the issue voids the override.
                  </Text>
                </SectionMessage>
                <TextArea
                  label="Mandatory justification (at least 30 characters: incident ID, risk, post-release remediation plan)"
                  placeholder="e.g., SEV-1 infusion pump watchdog timeout hotfix (INC-884). Post-release QA and peer review tracked in MVD-42 within 24h."
                  value={bgNote}
                  onChange={(e) => setBgNote(e.target.value)}
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setBgModalOpen(false)}>Cancel</Button>
              <Button appearance="warning" onClick={handleBreakGlass} isDisabled={busy}>
                Seal Break-Glass Override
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
