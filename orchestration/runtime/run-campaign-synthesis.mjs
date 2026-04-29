import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { readTargetKnowledgeArtifacts } from '../../evidence/readers/target-knowledge-reader.mjs'
import {
  validateCampaignDesignHypotheses,
  validateCampaignSynthesisOutput,
  validateCampaignStateModel,
  validateCampaignWorkflowModel,
  validateReverseEngineeringSummary,
  validateTargetKnowledgeIndex,
} from '../../evidence/ledgers/ledger-contracts.mjs'

function normalizeTargetRef(targetRef = {}) {
  if (typeof targetRef === 'string') {
    return {
      target_class: 'unknown-target-class',
      target_identity: targetRef,
      target_version: 'unknown-version',
    }
  }

  return {
    target_class: targetRef.target_class ?? 'unknown-target-class',
    target_identity: targetRef.target_identity ?? 'unknown-target',
    target_version: targetRef.target_version ?? 'unknown-version',
  }
}

function buildKnowledgePrefix(targetRef) {
  return `knowledge/${targetRef.target_class}/${targetRef.target_identity}/${targetRef.target_version}`
}

function buildCampaignSynthesisOutputRef(targetRef) {
  return `${buildKnowledgePrefix(targetRef)}/campaign-synthesis-output.json`
}

function buildCanonicalKnowledgeRef(targetRef) {
  return `${buildKnowledgePrefix(targetRef)}/target-knowledge-index.json`
}

function normalizeKnowledgeRef(value) {
  return String(value).replace(/\\/g, '/')
}

function dedupeStringList(values = []) {
  const seen = new Set()
  const deduped = []
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) {
      continue
    }
    const normalized = normalizeKnowledgeRef(value)
    if (seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    deduped.push(normalized)
  }
  return deduped
}

function parseCanonicalKnowledgeRef(knowledgeRef) {
  const normalized = normalizeKnowledgeRef(knowledgeRef)
  const parts = normalized.split('/')
  if (
    parts.length === 5
    && parts[0] === 'knowledge'
    && parts[4] === 'target-knowledge-index.json'
  ) {
    return {
      targetClass: parts[1],
      targetIdentity: parts[2],
      targetVersion: parts[3],
    }
  }
  return null
}

async function resolvePromotedKnowledgeRefs({
  promotedKnowledgeRefs,
  artifactsRoot,
  normalizedTargetRef,
}) {
  if (Array.isArray(promotedKnowledgeRefs) && promotedKnowledgeRefs.length > 0) {
    return dedupeStringList(promotedKnowledgeRefs)
  }
  if (!artifactsRoot) {
    return []
  }

  try {
    await readTargetKnowledgeArtifacts({
      artifactsRoot,
      targetClass: normalizedTargetRef.target_class,
      targetIdentity: normalizedTargetRef.target_identity,
      targetVersion: normalizedTargetRef.target_version,
    })
    return dedupeStringList([buildCanonicalKnowledgeRef(normalizedTargetRef)])
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

function appendUniqueStrings(target, values) {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0 && !target.includes(value)) {
      target.push(value)
    }
  }
}

function buildRecordKey(value, preferredKeys = []) {
  for (const key of preferredKeys) {
    if (typeof value?.[key] === 'string' && value[key].length > 0) {
      return `${key}:${value[key]}`
    }
  }

  return `json:${JSON.stringify(value)}`
}

function assertPromotedKnowledgeMatchesTargetRef({
  knowledgeRef,
  normalizedTargetRef,
  canonicalRef = null,
  artifact,
}) {
  if (canonicalRef) {
    const sameCanonicalTarget = canonicalRef.targetClass === normalizedTargetRef.target_class
      && canonicalRef.targetIdentity === normalizedTargetRef.target_identity
      && canonicalRef.targetVersion === normalizedTargetRef.target_version
    if (!sameCanonicalTarget) {
      throw new Error(`Promoted knowledge target mismatch: ${knowledgeRef} does not match the requested targetRef.`)
    }
  }

  const sameArtifactTarget = artifact.target_id === normalizedTargetRef.target_identity
    && artifact.version === normalizedTargetRef.target_version
  if (!sameArtifactTarget) {
    throw new Error(`Promoted knowledge target mismatch: ${knowledgeRef} metadata does not match the requested targetRef.`)
  }
}

