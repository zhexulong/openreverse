import { z } from 'zod'
import { networkIngressSchema } from './network-ingress-contract.mjs'

export const discoverySessionCanonicalRouteId = 'discovery-session/v1-proposal-loop-plus-closure'
export const currentPacketSchemaVersion = '1'
export const currentTurnPacketArtifactPath = 'checkpoints/current-turn-packet.json'
export const currentSessionPacketArtifactPath = 'checkpoints/current-session-packet.json'

const targetWindowSchema = z.object({
  process_name: z.string().optional(),
  title: z.string().optional(),
}).passthrough()

const targetRefSchema = z.object({
  target_class: z.string(),
  target_identity: z.string(),
  target_version: z.string(),
}).strict()

const objectiveSketchSchema = z.object({
  objective_family: z.string(),
  summary: z.string(),
}).strict()

const budgetStatusSchema = z.object({
  max_steps: z.number().int().positive().nullable(),
  consumed_steps: z.number().int().min(0),
}).strict()

const requiredClaimStatusSchema = z.object({
  claim_id: z.string(),
  status: z.string(),
}).strict()

const laneStatusEntrySchema = z.object({
  state: z.string(),
  reason_codes: z.array(z.string()),
  source: z.string(),
}).strict()

const laneStatusSchema = z.object({
  uia: laneStatusEntrySchema,
  cua: laneStatusEntrySchema,
}).strict()

const packetTargetActionabilitySchema = z.object({
  runtime_state: z.string(),
  blocking_reasons: z.array(z.string()),
  blocked_goal: z.string().nullable().optional(),
  recommended_probe_kind: z.string().nullable().optional(),
  source: z.string().optional(),
}).strict()

export const currentTurnPacketSchema = z.object({
  session_id: z.string(),
  phase: z.string(),
  current_turn_id: z.string().nullable(),
  current_observation_ref: z.string(),
  current_observation_summary: z.string().nullable(),
  surface_classification: z.string().nullable(),
  target_window: targetWindowSchema.nullable(),
  last_outcome_kind: z.string().nullable(),
  last_verification_status: z.string().nullable(),
  last_refusal_code: z.string().nullable(),
  requested_lane_candidates: z.array(z.string()),
  allowed_lanes: z.array(z.string()),
  lane_status: laneStatusSchema,
  entry_lane_runtime_status: z.string().nullable(),
  network_ingress_ref: z.string(),
  network_ingress_summary: networkIngressSchema.nullable().optional(),
  target_actionability: packetTargetActionabilitySchema,
  runtime_stop_reason: z.string().nullable().optional(),
  startup_failure_ref: z.string().nullable().optional(),
  deep_read_required: z.boolean(),
  deep_read_reason_codes: z.array(z.string()),
  recommended_read_refs: z.array(z.string()),
  blocked_until_reads_satisfied: z.array(z.string()).optional(),
  read_before_act_ref: z.string(),
  current_turn_context_ref: z.string(),
  packet_schema_version: z.string(),
  packet_epoch: z.string(),
  active_turn_id: z.string().nullable(),
  derived_from_phase_ref: z.string(),
  derived_from_turn_context_ref: z.string(),
  derived_from_observation_ref: z.string().nullable(),
  recent_turn_refs: z.array(z.string()),
  packet_generated_at: z.string(),
}).strict()

export const currentSessionPacketSchema = z.object({
  session_id: z.string(),
  phase: z.string(),
  target_ref: targetRefSchema,
  objective_sketch: objectiveSketchSchema.nullable(),
  budget_status: budgetStatusSchema,
  run_contract_ref: z.string(),
  session_discovery_model_ref: z.string(),
  current_phase_ref: z.string(),
  current_turn_context_ref: z.string(),
  read_before_act_snapshot_ref: z.string(),
  required_claim_status: z.array(requiredClaimStatusSchema),
  priority_capabilities: z.array(z.string()),
  active_findings: z.array(z.string()),
  review_trigger_state: z.string().nullable(),
  lane_status: laneStatusSchema,
  network_ingress_ref: z.string(),
  network_ingress_summary: networkIngressSchema.nullable().optional(),
  target_actionability: packetTargetActionabilitySchema,
  runtime_stop_reason: z.string().nullable().optional(),
  startup_failure_ref: z.string().nullable().optional(),
  deep_read_required: z.boolean(),
  deep_read_reason_codes: z.array(z.string()),
  recommended_read_refs: z.array(z.string()),
  blocked_until_reads_satisfied: z.array(z.string()).optional(),
  open_question_count: z.number().int().min(0),
  contradiction_count: z.number().int().min(0),
  hypothesis_count: z.number().int().min(0),
  packet_schema_version: z.string(),
  packet_epoch: z.string(),
  active_turn_id: z.string().nullable(),
  derived_from_phase_ref: z.string(),
  derived_from_turn_context_ref: z.string(),
  resume_read_refs: z.array(z.string()),
  packet_generated_at: z.string(),
}).strict()

export function validateCurrentTurnPacket(value) {
  return currentTurnPacketSchema.parse(value)
}

export function validateCurrentSessionPacket(value) {
  return currentSessionPacketSchema.parse(value)
}
