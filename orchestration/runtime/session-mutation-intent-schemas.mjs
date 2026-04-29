import { z } from 'zod'
import { objectiveFamilies } from './target-agnostic-discovery-contracts.mjs'
import {
  externalManagedProviderKinds,
  ingressProviderProbeSchema,
  networkIngressKinds,
  networkIngressSchema,
} from './network-ingress-contract.mjs'
import { proxyIngressStatusSchema } from './proxy-ingress-prerequisite-contract.mjs'
import { networkProxyPathDescriptorSchema } from '../../mcp/contracts/network-mcp-schemas.mjs'
import {
  targetDesignHypothesisEntrySchema,
  targetWorkflowEntrySchema,
} from '../../evidence/ledgers/ledger-contracts.mjs'

const evidenceItemSchema = z.object({
  id: z.string().optional(),
  kind: z.string().optional(),
  summary: z.string().optional(),
}).passthrough()

const arbitraryObjectSchema = z.object({}).passthrough()
const targetRefSchema = z.object({
  target_class: z.string(),
  target_identity: z.string(),
  target_version: z.string(),
}).strict()

const targetHintSchema = z.object({
  process_name: z.string().optional(),
  window_title: z.string().optional(),
  target_description: z.string().optional(),
}).strict().superRefine((value, ctx) => {
  if (!value.process_name && !value.window_title && !value.target_description) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['process_name'],
      message: 'target_hint requires at least one hint field.',
    })
  }
})

const objectiveSketchSchema = z.object({
  objective_family: z.enum(objectiveFamilies),
  summary: z.string(),
}).strict()

const budgetSchema = z.object({
  max_steps: z.number().int().positive().optional(),
  max_idle_revisits: z.number().int().positive().optional(),
}).strict()

const networkPrerequisitesSchema = z.object({
  requires_proxy_request_send_surface: z.boolean().optional(),
}).strict()

const externalManagedProviderHintsSchema = z.object({
  provider_kinds: z.array(z.enum(externalManagedProviderKinds)).optional(),
}).strict()

export const startSessionIntentSchema = z.object({
  workflow_id: z.string(),
  pack_id: z.string().optional(),
  catalog_id: z.string().optional(),
  workflow_family_id: z.string().optional(),
  entry_lane: z.string().optional(),
  session_mode: z.enum(['new_exploration', 'guided_verification', 'resume', 'compare']).optional(),
  target_hint: targetHintSchema.optional(),
  objective_sketch: objectiveSketchSchema.optional(),
  budget: budgetSchema.optional(),
  network_prerequisites: networkPrerequisitesSchema.optional(),
  accepted_ingress_families: z.array(z.enum(networkIngressKinds)).optional(),
  preferred_ingress_family: z.enum(networkIngressKinds).optional(),
  external_managed_provider_hints: externalManagedProviderHintsSchema.optional(),
  guidance_overlay_refs: z.array(z.string()).optional(),
  knowledge_ref: targetRefSchema.optional(),
  target_ref: targetRefSchema.optional(),
  target_id: z.string().optional(),
  target_identity: z.string().optional(),
  target_version: z.string().optional(),
  target_process: z.string().optional(),
  process_name: z.string().optional(),
  window_title: z.string().optional(),
  capture_lane: z.string().optional(),
  provider_mode: z.string().optional(),
  sandbox_root: z.string().optional(),
  target_path: z.string().optional(),
  max_steps: z.number().nullable().optional(),
  max_idle_revisits: z.number().nullable().optional(),
  target_window: arbitraryObjectSchema.optional(),
}).strict().superRefine((value, ctx) => {
  const targetWindow = value.target_window ?? {}
  if (
    !value.target_hint
    && !value.target_id
    && !value.target_identity
    && !value.target_process
    && !value.process_name
    && !targetWindow.process_name
    && !targetWindow.title
    && !targetWindow.window_title
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['target_hint'],
      message: 'openreverse_start_session requires at least one target hint.',
    })
  }
})