function buildKnowledgeProvenance(artifact) {
  const provenance = {
    source_session_ids: [],
    source_decision_ids: [],
    supporting_evidence_refs: [],
    supporting_transition_refs: [],
    supporting_state_ids: [],
  }

  for (const finding of artifact.findings ?? []) {
    appendUniqueStrings(provenance.source_session_ids, finding.source_session_ids ?? [])
    appendUniqueStrings(provenance.source_decision_ids, finding.source_decision_ids ?? [])
    appendUniqueStrings(provenance.supporting_evidence_refs, finding.supporting_evidence_refs ?? [])
    appendUniqueStrings(provenance.supporting_transition_refs, finding.supporting_transition_refs ?? [])
    appendUniqueStrings(provenance.supporting_state_ids, [
      finding.knowledge_entry_id ?? finding.finding_id ?? finding.lineage_ref,
    ])
  }

  return provenance
}

async function loadPromotedKnowledgeArtifacts(promotedKnowledgeRefs, artifactsRoot, normalizedTargetRef) {
  if (!artifactsRoot || promotedKnowledgeRefs.length === 0) {
    return []
  }

  const knowledgeArtifacts = []

  for (const knowledgeRef of promotedKnowledgeRefs) {
    const canonicalRef = parseCanonicalKnowledgeRef(knowledgeRef)
    if (canonicalRef) {
      try {
        const { index } = await readTargetKnowledgeArtifacts({
          artifactsRoot,
          targetClass: canonicalRef.targetClass,
          targetIdentity: canonicalRef.targetIdentity,
          targetVersion: canonicalRef.targetVersion,
        })
        assertPromotedKnowledgeMatchesTargetRef({
          knowledgeRef,
          normalizedTargetRef,
          canonicalRef,
          artifact: index,
        })
        knowledgeArtifacts.push({
          knowledgeRef,
          artifact: index,
          provenance: buildKnowledgeProvenance(index),
        })
        continue
      } catch (error) {
        if (error?.code === 'ENOENT') {
          throw new Error(`Missing promoted knowledge artifact: ${knowledgeRef}`)
        }
        throw error
      }
    }

    const artifactPath = path.join(artifactsRoot, knowledgeRef)
    try {
      const artifact = validateTargetKnowledgeIndex(JSON.parse(await readFile(artifactPath, 'utf8')))
      assertPromotedKnowledgeMatchesTargetRef({
        knowledgeRef,
        normalizedTargetRef,
        artifact,
      })
      knowledgeArtifacts.push({
        knowledgeRef,
        artifact,
        provenance: buildKnowledgeProvenance(artifact),
      })
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new Error(`Missing promoted knowledge artifact: ${knowledgeRef}`)
      }
      throw error
    }
  }

  return knowledgeArtifacts
}

