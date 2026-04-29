import {
  currentPacketSchemaVersion,
  currentSessionPacketArtifactPath,
  currentTurnPacketArtifactPath,
  validateCurrentSessionPacket,
  validateCurrentTurnPacket,
} from '../runtime/packet-contracts.mjs'
import {
  validateCurrentPhase as validateCurrentPhaseCheckpoint,
  validateCurrentRuntimeObservation as validateCurrentRuntimeObservationCheckpoint,
  validateCurrentTurnContext as validateCurrentTurnContextCheckpoint,
} from '../runtime/turn-artifact-contracts.mjs'

export const currentObservationRef = 'checkpoints/current-runtime-observation.json'
export const currentPhaseRef = 'checkpoints/current-phase.json'
export const currentTurnContextRef = 'checkpoints/current-turn-context.json'
export const currentTurnPacketRef = currentTurnPacketArtifactPath
export const currentSessionPacketRef = currentSessionPacketArtifactPath

export async function readCurrentObservation(store) {
  const observationRecord = await store.readJson(currentObservationRef)
  return observationRecord ? validateCurrentRuntimeObservationCheckpoint(observationRecord) : observationRecord
}

export async function persistCurrentObservation(store, observationRecord) {
  const validatedObservation = validateCurrentRuntimeObservationCheckpoint(observationRecord)
  await store.writeJson(
    currentObservationRef,
    validatedObservation,
    'Current runtime observation snapshot',
  )
  return validatedObservation
}

export async function persistCurrentPhase(store, phasePayload) {
  const validatedPhase = validateCurrentPhaseCheckpoint({
    session_id: phasePayload?.session_id ?? store.sessionId,
    ...phasePayload,
  })
  await store.writeJson(currentPhaseRef, validatedPhase, 'Current discovery phase')
  return validatedPhase
}

export function buildCurrentTurnContext({
  sessionId,
  phaseState = null,
  runContract = null,
  readBeforeAct = null,
  currentObservation = null,
  currentTurnId = null,
  currentTurnEntry = null,
  nextTurnId = null,
  stopReason = null,
  runtimeStopReason = null,
}) {
  return validateCurrentTurnContextCheckpoint({
    session_id: sessionId,
    phase_ref: currentPhaseRef,
    phase: phaseState?.phase ?? null,
    phase_state: phaseState,
    run_contract_ref: 'checkpoints/run-contract.json',
    read_before_act_snapshot_ref: 'checkpoints/read-before-act-snapshot.json',
    turn_index_ref: 'turns/index.json',
    current_observation_ref: currentObservationRef,
    current_observation: currentObservation,
    current_turn_id: currentTurnId,
    current_turn_entry: currentTurnEntry,
    next_turn_id: nextTurnId,
    stop_reason: stopReason,
    runtime_stop_reason: runtimeStopReason,
    current_allowed_lanes: readBeforeAct?.reads?.entry_lane_runtime_config?.allowed_lanes ?? [],
    current_runtime_state: readBeforeAct?.reads?.entry_lane_runtime_config?.runtime_state ?? null,
    current_target_ref: runContract?.target_ref ?? runContract?.knowledge_ref ?? null,
    updated_at: new Date().toISOString(),
  })
}

export async function persistCurrentTurnContext(store, context) {
  await store.writeJson(currentTurnContextRef, context, 'Current discovery turn context')
  return context
}

function summarizeCurrentObservation(observationRecord) {
  const targetWindow = observationRecord?.observation?.targetWindow ?? null
  const surfaceClassification = observationRecord?.snapshot?.surface_classification ?? null
  if (surfaceClassification && targetWindow?.process_name) {
    return `${surfaceClassification}:${targetWindow.process_name}`
  }
  if (surfaceClassification) {
    return surfaceClassification
  }
  if (targetWindow?.process_name) {
    return `target_window:${targetWindow.process_name}`
  }
  return null
}

function resolveActiveTurnId(phaseState, turnContext) {
  return turnContext?.current_turn_id
    ?? turnContext?.next_turn_id
    ?? phaseState?.next_turn_id
    ?? null
}

