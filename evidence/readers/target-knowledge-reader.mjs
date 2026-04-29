import { readFile } from 'node:fs/promises'
import path from 'node:path'

import {
  validateTargetDesignHypotheses,
  validateTargetKnowledgeIndex,
  validateTargetWorkflowModel,
} from '../ledgers/ledger-contracts.mjs'

const findingStatuses = [
  'observed',
  'reproduced',
  'verified',
  'contradicted',
  'needs_followup',
]

function summarizeStatusCounts(findings = []) {
  const counts = Object.fromEntries(findingStatuses.map((status) => [status, 0]))
  for (const finding of findings) {
    counts[finding.status] = (counts[finding.status] ?? 0) + 1
  }
  return counts
}

function toSummaryFinding(entry) {
  return {
    finding_id: entry.finding_id ?? entry.knowledge_entry_id,
    knowledge_entry_id: entry.knowledge_entry_id,
    lineage_ref: entry.lineage_ref,
    title: entry.title,
    summary: entry.summary,
    status: entry.status,
    reproducibility: entry.reproducibility,
    blast_radius: entry.blast_radius,
    cross_run_recurrence: entry.cross_run_recurrence,
  }
}

function toWorkflowSummary(entry) {
  return {
    workflow_id: entry.workflow_id ?? 'unknown-workflow',
    title: entry.title ?? null,
    summary: entry.summary ?? null,
  }
}

function toDesignHypothesisSummary(entry) {
  return {
    hypothesis_id: entry.hypothesis_id ?? 'unknown-hypothesis',
    title: entry.title ?? null,
    summary: entry.summary ?? null,
    status: entry.status ?? null,
  }
}

function buildKnowledgeRoot({ artifactsRoot, targetClass, targetIdentity, targetVersion }) {
  return path.join(
    path.resolve(artifactsRoot),
    'knowledge',
    targetClass,
    targetIdentity,
    targetVersion,
  )
}

