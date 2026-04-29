import { z } from 'zod'
import { routeDiagnosticSchema } from '../../mcp/contracts/route-diagnostic-contract.mjs'

const evidenceSchema = z.object({
  id: z.string(),
  kind: z.string(),
  summary: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
})

const transitionSchema = z.object({
  transition_id: z.string(),
  kind: z.string(),
  summary: z.string(),
  evidence_refs: z.array(z.string()),
})

const workflowVerifySchema = z.object({
  claimResults: z.array(z.unknown()),
  reviewAssessments: z.array(z.unknown()),
  disposition: z.object({
    outcome: z.string(),
    summary: z.string(),
    required_claims: z.array(z.string()),
    satisfied_claims: z.array(z.string()),
    unsatisfied_claims: z.array(z.string()),
  }).passthrough(),
})

const coverageSchema = z.object({
  requiredClaims: z.array(z.string()),
  satisfiedClaims: z.array(z.string()),
  unsatisfiedClaims: z.array(z.string()),
  proposedRoutes: z.array(z.unknown()),
  observedCapabilities: z.array(z.string()).optional(),
})

const operationalSchema = z.object({
  providerKind: z.string(),
  routeGapCount: z.number(),
  routeDiagnosticCount: z.number(),
  routeReasonCodes: z.array(z.string()),
  eventCount: z.number(),
  evidenceKinds: z.array(z.string()),
  stateFamilyCount: z.number().optional(),
  stateFamilyRefs: z.array(z.string()).optional(),
  transitionMotifCount: z.number().optional(),
  transitionMotifRefs: z.array(z.string()).optional(),
  workflowSkeletonRef: z.string().nullable().optional(),
  workflowCheckpointCount: z.number().optional(),
  protocolClusterCount: z.number().optional(),
  protocolClusterRefs: z.array(z.string()).optional(),
})

const hypothesisSchema = z.object({
  hypothesis_id: z.string(),
  summary: z.string(),
  evidence_refs: z.array(z.string()).optional(),
}).passthrough()

const sixLayerBundleSchema = z.object({
  metadata: z.object({
    timestamp: z.string(),
    provider_kind: z.string(),
    artifact_count: z.number(),
    route_diagnostic_count: z.number(),
  }),
  layers: z.object({
    L0_Log: z.array(evidenceSchema),
    L1_Transitions: z.array(transitionSchema),
    L2_WorkflowVerify: z.array(workflowVerifySchema),
    L3_Coverage: z.array(coverageSchema),
    L4_Operational: z.array(operationalSchema),
    L5_Hypothesis: z.array(hypothesisSchema),
  }),
})

function isRecoveredRouteDiagnostic(entry = {}) {
  if (entry?.category === 'uia-fallback') {
    return entry?.fallback_outcome === 'recovered'
  }
  return entry?.outcome === 'recovered'
}

function summarizeRouteDiagnosticEvidence(entry = {}) {
  if (entry?.category === 'uia-fallback') {
    return `${entry.primary_provider} -> ${entry.fallback_provider} (${entry.reason_code})`
  }
  return `${entry.primary_provider} (${entry.reason_code})`
}

function summarizeRouteDiagnosticHypothesis(entry = {}) {
  switch (entry?.category) {
    case 'uia-fallback':
      return `Fallback did not recover from ${entry.reason_code}.`
    case 'lane-verdict':
      return `Requested lane ${entry.primary_provider} was not usable: ${entry.reason_code}.`
    case 'prehook-refusal':
      return `Pre-hook prevented execution: ${entry.reason_code}.`
    case 'broker-health':
      return `Broker health was not usable: ${entry.reason_code}.`
    default:
      return `Route diagnostic recorded ${entry.reason_code}.`
  }
}

function diagnosticsToEvidence(routeDiagnostics = []) {
  return routeDiagnostics.map((entry) => ({
    id: entry.route_id,
    kind: 'route-diagnostic',
    summary: summarizeRouteDiagnosticEvidence(entry),
    details: entry,
  }))
}

function deriveTransitions(evidence, routeDiagnostics = []) {
  return [
    ...evidence
      .filter((entry) => ['action-trace', 'execute_action', 'verify_postcondition', 'state-transition'].includes(entry.kind))
      .map((entry) => ({
        transition_id: entry.details?.transition_id ?? entry.id,
        kind: entry.kind,
        summary: entry.summary,
        evidence_refs: entry.details?.evidence_refs ?? [entry.id],
      })),
    ...routeDiagnostics
      .filter((entry) => entry.category === 'uia-fallback')
      .map((entry) => ({
        transition_id: entry.route_id,
        kind: 'fallback-transition',
        summary: `${entry.reason_code} triggered ${entry.fallback_provider}`,
        evidence_refs: entry.evidence_refs ?? [],
      })),
  ]
}

