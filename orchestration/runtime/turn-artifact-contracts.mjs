export const turnArtifactKinds = [
  'turn-index',
  'turn-manifest',
  'turn-observation',
  'turn-proposal',
  'turn-prehook',
  'turn-execution',
  'turn-refusal',
  'turn-verification',
  'turn-findings',
  'turn-transition',
  'turn-outcome',
]

const discoveryPhaseNames = [
  'initial',
  'startup_pending',
  'online_discovery_running',
  'proposal_pending',
  'post-action',
  'stopped_pending_finalization',
  'online_discovery_closed',
  'reconciliation_completed',
  'campaign_synthesis_completed',
  'failed',
]

const reconciliationStatuses = [
  'reconciliation_pending',
  'reconciliation_completed',
]

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function assertString(value, field) {
  assert(typeof value === 'string', `${field} must be a string`)
}

function assertOptionalString(value, field) {
  assert(value == null || typeof value === 'string', `${field} must be a string when present`)
}

function assertOptionalBoolean(value, field) {
  assert(value == null || typeof value === 'boolean', `${field} must be a boolean when present`)
}

function assertStringArray(value, field) {
  assert(Array.isArray(value), `${field} must be an array`)
  for (const item of value) {
    assert(typeof item === 'string', `${field} items must be strings`)
  }
}

function assertEnum(value, allowedValues, field) {
  assert(allowedValues.includes(value), `${field} must be one of: ${allowedValues.join(', ')}`)
}

function assertOptionalObject(value, field) {
  assert(value == null || isObject(value), `${field} must be an object when present`)
}

function assertOptionalArray(value, field) {
  assert(value == null || Array.isArray(value), `${field} must be an array when present`)
}

function validateTargetActionabilityReminder(value, field = 'reminder') {
  assertOptionalObject(value, field)
  if (value == null) {
    return value
  }
  assertString(value.reminder_kind, `${field}.reminder_kind`)
  assertString(value.severity, `${field}.severity`)
  assertStringArray(value.reason_codes ?? [], `${field}.reason_codes`)
  assertOptionalString(value.blocked_goal, `${field}.blocked_goal`)
  assertOptionalString(value.recommended_probe_kind, `${field}.recommended_probe_kind`)
  assertStringArray(value.recommended_candidate_refs ?? [], `${field}.recommended_candidate_refs`)
  assertString(value.remediation_class, `${field}.remediation_class`)
  assertString(value.release_state_threshold, `${field}.release_state_threshold`)
  return value
}

function validateTurnIndexEntry(entry, field = 'entry') {
  assert(isObject(entry), `${field} must be an object`)
  assertString(entry.turn_id, `${field}.turn_id`)
  assertOptionalString(entry.manifest_ref, `${field}.manifest_ref`)
  assertOptionalString(entry.proposal_artifact_ref, `${field}.proposal_artifact_ref`)
  assertOptionalString(entry.observation_ref, `${field}.observation_ref`)
  assertOptionalString(entry.requested_lane, `${field}.requested_lane`)
  assertOptionalString(entry.action_id, `${field}.action_id`)
  assertOptionalString(entry.action_kind, `${field}.action_kind`)
  assertOptionalString(entry.target_ref, `${field}.target_ref`)
  assertOptionalString(entry.execution_provider, `${field}.execution_provider`)
  assertOptionalString(entry.verification_status, `${field}.verification_status`)
  assertOptionalString(entry.verification_mode, `${field}.verification_mode`)
  assertOptionalString(entry.verification_basis, `${field}.verification_basis`)
  assertOptionalString(entry.outcome_kind, `${field}.outcome_kind`)
  return entry
}

function validateTargetRefLike(value, field) {
  assertOptionalObject(value, field)
  if (value == null) {
    return value
  }
  assertString(value.target_class, `${field}.target_class`)
  assertString(value.target_identity, `${field}.target_identity`)
  assertString(value.target_version, `${field}.target_version`)
  return value
}

export function buildTurnArtifactPaths(turnId) {
  return {
    manifest: `turns/${turnId}/manifest.json`,
    observation: `turns/${turnId}/observation.json`,
    proposal: `turns/${turnId}/proposal.json`,
    prehook: `turns/${turnId}/prehook.json`,
    execution: `turns/${turnId}/execution.json`,
    refusal: `turns/${turnId}/refusal.json`,
    verification: `turns/${turnId}/verification.json`,
    findings: `turns/${turnId}/findings.json`,
    transition: `turns/${turnId}/transition.json`,
    outcome: `turns/${turnId}/outcome.json`,
  }
}

