import {
  validateCapabilityCoverageLedger,
  validateCurrentCoverageView,
  validateCurrentDiscoveryFindingsView,
  validateCurrentVerificationView,
  validateDiscoveryFindingLedger,
  validateVerificationLedger,
} from './ledger-contracts.mjs'

function buildVerificationView(entries) {
  return {
    verified_claim_ids: entries.filter((entry) => entry.status === 'verified').map((entry) => entry.claim_id),
    contradicted_claim_ids: entries.filter((entry) => entry.status === 'contradicted').map((entry) => entry.claim_id),
    blocked_claim_ids: entries.filter((entry) => entry.status === 'blocked').map((entry) => entry.claim_id),
  }
}

function buildDiscoveryFindingsView(findings) {
  const findingStatuses = ['observed', 'reproduced', 'verified', 'contradicted', 'needs_followup']
  const findingCounts = Object.fromEntries(findingStatuses.map((status) => [status, 0]))
  for (const finding of findings) {
    findingCounts[finding.status] = (findingCounts[finding.status] ?? 0) + 1
  }

  const activeFindings = findings.map((finding) => ({
    finding_id: finding.finding_id,
    finding_kind: finding.finding_kind,
    title: finding.title,
    summary: finding.summary,
    status: finding.status,
    reproducibility: finding.reproducibility,
    blast_radius: finding.blast_radius,
    related_capability_ids: finding.related_capability_ids,
    related_claim_ids: finding.related_claim_ids,
    transition_refs: finding.transition_refs,
    open_questions: finding.open_questions,
    proposed_promotion_target: finding.proposed_promotion_target,
  }))

  return {
    finding_counts: findingCounts,
    critical_findings: findings
      .filter((finding) => finding.blast_radius === 'critical')
      .map((finding) => ({
        finding_id: finding.finding_id,
        title: finding.title,
        summary: finding.summary,
        status: finding.status,
        reproducibility: finding.reproducibility,
        blast_radius: finding.blast_radius,
        related_capability_ids: finding.related_capability_ids,
        open_questions: finding.open_questions,
        proposed_promotion_target: finding.proposed_promotion_target,
      })),
    promoted_candidates: findings
      .filter((finding) => finding.proposed_promotion_target !== 'none')
      .map((finding) => finding.finding_id),
    active_findings: activeFindings,
  }
}

function buildCoverageView(entries) {
  const coverageStatuses = ['unknown', 'seen', 'partially_verified', 'verified', 'contradicted', 'blocked']
  const statusCounts = Object.fromEntries(coverageStatuses.map((status) => [status, 0]))
  for (const entry of entries) {
    statusCounts[entry.status] = (statusCounts[entry.status] ?? 0) + 1
  }

  const summarizedEntries = entries.map((entry) => ({
    capability_id: entry.capability_id,
    status: entry.status,
    supporting_claims: entry.supporting_claims,
    supporting_transition_refs: entry.supporting_transition_refs,
    note_count: entry.notes.length,
    last_note: entry.notes.at(-1) ?? null,
  }))

  return {
    status_counts: statusCounts,
    verified_capability_ids: entries.filter((entry) => entry.status === 'verified').map((entry) => entry.capability_id),
    blocked_capability_ids: entries.filter((entry) => entry.status === 'blocked').map((entry) => entry.capability_id),
    partially_verified_capability_ids: entries
      .filter((entry) => entry.status === 'partially_verified')
      .map((entry) => entry.capability_id),
    entries: summarizedEntries,
    priority_capabilities: summarizedEntries.filter((entry) => entry.status !== 'verified'),
  }
}

export async function writeDiscoveryLedgers({ store, verificationEntries, discoveryFindings, capabilityEntries }) {
  const verificationLedger = validateVerificationLedger({
    session_id: store.sessionId,
    entries: verificationEntries,
  })
  const discoveryFindingLedger = validateDiscoveryFindingLedger({
    session_id: store.sessionId,
    findings: discoveryFindings,
  })
  const capabilityCoverageLedger = validateCapabilityCoverageLedger({
    session_id: store.sessionId,
    entries: capabilityEntries,
  })

  await store.writeJson('checkpoints/verification-ledger.json', verificationLedger, 'Verification ledger')
  await store.writeJson('checkpoints/discovery-finding-ledger.json', discoveryFindingLedger, 'Discovery finding ledger')
  await store.writeJson('checkpoints/capability-coverage.json', capabilityCoverageLedger, 'Capability coverage ledger')

  await store.writeJson(
    'checkpoints/current-verification-view.json',
    validateCurrentVerificationView(buildVerificationView(verificationLedger.entries)),
    'Current verification view',
  )
  await store.writeJson(
    'checkpoints/current-discovery-findings-view.json',
    validateCurrentDiscoveryFindingsView(buildDiscoveryFindingsView(discoveryFindingLedger.findings)),
    'Current discovery findings view',
  )
  await store.writeJson(
    'checkpoints/current-coverage-view.json',
    validateCurrentCoverageView(buildCoverageView(capabilityCoverageLedger.entries)),
    'Current coverage view',
  )

  return {
    verificationLedger,
    discoveryFindingLedger,
    capabilityCoverageLedger,
  }
}