function deriveHypotheses(routeGaps = [], routeDiagnostics = []) {
  const failedDiagnostics = routeDiagnostics.filter((entry) => !isRecoveredRouteDiagnostic(entry))
  if (routeGaps.length === 0 && failedDiagnostics.length === 0) {
    return [
      {
        hypothesis_id: 'workflow-stable',
        summary: 'No unresolved route gaps were detected in the current verification run.',
      },
    ]
  }

  return [
    ...routeGaps.map((gap, index) => ({
      hypothesis_id: `gap-hypothesis-${index + 1}`,
      summary: gap.summary,
      evidence_refs: gap.evidence_refs ?? [],
    })),
    ...failedDiagnostics.map((entry, index) => ({
      hypothesis_id: entry.category === 'uia-fallback'
        ? `fallback-hypothesis-${index + 1}`
        : `route-diagnostic-hypothesis-${index + 1}`,
      summary: summarizeRouteDiagnosticHypothesis(entry),
      evidence_refs: entry.evidence_refs ?? [],
    })),
  ]
}

function deriveDiscoveryHypotheses(discoveryFindings = []) {
  return discoveryFindings.map((finding) => ({
    hypothesis_id: finding.finding_id,
    summary: finding.summary,
    evidence_refs: Array.isArray(finding.evidence_refs) ? finding.evidence_refs : [],
  }))
}

function deriveObservedCapabilities(discoveryFindings = []) {
  return [...new Set(
    discoveryFindings.flatMap((finding) => Array.isArray(finding.related_capability_ids) ? finding.related_capability_ids : [])
  )]
}

function buildIntermediateOperationalProjection(synthesisIntermediates) {
  const stateFamilyEntries = synthesisIntermediates?.state_families?.entries ?? []
  const transitionMotifEntries = synthesisIntermediates?.transition_motifs?.entries ?? []
  const workflowSkeleton = synthesisIntermediates?.workflow_skeleton ?? null
  const protocolClusterEntries = synthesisIntermediates?.protocol_clusters?.entries ?? []

  return {
    stateFamilyCount: stateFamilyEntries.length,
    stateFamilyRefs: stateFamilyEntries.map((entry) => `checkpoints/state-families.json#${entry.state_family_id}`),
    transitionMotifCount: transitionMotifEntries.length,
    transitionMotifRefs: transitionMotifEntries.map((entry) => `checkpoints/transition-motifs.json#${entry.transition_motif_id}`),
    workflowSkeletonRef: workflowSkeleton ? 'checkpoints/workflow-skeleton.json' : null,
    workflowCheckpointCount: Array.isArray(workflowSkeleton?.checkpoints) ? workflowSkeleton.checkpoints.length : 0,
    protocolClusterCount: protocolClusterEntries.length,
    protocolClusterRefs: protocolClusterEntries.map((entry) => `checkpoints/protocol-clusters.json#${entry.protocol_cluster_id}`),
  }
}

function buildIntermediateHypothesisProjection(synthesisIntermediates) {
  const stateFamilyEntries = synthesisIntermediates?.state_families?.entries ?? []
  const transitionMotifEntries = synthesisIntermediates?.transition_motifs?.entries ?? []
  const workflowSkeleton = synthesisIntermediates?.workflow_skeleton ?? null
  const protocolClusterEntries = synthesisIntermediates?.protocol_clusters?.entries ?? []

  const workflowCheckpointEntries = Array.isArray(workflowSkeleton?.checkpoints)
    ? workflowSkeleton.checkpoints
    : []
  const workflowTransitionRefs = [...new Set(
    workflowCheckpointEntries.flatMap((checkpoint) => checkpoint.transition_refs ?? [])
  )]
  const workflowEvidenceRefs = [...new Set(
    workflowCheckpointEntries.flatMap((checkpoint) => checkpoint.evidence_refs ?? [])
  )]
  const workflowCheckpointIds = workflowCheckpointEntries
    .map((checkpoint) => checkpoint.checkpoint_id)
    .filter((checkpointId) => typeof checkpointId === 'string' && checkpointId.length > 0)
  const workflowIdentity = workflowSkeleton?.workflow_id
    ?? workflowSkeleton?.session_id
    ?? 'session'

  return [
    ...stateFamilyEntries.map((entry) => ({
      hypothesis_id: entry.state_family_id,
      summary: entry.summary,
      evidence_refs: entry.evidence_refs ?? [],
      observation_refs: entry.observation_refs ?? [],
      source_kind: 'state-family',
      intermediate_ref: `checkpoints/state-families.json#${entry.state_family_id}`,
    })),
    ...transitionMotifEntries.map((entry) => ({
      hypothesis_id: entry.transition_motif_id,
      summary: entry.summary,
      evidence_refs: entry.evidence_refs ?? [],
      transition_refs: entry.transition_refs ?? [],
      action_refs: entry.action_refs ?? [],
      verification_outcomes: entry.verification_outcomes ?? [],
      source_kind: 'transition-motif',
      intermediate_ref: `checkpoints/transition-motifs.json#${entry.transition_motif_id}`,
    })),
    ...(workflowSkeleton ? [{
      hypothesis_id: `workflow-skeleton-${workflowIdentity}`,
      summary: workflowCheckpointEntries[0]?.summary
        ?? `Session-local workflow skeleton for ${workflowIdentity}.`,
      evidence_refs: workflowEvidenceRefs,
      transition_refs: workflowTransitionRefs,
      checkpoint_ids: workflowCheckpointIds,
      workflow_id: workflowSkeleton.workflow_id ?? null,
      pack_id: workflowSkeleton.pack_id ?? null,
      source_kind: 'workflow-skeleton',
      intermediate_ref: 'checkpoints/workflow-skeleton.json',
    }] : []),
    ...protocolClusterEntries.map((entry) => ({
      hypothesis_id: entry.protocol_cluster_id,
      summary: entry.summary,
      evidence_refs: entry.evidence_refs ?? [],
      transition_refs: entry.transition_refs ?? [],
      related_capability_ids: entry.related_capability_ids ?? [],
      source_finding_ids: entry.source_finding_ids ?? [],
      source_kind: 'protocol-cluster',
      intermediate_ref: `checkpoints/protocol-clusters.json#${entry.protocol_cluster_id}`,
    })),
  ]
}