function buildRequiredClaimStatus(runContract, sessionDiscoveryModel) {
  const requiredClaimIds = Array.isArray(runContract?.contract_snapshots?.workflow_family?.required_claim_ids)
    ? runContract.contract_snapshots.workflow_family.required_claim_ids
    : []
  const claimStates = Array.isArray(sessionDiscoveryModel?.claim_states)
    ? sessionDiscoveryModel.claim_states
    : []

  return requiredClaimIds.map((claimId) => ({
    claim_id: claimId,
    status: claimStates.find((entry) => entry.claim_id === claimId)?.status ?? 'unknown',
  }))
}

function buildPriorityCapabilities(readBeforeAct, sessionDiscoveryModel) {
  const priorityCapabilities = readBeforeAct?.reads?.current_session_views?.current_coverage_view?.contents?.priority_capabilities
  if (Array.isArray(priorityCapabilities) && priorityCapabilities.length > 0) {
    return priorityCapabilities
      .map((entry) => (typeof entry === 'string' ? entry : entry?.capability_id))
      .filter((value) => typeof value === 'string' && value.length > 0)
  }

  const capabilityHypotheses = Array.isArray(sessionDiscoveryModel?.capability_hypotheses)
    ? sessionDiscoveryModel.capability_hypotheses
    : []
  return capabilityHypotheses
    .map((entry) => entry.capability_id)
    .filter((value) => typeof value === 'string' && value.length > 0)
}

function buildActiveFindingIds(readBeforeAct, sessionDiscoveryModel) {
  const activeFindings = readBeforeAct?.reads?.current_session_views?.current_discovery_findings_view?.contents?.active_findings
  if (Array.isArray(activeFindings) && activeFindings.length > 0) {
    return activeFindings
      .map((entry) => entry?.finding_id)
      .filter((value) => typeof value === 'string' && value.length > 0)
  }

  const findings = [
    ...(Array.isArray(sessionDiscoveryModel?.surface_findings) ? sessionDiscoveryModel.surface_findings : []),
    ...(Array.isArray(sessionDiscoveryModel?.interaction_findings) ? sessionDiscoveryModel.interaction_findings : []),
  ]
  return findings
    .map((entry) => entry?.finding_id)
    .filter((value) => typeof value === 'string' && value.length > 0)
}

function buildResumeReadRefs(readBeforeAct) {
  if (!readBeforeAct?.resume_context_present) {
    return []
  }

  const currentViews = readBeforeAct?.reads?.current_session_views ?? {}
  return Object.entries(currentViews)
    .filter(([, entry]) => isSubstantiveSessionView(entry))
    .map(([, entry]) => toCanonicalSessionResourceUri(readBeforeAct.session_id, entry.ref))
    .filter(Boolean)
}

function toCanonicalSessionResourceUri(sessionId, ref) {
  if (typeof ref !== 'string' || ref.length === 0) {
    return null
  }
  if (ref.startsWith('openreverse://')) {
    return ref
  }
  if (ref.endsWith('.json')) {
    return `openreverse://session/${sessionId}/${ref.slice(0, -'.json'.length)}`
  }
  return `openreverse://session/${sessionId}/${ref}`
}

function isSubstantiveSessionView(entry) {
  if (entry?.present !== true || entry?.contents == null || typeof entry.ref !== 'string') {
    return false
  }

  const contents = entry.contents
  if (Array.isArray(contents.entries)) {
    return contents.entries.length > 0
  }
  if (Array.isArray(contents.active_findings)) {
    return contents.active_findings.length > 0
  }
  if (Array.isArray(contents.priority_capabilities)) {
    return contents.priority_capabilities.length > 0
  }
  if (Array.isArray(contents.verified_claim_ids) && contents.verified_claim_ids.length > 0) {
    return true
  }
  if (Array.isArray(contents.contradicted_claim_ids) && contents.contradicted_claim_ids.length > 0) {
    return true
  }
  if (Array.isArray(contents.blocked_claim_ids) && contents.blocked_claim_ids.length > 0) {
    return true
  }
  if (typeof contents.transition_count === 'number') {
    return contents.transition_count > 0
  }
  if (Array.isArray(contents.checkpoints)) {
    return contents.checkpoints.length > 0
  }
  if (contents.finding_counts && typeof contents.finding_counts === 'object') {
    return Object.values(contents.finding_counts).some((value) => Number(value) > 0)
  }
  if (contents.status_counts && typeof contents.status_counts === 'object') {
    return Object.values(contents.status_counts).some((value) => Number(value) > 0)
  }
  return false
}

