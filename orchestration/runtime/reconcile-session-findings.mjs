import {
  validateSessionReconciliationDecision,
  validateTargetKnowledgeIndex,
} from '../../evidence/ledgers/ledger-contracts.mjs'

function sanitizeArtifactName(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]+/g, '-')
}

function buildKnowledgeEntryId(campaignId, findingId) {
  return sanitizeArtifactName(`knowledge-${campaignId}-${findingId}`)
}

function toFindingRef(finding) {
  return `finding:${finding.finding_id}`
}

function buildTargetKnowledgeIndexRef(targetRef) {
  return `knowledge/${targetRef.target_class}/${targetRef.target_identity}/${targetRef.target_version}/target-knowledge-index.json`
}

async function readExistingTargetKnowledgeIndex(store, targetRef) {
  const knowledgeRef = buildTargetKnowledgeIndexRef(targetRef)
  const value = await store.readGlobalJson(knowledgeRef)

  return {
    knowledgeRef,
    index: value ? validateTargetKnowledgeIndex(value) : null,
  }
}

function resolveDecisionShape({
  finding,
  sessionId,
  campaignId,
  existingTargetKnowledgeIndex,
}) {
  const lineageAnchor = buildKnowledgeEntryId(campaignId, finding.finding_id)

  if (finding.proposed_promotion_target === 'target_knowledge') {
    const existingFindings = Array.isArray(existingTargetKnowledgeIndex?.findings)
      ? existingTargetKnowledgeIndex.findings
      : []
    const exactLineageEntry = existingFindings.find((entry) => entry.lineage_ref === lineageAnchor)
    const collidingEntries = existingFindings.filter((entry) => (
      entry.finding_id === finding.finding_id
      && entry.lineage_ref !== lineageAnchor
    ))

    if (finding.status === 'contradicted') {
      if (exactLineageEntry || collidingEntries.length > 0) {
        return {
          decision: 'conflict',
          knowledge_target: 'target_knowledge',
          recurrence_relation: 'contradicted_existing_lineage',
          lineage_anchor: lineageAnchor,
        }
      }

      return {
        decision: 'reject',
        knowledge_target: 'target_knowledge',
        recurrence_relation: 'contradicted_finding',
        lineage_anchor: lineageAnchor,
      }
    }

    if (
      exactLineageEntry
      && !(Array.isArray(exactLineageEntry.source_session_ids) && exactLineageEntry.source_session_ids.includes(sessionId))
    ) {
      return {
        decision: 'attach_recurrence',
        knowledge_target: 'target_knowledge',
        recurrence_relation: 'existing_lineage',
        lineage_anchor: exactLineageEntry.lineage_ref,
        knowledge_entry_id: exactLineageEntry.knowledge_entry_id,
        lineage_ref: exactLineageEntry.lineage_ref,
      }
    }

    if (collidingEntries.length > 0) {
      return {
        decision: 'conflict',
        knowledge_target: 'target_knowledge',
        recurrence_relation: 'finding_id_collision',
        lineage_anchor: lineageAnchor,
      }
    }

    return {
      decision: 'promote',
      knowledge_target: 'target_knowledge',
      recurrence_relation: 'new_lineage',
      lineage_anchor: lineageAnchor,
      knowledge_entry_id: lineageAnchor,
      lineage_ref: lineageAnchor,
    }
  }

  return {
    decision: 'hold',
    knowledge_target: 'pending_synthesis',
    recurrence_relation: 'pending_followup',
    lineage_anchor: lineageAnchor,
  }
}

function resolveTargetRef(runContract = {}) {
  return runContract.target_ref ?? runContract.knowledge_ref ?? null
}

