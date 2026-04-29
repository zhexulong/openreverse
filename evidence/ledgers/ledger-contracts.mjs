import { z } from 'zod'
import {
  externalManagedProviderKinds,
  networkIngressKinds,
} from '../../orchestration/runtime/network-ingress-contract.mjs'

export const verificationLedgerEntrySchema = z.object({
  claim_id: z.string(),
  status: z.enum([
    'not_planned',
    'planned',
    'attempted',
    'observed',
    'verified',
    'contradicted',
    'blocked',
    'inconclusive',
    'not_applicable',
  ]),
  evidence_refs: z.array(z.string()),
  transition_refs: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  last_updated_at: z.string(),
  open_questions: z.array(z.string()),
})

export const verificationLedgerSchema = z.object({
  session_id: z.string(),
  entries: z.array(verificationLedgerEntrySchema),
})

export const discoveryFindingSchema = z.object({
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
})

export const discoveryFindingLedgerSchema = z.object({
  session_id: z.string(),
  findings: z.array(discoveryFindingSchema),
})

export const capabilityCoverageEntrySchema = z.object({
  capability_id: z.string(),
  status: z.enum(['unknown', 'seen', 'partially_verified', 'verified', 'contradicted', 'blocked']),
  supporting_claims: z.array(z.string()),
  supporting_states: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  notes: z.array(z.string()),
})

export const capabilityCoverageLedgerSchema = z.object({
  session_id: z.string(),
  entries: z.array(capabilityCoverageEntrySchema),
})

export const currentVerificationViewSchema = z.object({
  verified_claim_ids: z.array(z.string()),
  contradicted_claim_ids: z.array(z.string()),
  blocked_claim_ids: z.array(z.string()),
})

const currentDiscoveryFindingCountSchema = z.object({
  observed: z.number().int().min(0),
  reproduced: z.number().int().min(0),
  verified: z.number().int().min(0),
  contradicted: z.number().int().min(0),
  needs_followup: z.number().int().min(0),
})

const currentCriticalFindingSchema = z.object({
  finding_id: z.string(),
  title: z.string(),
  summary: z.string(),
  status: discoveryFindingSchema.shape.status,
  reproducibility: discoveryFindingSchema.shape.reproducibility,
  blast_radius: discoveryFindingSchema.shape.blast_radius,
  related_capability_ids: z.array(z.string()),
  open_questions: z.array(z.string()),
  proposed_promotion_target: discoveryFindingSchema.shape.proposed_promotion_target,
})

const currentActiveFindingSchema = z.object({
  finding_id: z.string(),
  finding_kind: discoveryFindingSchema.shape.finding_kind,
  title: z.string(),
  summary: z.string(),
  status: discoveryFindingSchema.shape.status,
  reproducibility: discoveryFindingSchema.shape.reproducibility,
  blast_radius: discoveryFindingSchema.shape.blast_radius,
  related_capability_ids: z.array(z.string()),
  related_claim_ids: z.array(z.string()),
  transition_refs: z.array(z.string()),
  open_questions: z.array(z.string()),
  proposed_promotion_target: discoveryFindingSchema.shape.proposed_promotion_target,
})

export const currentDiscoveryFindingsViewSchema = z.object({
  finding_counts: currentDiscoveryFindingCountSchema,
  critical_findings: z.array(currentCriticalFindingSchema),
  promoted_candidates: z.array(z.string()),
  active_findings: z.array(currentActiveFindingSchema),
})

const currentCoverageStatusCountsSchema = z.object({
  unknown: z.number().int().min(0),
  seen: z.number().int().min(0),
  partially_verified: z.number().int().min(0),
  verified: z.number().int().min(0),
  contradicted: z.number().int().min(0),
  blocked: z.number().int().min(0),
})

const currentCoverageEntrySchema = z.object({
  capability_id: z.string(),
  status: capabilityCoverageEntrySchema.shape.status,
  supporting_claims: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  note_count: z.number().int().min(0),
  last_note: z.string().nullable(),
})

export const currentCoverageViewSchema = z.object({
  status_counts: currentCoverageStatusCountsSchema,
  verified_capability_ids: z.array(z.string()),
  blocked_capability_ids: z.array(z.string()),
  partially_verified_capability_ids: z.array(z.string()),
  entries: z.array(currentCoverageEntrySchema),
  priority_capabilities: z.array(currentCoverageEntrySchema),
})