function aggregateWorkflows(knowledgeArtifacts) {
  const workflows = []
  const workflowByKey = new Map()

  for (const { knowledgeRef, artifact, provenance } of knowledgeArtifacts) {
    for (const workflow of artifact.workflows) {
      const workflowKey = buildRecordKey(workflow, ['workflow_id', 'id', 'name', 'title'])
      const workflowId = workflow.workflow_id ?? workflow.id ?? workflow.name ?? workflow.title ?? workflowKey
      const title = workflow.title ?? workflow.name ?? workflow.workflow_id ?? workflow.id ?? workflowKey
      const stepIds = Array.isArray(workflow.step_ids)
        ? workflow.step_ids.filter((value) => typeof value === 'string' && value.length > 0)
        : []
      const existingWorkflow = workflowByKey.get(workflowKey)
      if (existingWorkflow) {
        appendUniqueStrings(existingWorkflow.source_knowledge_refs, [knowledgeRef])
        appendUniqueStrings(existingWorkflow.step_ids, stepIds)
        appendUniqueStrings(existingWorkflow.source_session_ids, provenance.source_session_ids)
        appendUniqueStrings(existingWorkflow.source_decision_ids, provenance.source_decision_ids)
        appendUniqueStrings(existingWorkflow.supporting_evidence_refs, provenance.supporting_evidence_refs)
        appendUniqueStrings(existingWorkflow.supporting_transition_refs, provenance.supporting_transition_refs)
        appendUniqueStrings(existingWorkflow.supporting_state_ids, provenance.supporting_state_ids)
        continue
      }

      const nextWorkflow = {
        workflow_id: workflowId,
        title,
        step_ids: stepIds,
        source_knowledge_refs: [knowledgeRef],
        source_session_ids: [...provenance.source_session_ids],
        source_decision_ids: [...provenance.source_decision_ids],
        supporting_evidence_refs: [...provenance.supporting_evidence_refs],
        supporting_transition_refs: [...provenance.supporting_transition_refs],
        supporting_state_ids: [...provenance.supporting_state_ids],
      }
      workflows.push(nextWorkflow)
      workflowByKey.set(workflowKey, nextWorkflow)
    }
  }

  return workflows
}

function aggregateStates(knowledgeArtifacts) {
  const states = []
  const stateByKey = new Map()

  for (const { knowledgeRef, artifact } of knowledgeArtifacts) {
    for (const finding of artifact.findings) {
      const stateKey = buildRecordKey(finding, ['knowledge_entry_id', 'finding_id', 'lineage_ref', 'title'])
      const existingState = stateByKey.get(stateKey)
      if (existingState) {
        appendUniqueStrings(existingState.source_knowledge_refs, [knowledgeRef])
        appendUniqueStrings(existingState.supporting_evidence_refs, finding.supporting_evidence_refs)
        appendUniqueStrings(existingState.supporting_transition_refs, finding.supporting_transition_refs)
        appendUniqueStrings(existingState.source_session_ids, finding.source_session_ids)
        appendUniqueStrings(existingState.source_decision_ids, finding.source_decision_ids)
        appendUniqueStrings(existingState.open_questions, finding.open_questions ?? [])
        existingState.cross_run_recurrence = Math.max(
          existingState.cross_run_recurrence ?? 0,
          finding.cross_run_recurrence ?? 0,
        )
        if ((finding.blast_radius ?? 'low') === 'critical') {
          existingState.blast_radius = 'critical'
        }
        continue
      }

      const nextState = {
        state_id: finding.knowledge_entry_id ?? finding.finding_id ?? finding.lineage_ref,
        title: finding.title,
        summary: finding.summary,
        status: finding.status,
        reproducibility: finding.reproducibility,
        blast_radius: finding.blast_radius,
        lineage_ref: finding.lineage_ref,
        cross_run_recurrence: finding.cross_run_recurrence,
        source_knowledge_refs: [knowledgeRef],
        source_finding_ref: finding.finding_id ?? null,
        source_session_ids: [...finding.source_session_ids],
        source_decision_ids: [...finding.source_decision_ids],
        supporting_evidence_refs: [...finding.supporting_evidence_refs],
        supporting_transition_refs: [...finding.supporting_transition_refs],
        open_questions: [...(finding.open_questions ?? [])],
      }
      states.push(nextState)
      stateByKey.set(stateKey, nextState)
    }
  }

  return states
}