export async function reconcileSessionFindings({
  store,
  sessionId,
  campaignId,
  reviewFinding = null,
  reviewerKind = 'reconcile_session_findings',
} = {}) {
  if (!store) {
    throw new Error('reconcileSessionFindings requires a store.')
  }
  if (!sessionId) {
    throw new Error('reconcileSessionFindings requires sessionId.')
  }
  if (!campaignId) {
    throw new Error('reconcileSessionFindings requires campaignId.')
  }

  const [runContract, bundle, artifactIndex, discoveryLedger] = await Promise.all([
    store.readJson('checkpoints/run-contract.json'),
    store.readJson('final/bundle.json'),
    store.readJson('index.json'),
    store.readJson('checkpoints/discovery-finding-ledger.json'),
  ])

  if (!runContract || !bundle || !artifactIndex) {
    throw new Error('reconcileSessionFindings requires a finalized session with run contract, bundle, and artifact index.')
  }

  const targetRef = resolveTargetRef(runContract)
  if (!targetRef) {
    throw new Error('reconcileSessionFindings could not resolve target_ref from the frozen run contract.')
  }
  const {
    knowledgeRef: targetKnowledgeRef,
    index: existingTargetKnowledgeIndex,
  } = await readExistingTargetKnowledgeIndex(store, targetRef)

  const findings = Array.isArray(discoveryLedger?.findings) ? discoveryLedger.findings : []
  const decisions = []
  const promotedKnowledgeRefs = new Set()

  for (const finding of findings) {
    const decisionShape = resolveDecisionShape({
      finding,
      sessionId,
      campaignId,
      existingTargetKnowledgeIndex,
    })
    const supportingRefs = [
      ...(Array.isArray(finding.evidence_refs) ? finding.evidence_refs : []),
      ...(Array.isArray(finding.transition_refs) ? finding.transition_refs : []),
    ]
    if (
      (decisionShape.decision === 'attach_recurrence' || decisionShape.decision === 'conflict')
      && existingTargetKnowledgeIndex
    ) {
      supportingRefs.push(targetKnowledgeRef)
    }

    if (
      (decisionShape.decision === 'promote' || decisionShape.decision === 'attach_recurrence')
      && typeof reviewFinding === 'function'
    ) {
      await reviewFinding({
        decision_id: sanitizeArtifactName(`reconcile-${campaignId}-${sessionId}-${finding.finding_id}`),
        finding_id: finding.finding_id,
        requested_target: 'target_knowledge',
        decision: 'accepted',
        knowledge_entry_id: decisionShape.knowledge_entry_id,
        lineage_ref: decisionShape.lineage_ref,
        target_ref: targetRef,
        rationale: (
          decisionShape.decision === 'attach_recurrence'
            ? `Auto-attached recurrence from closed session ${sessionId} onto existing lineage ${decisionShape.lineage_ref}.`
            : `Auto-promoted from closed session ${sessionId} during per-session reconciliation.`
        ),
        supporting_evidence_refs: Array.isArray(finding.evidence_refs) ? finding.evidence_refs : [],
        supporting_transition_refs: Array.isArray(finding.transition_refs) ? finding.transition_refs : [],
        reviewer_kind: reviewerKind,
      })
      promotedKnowledgeRefs.add(targetKnowledgeRef)
    }

    decisions.push(validateSessionReconciliationDecision({
      decision_id: sanitizeArtifactName(`reconcile-${campaignId}-${sessionId}-${finding.finding_id}`),
      session_id: sessionId,
      campaign_id: campaignId,
      finding_ref: toFindingRef(finding),
      decision: decisionShape.decision,
      knowledge_target: decisionShape.knowledge_target,
      lineage_anchor: decisionShape.lineage_anchor,
      recurrence_relation: decisionShape.recurrence_relation,
      supporting_refs: supportingRefs,
      notes: finding.summary,
    }))
  }

  const completedAt = new Date().toISOString()
  const summary = {
    session_id: sessionId,
    campaign_id: campaignId,
    decision_count: decisions.length,
    decisions,
    promoted_knowledge_refs: [...promotedKnowledgeRefs],
    completed_at: completedAt,
  }

  await store.writeJsonBatchAtomic([
    {
      relativePath: 'final/reconciliation-summary.json',
      value: summary,
      description: 'Reconciliation summary',
    },
    {
      relativePath: 'checkpoints/reconciliation-status.json',
      value: {
        session_id: sessionId,
        campaign_id: campaignId,
        status: 'reconciliation_completed',
        decision_count: decisions.length,
        summary_ref: 'final/reconciliation-summary.json',
        completed_at: completedAt,
      },
      description: 'Reconciliation status',
    },
  ])

  return summary
}