function buildRecentTurnRefs(turnEntries = []) {
  return turnEntries
    .slice(-5)
    .map((entry) => entry?.manifest_ref)
    .filter((value) => typeof value === 'string' && value.length > 0)
}

function buildStartupRecommendedReadRefs(sessionId) {
  return [
    currentPhaseRef,
    currentTurnContextRef,
    'checkpoints/read-before-act-snapshot.json',
  ].map((ref) => toCanonicalSessionResourceUri(sessionId, ref))
    .filter(Boolean)
}

function buildFailedRecommendedReadRefs(sessionId) {
  return [
    currentPhaseRef,
    currentTurnContextRef,
    'checkpoints/startup-failure.json',
  ].map((ref) => toCanonicalSessionResourceUri(sessionId, ref))
    .filter(Boolean)
}

function buildBlockedTargetRecommendedReadRefs(sessionId, readBeforeAct) {
  const refs = [
    'checkpoints/network-ingress-state.json',
    'checkpoints/session-discovery-model.json',
    'checkpoints/read-before-act-snapshot.json',
    currentTurnContextRef,
  ]
  if (readBeforeAct?.reads?.network_ingress?.contents?.ingress_kind === 'external_managed_ingress') {
    refs.splice(1, 0, 'checkpoints/ingress-provider-probe.json')
  }
  if (
    readBeforeAct?.reads?.network_ingress?.contents?.ingress_kind === 'explicit_proxy_ingress'
    || readBeforeAct?.reads?.runtime_preflight?.proxy_ingress
  ) {
    refs.splice(1, 0, 'checkpoints/proxy-ingress-status.json')
  }
  return refs.map((ref) => toCanonicalSessionResourceUri(sessionId, ref))
    .filter(Boolean)
}

function buildPacketTargetActionability(readBeforeAct) {
  const actionability = readBeforeAct?.reads?.target_actionability
  if (!actionability) {
    return {
      runtime_state: 'ready',
      blocking_reasons: [],
      blocked_goal: null,
      recommended_probe_kind: null,
    }
  }

  return {
    runtime_state: actionability.runtime_state,
    blocking_reasons: Array.isArray(actionability.blocking_reasons) ? [...actionability.blocking_reasons] : [],
    blocked_goal: actionability.blocked_goal ?? null,
    recommended_probe_kind: actionability.recommended_probe_kind ?? null,
    ...(typeof actionability.source === 'string' ? { source: actionability.source } : {}),
  }
}

function buildPacketNetworkIngressSummary(readBeforeAct) {
  return readBeforeAct?.reads?.network_ingress?.contents ?? null
}