function aggregateDesignHypotheses(knowledgeArtifacts) {
  const designHypotheses = []
  const hypothesisByKey = new Map()

  for (const { knowledgeRef, artifact, provenance } of knowledgeArtifacts) {
    for (const hypothesis of artifact.design_hypotheses) {
      const hypothesisKey = buildRecordKey(hypothesis, ['hypothesis_id', 'id', 'title', 'summary'])
      const existingHypothesis = hypothesisByKey.get(hypothesisKey)
      if (existingHypothesis) {
        appendUniqueStrings(existingHypothesis.source_knowledge_refs, [knowledgeRef])
        appendUniqueStrings(existingHypothesis.source_session_ids, provenance.source_session_ids)
        appendUniqueStrings(existingHypothesis.source_decision_ids, provenance.source_decision_ids)
        appendUniqueStrings(existingHypothesis.supporting_evidence_refs, provenance.supporting_evidence_refs)
        appendUniqueStrings(existingHypothesis.supporting_transition_refs, provenance.supporting_transition_refs)
        appendUniqueStrings(existingHypothesis.supporting_state_ids, provenance.supporting_state_ids)
        continue
      }

      const hypothesisId = hypothesis.hypothesis_id ?? hypothesis.id ?? hypothesis.title ?? hypothesis.summary ?? hypothesisKey
      const summary = hypothesis.summary ?? hypothesis.title ?? hypothesis.hypothesis_id ?? hypothesis.id ?? hypothesisKey
      const nextHypothesis = {
        hypothesis_id: hypothesisId,
        summary,
        source_knowledge_ref: knowledgeRef,
        source_knowledge_refs: [knowledgeRef],
        source_session_ids: [...provenance.source_session_ids],
        source_decision_ids: [...provenance.source_decision_ids],
        supporting_evidence_refs: [...provenance.supporting_evidence_refs],
        supporting_transition_refs: [...provenance.supporting_transition_refs],
        supporting_state_ids: [...provenance.supporting_state_ids],
      }
      designHypotheses.push(nextHypothesis)
      hypothesisByKey.set(hypothesisKey, nextHypothesis)
    }
  }

  return designHypotheses
}

function collectSummaryView({ workflows, states, designHypotheses, knowledgeArtifacts, result }) {
  const criticalFindings = states
    .filter((state) => state.blast_radius === 'critical')
    .sort((left, right) => left.state_id.localeCompare(right.state_id))
  const recurringFindings = states
    .filter((state) => (state.cross_run_recurrence ?? 0) > 1)
    .sort((left, right) => (
      (right.cross_run_recurrence ?? 0) - (left.cross_run_recurrence ?? 0)
      || left.state_id.localeCompare(right.state_id)
    ))
  const openQuestions = [...new Set(states.flatMap((state) => state.open_questions ?? []))]
  const sourceSessionIds = [...new Set(states.flatMap((state) => state.source_session_ids ?? []))].sort()
  const sourceDecisionIds = [...new Set(states.flatMap((state) => state.source_decision_ids ?? []))].sort()
  const workflowIds = workflows
    .map((workflow) => workflow.workflow_id)
    .filter((workflowId) => typeof workflowId === 'string')
  const workflowSummaries = workflows.map((workflow) => ({
    workflow_id: workflow.workflow_id,
    title: workflow.title,
    source_knowledge_refs: [...workflow.source_knowledge_refs],
    source_session_ids: [...workflow.source_session_ids],
    source_decision_ids: [...workflow.source_decision_ids],
    supporting_state_ids: [...workflow.supporting_state_ids],
  }))
  const designHypothesisSummaries = designHypotheses.map((hypothesis) => ({
    hypothesis_id: hypothesis.hypothesis_id,
    summary: hypothesis.summary,
    source_knowledge_refs: [...hypothesis.source_knowledge_refs],
    source_session_ids: [...hypothesis.source_session_ids],
    source_decision_ids: [...hypothesis.source_decision_ids],
    supporting_state_ids: [...hypothesis.supporting_state_ids],
  }))

  return validateReverseEngineeringSummary({
    ...result,
    workflow_count: workflows.length,
    state_count: states.length,
    design_hypothesis_count: designHypotheses.length,
    critical_findings: criticalFindings,
    recurring_findings: recurringFindings,
    open_questions: openQuestions,
    workflow_ids: workflowIds,
    workflow_summaries: workflowSummaries,
    design_hypothesis_summaries: designHypothesisSummaries,
    source_session_ids: sourceSessionIds,
    source_decision_ids: sourceDecisionIds,
    loaded_knowledge_refs: knowledgeArtifacts.map(({ knowledgeRef }) => knowledgeRef),
  })
}