export const currentGraphDeltaViewSchema = z.object({
  session_id: z.string(),
  transition_count: z.number().int().min(0),
  recent_transition_ids: z.array(z.string()),
  latest_transition: z.object({}).passthrough().nullable(),
})

export const targetKnowledgeFindingSchema = z.object({
  knowledge_entry_id: z.string(),
  entry_kind: z.literal('finding'),
  lineage_ref: z.string(),
  finding_id: z.string().optional(),
  title: z.string(),
  summary: z.string(),
  status: z.enum(['observed', 'reproduced', 'verified', 'contradicted', 'needs_followup']),
  reproducibility: z.enum(['always', 'flaky', 'once', 'unknown']),
  blast_radius: z.enum(['low', 'medium', 'high', 'critical']),
  cross_run_recurrence: z.number().min(0),
  source_decision_ids: z.array(z.string()),
  source_session_ids: z.array(z.string()),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  open_questions: z.array(z.string()).default([]),
})

export const targetWorkflowEntrySchema = z.object({
  workflow_id: z.string(),
  title: z.string().optional(),
  summary: z.string().optional(),
  step_ids: z.array(z.string()).optional(),
})

export const targetDesignHypothesisEntrySchema = z.object({
  hypothesis_id: z.string(),
  summary: z.string().optional(),
})

export const targetKnowledgeIndexSchema = z.object({
  target_id: z.string(),
  version: z.string(),
  findings: z.array(targetKnowledgeFindingSchema),
  workflows: z.array(targetWorkflowEntrySchema),
  design_hypotheses: z.array(targetDesignHypothesisEntrySchema),
})

export const targetWorkflowModelSchema = z.object({
  target_id: z.string(),
  version: z.string(),
  workflows: z.array(targetWorkflowEntrySchema),
})

export const targetDesignHypothesesSchema = z.object({
  target_id: z.string(),
  version: z.string(),
  design_hypotheses: z.array(targetDesignHypothesisEntrySchema),
})

const targetRefSchema = z.object({
  target_class: z.string(),
  target_identity: z.string(),
  target_version: z.string(),
})

export const discoveryPromotionDecisionSchema = z.object({
  decision_id: z.string(),
  finding_id: z.string(),
  source_session_id: z.string(),
  knowledge_entry_id: z.string().optional(),
  lineage_ref: z.string().optional(),
  requested_target: z.enum(['target_knowledge', 'surface_catalog_candidate']),
  decision: z.enum(['accepted', 'rejected', 'deferred']),
  target_ref: targetRefSchema,
  rationale: z.string(),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  reviewed_at: z.string(),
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
})

export const sessionReconciliationDecisionSchema = z.object({
  decision_id: z.string(),
  session_id: z.string(),
  campaign_id: z.string(),
  finding_ref: z.string(),
  decision: z.enum(['promote', 'attach_recurrence', 'hold', 'reject', 'conflict']),
  knowledge_target: z.enum(['target_knowledge', 'pending_synthesis']),
  lineage_anchor: z.string(),
  recurrence_relation: z.string(),
  supporting_refs: z.array(z.string()),
  notes: z.string(),
})

export const campaignSynthesisOutputSchema = z.object({
  synthesis_id: z.string(),
  campaign_id: z.string(),
  target_ref: targetRefSchema,
  input_knowledge_refs: z.array(z.string()),
  workflow_model_ref: z.string(),
  state_model_ref: z.string(),
  design_hypotheses_ref: z.string(),
  summary_ref: z.string(),
  generated_at: z.string(),
  workflow_count: z.number().int().min(0),
  state_count: z.number().int().min(0),
  design_hypothesis_count: z.number().int().min(0),
  source_session_ids: z.array(z.string()),
  source_decision_ids: z.array(z.string()),
  loaded_knowledge_refs: z.array(z.string()),
})

export const campaignWorkflowEntrySchema = z.object({
  workflow_id: z.string(),
  title: z.string(),
  step_ids: z.array(z.string()),
  source_knowledge_refs: z.array(z.string()),
  source_session_ids: z.array(z.string()),
  source_decision_ids: z.array(z.string()),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  supporting_state_ids: z.array(z.string()),
})

export const campaignWorkflowModelSchema = z.object({
  campaign_id: z.string(),
  target_ref: targetRefSchema,
  input_knowledge_refs: z.array(z.string()),
  workflows: z.array(campaignWorkflowEntrySchema),
  generated_at: z.string(),
})

