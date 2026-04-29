import { z } from 'zod'
import {
  discoveryFindingSchema,
  currentCoverageViewSchema,
  currentDiscoveryFindingsViewSchema,
  currentGraphDeltaViewSchema,
  currentVerificationViewSchema,
} from '../../evidence/ledgers/ledger-contracts.mjs'
import { networkProxyPathDescriptorSchema } from '../../mcp/contracts/network-mcp-schemas.mjs'
import {
  ingressProviderProbeSchema,
  networkIngressSchema,
} from './network-ingress-contract.mjs'
import {
  proxyIngressStatusSchema,
  targetActionabilitySchema,
} from './proxy-ingress-prerequisite-contract.mjs'

export const objectiveFamilies = [
  'initial_mapping',
  'bounded_flow_probe',
  'free_explore_slice',
  'modal_probe',
]

export const laneNames = ['uia', 'cua']

export const sessionDiscoveryModelSections = [
  'surface_findings',
  'interaction_findings',
  'candidate_claims',
  'claim_states',
  'capability_hypotheses',
  'workflow_hypotheses',
  'state_hypotheses',
  'open_questions',
  'contradictions',
  'next_probe_candidates',
]

export const sessionDiscoveryCandidateClaimStatuses = [
  'candidate',
  'observed',
  'reproduced',
  'verified',
  'contradicted',
  'satisfied',
  'insufficient-evidence',
  'escalate',
]

export const sessionDiscoveryCandidateClaimMaturities = [
  'candidate',
  'observed',
  'reproduced',
  'verified',
  'contradicted',
]

export const sessionDiscoveryClaimStatuses = [
  'satisfied',
  'contradicted',
  'insufficient-evidence',
  'escalate',
]

export const sessionDiscoveryCapabilityHypothesisStatuses = [
  'observed',
  'partially_verified',
  'verified',
  'contradicted',
  'blocked',
]

export const sessionDiscoveryWorkflowHypothesisMaturities = [
  'seeded',
  'observed',
  'partially_verified',
]

export const sessionDiscoveryStateHypothesisMaturities = [
  'observed',
  'reproduced',
  'verified',
  'contradicted',
  'needs_followup',
]

const targetHintSchema = z.object({
  process_name: z.string().optional(),
  window_title: z.string().optional(),
  target_description: z.string().optional(),
}).strict()

const objectiveSketchSchema = z.object({
  objective_family: z.string(),
  summary: z.string(),
}).strict()

const budgetSchema = z.object({
  max_steps: z.number().int().positive().optional(),
  max_idle_revisits: z.number().int().min(0).optional(),
}).strict()

const arbitraryObjectSchema = z.object({}).passthrough()

const sessionDiscoveryCandidateClaimSchema = z.object({
  claim_id: z.string(),
  source_finding_ids: z.array(z.string()),
  status: z.enum(sessionDiscoveryCandidateClaimStatuses),
  maturity: z.enum(sessionDiscoveryCandidateClaimMaturities),
  summary: z.string(),
}).strict()

const sessionDiscoveryClaimStateSchema = z.object({
  claim_id: z.string(),
  status: z.enum(sessionDiscoveryClaimStatuses),
  claim_level: z.string(),
  confidence: z.number(),
  evidence_refs: z.array(z.string()),
  rationale: z.string(),
  issues: z.array(z.string()),
  followup_probes: z.array(z.string()),
}).strict()

const sessionDiscoveryCapabilityHypothesisSchema = z.object({
  capability_id: z.string(),
  source_finding_ids: z.array(z.string()),
  source_claim_ids: z.array(z.string()),
  status: z.enum(sessionDiscoveryCapabilityHypothesisStatuses),
  maturity: z.enum(sessionDiscoveryCapabilityHypothesisStatuses),
  summary: z.string(),
}).strict()

const sessionDiscoveryWorkflowHypothesisSchema = z.object({
  workflow_id: z.string(),
  summary: z.string(),
  source: z.string(),
  source_finding_ids: z.array(z.string()),
  maturity: z.enum(sessionDiscoveryWorkflowHypothesisMaturities),
}).strict()

const sessionDiscoveryStateHypothesisSchema = z.object({
  state_id: z.string(),
  summary: z.string(),
  source_finding_ids: z.array(z.string()),
  maturity: z.enum(sessionDiscoveryStateHypothesisMaturities),
}).strict()

const sessionDiscoveryOpenQuestionSchema = z.object({
  question_id: z.string(),
  question: z.string(),
  source_finding_id: z.string(),
}).strict()