export const preflightIntentSchema = z.object({
  status: z.string(),
  has_client: z.boolean().optional(),
  has_cua_provider: z.boolean().optional(),
  has_observe_impl: z.boolean().optional(),
  has_execute_impl: z.boolean().optional(),
  uia_probe_status: z.string().optional(),
  uia_probe_reason_code: z.string().nullable().optional(),
  uia_probe_evidence_strength: z.string().nullable().optional(),
  uia_probe_stage_id: z.string().nullable().optional(),
  uia_probe_stage_kind: z.string().nullable().optional(),
  uia_probe_timeout_ms: z.number().int().positive().nullable().optional(),
  cua_probe_status: z.string().optional(),
  cua_probe_reason_code: z.string().nullable().optional(),
  cua_probe_evidence_strength: z.string().nullable().optional(),
  cua_probe_stage_id: z.string().nullable().optional(),
  cua_probe_stage_kind: z.string().nullable().optional(),
  cua_probe_timeout_ms: z.number().int().positive().nullable().optional(),
  target_window_probe_status: z.string().optional(),
  target_window_probe_reason_code: z.string().nullable().optional(),
  target_window_probe_evidence_strength: z.string().nullable().optional(),
  target_window_probe_stage_id: z.string().nullable().optional(),
  target_window_probe_stage_kind: z.string().nullable().optional(),
  target_window_probe_timeout_ms: z.number().int().positive().nullable().optional(),
  network_probe_status: z.string().optional(),
  network_probe_reason_code: z.string().nullable().optional(),
  network_probe_evidence_strength: z.string().nullable().optional(),
  network_probe_stage_id: z.string().nullable().optional(),
  network_probe_stage_kind: z.string().nullable().optional(),
  network_probe_timeout_ms: z.number().int().positive().nullable().optional(),
  has_cua_task_runner: z.boolean().optional(),
  has_network_capture: z.boolean().optional(),
  runtime_path: z.string().optional(),
  provider_kind: z.string().optional(),
  capture_lane: z.string().optional(),
  process_name: z.string().optional(),
  window_title: z.string().optional(),
  sandbox_root: z.string().optional(),
  target_path: z.string().optional(),
  host_prepared_target_app: z.boolean().optional(),
  worker_endpoint: z.string().nullable().optional(),
  proxy_path: networkProxyPathDescriptorSchema.nullable().optional(),
  network_ingress: networkIngressSchema.optional(),
  ingress_provider_probe: ingressProviderProbeSchema.optional(),
  network_ingress_runtime_state: arbitraryObjectSchema.optional(),
  proxy_ingress: proxyIngressStatusSchema.optional(),
}).strict()

export const startupFailureIntentSchema = z.object({
  session_id: z.string(),
  stage: z.string(),
  reason_code: z.string(),
  summary: z.string(),
  retryable: z.boolean(),
  stage_id: z.string().optional(),
  stage_kind: z.string().optional(),
  started_at: z.string().optional(),
  finished_at: z.string().optional(),
  timeout_ms: z.number().int().positive().optional(),
  refusal_reason: z.string().nullable().optional(),
  cause: z.object({
    name: z.string().nullable().optional(),
    message: z.string(),
  }).strict(),
  preflight_ref: z.string().optional(),
  phase_ref: z.string().optional(),
  created_at: z.string(),
}).strict()

export const observationIntentSchema = z.object({
  observation_id: z.string().optional(),
  snapshot_id: z.string().optional(),
  summary: z.string(),
  observed_at: z.string().optional(),
  evidence: z.array(evidenceItemSchema).optional(),
  surface_classification: z.string().nullable().optional(),
  target_window: arbitraryObjectSchema.nullable().optional(),
  state_hash: z.string().nullable().optional(),
  screenshot_ref: z.string().nullable().optional(),
}).strict()

export const actionIntentSchema = z.object({
  action_id: z.string(),
  action_kind: z.string().optional(),
  target_ref: z.union([z.string(), arbitraryObjectSchema]).optional(),
  frontier_id: z.string().optional(),
  payload: arbitraryObjectSchema.optional(),
  requested_at: z.string().optional(),
}).strict()

export const verifiedTransitionIntentSchema = z.object({
  transition_id: z.string(),
  kind: z.string().optional(),
  summary: z.string().optional(),
  evidence_refs: z.array(z.string()).optional(),
  action_ref: z.string().nullable().optional(),
  verification_outcome: z.enum(['verified', 'failed', 'blocked', 'inconclusive']).nullable().optional(),
}).passthrough()

export const claimAssessmentIntentSchema = z.object({
  claim_id: z.string(),
  status: z.enum(['satisfied', 'contradicted', 'insufficient-evidence', 'escalate']),
  claim_level: z.enum(['Observed', 'Verified', 'Inferred', 'Doc-derived', 'Unknown']),
  confidence: z.number().min(0).max(1),
  evidence_refs: z.array(z.string()),
  rationale: z.string(),
  issues: z.array(z.string()).optional(),
  followup_probes: z.array(z.string()).optional(),
}).strict()

export const discoveryFindingIntentSchema = z.object({
  finding_id: z.string(),
  finding_kind: z.enum([
    'emergent_capability',
    'emergent_protocol_feature',
    'security_anomaly',
    'unexpected_side_effect',
    'state_family',
    'route_gap',
    'other',
  ]),
  status: z.enum(['observed', 'reproduced', 'verified', 'contradicted', 'needs_followup']),
  title: z.string(),
  summary: z.string(),
  reproducibility: z.enum(['always', 'flaky', 'once', 'unknown']),
  blast_radius: z.enum(['low', 'medium', 'high', 'critical']),
  evidence_refs: z.array(z.string()),
  transition_refs: z.array(z.string()),
  related_claim_ids: z.array(z.string()),
  related_capability_ids: z.array(z.string()),
  open_questions: z.array(z.string()),
  proposed_promotion_target: z.enum(['target_knowledge', 'surface_catalog_candidate', 'none']),
}).strict()