async function readOptionalValidatedJson(filePath, validate) {
  try {
    return validate(JSON.parse(await readFile(filePath, 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

function assertMatchingCompanion({
  name,
  indexTargetId,
  indexVersion,
  companionTargetId,
  companionVersion,
  indexEntries,
  companionEntries,
  normalizeEntry,
}) {
  const sameTarget = indexTargetId === companionTargetId && indexVersion === companionVersion
  const sameEntries = JSON.stringify(indexEntries.map(normalizeEntry)) === JSON.stringify(companionEntries.map(normalizeEntry))
  if (sameTarget && sameEntries) {
    return
  }
  throw new Error(`Layer C ${name} companion mismatch: target knowledge index and companion file diverge.`)
}

function normalizeWorkflowEntry(entry = {}) {
  return {
    workflow_id: entry.workflow_id ?? null,
    title: entry.title ?? null,
    summary: entry.summary ?? null,
    step_ids: Array.isArray(entry.step_ids) ? [...entry.step_ids] : [],
  }
}

function normalizeDesignHypothesisEntry(entry = {}) {
  return {
    hypothesis_id: entry.hypothesis_id ?? null,
    title: entry.title ?? null,
    summary: entry.summary ?? null,
  }
}

function assertMatchingRequestedPath({ name, artifactTargetId, artifactVersion, targetIdentity, targetVersion }) {
  if (artifactTargetId === targetIdentity && artifactVersion === targetVersion) {
    return
  }
  throw new Error(`Layer C ${name} metadata mismatch: target_id/version do not match the requested path.`)
}

export async function readTargetKnowledgeArtifacts({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
  requireIndex = true,
  includeWorkflow = true,
  includeDesignHypotheses = true,
}) {
  const knowledgeRoot = buildKnowledgeRoot({ artifactsRoot, targetClass, targetIdentity, targetVersion })
  const indexFilePath = path.join(knowledgeRoot, 'target-knowledge-index.json')
  const workflowFilePath = path.join(knowledgeRoot, 'target-workflow-model.json')
  const designFilePath = path.join(knowledgeRoot, 'target-design-hypotheses.json')
  const index = requireIndex
    ? validateTargetKnowledgeIndex(JSON.parse(await readFile(indexFilePath, 'utf8')))
    : await readOptionalValidatedJson(indexFilePath, validateTargetKnowledgeIndex)
  const workflowModel = includeWorkflow
    ? await readOptionalValidatedJson(workflowFilePath, validateTargetWorkflowModel)
    : null
  const designHypotheses = includeDesignHypotheses
    ? await readOptionalValidatedJson(designFilePath, validateTargetDesignHypotheses)
    : null

  if (index) {
    assertMatchingRequestedPath({
      name: 'target-knowledge-index',
      artifactTargetId: index.target_id,
      artifactVersion: index.version,
      targetIdentity,
      targetVersion,
    })
  }

  if (index && workflowModel) {
    assertMatchingRequestedPath({
      name: 'workflow-model',
      artifactTargetId: workflowModel.target_id,
      artifactVersion: workflowModel.version,
      targetIdentity,
      targetVersion,
    })
    assertMatchingCompanion({
      name: 'workflow-model',
      indexTargetId: index.target_id,
      indexVersion: index.version,
      companionTargetId: workflowModel.target_id,
      companionVersion: workflowModel.version,
      indexEntries: index.workflows,
      companionEntries: workflowModel.workflows,
      normalizeEntry: normalizeWorkflowEntry,
    })
  }

  if (workflowModel && !index) {
    assertMatchingRequestedPath({
      name: 'workflow-model',
      artifactTargetId: workflowModel.target_id,
      artifactVersion: workflowModel.version,
      targetIdentity,
      targetVersion,
    })
  }

  if (index && designHypotheses) {
    assertMatchingRequestedPath({
      name: 'design-hypotheses',
      artifactTargetId: designHypotheses.target_id,
      artifactVersion: designHypotheses.version,
      targetIdentity,
      targetVersion,
    })
    assertMatchingCompanion({
      name: 'design-hypotheses',
      indexTargetId: index.target_id,
      indexVersion: index.version,
      companionTargetId: designHypotheses.target_id,
      companionVersion: designHypotheses.version,
      indexEntries: index.design_hypotheses,
      companionEntries: designHypotheses.design_hypotheses,
      normalizeEntry: normalizeDesignHypothesisEntry,
    })
  }

  if (designHypotheses && !index) {
    assertMatchingRequestedPath({
      name: 'design-hypotheses',
      artifactTargetId: designHypotheses.target_id,
      artifactVersion: designHypotheses.version,
      targetIdentity,
      targetVersion,
    })
  }

  return {
    knowledgeRoot,
    indexFilePath,
    workflowFilePath,
    designFilePath,
    index,
    workflowModel,
    designHypotheses,
  }
}

export async function readTargetKnowledgeSummary({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
}) {
  const { index, indexFilePath } = await readTargetKnowledgeArtifacts({
    artifactsRoot,
    targetClass,
    targetIdentity,
    targetVersion,
  })
  const criticalFindings = index.findings
    .filter((entry) => entry.blast_radius === 'critical')
    .map(toSummaryFinding)
  const recurringFindings = index.findings
    .filter((entry) => entry.cross_run_recurrence > 1)
    .map(toSummaryFinding)
  const highPriorityFindings = index.findings
    .filter((entry) => entry.blast_radius === 'critical' || entry.cross_run_recurrence > 1)
    .map(toSummaryFinding)

  return {
    uri: `openreverse://knowledge/${targetClass}/${targetIdentity}/${targetVersion}/summary`,
    mimeType: 'application/json',
    filePath: indexFilePath,
    contents: {
      target_class: targetClass,
      target_identity: targetIdentity,
      target_version: targetVersion,
      target_id: index.target_id,
      version: index.version,
      finding_count: index.findings.length,
      workflow_count: index.workflows.length,
      design_hypothesis_count: index.design_hypotheses.length,
      status_counts: summarizeStatusCounts(index.findings),
      critical_findings: criticalFindings,
      recurring_findings: recurringFindings,
      high_priority_findings: highPriorityFindings,
      workflow_summaries: index.workflows.map(toWorkflowSummary),
      design_hypothesis_summaries: index.design_hypotheses.map(toDesignHypothesisSummary),
    },
  }
}