const sessionDiscoveryNextProbeCandidateSchema = z.object({
  probe_id: z.string(),
  summary: z.string(),
  probe_kind: z.enum(['prerequisite_probe', 'verification_probe', 'exploration_probe']).optional(),
  blocked_goal: z.string().optional(),
  unblocks_lane: z.string().optional(),
  blocker_reason_codes: z.array(z.string()).optional(),
  execution_owner: z.enum(['horse_target_side', 'runtime_network_provider']).optional(),
  execution_channel: z.enum(['target_surface', 'network_provider_runtime']).optional(),
  runtime_action_class: z.string().optional(),
  target_surface_class: z.string().optional(),
  probe_template: z.string().optional(),
  expected_observation: z.string().optional(),
  configuration_value: arbitraryObjectSchema.optional(),
  configuration_value_ref: z.string().optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  source_claim_id: z.string().optional(),
  source_finding_id: z.string().optional(),
}).strict()

export const sessionDiscoveryModelSchema = z.object({
  session_id: z.string(),
  pack_id: z.string().nullable(),
  target_hint: targetHintSchema.nullable(),
  objective_sketch: objectiveSketchSchema.nullable(),
  budget: budgetSchema.nullable(),
  surface_findings: z.array(discoveryFindingSchema),
  interaction_findings: z.array(discoveryFindingSchema),
  candidate_claims: z.array(sessionDiscoveryCandidateClaimSchema),
  claim_states: z.array(sessionDiscoveryClaimStateSchema),
  capability_hypotheses: z.array(sessionDiscoveryCapabilityHypothesisSchema),
  workflow_hypotheses: z.array(sessionDiscoveryWorkflowHypothesisSchema),
  state_hypotheses: z.array(sessionDiscoveryStateHypothesisSchema),
  open_questions: z.array(sessionDiscoveryOpenQuestionSchema),
  contradictions: z.array(discoveryFindingSchema),
  network_ingress_ref: z.string(),
  network_ingress_summary: networkIngressSchema.nullable().optional(),
  next_probe_candidates: z.array(sessionDiscoveryNextProbeCandidateSchema),
  section_names: z.array(z.enum(sessionDiscoveryModelSections)),
}).strict()

export const discoverySessionSummarySchema = z.object({
  session_id: z.string(),
  provider_kind: z.string(),
  route_id: z.string(),
  stop_reason: z.string(),
  runtime_stop_reason: z.string().nullable().optional(),
  state_count: z.number().int().min(0),
  transition_count: z.number().int().min(0),
  remaining_frontier_count: z.number().int().min(0),
  route_diagnostic_count: z.number().int().min(0),
  turn_count: z.number().int().min(0),
  online_discovery_status: z.string(),
  reconciliation_status: z.string(),
  prehook_decision_count: z.number().int().min(0).optional(),
  blocked_action_count: z.number().int().min(0).optional(),
})

export const discoveryStateRegistryViewSchema = z.object({
  session_id: z.string(),
  state_count: z.number().int().min(0),
  states: z.array(z.object({}).passthrough()),
})

export const discoveryFrontierViewSchema = z.object({
  session_id: z.string(),
  remaining: z.array(z.object({}).passthrough()),
})

export const discoveryTransitionsViewSchema = z.object({
  session_id: z.string(),
  transitions: z.array(z.object({}).passthrough()),
})

export const hypothesisEntrySchema = z.object({
  hypothesis_id: z.string(),
  summary: z.string(),
  evidence_refs: z.array(z.string()),
  transition_refs: z.array(z.string()),
  source_kind: z.string(),
  intermediate_ref: z.string(),
})

export const hypothesisSetSchema = z.object({
  session_id: z.string(),
  entries: z.array(hypothesisEntrySchema),
})

export const contradictionEntrySchema = z.object({
  contradiction_id: z.string(),
  summary: z.string(),
  evidence_refs: z.array(z.string()),
  related_claim_ids: z.array(z.string()),
  source_kind: z.string(),
})

export const contradictionSetSchema = z.object({
  session_id: z.string(),
  entries: z.array(contradictionEntrySchema),
})

export const openQuestionEntrySchema = z.object({
  question_id: z.string(),
  question: z.string(),
  evidence_refs: z.array(z.string()),
  transition_refs: z.array(z.string()),
  source_kind: z.string(),
})

export const openQuestionSetSchema = z.object({
  session_id: z.string(),
  entries: z.array(openQuestionEntrySchema),
})