export function validateTurnIndex(value) {
  assert(isObject(value), 'TurnIndex must be an object')
  assertString(value.session_id, 'session_id')
  assert(Array.isArray(value.entries), 'entries must be an array')
  for (const entry of value.entries) {
    validateTurnIndexEntry(entry, 'entries')
  }
  return value
}

export function validateTurnManifest(value) {
  assert(isObject(value), 'TurnManifest must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.action_id, 'action_id')
  assertOptionalString(value.action_kind, 'action_kind')
  assertOptionalString(value.target_ref, 'target_ref')
  assertOptionalString(value.requested_lane, 'requested_lane')
  assertOptionalString(value.execution_provider, 'execution_provider')
  assertOptionalString(value.verification_status, 'verification_status')
  assertOptionalString(value.verification_mode, 'verification_mode')
  assertOptionalString(value.verification_basis, 'verification_basis')
  assertOptionalString(value.verification_outcome, 'verification_outcome')
  assertOptionalString(value.outcome_kind, 'outcome_kind')
  assert(typeof value.route_diagnostic_count === 'number', 'route_diagnostic_count must be a number')
  assert(typeof value.finding_count === 'number', 'finding_count must be a number')
  assertStringArray(value.finding_ids ?? [], 'finding_ids')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  return value
}

export function validateTurnObservation(value) {
  assert(isObject(value), 'TurnObservation must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertString(value.observation_id, 'observation_id')
  assertString(value.summary, 'summary')
  assertString(value.observed_at, 'observed_at')
  assertOptionalString(value.previous_observation_ref, 'previous_observation_ref')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  assertOptionalString(value.surface_classification, 'surface_classification')
  assertOptionalObject(value.target_window, 'target_window')
  assertOptionalString(value.state_hash, 'state_hash')
  assertOptionalString(value.screenshot_ref, 'screenshot_ref')
  return value
}

export function validateTurnProposal(value) {
  assert(isObject(value), 'TurnProposal must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.proposal_id, 'proposal_id')
  assertOptionalString(value.requested_lane, 'requested_lane')
  assertOptionalString(value.action_id, 'action_id')
  assertOptionalString(value.action_kind, 'action_kind')
  assertOptionalString(value.target_ref, 'target_ref')
  assertOptionalString(value.frontier_id, 'frontier_id')
  assertOptionalString(value.based_on_observation_ref, 'based_on_observation_ref')
  assertOptionalObject(value.payload, 'payload')
  assertOptionalObject(value.postcondition_intent, 'postcondition_intent')
  assert(Array.isArray(value.visual_hints ?? []), 'visual_hints must be an array when present')
  assertOptionalString(value.risk_class, 'risk_class')
  return value
}

export function validateTurnPreHook(value) {
  assert(isObject(value), 'TurnPreHook must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.decision, 'decision')
  assertOptionalString(value.reason_code, 'reason_code')
  validateTargetActionabilityReminder(value.reminder, 'reminder')
  return value
}

export function validateTurnExecution(value) {
  assert(isObject(value), 'TurnExecution must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.execution_provider, 'execution_provider')
  assertOptionalString(value.verification_outcome, 'verification_outcome')
  assertOptionalString(value.diagnosis_code, 'diagnosis_code')
  assertOptionalString(value.diagnosis_summary, 'diagnosis_summary')
  assertOptionalString(value.targeting_mode, 'targeting_mode')
  if (value.targeting_mode != null) {
    assertEnum(value.targeting_mode, ['visual_target', 'focus_path'], 'targeting_mode')
  }
  assertOptionalBoolean(value.focus_drift, 'focus_drift')
  assertOptionalBoolean(value.text_entry_observed, 'text_entry_observed')
  assertOptionalBoolean(value.verifier_blindspot, 'verifier_blindspot')
  assertOptionalBoolean(value.host_refused, 'host_refused')
  assertOptionalString(value.proposal_ref, 'proposal_ref')
  assertOptionalString(value.requested_lane, 'requested_lane')
  assertOptionalString(value.executed_lane, 'executed_lane')
  assertOptionalString(value.before_observation_ref, 'before_observation_ref')
  assertOptionalString(value.verification_ref, 'verification_ref')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  assertOptionalArray(value.route_diagnostics, 'route_diagnostics')
  assertOptionalString(value.executed_at, 'executed_at')
  return value
}

export function validateTurnRefusal(value) {
  assert(isObject(value), 'TurnRefusal must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.refusal_code, 'refusal_code')
  assertOptionalString(value.requested_lane, 'requested_lane')
  assertOptionalString(value.refused_proposal_ref, 'refused_proposal_ref')
  assertOptionalString(value.target_ref, 'target_ref')
  assertOptionalString(value.action_kind, 'action_kind')
  assertOptionalString(value.surface_classification, 'surface_classification')
  assertStringArray(value.blocking_reasons ?? [], 'blocking_reasons')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  assertOptionalString(value.refused_at, 'refused_at')
  return value
}

export function validateTurnVerification(value) {
  assert(isObject(value), 'TurnVerification must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.proposal_ref, 'proposal_ref')
  assertOptionalString(value.status, 'status')
  assertOptionalString(value.verification_mode, 'verification_mode')
  assertOptionalString(value.verification_basis, 'verification_basis')
  assertOptionalString(value.diagnosis_code, 'diagnosis_code')
  assertOptionalString(value.diagnosis_summary, 'diagnosis_summary')
  assertOptionalString(value.targeting_mode, 'targeting_mode')
  if (value.targeting_mode != null) {
    assertEnum(value.targeting_mode, ['visual_target', 'focus_path'], 'targeting_mode')
  }
  assertOptionalBoolean(value.focus_drift, 'focus_drift')
  assertOptionalBoolean(value.text_entry_observed, 'text_entry_observed')
  assertOptionalBoolean(value.verifier_blindspot, 'verifier_blindspot')
  assertOptionalBoolean(value.host_refused, 'host_refused')
  assertOptionalObject(value.expected_postcondition, 'expected_postcondition')
  assertOptionalArray(value.observed_effects, 'observed_effects')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  assertOptionalString(value.verified_at, 'verified_at')
  return value
}

export function validateTurnFindings(value) {
  assert(isObject(value), 'TurnFindings must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assert(Array.isArray(value.findings), 'findings must be an array')
  for (const finding of value.findings) {
    assert(isObject(finding), 'finding must be an object')
    assertString(finding.finding_id, 'finding.finding_id')
  }
  return value
}

export function validateTurnTransition(value) {
  assert(isObject(value), 'TurnTransition must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.transition_id, 'transition_id')
  assertOptionalString(value.kind, 'kind')
  assertOptionalString(value.summary, 'summary')
  assertOptionalString(value.action_ref, 'action_ref')
  assertOptionalString(value.verification_outcome, 'verification_outcome')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  return value
}

export function validateTurnOutcome(value) {
  assert(isObject(value), 'TurnOutcome must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.turn_id, 'turn_id')
  assertOptionalString(value.outcome_kind, 'outcome_kind')
  assertOptionalString(value.refusal_code, 'refusal_code')
  assertOptionalString(value.execution_provider, 'execution_provider')
  assertOptionalString(value.verification_outcome, 'verification_outcome')
  assertStringArray(value.evidence_refs ?? [], 'evidence_refs')
  assertOptionalArray(value.route_diagnostics, 'route_diagnostics')
  return value
}

export function validateCurrentRuntimeObservation(value) {
  assert(isObject(value), 'CurrentRuntimeObservation must be an object')
  assertString(value.session_id, 'session_id')
  assertOptionalString(value.turn_id, 'turn_id')
  assertOptionalString(value.updated_at, 'updated_at')
  assert(isObject(value.observation), 'observation must be an object')
  assert(isObject(value.snapshot), 'snapshot must be an object')
  assert(isObject(value.hashes), 'hashes must be an object')
  return value
}

export function validateCurrentPhase(value) {
  assert(isObject(value), 'CurrentPhase must be an object')
  assertString(value.session_id, 'session_id')
  assertString(value.phase, 'phase')
  assertEnum(value.phase, discoveryPhaseNames, 'phase')
  assertOptionalString(value.next_turn_id, 'next_turn_id')
  assertOptionalString(value.last_refusal_code, 'last_refusal_code')
  assertOptionalString(value.stop_reason, 'stop_reason')
  assertOptionalString(value.runtime_stop_reason, 'runtime_stop_reason')
  assertOptionalString(value.outcome, 'outcome')
  assertOptionalString(value.reconciliation_status, 'reconciliation_status')
  if (value.reconciliation_status != null) {
    assertEnum(value.reconciliation_status, reconciliationStatuses, 'reconciliation_status')
  }
  return value
}

export function validateCurrentTurnContext(value) {
  assert(isObject(value), 'CurrentTurnContext must be an object')
  assertString(value.session_id, 'session_id')
  assertOptionalString(value.phase_ref, 'phase_ref')
  assertOptionalString(value.phase, 'phase')
  assertOptionalObject(value.phase_state, 'phase_state')
  assertOptionalString(value.run_contract_ref, 'run_contract_ref')
  assertOptionalString(value.read_before_act_snapshot_ref, 'read_before_act_snapshot_ref')
  assertOptionalString(value.turn_index_ref, 'turn_index_ref')
  assertOptionalString(value.current_observation_ref, 'current_observation_ref')
  assertOptionalObject(value.current_observation, 'current_observation')
  assertOptionalString(value.current_turn_id, 'current_turn_id')
  assertOptionalObject(value.current_turn_entry, 'current_turn_entry')
  assertOptionalString(value.next_turn_id, 'next_turn_id')
  assert(value.stop_reason == null || typeof value.stop_reason === 'string', 'stop_reason must be a string when present')
  assert(value.runtime_stop_reason == null || typeof value.runtime_stop_reason === 'string', 'runtime_stop_reason must be a string when present')
  assertStringArray(value.current_allowed_lanes ?? [], 'current_allowed_lanes')
  assert(value.current_runtime_state == null || typeof value.current_runtime_state === 'string', 'current_runtime_state must be a string when present')
  validateTargetRefLike(value.current_target_ref, 'current_target_ref')
  assertOptionalString(value.updated_at, 'updated_at')

  if (value.phase_ref != null) {
    assert(value.phase_ref === 'checkpoints/current-phase.json', 'phase_ref must equal checkpoints/current-phase.json')
  }
  if (value.phase != null) {
    assertEnum(value.phase, discoveryPhaseNames, 'phase')
  }
  if (value.phase_state != null) {
    validateCurrentPhase({
      session_id: value.phase_state.session_id ?? value.session_id,
      ...value.phase_state,
    })
    if (value.phase != null) {
      assert(value.phase_state.phase === value.phase, 'phase_state.phase must match phase')
    }
  }
  if (value.run_contract_ref != null) {
    assert(value.run_contract_ref === 'checkpoints/run-contract.json', 'run_contract_ref must equal checkpoints/run-contract.json')
  }
  if (value.read_before_act_snapshot_ref != null) {
    assert(
      value.read_before_act_snapshot_ref === 'checkpoints/read-before-act-snapshot.json',
      'read_before_act_snapshot_ref must equal checkpoints/read-before-act-snapshot.json',
    )
  }
  if (value.turn_index_ref != null) {
    assert(value.turn_index_ref === 'turns/index.json', 'turn_index_ref must equal turns/index.json')
  }
  if (value.current_observation_ref != null) {
    assert(
      value.current_observation_ref === 'checkpoints/current-runtime-observation.json',
      'current_observation_ref must equal checkpoints/current-runtime-observation.json',
    )
  }
  if (value.current_observation != null) {
    validateCurrentRuntimeObservation(value.current_observation)
    assert(value.current_observation.session_id === value.session_id, 'current_observation.session_id must match session_id')
    if (value.current_turn_id != null && value.current_observation.turn_id != null) {
      assert(value.current_observation.turn_id === value.current_turn_id, 'current_observation.turn_id must match current_turn_id')
    }
  }
  if (value.current_turn_entry != null) {
    validateTurnIndexEntry(value.current_turn_entry, 'current_turn_entry')
    if (value.current_turn_id != null) {
      assert(value.current_turn_entry.turn_id === value.current_turn_id, 'current_turn_entry.turn_id must match current_turn_id')
    }
  }
  if (value.next_turn_id != null && value.current_turn_id != null) {
    assert(value.next_turn_id !== value.current_turn_id, 'next_turn_id must differ from current_turn_id')
  }
  return value
}