export async function runCampaignSynthesis({
  campaignId,
  targetRef,
  promotedKnowledgeRefs = [],
  artifactsRoot = null,
} = {}) {
  const normalizedTargetRef = normalizeTargetRef(targetRef)
  const resolvedKnowledgeRefs = await resolvePromotedKnowledgeRefs({
    promotedKnowledgeRefs,
    artifactsRoot,
    normalizedTargetRef,
  })
  const knowledgePrefix = buildKnowledgePrefix(normalizedTargetRef)
  const knowledgeArtifacts = await loadPromotedKnowledgeArtifacts(
    resolvedKnowledgeRefs,
    artifactsRoot,
    normalizedTargetRef,
  )
  const workflows = aggregateWorkflows(knowledgeArtifacts)
  const states = aggregateStates(knowledgeArtifacts)
  const designHypotheses = aggregateDesignHypotheses(knowledgeArtifacts)
  const sourceSessionIds = [...new Set(states.flatMap((state) => state.source_session_ids ?? []))].sort()
  const sourceDecisionIds = [...new Set(states.flatMap((state) => state.source_decision_ids ?? []))].sort()
  const loadedKnowledgeRefs = knowledgeArtifacts.map(({ knowledgeRef }) => knowledgeRef)
  const synthesisOutputRef = buildCampaignSynthesisOutputRef(normalizedTargetRef)
  const result = validateCampaignSynthesisOutput({
    synthesis_id: `synthesis-${campaignId}`,
    campaign_id: campaignId,
    target_ref: normalizedTargetRef,
    input_knowledge_refs: [...resolvedKnowledgeRefs],
    workflow_model_ref: `${knowledgePrefix}/campaign-workflow-model.json`,
    state_model_ref: `${knowledgePrefix}/campaign-state-model.json`,
    design_hypotheses_ref: `${knowledgePrefix}/campaign-design-hypotheses.json`,
    summary_ref: `${knowledgePrefix}/reverse-engineering-summary.json`,
    generated_at: new Date().toISOString(),
    workflow_count: workflows.length,
    state_count: states.length,
    design_hypothesis_count: designHypotheses.length,
    source_session_ids: sourceSessionIds,
    source_decision_ids: sourceDecisionIds,
    loaded_knowledge_refs: loadedKnowledgeRefs,
  })
  const workflowModel = validateCampaignWorkflowModel({
    campaign_id: campaignId,
    target_ref: normalizedTargetRef,
    input_knowledge_refs: [...resolvedKnowledgeRefs],
    workflows,
    generated_at: result.generated_at,
  })
  const stateModel = validateCampaignStateModel({
    campaign_id: campaignId,
    target_ref: normalizedTargetRef,
    input_knowledge_refs: [...resolvedKnowledgeRefs],
    states,
    generated_at: result.generated_at,
  })
  const designModel = validateCampaignDesignHypotheses({
    campaign_id: campaignId,
    target_ref: normalizedTargetRef,
    input_knowledge_refs: [...resolvedKnowledgeRefs],
    design_hypotheses: designHypotheses,
    generated_at: result.generated_at,
  })
  const summary = collectSummaryView({
    workflows,
    states,
    designHypotheses,
    knowledgeArtifacts,
    result,
  })

  if (artifactsRoot) {
    const outputFiles = [
      {
        relativePath: synthesisOutputRef,
        value: result,
      },
      {
        relativePath: result.workflow_model_ref,
        value: workflowModel,
      },
      {
        relativePath: result.state_model_ref,
        value: stateModel,
      },
      {
        relativePath: result.design_hypotheses_ref,
        value: designModel,
      },
      {
        relativePath: result.summary_ref,
        value: summary,
      },
    ]

    for (const file of outputFiles) {
      const filePath = path.join(artifactsRoot, file.relativePath)
      await mkdir(path.dirname(filePath), { recursive: true })
      await writeFile(filePath, `${JSON.stringify(file.value, null, 2)}\n`, 'utf8')
    }
  }

  return result
}