export const stateFamilyEntrySchema = z.object({
  state_family_id: z.string(),
  summary: z.string(),
  observation_refs: z.array(z.string()),
  evidence_refs: z.array(z.string()),
})

export const stateFamiliesSchema = z.object({
  session_id: z.string(),
  entries: z.array(stateFamilyEntrySchema),
})

export const transitionMotifEntrySchema = z.object({
  transition_motif_id: z.string(),
  summary: z.string(),
  transition_refs: z.array(z.string()),
  evidence_refs: z.array(z.string()),
  action_refs: z.array(z.string()),
  verification_outcomes: z.array(z.string()),
})

export const transitionMotifsSchema = z.object({
  session_id: z.string(),
  entries: z.array(transitionMotifEntrySchema),
})

export const workflowSkeletonCheckpointSchema = z.object({
  checkpoint_id: z.string(),
  summary: z.string(),
  required_claim_ids: z.array(z.string()),
  transition_refs: z.array(z.string()),
  evidence_refs: z.array(z.string()),
  finding_ids: z.array(z.string()),
})

export const workflowSkeletonSchema = z.object({
  session_id: z.string(),
  workflow_id: z.string().nullable(),
  pack_id: z.string().nullable(),
  checkpoints: z.array(workflowSkeletonCheckpointSchema),
})

export const protocolClusterEntrySchema = z.object({
  protocol_cluster_id: z.string(),
  summary: z.string(),
  related_capability_ids: z.array(z.string()),
  evidence_refs: z.array(z.string()),
  transition_refs: z.array(z.string()),
  source_finding_ids: z.array(z.string()),
})

export const protocolClustersSchema = z.object({
  session_id: z.string(),
  entries: z.array(protocolClusterEntrySchema),
})

const laneStatusEntrySchema = z.object({
  state: z.string(),
  reason_codes: z.array(z.string()),
  source: z.string(),
}).strict()

export const startupFailureSchema = z.object({
  session_id: z.string(),
  stage: z.string(),
  reason_code: z.string(),
  summary: z.string(),
  retryable: z.boolean(),
  cause: z.object({
    name: z.string().nullable().optional(),
    message: z.string(),
  }).strict(),
  preflight_ref: z.string().optional(),
  phase_ref: z.string().optional(),
  created_at: z.string(),
}).strict()

function currentSessionViewSchema(contentsSchema) {
  return z.object({
    ref: z.string(),
    present: z.boolean(),
    contents: contentsSchema,
  })
}