export const campaignStateEntrySchema = z.object({
  state_id: z.string(),
  title: z.string(),
  summary: z.string(),
  status: z.enum(['observed', 'reproduced', 'verified', 'contradicted', 'needs_followup']),
  reproducibility: z.enum(['always', 'flaky', 'once', 'unknown']),
  blast_radius: z.enum(['low', 'medium', 'high', 'critical']),
  lineage_ref: z.string(),
  cross_run_recurrence: z.number().min(0),
  source_knowledge_refs: z.array(z.string()),
  source_finding_ref: z.string().nullable(),
  source_session_ids: z.array(z.string()),
  source_decision_ids: z.array(z.string()),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  open_questions: z.array(z.string()),
})

export const campaignStateModelSchema = z.object({
  campaign_id: z.string(),
  target_ref: targetRefSchema,
  input_knowledge_refs: z.array(z.string()),
  states: z.array(campaignStateEntrySchema),
  generated_at: z.string(),
})

export const campaignDesignHypothesesSchema = z.object({
  campaign_id: z.string(),
  target_ref: targetRefSchema,
  input_knowledge_refs: z.array(z.string()),
  design_hypotheses: z.array(z.object({
    hypothesis_id: z.string(),
    summary: z.string(),
    source_knowledge_ref: z.string(),
    source_knowledge_refs: z.array(z.string()),
    source_session_ids: z.array(z.string()),
    source_decision_ids: z.array(z.string()),
    supporting_evidence_refs: z.array(z.string()),
    supporting_transition_refs: z.array(z.string()),
    supporting_state_ids: z.array(z.string()),
  })),
  generated_at: z.string(),
})

export const reverseEngineeringSummarySchema = z.object({
  synthesis_id: z.string(),
  campaign_id: z.string(),
  target_ref: targetRefSchema,
  input_knowledge_refs: z.array(z.string()),
  workflow_model_ref: z.string(),
  state_model_ref: z.string(),
  design_hypotheses_ref: z.string(),
  generated_at: z.string(),
  workflow_count: z.number().int().min(0),
  state_count: z.number().int().min(0),
  design_hypothesis_count: z.number().int().min(0),
  critical_findings: z.array(campaignStateEntrySchema),
  recurring_findings: z.array(campaignStateEntrySchema),
  open_questions: z.array(z.string()),
  workflow_ids: z.array(z.string()),
  workflow_summaries: z.array(z.object({
    workflow_id: z.string(),
    title: z.string(),
    source_knowledge_refs: z.array(z.string()),
    source_session_ids: z.array(z.string()),
    source_decision_ids: z.array(z.string()),
    supporting_state_ids: z.array(z.string()),
  })),
  design_hypothesis_summaries: z.array(z.object({
    hypothesis_id: z.string(),
    summary: z.string(),
    source_knowledge_refs: z.array(z.string()),
    source_session_ids: z.array(z.string()),
    source_decision_ids: z.array(z.string()),
    supporting_state_ids: z.array(z.string()),
  })),
  source_session_ids: z.array(z.string()),
  source_decision_ids: z.array(z.string()),
  loaded_knowledge_refs: z.array(z.string()),
})

export const verificationSurfaceEntrySchema = z.object({
  claim_id: z.string(),
  capability_id: z.string(),
  required_evidence_shape: z.string(),
  required_lanes: z.array(z.string()),
  verification_level: z.string(),
  risk_level: z.enum(['low', 'medium', 'high', 'critical']),
  default_applicability: z.string(),
})

export const verificationSurfaceCatalogSchema = z.object({
  catalog_id: z.string(),
  target_class: z.string(),
  entries: z.array(verificationSurfaceEntrySchema),
})

export const workflowFamilyContractSchema = z.object({
  workflow_family_id: z.string(),
  pack_id: z.string(),
  target_class: z.string(),
  target_process_names: z.array(z.string()),
  entry_lane: z.string(),
  allowed_lanes: z.array(z.string()),
  default_probe_ids: z.array(z.string()),
  required_claim_ids: z.array(z.string()),
  high_priority_finding_kinds: z.array(discoveryFindingSchema.shape.finding_kind),
  review_trigger_policy: z.object({
    trigger_on_blast_radius: z.enum(['low', 'medium', 'high', 'critical']),
    trigger_on_status: z.array(discoveryFindingSchema.shape.status),
  }),
  stop_conditions: z.array(z.string()),
  finalize_conditions: z.array(z.string()),
  deferred_conditions: z.array(z.string()),
  network_prerequisites: z.object({
    requires_proxy_request_send_surface: z.boolean(),
  }),
  accepted_ingress_families: z.array(z.enum(networkIngressKinds)),
  preferred_ingress_family: z.enum(networkIngressKinds),
  external_managed_provider_hints: z.object({
    provider_kinds: z.array(z.enum(externalManagedProviderKinds)).optional(),
  }).strict(),
  source_refs: z.object({
    workflow_family_spec: z.string(),
    pack_spec: z.string(),
  }),
})