function dedupeHypotheses(entries = []) {
  const seen = new Set()
  return entries.filter((entry) => {
    const key = entry.intermediate_ref ?? entry.hypothesis_id
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

export function aggregateEvidence(input) {
  const payload = Array.isArray(input) ? { evidence: input } : input
  const evidence = payload.evidence ?? []
  const claimResults = payload.claimResults ?? []
  const reviewAssessments = payload.reviewAssessments ?? []
  const disposition = payload.disposition ?? {
    outcome: 'inconclusive',
    summary: 'No disposition provided.',
    required_claims: [],
    satisfied_claims: [],
    unsatisfied_claims: [],
  }
  const routeGaps = payload.routeGaps ?? []
  const routeDiagnostics = payload.routeDiagnostics ?? []
  const proposedRoutes = payload.proposedRoutes ?? []
  const eventLog = payload.eventLog ?? []
  const discoveryFindings = payload.discoveryFindings ?? []
  const synthesisIntermediates = payload.synthesisIntermediates ?? null

  routeDiagnosticSchema.array().parse(routeDiagnostics)
  const evidenceWithDiagnostics = [...evidence, ...diagnosticsToEvidence(routeDiagnostics)]
  const discoveryHypotheses = deriveDiscoveryHypotheses(discoveryFindings)
  const baseHypothesisEntries = synthesisIntermediates?.hypothesis_set?.entries
    ?? [
      ...deriveHypotheses(routeGaps, routeDiagnostics),
      ...discoveryHypotheses,
    ]
  const hypothesisEntries = dedupeHypotheses([
    ...baseHypothesisEntries,
    ...buildIntermediateHypothesisProjection(synthesisIntermediates),
  ])
  const intermediateOperationalProjection = buildIntermediateOperationalProjection(synthesisIntermediates)

  const candidate = {
    metadata: {
      timestamp: new Date().toISOString(),
      provider_kind: payload.providerKind ?? 'unknown',
      artifact_count: Array.isArray(payload.artifacts) ? payload.artifacts.length : 0,
      route_diagnostic_count: routeDiagnostics.length,
    },
    layers: {
      L0_Log: evidenceWithDiagnostics,
      L1_Transitions: deriveTransitions(evidence, routeDiagnostics),
      L2_WorkflowVerify: [
        {
          claimResults,
          reviewAssessments,
          disposition,
        },
      ],
      L3_Coverage: [
        {
          requiredClaims: disposition.required_claims ?? [],
          satisfiedClaims: disposition.satisfied_claims ?? [],
          unsatisfiedClaims: disposition.unsatisfied_claims ?? [],
          proposedRoutes,
          observedCapabilities: deriveObservedCapabilities(discoveryFindings),
        },
      ],
      L4_Operational: [
        {
          providerKind: payload.providerKind ?? 'unknown',
          routeGapCount: routeGaps.length,
          routeDiagnosticCount: routeDiagnostics.length,
          routeReasonCodes: [...new Set(routeDiagnostics.map((entry) => entry.reason_code))],
          eventCount: eventLog.length,
          evidenceKinds: [...new Set(evidenceWithDiagnostics.map((entry) => entry.kind))],
          ...intermediateOperationalProjection,
        },
      ],
      L5_Hypothesis: [
        ...hypothesisEntries,
      ],
    },
  }

  const parsed = sixLayerBundleSchema.safeParse(candidate)
  if (!parsed.success) {
    throw new Error(`Invalid six-layer bundle: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
  }

  return parsed.data
}