export const readBeforeActSnapshotSchema = z.object({
  session_id: z.string(),
  pack_id: z.string().nullable().optional(),
  catalog_id: z.string().nullable().optional(),
  workflow_family_id: z.string().nullable().optional(),
  session_mode: z.string().nullable().optional(),
  resume_context_present: z.boolean(),
  read_order: z.array(z.string()),
  reads: z.object({
    pinned_verification_surface_view: z.object({
      ref: z.string(),
      catalog_id: z.string().nullable().optional(),
      target_class: z.string().nullable().optional(),
      claim_ids: z.array(z.string()),
    }),
    workflow_family_contract: z.object({
      ref: z.string(),
      workflow_family_id: z.string().nullable().optional(),
      entry_lane: z.string().nullable().optional(),
      default_probe_ids: z.array(z.string()),
      required_claim_ids: z.array(z.string()),
      allowed_lanes: z.array(z.string()),
      high_priority_finding_kinds: z.array(z.string()),
      review_trigger_policy: z.object({}).passthrough(),
      stop_conditions: z.array(z.string()),
      finalize_conditions: z.array(z.string()),
      deferred_conditions: z.array(z.string()),
    }),
    pinned_knowledge_snapshot_view: z.object({
      ref: z.string(),
      status: z.string(),
      finding_count: z.number().int().min(0),
      workflow_count: z.number().int().min(0),
      design_hypothesis_count: z.number().int().min(0),
      critical_findings: z.array(z.object({}).passthrough()),
      recurring_findings: z.array(z.object({}).passthrough()),
    }),
    runtime_preflight: z.object({
      ref: z.string(),
      status: z.string(),
      has_client: z.boolean().nullable().optional(),
      has_cua_provider: z.boolean().nullable().optional(),
      has_observe_impl: z.boolean().nullable().optional(),
      has_execute_impl: z.boolean().nullable().optional(),
      uia_probe_status: z.string().optional(),
      uia_probe_reason_code: z.string().nullable().optional(),
      uia_probe_stage_id: z.string().nullable().optional(),
      uia_probe_stage_kind: z.string().nullable().optional(),
      uia_probe_timeout_ms: z.number().int().positive().nullable().optional(),
      cua_probe_status: z.string().optional(),
      cua_probe_reason_code: z.string().nullable().optional(),
      cua_probe_stage_id: z.string().nullable().optional(),
      cua_probe_stage_kind: z.string().nullable().optional(),
      cua_probe_timeout_ms: z.number().int().positive().nullable().optional(),
      target_window_probe_status: z.string().optional(),
      target_window_probe_reason_code: z.string().nullable().optional(),
      target_window_probe_stage_id: z.string().nullable().optional(),
      target_window_probe_stage_kind: z.string().nullable().optional(),
      target_window_probe_timeout_ms: z.number().int().positive().nullable().optional(),
      network_probe_status: z.string().optional(),
      network_probe_reason_code: z.string().nullable().optional(),
      network_probe_stage_id: z.string().nullable().optional(),
      network_probe_stage_kind: z.string().nullable().optional(),
      network_probe_timeout_ms: z.number().int().positive().nullable().optional(),
      worker_endpoint: z.string().nullable().optional(),
      proxy_path: networkProxyPathDescriptorSchema.nullable().optional(),
      network_ingress: networkIngressSchema.optional(),
      ingress_provider_probe: ingressProviderProbeSchema.optional(),
      proxy_ingress: proxyIngressStatusSchema.optional(),
    }),
    network_ingress: z.object({
      ref: z.string(),
      present: z.boolean(),
      contents: networkIngressSchema.nullable(),
    }).strict(),
    entry_lane_runtime_config: z.object({
      ref: z.string(),
      entry_lane: z.string().nullable().optional(),
      lane_selection_mode: z.string(),
      allowed_lanes: z.array(z.string()),
      runtime_state: z.string(),
      blocking_reasons: z.array(z.string()),
      lane_status: z.object({
        uia: laneStatusEntrySchema,
        cua: laneStatusEntrySchema,
      }).strict(),
      observe_adapter_ready: z.boolean(),
      execute_adapter_ready: z.boolean(),
      client_available: z.boolean(),
      cua_provider_available: z.boolean(),
    }),
    target_actionability: targetActionabilitySchema,
    current_session_views: z.object({
      current_verification_view: currentSessionViewSchema(currentVerificationViewSchema),
      current_discovery_findings_view: currentSessionViewSchema(currentDiscoveryFindingsViewSchema),
      current_coverage_view: currentSessionViewSchema(currentCoverageViewSchema),
      current_graph_delta_view: currentSessionViewSchema(currentGraphDeltaViewSchema),
      hypothesis_set: currentSessionViewSchema(hypothesisSetSchema),
      contradiction_set: currentSessionViewSchema(contradictionSetSchema),
      open_question_set: currentSessionViewSchema(openQuestionSetSchema),
      state_families: currentSessionViewSchema(stateFamiliesSchema),
      transition_motifs: currentSessionViewSchema(transitionMotifsSchema),
      workflow_skeleton: currentSessionViewSchema(workflowSkeletonSchema),
      protocol_clusters: currentSessionViewSchema(protocolClustersSchema),
    }),
  }),
})

export function validateDiscoverySessionSummary(value) {
  return discoverySessionSummarySchema.parse(value)
}

export function validateDiscoveryStateRegistryView(value) {
  return discoveryStateRegistryViewSchema.parse(value)
}

export function validateDiscoveryFrontierView(value) {
  return discoveryFrontierViewSchema.parse(value)
}

export function validateDiscoveryTransitionsView(value) {
  return discoveryTransitionsViewSchema.parse(value)
}

export function validateSessionDiscoveryModel(value) {
  return sessionDiscoveryModelSchema.parse(value)
}

export function validateHypothesisSet(value) {
  return hypothesisSetSchema.parse(value)
}

export function validateContradictionSet(value) {
  return contradictionSetSchema.parse(value)
}

export function validateOpenQuestionSet(value) {
  return openQuestionSetSchema.parse(value)
}

export function validateStateFamilies(value) {
  return stateFamiliesSchema.parse(value)
}

export function validateTransitionMotifs(value) {
  return transitionMotifsSchema.parse(value)
}

export function validateWorkflowSkeleton(value) {
  return workflowSkeletonSchema.parse(value)
}

export function validateProtocolClusters(value) {
  return protocolClustersSchema.parse(value)
}

export function validateStartupFailure(value) {
  return startupFailureSchema.parse(value)
}

export function validateReadBeforeActSnapshot(value) {
  return readBeforeActSnapshotSchema.parse(value)
}