export const surfaceCatalogCandidateQueueItemSchema = z.object({
  candidate_id: z.string(),
  finding_id: z.string(),
  source_session_id: z.string(),
  source_decision_id: z.string(),
  queue_status: z.enum(['queued', 'in_review', 'accepted', 'rejected', 'deferred']),
  target_ref: targetRefSchema,
  candidate_capability_ids: z.array(z.string()),
  candidate_claim_shape: z.object({}).passthrough(),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  review_notes: z.array(z.string()),
  updated_at: z.string(),
})

export const surfaceCatalogCandidateQueueSchema = z.object({
  target_ref: targetRefSchema,
  items: z.array(surfaceCatalogCandidateQueueItemSchema),
})

const surfaceCatalogCandidateLifecycleStatusSchema = z.enum([
  'queued',
  'in_review',
  'accepted',
  'rejected',
  'deferred',
])

export const surfaceCatalogCandidateReviewSchema = z.object({
  review_id: z.string(),
  candidate_id: z.string(),
  previous_queue_status: surfaceCatalogCandidateLifecycleStatusSchema.nullable(),
  queue_status: surfaceCatalogCandidateLifecycleStatusSchema,
  target_ref: targetRefSchema,
  rationale: z.string(),
  supporting_evidence_refs: z.array(z.string()),
  supporting_transition_refs: z.array(z.string()),
  reviewed_at: z.string(),
  reviewer_kind: z.string(),
})

export function validateVerificationLedger(value) {
  return verificationLedgerSchema.parse(value)
}

export function validateDiscoveryFindingLedger(value) {
  return discoveryFindingLedgerSchema.parse(value)
}

export function validateCapabilityCoverageLedger(value) {
  return capabilityCoverageLedgerSchema.parse(value)
}

export function validateCurrentVerificationView(value) {
  return currentVerificationViewSchema.parse(value)
}

export function validateCurrentDiscoveryFindingsView(value) {
  return currentDiscoveryFindingsViewSchema.parse(value)
}

export function validateCurrentCoverageView(value) {
  return currentCoverageViewSchema.parse(value)
}

export function validateCurrentGraphDeltaView(value) {
  return currentGraphDeltaViewSchema.parse(value)
}

export function validateTargetKnowledgeIndex(value) {
  return targetKnowledgeIndexSchema.parse(value)
}

export function validateVerificationSurfaceCatalog(value) {
  return verificationSurfaceCatalogSchema.parse(value)
}

export function validateDiscoveryPromotionDecision(value) {
  return discoveryPromotionDecisionSchema.parse(value)
}

export function validateSessionReconciliationDecision(value) {
  return sessionReconciliationDecisionSchema.parse(value)
}

export function validateCampaignSynthesisOutput(value) {
  return campaignSynthesisOutputSchema.parse(value)
}

export function validateCampaignWorkflowModel(value) {
  return campaignWorkflowModelSchema.parse(value)
}

export function validateCampaignStateModel(value) {
  return campaignStateModelSchema.parse(value)
}

export function validateCampaignDesignHypotheses(value) {
  return campaignDesignHypothesesSchema.parse(value)
}

export function validateReverseEngineeringSummary(value) {
  return reverseEngineeringSummarySchema.parse(value)
}

export function validateTargetWorkflowModel(value) {
  return targetWorkflowModelSchema.parse(value)
}

export function validateTargetDesignHypotheses(value) {
  return targetDesignHypothesesSchema.parse(value)
}

export function validateWorkflowFamilyContract(value) {
  return workflowFamilyContractSchema.parse(value)
}

export function validateSurfaceCatalogCandidateQueue(value) {
  return surfaceCatalogCandidateQueueSchema.parse(value)
}

export function validateSurfaceCatalogCandidateReview(value) {
  return surfaceCatalogCandidateReviewSchema.parse(value)
}