export const reviewDiscoveryFindingIntentSchema = z.object({
  decision_id: z.string(),
  finding_id: z.string(),
  source_session_id: z.string().optional(),
  knowledge_entry_id: z.string().optional(),
  lineage_ref: z.string().optional(),
  requested_target: z.enum(['target_knowledge', 'surface_catalog_candidate']),
  decision: z.enum(['accepted', 'rejected', 'deferred']),
  target_ref: targetRefSchema,
  rationale: z.string(),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  reviewed_at: z.string().optional(),
  reviewer_kind: z.string(),
}).superRefine((value, ctx) => {
  if (value.requested_target === 'target_knowledge' && value.decision === 'accepted') {
    if (!value.knowledge_entry_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['knowledge_entry_id'],
        message: 'knowledge_entry_id is required for accepted target_knowledge promotions.',
      })
    }
    if (!value.lineage_ref) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lineage_ref'],
        message: 'lineage_ref is required for accepted target_knowledge promotions.',
      })
    }
    if (
      value.knowledge_entry_id
      && value.lineage_ref
      && value.knowledge_entry_id !== value.lineage_ref
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lineage_ref'],
        message: 'lineage_ref must match knowledge_entry_id for accepted target_knowledge promotions in the current stage.',
      })
    }
  }
}).strict()

export const updateSurfaceCatalogCandidateIntentSchema = z.object({
  review_id: z.string(),
  candidate_id: z.string(),
  target_ref: targetRefSchema,
  queue_status: z.enum(['queued', 'in_review', 'accepted', 'rejected', 'deferred']),
  rationale: z.string(),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  reviewed_at: z.string().optional(),
  reviewer_kind: z.string(),
}).strict()

export const upsertTargetWorkflowIntentSchema = z.object({
  target_ref: targetRefSchema,
  workflow: targetWorkflowEntrySchema,
}).strict()

export const upsertTargetDesignHypothesisIntentSchema = z.object({
  target_ref: targetRefSchema,
  design_hypothesis: targetDesignHypothesisEntrySchema,
}).strict()

export const finalizeReviewIntentSchema = z.object({
  claim_id: z.string(),
  review_status: z.enum(['approved', 'issues-found', 'escalate']),
  confidence: z.number().min(0).max(1),
  issues: z.array(z.string()),
  evidence_refs: z.array(z.string()),
  summary: z.string(),
  escalation_reason: z.string().optional(),
}).strict()

export const finalizeSessionIntentSchema = z.object({
  requiredClaims: z.array(z.string()).optional(),
  disposition: arbitraryObjectSchema.optional(),
  summaryText: z.string().optional(),
  providerKind: z.string().optional(),
  evidence: z.array(arbitraryObjectSchema).optional(),
  routeDiagnostics: z.array(arbitraryObjectSchema).optional(),
  routeGaps: z.array(arbitraryObjectSchema).optional(),
  proposedRoutes: z.array(arbitraryObjectSchema).optional(),
  eventLog: z.array(arbitraryObjectSchema).optional(),
}).strict()

export const sessionMutationIntentSchemas = {
  openreverse_start_session: startSessionIntentSchema,
  openreverse_record_preflight: preflightIntentSchema,
  openreverse_record_startup_failure: startupFailureIntentSchema,
  openreverse_record_observation: observationIntentSchema,
  openreverse_execute_action: actionIntentSchema,
  openreverse_record_verified_transition: verifiedTransitionIntentSchema,
  openreverse_record_claim_assessment: claimAssessmentIntentSchema,
  openreverse_record_discovery_finding: discoveryFindingIntentSchema,
  openreverse_review_discovery_finding: reviewDiscoveryFindingIntentSchema,
  openreverse_upsert_target_workflow: upsertTargetWorkflowIntentSchema,
  openreverse_upsert_target_design_hypothesis: upsertTargetDesignHypothesisIntentSchema,
  openreverse_update_surface_catalog_candidate: updateSurfaceCatalogCandidateIntentSchema,
  openreverse_finalize_review: finalizeReviewIntentSchema,
  openreverse_finalize_session: finalizeSessionIntentSchema,
}

export function withSessionId(schema) {
  return schema.extend({
    sessionId: z.string(),
  })
}

export const sessionMutationToolSchemas = Object.fromEntries(
  Object.entries(sessionMutationIntentSchemas).map(([name, schema]) => [name, withSessionId(schema)]),
)