export async function syncCurrentPacketPair(store, {
  packetEpoch = `packet-${Date.now()}`,
  packetGeneratedAt = new Date().toISOString(),
} = {}) {
  const phaseState = await store.readJson(currentPhaseRef)
  const turnContext = await store.readJson(currentTurnContextRef)

  if (!phaseState || !turnContext) {
    return null
  }

  const [
    currentObservation,
    readBeforeAct,
    runContract,
    sessionDiscoveryModel,
    startupFailure,
    turnIndex,
  ] = await Promise.all([
    store.readJson(currentObservationRef),
    store.readJson('checkpoints/read-before-act-snapshot.json'),
    store.readJson('checkpoints/run-contract.json'),
    store.readJson('checkpoints/session-discovery-model.json'),
    store.readJson('checkpoints/startup-failure.json'),
    store.readJson('turns/index.json'),
  ])

  const turnEntries = Array.isArray(turnIndex?.entries) ? turnIndex.entries : []
  const activeTurnId = resolveActiveTurnId(phaseState, turnContext)
  const deepReadRequired = readBeforeAct?.resume_context_present === true
  const deepReadReasonCodes = deepReadRequired ? ['resume_context_present'] : []
  const targetActionability = buildPacketTargetActionability(readBeforeAct)
  const recommendedReadRefs = deepReadRequired
    ? buildResumeReadRefs(readBeforeAct)
    : (phaseState.phase === 'failed'
        ? buildFailedRecommendedReadRefs(store.sessionId)
        : (targetActionability.runtime_state === 'blocked'
            ? buildBlockedTargetRecommendedReadRefs(store.sessionId, readBeforeAct)
            : (phaseState.phase === 'startup_pending'
                ? buildStartupRecommendedReadRefs(store.sessionId)
                : [])))
  const laneStatus = readBeforeAct?.reads?.entry_lane_runtime_config?.lane_status ?? {
    uia: { state: 'unknown', reason_codes: [], source: 'runtime_preflight' },
    cua: { state: 'unknown', reason_codes: [], source: 'runtime_preflight' },
  }
  const runtimeStopReason = phaseState?.runtime_stop_reason ?? turnContext?.runtime_stop_reason ?? startupFailure?.reason_code ?? null
  const startupFailureRef = startupFailure ? 'checkpoints/startup-failure.json' : null

  const turnPacket = validateCurrentTurnPacket({
    session_id: phaseState.session_id ?? store.sessionId,
    phase: phaseState.phase,
    current_turn_id: turnContext.current_turn_id ?? null,
    current_observation_ref: currentObservation ? currentObservationRef : currentObservationRef,
    current_observation_summary: summarizeCurrentObservation(currentObservation),
    surface_classification: currentObservation?.snapshot?.surface_classification ?? null,
    target_window: currentObservation?.observation?.targetWindow ?? null,
    last_outcome_kind: turnContext?.current_turn_entry?.outcome_kind ?? phaseState?.outcome ?? null,
    last_verification_status: turnContext?.current_turn_entry?.verification_status ?? null,
    last_refusal_code: phaseState?.last_refusal_code ?? null,
    requested_lane_candidates: readBeforeAct?.reads?.entry_lane_runtime_config?.allowed_lanes ?? [],
    allowed_lanes: readBeforeAct?.reads?.entry_lane_runtime_config?.allowed_lanes ?? [],
    lane_status: laneStatus,
    entry_lane_runtime_status: readBeforeAct?.reads?.entry_lane_runtime_config?.runtime_state ?? null,
    network_ingress_ref: 'checkpoints/network-ingress-state.json',
    network_ingress_summary: buildPacketNetworkIngressSummary(readBeforeAct),
    target_actionability: targetActionability,
    runtime_stop_reason: runtimeStopReason,
    startup_failure_ref: startupFailureRef,
    deep_read_required: deepReadRequired,
    deep_read_reason_codes: deepReadReasonCodes,
    recommended_read_refs: recommendedReadRefs,
    blocked_until_reads_satisfied: [],
    read_before_act_ref: 'checkpoints/read-before-act-snapshot.json',
    current_turn_context_ref: currentTurnContextRef,
    packet_schema_version: currentPacketSchemaVersion,
    packet_epoch: packetEpoch,
    active_turn_id: activeTurnId,
    derived_from_phase_ref: currentPhaseRef,
    derived_from_turn_context_ref: currentTurnContextRef,
    derived_from_observation_ref: currentObservation ? currentObservationRef : null,
    recent_turn_refs: buildRecentTurnRefs(turnEntries),
    packet_generated_at: packetGeneratedAt,
  })

  const sessionPacket = validateCurrentSessionPacket({
    session_id: phaseState.session_id ?? store.sessionId,
    phase: phaseState.phase,
    target_ref: runContract?.target_ref ?? runContract?.knowledge_ref ?? turnContext?.current_target_ref,
    objective_sketch: runContract?.objective_sketch ?? null,
    budget_status: {
      max_steps: runContract?.budget?.max_steps ?? null,
      consumed_steps: turnEntries.length,
    },
    run_contract_ref: 'checkpoints/run-contract.json',
    session_discovery_model_ref: 'checkpoints/session-discovery-model.json',
    current_phase_ref: currentPhaseRef,
    current_turn_context_ref: currentTurnContextRef,
    read_before_act_snapshot_ref: 'checkpoints/read-before-act-snapshot.json',
    required_claim_status: buildRequiredClaimStatus(runContract, sessionDiscoveryModel),
    priority_capabilities: buildPriorityCapabilities(readBeforeAct, sessionDiscoveryModel),
    active_findings: buildActiveFindingIds(readBeforeAct, sessionDiscoveryModel),
    review_trigger_state: null,
    lane_status: laneStatus,
    network_ingress_ref: 'checkpoints/network-ingress-state.json',
    network_ingress_summary: buildPacketNetworkIngressSummary(readBeforeAct),
    target_actionability: targetActionability,
    runtime_stop_reason: runtimeStopReason,
    startup_failure_ref: startupFailureRef,
    deep_read_required: deepReadRequired,
    deep_read_reason_codes: deepReadReasonCodes,
    recommended_read_refs: recommendedReadRefs,
    blocked_until_reads_satisfied: [],
    open_question_count: Array.isArray(sessionDiscoveryModel?.open_questions) ? sessionDiscoveryModel.open_questions.length : 0,
    contradiction_count: Array.isArray(sessionDiscoveryModel?.contradictions) ? sessionDiscoveryModel.contradictions.length : 0,
    hypothesis_count: [
      ...(Array.isArray(sessionDiscoveryModel?.workflow_hypotheses) ? sessionDiscoveryModel.workflow_hypotheses : []),
      ...(Array.isArray(sessionDiscoveryModel?.state_hypotheses) ? sessionDiscoveryModel.state_hypotheses : []),
      ...(Array.isArray(sessionDiscoveryModel?.capability_hypotheses) ? sessionDiscoveryModel.capability_hypotheses : []),
    ].length,
    packet_schema_version: currentPacketSchemaVersion,
    packet_epoch: packetEpoch,
    active_turn_id: activeTurnId,
    derived_from_phase_ref: currentPhaseRef,
    derived_from_turn_context_ref: currentTurnContextRef,
    resume_read_refs: buildResumeReadRefs(readBeforeAct),
    packet_generated_at: packetGeneratedAt,
  })

  await store.writeJson(currentTurnPacketRef, turnPacket, 'Current turn packet')
  await store.writeJson(currentSessionPacketRef, sessionPacket, 'Current session packet')

  return {
    sessionPacket,
    turnPacket,
  }
}

export function createObservationRecord({ sessionId, turnId = null, observation, snapshot, hashes }) {
  return {
    session_id: sessionId,
    turn_id: turnId,
    updated_at: new Date().toISOString(),
    observation,
    snapshot: {
      ...snapshot,
      state_hash: hashes.state_hash,
    },
    hashes,
  }
}

export function rebindObservationRecordToTurn(observationRecord, turnId = null) {
  if (!observationRecord || observationRecord.turn_id === turnId) {
    return observationRecord
  }

  return validateCurrentRuntimeObservationCheckpoint({
    ...observationRecord,
    turn_id: turnId,
    updated_at: new Date().toISOString(),
  })
}

export function createTurnId(index) {
  return `turn-${String(index).padStart(4, '0')}`
}

export async function readTurnIndex(store) {
  const turnIndex = await store.readJson('turns/index.json')
  return Array.isArray(turnIndex?.entries) ? turnIndex.entries : []
}

export async function nextTurnId(store) {
  const entries = await readTurnIndex(store)
  return createTurnId(entries.length + 1)
}
