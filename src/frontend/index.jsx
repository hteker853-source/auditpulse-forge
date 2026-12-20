import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Label,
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
  const [safetyClassOpt, setSafetyClassOpt] = useState(null);
  const [signoffNote, setSignoffNote] = useState('');
  const [verdictOpt, setVerdictOpt] = useState(null);
  const [evidenceRef, setEvidenceRef] = useState('');

  // Break-glass emergency override modal state (Project Admins only)
  const [bgModalOpen, setBgModalOpen] = useState(false);
  const [bgNote, setBgNote] = useState('');
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [modalError, setModalError] = useState('');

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

  // Nothing typed for one signature may carry over to the next one.
  useEffect(() => {
    if (signoffModalOpen) return;
    setSignoffNote('');
    setVerdictOpt(null);
    setEvidenceRef('');
    setSafetyClassOpt(null);
  }, [signoffModalOpen]);

  const openSopModal = async () => {
    setModalError('');
    setSopModalOpen(true);
    setSopLoading(true);
    try {
      const pages = await invoke('searchSops', { query: sopQuery });
      setSopResults(pages || []);
    } catch (e) {
      setModalError(e?.message || 'Failed to search Confluence SOPs.');
    } finally {
      setSopLoading(false);
    }
  };

  const handleSearchSops = async () => {
    setModalError('');
    setSopLoading(true);
    try {
      const pages = await invoke('searchSops', { query: sopQuery });
      setSopResults(pages || []);
    } catch (e) {
      setModalError(e?.message || 'Confluence SOP search failed.');
    } finally {
      setSopLoading(false);
    }
  };

  const handleLinkSop = async (page) => {
    setBusy(true);
    setModalError('');
    setError('');
    setNotice('');
    try {
      const updated = await invoke('linkSop', { sopUrl: page.url, sopTitle: page.title });
      setAudit((prev) => ({ ...updated, isAdmin: prev?.isAdmin, currentUserAccountId: prev?.currentUserAccountId }));
      setSopModalOpen(false);
      setNotice(`Linked "${page.title}" — readiness score updated to ${updated.score}/100.`);
    } catch (e) {
      setModalError(e?.message || 'Failed to link SOP.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordSignoff = async () => {
    setModalError('');
    if ((signoffNote || '').trim().length < 10) {
      setModalError('Enter at least 10 characters of objective evidence or test report reference.');
      return;
    }
    if (signoffType?.value === 'qa_verification' && verdictOpt?.value === 'PASS' && (evidenceRef || '').trim().length < 3) {
      setModalError('Name the test report or test run (at least 3 characters) to pass QA verification.');
      return;
    }
    if (signoffType?.value === 'risk_classification' && !safetyClassOpt) {
      setModalError('Choose the safety class.');
      return;
    }
    if (signoffType?.value !== 'risk_classification' && !verdictOpt) {
      setModalError('Choose a verdict: Pass or Fail.');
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
        verdict: signoffType?.value === 'risk_classification' ? 'PASS' : verdictOpt?.value,
        evidenceRef: evidenceRef.trim(),
        reviewed: { fingerprint: audit.fingerprint, sopSnapshot: audit.sopSnapshot },
      });
      setAudit((prev) => ({ ...updated, isAdmin: prev?.isAdmin, currentUserAccountId: prev?.currentUserAccountId }));
      setSignoffModalOpen(false);
      setSignoffNote('');
      setEvidenceRef('');
      setVerdictOpt(null);
      setSafetyClassOpt(null);
      setNotice(`Structured sign-off recorded — readiness score updated to ${updated.score}/100.`);
    } catch (e) {
      setModalError(e?.message || 'Failed to record sign-off.');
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
    setModalError('');
    if ((bgNote || '').trim().length < 30) {
      setModalError('Break-glass override requires at least 30 characters (incident ID, risk, and post-release remediation plan).');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await invoke('recordBreakGlass', {
        justification: bgNote.trim(),
        reviewed: { fingerprint: audit.fingerprint, sopSnapshot: audit.sopSnapshot },
      });
      setAudit((prev) => ({ ...updated, isAdmin: prev?.isAdmin ?? true, currentUserAccountId: prev?.currentUserAccountId }));
      setBgModalOpen(false);
      setBgNote('');
      setNotice('Emergency break-glass override sealed into the audit chain (24h TTL). Transition is now unblocked; post-release remediation remains required.');
    } catch (e) {
      setModalError(e?.message || 'Failed to record break-glass override.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !audit) {
    return (
      <Box xcss={cardStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" label="Checking signed evidence and linked procedures" />
          <Text>Checking signed evidence and linked procedures…</Text>
        </Inline>
      </Box>
    );
  }

  if (error && !audit) {
    return (
      <SectionMessage appearance="error" title="AuditPulse Evaluation Error">
        <Text>{error}</Text>
        <Button appearance="default" onClick={loadAudit}>Retry</Button>
      </SectionMessage>
    );
  }

  const head = {
    cells: [
      { key: 'control', content: 'Control', width: 34 },
      { key: 'status', content: 'Status', width: 18 },
      { key: 'evidence', content: 'Evidence & Action', width: 48 },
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
            <Text>{c.standard} · {c.weight} pts</Text>
          </Stack>
        ),
      },
      {
        key: 'status',
        content: (
          <Lozenge appearance={c.passed ? 'success' : 'removed'} isBold>
            {c.passed ? 'PASS' : c.sodViolation ? 'Self-review blocked' : /\bFAILED\b/.test(c.evidence || '') ? 'FAILED' : 'MISSING'}
          </Lozenge>
        ),
      },
      {
        key: 'evidence',
        content: (
          <Stack space="space.100">
            <Text>{c.evidence}</Text>
            {!c.passed && (
              <Stack space="space.050" alignInline="start">
                {c.remediationType === 'sop' && (
                  <Button appearance="default" spacing="compact" onClick={openSopModal} isDisabled={busy}>
                    Link SOP
                  </Button>
                )}
                {c.remediationType === 'signoff' && (
                  <Button
                    appearance="default"
                    spacing="compact"
                    onClick={() => {
                      const opts = {
                        risk_classification: { label: 'Risk & Safety Classification (IEC 62304)', value: 'risk_classification' },
                        peer_review: { label: 'Independent peer review', value: 'peer_review' },
                        qa_verification: { label: 'QA verification', value: 'qa_verification' },
                      };
                      setModalError('');
                      setSignoffType(opts[c.id] || opts.peer_review);
                      setSignoffModalOpen(true);
                    }}
                    isDisabled={busy}
                  >
                    Sign {c.name}
                  </Button>
                )}
                <Button
                  appearance="subtle"
                  spacing="compact"
                  onClick={() => handleCreateRemediation(c)}
                  isDisabled={busy}
                >
                  Create sub-task: {c.name}
                </Button>
              </Stack>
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
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Inline space="space.100" alignBlock="center">
              <Heading as="h3">AuditPulse Readiness</Heading>
              <Lozenge appearance={audit.breakGlassActive ? 'moved' : gradeAppearance(audit.grade)} isBold>
                {audit.breakGlassActive ? 'BREAK-GLASS OVERRIDE' : gradeLabel(audit.grade)}
              </Lozenge>
              <Tag text={audit.safetyClass === 'UNCLASSIFIED' || audit.safetyClassSigned ? audit.safetyClass : `${audit.safetyClass} (label, unsigned)`} color={audit.isClassC ? 'red' : 'purple'} />
            </Inline>
            <Inline space="space.100" alignBlock="center">
              <Text><Strong>{audit.score} / 100</Strong></Text>
              {audit.missingControls.length > 0 && (
                <Lozenge appearance="removed">{`${audit.missingControls.length} ${audit.missingControls.length === 1 ? 'gap' : 'gaps'}`}</Lozenge>
              )}
            </Inline>
          </Inline>

          <ProgressBar
            value={audit.score / 100}
            appearance={audit.grade === 'AUDIT_READY' ? 'success' : 'default'}
            ariaLabel="Compliance readiness score"
          />

          <Inline space="space.150" alignBlock="center" shouldWrap>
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
                setModalError('');
                setSignoffType(opts[nextGap.id] || opts.peer_review);
                setSignoffModalOpen(true);
              }
            };
            const primaryIsSop = nextGap?.remediationType === 'sop';
            const needsIndependentReviewer = nextGap?.id === 'peer_review' || nextGap?.id === 'qa_verification';
            const isAssignee = Boolean(audit.currentUserAccountId && (audit.assigneeId === audit.currentUserAccountId || audit.reporterId === audit.currentUserAccountId));
            const primaryIsSign = nextGap?.remediationType === 'signoff' && !(needsIndependentReviewer && isAssignee);
            return (
              <Stack space="space.100">
                {nextGap ? (
                  <Text>
                    <Strong>Next step:</Strong> {nextGap.name} — {nextGap.evidence}
                    {needsIndependentReviewer && isAssignee ? ' You are the assignee or reporter of this change — ask an independent peer or QA reviewer to sign.' : ''}
                    {nextGap.remediationType === 'edit' ? ' Edit the Jira issue description to add at least 60 characters of rationale.' : ''}
                  </Text>
                ) : (
                  <Text><Strong>All controls verified.</Strong> This change is ready to pass the release gate.</Text>
                )}
                <ButtonGroup>
                  {primaryIsSop && (
                    <Button appearance="primary" onClick={openNextGap} isDisabled={busy}>
                      Link SOP
                    </Button>
                  )}
                  {primaryIsSign && (
                    <Button appearance="primary" onClick={openNextGap} isDisabled={busy}>
                      Sign {nextGap.name}
                    </Button>
                  )}
                  {!primaryIsSop && (
                    <Button appearance="default" onClick={openSopModal} isDisabled={busy}>
                      Link SOP
                    </Button>
                  )}
                  {!primaryIsSign && (
                    <Button appearance="default" onClick={() => { setModalError(''); setSignoffModalOpen(true); }} isDisabled={busy}>
                      Sign
                    </Button>
                  )}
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
            audit.linkedSops.map((sop) => {
              const meta = [];
              if (sop.id && !String(sop.title || '').includes(`page ${sop.id}`)) meta.push(`page ${sop.id}`);
              if (sop.version != null) meta.push(`v${sop.version}`);
              return (
                <Link key={sop.id} href={sop.url} openNewTab>
                  {sop.title}{meta.length ? ` (${meta.join(', ')})` : ''}
                </Link>
              );
            })
          ) : (
            <Text>None yet. Only Confluence pages on this site labelled “sop” or “approved-sop” count. Sign-offs are automatically bound to the linked SOP version.</Text>
          )}
          {audit.unverifiedMentions?.length > 0 && (
            <Text>Attachments (for reviewers, not counted as sign-off): {audit.unverifiedMentions.join(', ')}</Text>
          )}
        </Stack>
      </Box>

      {/* Sign-off audit trail visible directly in the issue panel */}
      {audit.signoffs?.length > 0 && (
        <Box xcss={cardStyle}>
          <Stack space="space.100">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Heading as="h4">Signed evidence history ({audit.signoffs.length})</Heading>
              {audit.signoffs.length > 6 && (
                <Button appearance="subtle" spacing="compact" onClick={() => setShowAllHistory((v) => !v)}>
                  {showAllHistory ? 'Show recent 6' : `Show all (${audit.signoffs.length})`}
                </Button>
              )}
            </Inline>
            {(showAllHistory ? [...audit.signoffs].reverse() : audit.signoffs.slice(-6).reverse()).map((r) => {
              const fpOk = r.fingerprint?.startsWith('c2:') ? r.fingerprint === audit.fingerprint : r.fingerprint === audit.legacyFingerprint || (r.fingerprint?.length === 16 && audit.legacyFingerprint?.startsWith(r.fingerprint));
              const sopOk = r.v < 3 || r.sopSnapshot === undefined || r.sopSnapshot === audit.sopSnapshot;
              const superseded = audit.signoffs.slice(audit.signoffs.indexOf(r) + 1).some((later) => later.type === r.type);
              const selfSigned = r.type !== 'risk_classification' && r.type !== 'break_glass' && r.approverId && (r.approverId === audit.assigneeId || r.approverId === r.assigneeAtSign);
              const byReporter = r.type !== 'risk_classification' && r.type !== 'break_glass' && r.approverId && (r.approverId === audit.reporterId || r.approverId === r.reporterAtSign);
              const dead = !fpOk ? 'VOID (edited)' : !sopOk ? 'VOID (SOP updated)' : superseded ? 'SUPERSEDED' : r.type === 'break_glass' && !audit.breakGlassActive ? 'NOT IN FORCE' : selfSigned ? 'NOT COUNTED (assignee)' : byReporter ? 'NOT COUNTED (reporter)' : '';
              const stateTag = dead || r.verdict;
              const stateApp = dead ? 'moved' : r.verdict === 'PASS' ? 'success' : 'removed';
              return (
                <Inline key={r.id || r.timestamp} space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance={stateApp}>{stateTag}</Lozenge>
                  <Text>
                    <Strong>{String(r.type || '').replace(/_/g, ' ')}</Strong> — {r.approverName} ({String(r.timestamp || '').slice(0, 10)}): {r.note}
                  </Text>
                </Inline>
              );
            })}
          </Stack>
        </Box>
      )}

      {/* Admin-only emergency break-glass footer (separated from normal actions) */}
      {audit.isAdmin && audit.grade !== 'AUDIT_READY' && !audit.breakGlassActive && (
        <Box xcss={cardStyle}>
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Stack space="space.050">
              <Text><Strong>Project Admin — Emergency Break-Glass</Strong></Text>
              <Text>Unblock an urgent hotfix for 24h with a sealed justification. Control gaps remain open for post-release audit.</Text>
            </Stack>
            <Button appearance="warning" onClick={() => { setModalError(''); setBgModalOpen(true); }} isDisabled={busy}>
              Emergency Break-Glass
            </Button>
          </Inline>
        </Box>
      )}

      {/* Link SOP Modal */}
      <ModalTransition>
        {sopModalOpen && (
          <Modal onClose={() => setSopModalOpen(false)} width="large">
            <ModalHeader>
              <ModalTitle>Link Governing Confluence SOP</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                {modalError && (
                  <SectionMessage appearance="error" title="Could not complete action">
                    <Text>{modalError}</Text>
                  </SectionMessage>
                )}
                <Inline space="space.100" alignBlock="end">
                  <Stack space="space.050">
                    <Label labelFor="sop-search">Search Confluence SOPs</Label>
                    <Textfield
                      name="sopQuery"
                      id="sop-search"
                      value={sopQuery}
                      onChange={(e) => setSopQuery(e.target.value)}
                    />
                  </Stack>
                  <Button appearance="primary" onClick={handleSearchSops} isDisabled={sopLoading}>
                    Search
                  </Button>
                </Inline>
                {sopLoading ? (
                  <Spinner size="medium" label="Searching approved Confluence SOPs" />
                ) : sopResults.length === 0 ? (
                  <Text>No matching Confluence SOP pages found. Only pages labelled “sop” or “approved-sop” are listed.</Text>
                ) : (
                  <Stack space="space.100">
                    {sopResults.map((p) => (
                      <Box key={p.id} xcss={metricBoxStyle}>
                        <Inline spread="space-between" alignBlock="center" shouldWrap>
                          <Text><Strong>{p.title}</Strong></Text>
                          <Button appearance="primary" spacing="compact" onClick={() => handleLinkSop(p)} isDisabled={busy}>
                            {`Link ${String(p.title).split(':')[0].slice(0, 40)}`}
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
                {modalError && (
                  <SectionMessage appearance="error" title="Check required fields">
                    <Text>{modalError}</Text>
                  </SectionMessage>
                )}
                <Text>You are signing the change as it reads now. Editing its summary, description, or linked SOP version voids the signature.</Text>
                <Stack space="space.050">
                  <Label labelFor="signoff-type">Evidence Control Type</Label>
                  <Select
                    id="signoff-type"
                    value={signoffType}
                    onChange={(val) => setSignoffType(val)}
                    options={[
                      { label: 'Independent peer review', value: 'peer_review' },
                      { label: 'QA verification', value: 'qa_verification' },
                      { label: 'Risk & Safety Classification (IEC 62304 Clause 4.3)', value: 'risk_classification' },
                    ]}
                  />
                </Stack>
                {signoffType?.value === 'risk_classification' && (
                  <Stack space="space.050">
                    <Label labelFor="safety-class">IEC 62304 Software Safety Class</Label>
                    <Select
                      id="safety-class"
                      value={safetyClassOpt}
                      onChange={(val) => setSafetyClassOpt(val)}
                      options={[
                        { label: 'Class A — Low Risk (No Injury Possible)', value: 'CLASS A' },
                        { label: 'Class B — Medium Risk (Non-Serious Injury Possible)', value: 'CLASS B' },
                        { label: 'Class C — High Risk (Death or Serious Injury Possible)', value: 'CLASS C' },
                      ]}
                    />
                  </Stack>
                )}
                {signoffType?.value !== 'risk_classification' && (
                  <Stack space="space.050">
                    <Label labelFor="verdict">Verdict</Label>
                    <Select
                      id="verdict"
                      value={verdictOpt}
                      onChange={(val) => setVerdictOpt(val)}
                      options={[
                        { label: 'Pass', value: 'PASS' },
                        { label: 'Fail (revokes any earlier pass)', value: 'FAIL' },
                      ]}
                    />
                  </Stack>
                )}
                {signoffType?.value === 'qa_verification' && (
                  <Stack space="space.050">
                    <Label labelFor="evidence-ref">Test report or test run (required to pass)</Label>
                    <Textfield
                      name="evidenceRef"
                      id="evidence-ref"
                      value={evidenceRef}
                      onChange={(e) => setEvidenceRef(e.target.value)}
                    />
                  </Stack>
                )}
                <Stack space="space.050">
                  <Label labelFor="evidence-note">Evidence note (required, at least 10 characters)</Label>
                  <TextArea
                    id="evidence-note"
                    placeholder="e.g., HIL boundary suite #491 passed 120/120 cases; max latency 138ms."
                    value={signoffNote}
                    onChange={(e) => setSignoffNote(e.target.value)}
                  />
                </Stack>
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
                {modalError && (
                  <SectionMessage appearance="error" title="Check justification">
                    <Text>{modalError}</Text>
                  </SectionMessage>
                )}
                <SectionMessage appearance="warning" title="Audited emergency bypass (24h TTL)">
                  <Text>
                    Use only for urgent safety or security hotfixes. This unblocks the release gate for {audit.issueKey} for 24 hours without marking controls as passed. Your identity, timestamp, and justification are sealed into the tamper-evident chain and posted to issue comments. Editing the issue or SOP voids the override.
                  </Text>
                </SectionMessage>
                <Stack space="space.050">
                  <Label labelFor="break-glass-note">Justification (required, at least 30 characters: incident ID, risk, post-release plan)</Label>
                  <TextArea
                    id="break-glass-note"
                    placeholder="e.g., SEV-1 infusion pump watchdog timeout hotfix (INC-884). Post-release QA and peer review tracked in MVD-42 within 24h."
                    value={bgNote}
                    onChange={(e) => setBgNote(e.target.value)}
                  />
                </Stack>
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
