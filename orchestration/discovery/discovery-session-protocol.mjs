import {
  buildCurrentTurnContext,
  createObservationRecord,
  currentObservationRef,
  currentPhaseRef,
  currentSessionPacketRef,
  currentTurnPacketRef,
  currentTurnContextRef,
  nextTurnId,
  persistCurrentObservation,
  persistCurrentPhase,
  syncCurrentPacketPair,
  persistCurrentTurnContext,
  readCurrentObservation,
  readTurnIndex,
  rebindObservationRecordToTurn,
} from './discovery-session-checkpoints.mjs'
import {
  buildDiscoveryContext,
  buildDiscoveryBootstrapContext,
  buildOperationalPreflight,
  attachDiscoveryRuntimeContext,
  refreshReadBeforeAct,
} from './discovery-session-context.mjs'
import {
  persistStartupBoundaryPhase,
  publishStartupBootstrapBoundary,
  beginStartupAttempt,
  classifyStartupOwnership,
  finishStartupAttempt,
  isOwnedStartupAttemptActive,
  repairProposalPendingReentryState,
  readStartupReentryState,
  resolveStartupStageTimeoutMs,
  runStartupStage,
} from './discovery-session-startup.mjs'
import { createStateSnapshot } from './state-snapshot.mjs'
import { computeStateHashes } from './state-hashing.mjs'
import { resolvePreActionStopReason, isRequestedLaneAllowed } from './supervisor-loop.mjs'
import { classifyDiscoveryReadinessReason, classifyStartupFailureReason } from '../runtime/discovery-readiness-classification.mjs'
import { validateDiscoverySessionSummary } from '../runtime/target-agnostic-discovery-contracts.mjs'
import { discoverySessionCanonicalRouteId } from '../runtime/packet-contracts.mjs'
import { readNetworkActiveCaptureState } from '../../evidence/checkpoints/network-active-capture-state.mjs'
import {
  buildProposalFrontierItem,
  createDefaultDisposition,
  dedupeDiagnostics,
  normalizeDiscoveryStopReason,
  normalizeProposalTargetRef,
  summarizeDisposition,
} from './discovery-session-shared.mjs'

const routeDiagnosticsRef = 'checkpoints/discovery-route-diagnostics.json'
const discoverySummaryRef = 'checkpoints/discovery-summary.json'
const reconciliationStatusRef = 'checkpoints/reconciliation-status.json'
const proposalRuntimeAttemptRef = 'checkpoints/proposal-runtime-attempt.json'
const defaultProposalStageTimeoutMs = 45000
const defaultProxySessionAcceptedIngressFamilies = [
  'external_managed_ingress',
  'explicit_proxy_ingress',
]
const defaultProxySessionPreferredIngressFamily = 'external_managed_ingress'
const defaultProxySessionProviderHints = {
  provider_kinds: ['mihomo'],
}

function createTimestamp() {
  return new Date().toISOString()
}

function cloneIfPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value }
    : null
}

function resolveRequestedNetworkCaptureMode(input = {}) {
  const mode = input.networkCaptureMode ?? input.network_capture_mode ?? null
  return mode === 'proxy' || mode === 'local' ? mode : null
}

function inferRequestedNetworkCaptureModeFromActiveCapture(activeCaptureState = null) {
  return activeCaptureState?.capture_mode === 'proxy'
    ? 'proxy'
    : null
}

function deriveProxySessionContractFields(input = {}) {
  if (resolveRequestedNetworkCaptureMode(input) !== 'proxy') {
    return {
      networkPrerequisites: cloneIfPlainObject(input.networkPrerequisites ?? input.network_prerequisites),
      acceptedIngressFamilies: Array.isArray(input.acceptedIngressFamilies ?? input.accepted_ingress_families)
        ? [...(input.acceptedIngressFamilies ?? input.accepted_ingress_families)]
        : null,
      preferredIngressFamily: input.preferredIngressFamily ?? input.preferred_ingress_family ?? null,
      externalManagedProviderHints: cloneIfPlainObject(
        input.externalManagedProviderHints ?? input.external_managed_provider_hints,
      ),
    }
  }

  const acceptedIngressFamilies = Array.isArray(input.acceptedIngressFamilies ?? input.accepted_ingress_families)
    ? [...(input.acceptedIngressFamilies ?? input.accepted_ingress_families)]
    : [...defaultProxySessionAcceptedIngressFamilies]
  const preferredIngressFamily = (
    typeof (input.preferredIngressFamily ?? input.preferred_ingress_family) === 'string'
    && String(input.preferredIngressFamily ?? input.preferred_ingress_family).trim().length > 0
  )
    ? String(input.preferredIngressFamily ?? input.preferred_ingress_family).trim()
    : (
        acceptedIngressFamilies.includes('external_managed_ingress')
          ? defaultProxySessionPreferredIngressFamily
          : 'explicit_proxy_ingress'
      )
  const externalManagedProviderHints = acceptedIngressFamilies.includes('external_managed_ingress')
    ? (
        cloneIfPlainObject(input.externalManagedProviderHints ?? input.external_managed_provider_hints)
        ?? { ...defaultProxySessionProviderHints }
      )
    : null

  return {
    networkPrerequisites: {
      ...(cloneIfPlainObject(input.networkPrerequisites ?? input.network_prerequisites) ?? {}),
      requires_proxy_request_send_surface: true,
    },
    acceptedIngressFamilies,
    preferredIngressFamily,
    externalManagedProviderHints,
  }
}

async function resolvePreparedProxyPathForStartup(input = {}, {
  artifactsRoot,
  sessionId,
  activeCaptureState = null,
} = {}) {
  const explicitPreparedProxyPath = input.preparedProxyPath ?? input.prepared_proxy_path ?? null
  if (explicitPreparedProxyPath) {
    return explicitPreparedProxyPath
  }
  if (resolveRequestedNetworkCaptureMode(input) !== 'proxy') {
    return null
  }
  if (typeof artifactsRoot !== 'string' || artifactsRoot.length === 0 || typeof sessionId !== 'string' || sessionId.length === 0) {
    return null
  }

  const resolvedActiveCaptureState = activeCaptureState
    ?? await readNetworkActiveCaptureState({ artifactsRoot, sessionId })
  if (resolvedActiveCaptureState?.capture_mode !== 'proxy') {
    return null
  }
  if (!resolvedActiveCaptureState?.proxy_path || typeof resolvedActiveCaptureState.proxy_path !== 'object') {
    return null
  }
  return resolvedActiveCaptureState.proxy_path
}

function nextProposalRuntimeAttemptId(previousAttempt) {
  const nextNumber = (previousAttempt?.attempt_number ?? 0) + 1
  return `proposal-runtime-attempt-${String(nextNumber).padStart(4, '0')}`
}

async function readProposalRuntimeAttempt(store) {
  return store.readJson(proposalRuntimeAttemptRef)
}

async function recordProposalRuntimeAttempt(store, payload = {}) {
  const existing = await readProposalRuntimeAttempt(store)
  const updated = {
    session_id: store.sessionId,
    turn_id: payload.turn_id ?? existing?.turn_id ?? null,
    attempt_id: payload.attempt_id ?? existing?.attempt_id ?? nextProposalRuntimeAttemptId(existing),
    attempt_number: payload.attempt_number ?? existing?.attempt_number ?? 1,
    status: payload.status ?? existing?.status ?? 'active',
    stage_id: payload.stage_id ?? existing?.stage_id ?? 'execution',
    previous_attempt_id: payload.previous_attempt_id ?? existing?.previous_attempt_id ?? null,
    started_at: payload.started_at ?? existing?.started_at ?? createTimestamp(),
    finished_at: payload.finished_at ?? existing?.finished_at ?? null,
    last_reason_code: payload.last_reason_code ?? existing?.last_reason_code ?? null,
    updated_at: createTimestamp(),
  }
  await store.writeJson(proposalRuntimeAttemptRef, updated, 'Discovery proposal runtime attempt metadata')
  return updated
}

async function beginProposalRuntimeAttempt(store, {
  turnId,
  stageId = 'execution',
} = {}) {
  const existing = await readProposalRuntimeAttempt(store)
  return recordProposalRuntimeAttempt(store, {
    turn_id: turnId,
    attempt_id: nextProposalRuntimeAttemptId(existing),
    attempt_number: (existing?.attempt_number ?? 0) + 1,
    status: 'active',
    stage_id: stageId,
    previous_attempt_id: existing?.attempt_id ?? null,
    started_at: createTimestamp(),
    finished_at: null,
    last_reason_code: null,
  })
}

async function updateProposalRuntimeAttemptStage(store, {
  attemptId,
  turnId,
  stageId,
} = {}) {
  const currentAttempt = await readProposalRuntimeAttempt(store)
  if (
    currentAttempt?.attempt_id !== attemptId
    || currentAttempt?.turn_id !== turnId
    || currentAttempt?.status !== 'active'
  ) {
    return currentAttempt
  }
  return recordProposalRuntimeAttempt(store, {
    ...currentAttempt,
    stage_id: stageId ?? currentAttempt.stage_id ?? 'execution',
    finished_at: null,
  })
}

async function isOwnedProposalRuntimeAttemptActive(store, {
  attemptId,
  turnId,
} = {}) {
  if (typeof attemptId !== 'string' || attemptId.length === 0 || typeof turnId !== 'string' || turnId.length === 0) {
    return false
  }
  const currentAttempt = await readProposalRuntimeAttempt(store)
  return (
    currentAttempt?.attempt_id === attemptId
    && currentAttempt?.turn_id === turnId
    && currentAttempt?.status === 'active'
  )
}

async function finishProposalRuntimeAttempt(store, {
  attemptId,
  turnId,
  status = 'completed',
  lastReasonCode = null,
} = {}) {
  const currentAttempt = await readProposalRuntimeAttempt(store)
  if (
    currentAttempt?.attempt_id !== attemptId
    || currentAttempt?.turn_id !== turnId
  ) {
    return currentAttempt
  }
  return recordProposalRuntimeAttempt(store, {
    ...currentAttempt,
    status,
    finished_at: status === 'active' ? null : createTimestamp(),
    last_reason_code: lastReasonCode,
  })
}

function normalizePostconditionIntent(value) {
  if (typeof value === 'string' && value.trim()) {
    return { summary: value.trim() }
  }
  return value ?? null
}

function normalizeProposalPayload(value) {
  if (value == null) {
    return {}
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value
  }
  const error = new Error('payload must be an object when present')
  error.reason_code = 'proposal_contract_error'
  throw error
}

function createDiscoveryProviderKind() {
  return 'discovery-session'
}

async function readRouteDiagnostics(store) {
  const existing = await store.readJson(routeDiagnosticsRef)
  return Array.isArray(existing) ? existing : []
}

async function writeRouteDiagnostics(store, routeDiagnostics = []) {
  const deduped = dedupeDiagnostics(routeDiagnostics)
  if (deduped.length > 0) {
    await store.writeJson(routeDiagnosticsRef, deduped, 'Discovery route diagnostics')
  }
  return deduped
}

async function persistTurnBoundCurrentObservation(store, observationRecord, turnId) {
  const reboundObservation = rebindObservationRecordToTurn(observationRecord, turnId)
  if (reboundObservation && reboundObservation !== observationRecord) {
    await persistCurrentObservation(store, reboundObservation)
  }
  return reboundObservation
}

function countConsecutiveRevisitedTransitions(transitions = []) {
  let count = 0
  for (let index = transitions.length - 1; index >= 0; index -= 1) {
    if (transitions[index]?.revisited_state !== true) {
      break
    }
    count += 1
  }
  return count
}

async function summarizeSessionArtifacts(store) {
  const stateRegistry = await store.readJson('checkpoints/state-registry.json')
  const transitionLedger = await store.readJson('checkpoints/transition-ledger.json')
  const sessionState = await store.readJson('runtime/session-state.json')
  const routeDiagnostics = await readRouteDiagnostics(store)
  const turnEntries = await readTurnIndex(store)

  return {
    state_count: Array.isArray(stateRegistry?.states) ? stateRegistry.states.length : 0,
    transition_count: Array.isArray(transitionLedger?.transitions) ? transitionLedger.transitions.length : 0,
    route_diagnostic_count: routeDiagnostics.length,
    turn_count: turnEntries.length,
    prehook_decision_count: sessionState?.prehook_decision_count ?? 0,
    blocked_action_count: sessionState?.blocked_action_count ?? 0,
    routeDiagnostics,
  }
}

async function readCanonicalTurnEntry(store, turnId) {
  if (!turnId) {
    return null
  }
  const turnEntries = await readTurnIndex(store)
  return turnEntries.find((entry) => entry.turn_id === turnId) ?? null
}

function createProposalStageTimeoutError({ stageId, timeoutMs }) {
  const reasonCode = stageId === 'execution'
    ? 'proposal_execution_timeout'
    : 'proposal_post_action_observation_timeout'
  const stageLabel = stageId === 'execution' ? 'execution' : 'post_action_observation'
  const error = new Error(`Proposal stage ${stageLabel} timed out after ${timeoutMs}ms`)
  error.code = 'proposal_stage_timeout'
  error.reason_code = reasonCode
  error.proposal_stage = {
    stage_id: stageId,
    timeout_ms: timeoutMs,
  }
  return error
}

function resolveProposalStageTimeoutMs(input = {}, stageId) {
  const sharedTimeoutMs = input.proposalStageTimeoutMs
    ?? input.proposal_stage_timeout_ms
    ?? defaultProposalStageTimeoutMs

  if (stageId === 'execution') {
    return input.proposalExecutionTimeoutMs
      ?? input.proposal_execution_timeout_ms
      ?? sharedTimeoutMs
  }

  if (stageId === 'post-action-observation') {
    return input.proposalObservationTimeoutMs
      ?? input.proposal_observation_timeout_ms
      ?? sharedTimeoutMs
  }

  return sharedTimeoutMs
}

async function runProposalStage({
  stageId,
  timeoutMs,
  task,
}) {
  let timeoutHandle = null
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(createProposalStageTimeoutError({ stageId, timeoutMs }))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle)
    }
  }
}

function isTurnEntryCanonicallyClosed(entry = null) {
  if (!entry) {
    return true
  }
  return Boolean(entry.verification_ref && entry.outcome_ref && (entry.execution_ref || entry.refusal_ref))
}

async function guardProposalIngress({
  sessionId,
  store,
  runContract,
  readBeforeAct,
  currentObservation,
}) {
  const existingState = await readStartupReentryState(store)
  const turnEntries = await readTurnIndex(store)
  const latestTurnEntry = turnEntries.length > 0 ? turnEntries[turnEntries.length - 1] : null
  const latestTurnId = latestTurnEntry?.turn_id ?? null

  if (latestTurnEntry && !isTurnEntryCanonicallyClosed(latestTurnEntry)) {
    const runtimeStopReason = 'orphan_turn_detected'
    const stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
    const reboundObservation = await persistTurnBoundCurrentObservation(store, currentObservation, latestTurnId)
    const phaseState = await persistCurrentPhase(store, {
      phase: 'stopped_pending_finalization',
      session_id: sessionId,
      stop_reason: stopReason,
      runtime_stop_reason: runtimeStopReason,
    })
    const turnContext = buildCurrentTurnContext({
      sessionId,
      phaseState,
      runContract,
      readBeforeAct,
      currentObservation: reboundObservation,
      currentTurnId: latestTurnId,
      currentTurnEntry: latestTurnEntry,
      nextTurnId: null,
      stopReason,
      runtimeStopReason,
    })
    await persistCurrentTurnContext(store, turnContext)
    await syncCurrentPacketPair(store)
    return {
      blocked: true,
      stopReason,
      runtimeStopReason,
      turnId: latestTurnId,
      currentObservation: reboundObservation,
    }
  }

  if (existingState.currentPhase?.phase === 'proposal_pending') {
    const repairedState = await repairProposalPendingReentryState(store, {
      ...existingState,
      runContract,
      readBeforeAct,
      currentObservation,
    })
    return {
      blocked: false,
      currentObservation: repairedState.currentObservation ?? currentObservation,
    }
  }

  return {
    blocked: false,
    currentObservation,
  }
}

async function resolvePostTurnRuntimeStopReason({ store, budget, runContract }) {
  const transitionLedger = await store.readJson('checkpoints/transition-ledger.json')
  const transitions = Array.isArray(transitionLedger?.transitions) ? transitionLedger.transitions : []
  const turnEntries = await readTurnIndex(store)
  const maxSteps = budget?.max_steps ?? runContract.budget?.max_steps ?? null
  const maxIdleRevisits = budget?.max_idle_revisits ?? runContract.budget?.max_idle_revisits ?? null

  if (typeof maxSteps === 'number' && turnEntries.length >= maxSteps) {
    return 'max-steps'
  }
  if (
    typeof maxIdleRevisits === 'number'
    && countConsecutiveRevisitedTransitions(transitions) >= maxIdleRevisits
  ) {
    return 'max-idle-revisits'
  }

  return null
}

function createInteractiveResponseBase({
  sessionId,
  providerKind,
  readBeforeAct,
  observationRecord = null,
  runtimeStopReason = null,
  stopReason = null,
  phase,
  status,
  turnId = null,
  startupFailureRef = null,
}) {
  return {
    sessionId,
    routeId: discoverySessionCanonicalRouteId,
    providerKind,
    status,
    phase,
    stopReason,
    runtimeStopReason,
    turnId,
    readBeforeActSnapshotRef: 'checkpoints/read-before-act-snapshot.json',
    sessionDiscoveryModelRef: 'checkpoints/session-discovery-model.json',
    sessionStateRef: 'runtime/session-state.json',
    turnIndexRef: 'turns/index.json',
    currentPhaseRef,
    currentTurnContextRef,
    currentObservationRef,
    currentTurnPacketRef,
    currentSessionPacketRef,
    startupFailureRef,
    currentObservation: observationRecord?.observation ?? null,
    currentStateHash: observationRecord?.hashes?.state_hash ?? null,
    allowedLanes: readBeforeAct?.reads?.entry_lane_runtime_config?.allowed_lanes ?? [],
  }
}

function createStartupFailureRecord({
  sessionId,
  error,
  stageId = 'initial_observation',
  stageKind = 'initial_observation',
} = {}) {
  const message = error instanceof Error ? error.message : String(error)
  const classified = classifyStartupFailureReason(error)
  const stageDetails = error?.startup_stage ?? null
  return {
    session_id: sessionId,
    stage: stageKind,
    stage_id: stageDetails?.stage_id ?? stageId,
    stage_kind: stageDetails?.stage_kind ?? stageKind,
    reason_code: classified.reason_code,
    summary: `Discovery startup stage ${stageKind} failed: ${message}`,
    retryable: true,
    started_at: stageDetails?.started_at,
    finished_at: stageDetails?.finished_at,
    timeout_ms: stageDetails?.timeout_ms,
    refusal_reason: classified.refusal_reason,
    cause: {
      name: error instanceof Error ? error.name : null,
      message,
    },
    preflight_ref: 'checkpoints/preflight.json',
    phase_ref: currentPhaseRef,
    created_at: new Date().toISOString(),
  }
}

function buildInitialObservationPersistenceInput(observation) {
  return {
    observation_id: 'observation-initial',
    summary: 'Recorded discovery observation evidence',
    ...(observation?.timestamp ? { observed_at: observation.timestamp } : {}),
    evidence: Array.isArray(observation?.emitted_evidence) ? observation.emitted_evidence : [],
    surface_classification: observation?.surface_classification ?? null,
    target_window: observation?.target_window ?? observation?.targetWindow ?? null,
    state_hash: observation?.state_hash ?? null,
    screenshot_ref: observation?.visual?.screenshotRef ?? observation?.screenshot_ref ?? null,
  }
}

async function createReentryResponse({
  sessionId,
  phase,
  providerKind,
  readBeforeAct,
  currentObservation,
  currentTurnPacket,
  startupFailure,
  stopReason = null,
  runtimeStopReason = null,
}) {
  const normalizedStatus = phase === 'proposal_pending'
    ? 'ready_for_proposal'
    : (phase === 'stopped_pending_finalization'
      ? 'stopped'
      : 'startup_failed')
  return createInteractiveResponseBase({
    sessionId,
    providerKind,
    readBeforeAct,
    observationRecord: currentObservation,
    runtimeStopReason: runtimeStopReason ?? startupFailure?.reason_code ?? null,
    stopReason,
    phase,
    status: normalizedStatus,
    turnId: currentTurnPacket?.active_turn_id ?? null,
    startupFailureRef: startupFailure ? 'checkpoints/startup-failure.json' : null,
  })
}

export async function startDiscoverySession(input = {}) {
  const bootstrapContext = await buildDiscoveryBootstrapContext(input, {
    rehydrate: false,
    providerKind: createDiscoveryProviderKind(),
  })
  const {
    artifactsRoot,
    budget,
    mutationRuntime,
    sessionId,
    store,
    targetHint,
    targetWindow,
  } = bootstrapContext

  const startupActiveCaptureState = await readNetworkActiveCaptureState({ artifactsRoot, sessionId })
  const effectiveNetworkCaptureMode = resolveRequestedNetworkCaptureMode(input)
    ?? inferRequestedNetworkCaptureModeFromActiveCapture(startupActiveCaptureState)
  const startupInput = effectiveNetworkCaptureMode
    ? {
        ...input,
        networkCaptureMode: effectiveNetworkCaptureMode,
      }
    : input

  let existingState = await readStartupReentryState(store)
  const startupStageTimeoutMs = resolveStartupStageTimeoutMs(startupInput)
  let runContract = existingState.runContract
  const startupOwnership = classifyStartupOwnership(existingState)
  const sessionContractFields = deriveProxySessionContractFields(startupInput)

  if (runContract) {
    if (existingState.finalDisposition) {
      throw new Error(`Discovery session already finalized: ${sessionId}`)
    }
    if (existingState.currentPhase?.phase === 'proposal_pending') {
      existingState = await repairProposalPendingReentryState(store, existingState)
      return createReentryResponse({
        sessionId,
        phase: 'proposal_pending',
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct: existingState.readBeforeAct,
        currentObservation: existingState.currentObservation,
        currentTurnPacket: existingState.currentTurnPacket,
      })
    }
    if (existingState.currentPhase?.phase === 'stopped_pending_finalization') {
      return createReentryResponse({
        sessionId,
        phase: 'stopped_pending_finalization',
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct: existingState.readBeforeAct,
        currentObservation: existingState.currentObservation,
        currentTurnPacket: existingState.currentTurnPacket,
        stopReason: existingState.currentPhase.stop_reason ?? null,
        runtimeStopReason: existingState.currentPhase.runtime_stop_reason ?? null,
      })
    }
    if (existingState.startupFailure || existingState.currentPhase?.phase === 'failed') {
      return createReentryResponse({
        sessionId,
        phase: 'failed',
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct: existingState.readBeforeAct,
        currentObservation: existingState.currentObservation,
        currentTurnPacket: existingState.currentTurnPacket,
        startupFailure: existingState.startupFailure,
        stopReason: existingState.currentPhase?.stop_reason ?? 'blocked_by_environment',
        runtimeStopReason: existingState.currentPhase?.runtime_stop_reason ?? existingState.startupFailure?.reason_code ?? null,
      })
    }
  }

  const startupAttempt = await beginStartupAttempt(store, {
    mode: startupOwnership.attempt_mode,
    ownershipKind: startupOwnership.ownership_kind,
    repairKind: startupOwnership.repair_kind,
  })

  if (!runContract) {
    runContract = await mutationRuntime.openreverse_start_session({
      workflow_id: 'discovery-session',
      pack_id: input.packId ?? input.pack_id,
      catalog_id: input.catalogId ?? input.catalog_id,
      workflow_family_id: input.workflowFamilyId ?? input.workflow_family_id,
      session_mode: input.sessionMode ?? input.session_mode,
      ...(targetHint ? { target_hint: targetHint } : {}),
      ...((input.objectiveSketch ?? input.objective_sketch)
        ? { objective_sketch: input.objectiveSketch ?? input.objective_sketch }
        : {}),
      ...(budget ? { budget } : {}),
      ...(sessionContractFields.networkPrerequisites
        ? { network_prerequisites: sessionContractFields.networkPrerequisites }
        : {}),
      ...(sessionContractFields.acceptedIngressFamilies
        ? { accepted_ingress_families: sessionContractFields.acceptedIngressFamilies }
        : {}),
      ...(sessionContractFields.preferredIngressFamily
        ? { preferred_ingress_family: sessionContractFields.preferredIngressFamily }
        : {}),
      ...(sessionContractFields.externalManagedProviderHints
        ? {
            external_managed_provider_hints: sessionContractFields.externalManagedProviderHints,
          }
        : {}),
      knowledge_ref: input.knowledgeRef ?? input.knowledge_ref,
      target_identity: input.targetIdentity ?? input.target_identity,
      target_version: input.targetVersion ?? input.target_version,
      ...(targetWindow ? { target_window: targetWindow } : {}),
      max_steps: budget?.max_steps ?? null,
      max_idle_revisits: budget?.max_idle_revisits ?? null,
    })
  }

  let {
    preflight,
    readBeforeAct,
  } = await publishStartupBootstrapBoundary({
    mutationRuntime,
    runContract,
    sessionId,
    store,
  })

  let observationRecord
  try {
    const { value: runtimeContext } = await runStartupStage({
      stageId: 'runtime_bindings',
      stageKind: 'runtime_bindings',
      timeoutMs: startupStageTimeoutMs,
      task: () => attachDiscoveryRuntimeContext(bootstrapContext, input),
    })
    const {
      client,
      cuaProvider,
      networkProvider,
      discoveryAdapters,
    } = runtimeContext
    const preparedProxyPath = await resolvePreparedProxyPathForStartup(startupInput, {
      artifactsRoot,
      sessionId,
      activeCaptureState: startupActiveCaptureState,
    })

    preflight = await mutationRuntime.openreverse_record_preflight(await buildOperationalPreflight({
      sessionId,
      runContract,
      targetWindow,
      client,
      cuaProvider,
      networkProvider,
      discoveryAdapters,
      brokerEndpoint: input.brokerEndpoint,
      startupStageTimeoutMs,
      preparedProxyPath,
    }))

    readBeforeAct = await refreshReadBeforeAct(store, sessionId, runContract, preflight)
    const { value: observation } = await runStartupStage({
      stageId: 'initial_observation',
      stageKind: 'initial_observation',
      timeoutMs: startupStageTimeoutMs,
      task: () => mutationRuntime.openreverse_observe_state({}, {
        observationContext: {
          phase: 'initial',
          controlPlane: readBeforeAct,
        },
        observationId: 'observation-initial',
        summary: 'Recorded discovery observation evidence',
        persistGuard: async () => isOwnedStartupAttemptActive(store, startupAttempt.attempt_id),
        persistResult: false,
      }),
    })
    if (observation?.persistence_skipped === true) {
      throw new Error('Initial observation lost startup ownership before canonical persistence.')
    }
    await mutationRuntime.openreverse_record_observation(buildInitialObservationPersistenceInput(observation))
    const snapshot = createStateSnapshot(observation)
    const hashes = computeStateHashes(snapshot)
    observationRecord = createObservationRecord({
      sessionId,
      observation,
      snapshot,
      hashes,
    })
    await persistCurrentObservation(store, observationRecord)
    readBeforeAct = await refreshReadBeforeAct(store, sessionId, runContract, preflight)
  } catch (error) {
    const startupFailure = await mutationRuntime.openreverse_record_startup_failure(createStartupFailureRecord({
      sessionId,
      error,
      stageId: error?.startup_stage?.stage_id ?? 'initial_observation',
      stageKind: error?.startup_stage?.stage_kind ?? 'initial_observation',
    }))
    await persistStartupBoundaryPhase({
      phase: 'failed',
      readBeforeAct,
      runContract,
      runtimeStopReason: startupFailure.reason_code,
      sessionId,
      stopReason: 'blocked_by_environment',
      store,
    })
    await finishStartupAttempt(store, {
      status: 'failed',
      ownershipKind: startupOwnership.ownership_kind,
      lastStageId: error?.startup_stage?.stage_id ?? 'initial_observation',
      lastReasonCode: startupFailure.reason_code,
    })
    return createInteractiveResponseBase({
      sessionId,
      providerKind: createDiscoveryProviderKind(),
      readBeforeAct,
      observationRecord: null,
      runtimeStopReason: startupFailure.reason_code,
      stopReason: 'blocked_by_environment',
      phase: 'failed',
      status: 'startup_failed',
      startupFailureRef: 'checkpoints/startup-failure.json',
    })
  }

  const runtimeStopReason = resolvePreActionStopReason(readBeforeAct)
  if (runtimeStopReason) {
    const stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
    await persistStartupBoundaryPhase({
      currentObservation: observationRecord,
      phase: 'stopped_pending_finalization',
      readBeforeAct,
      runContract,
      runtimeStopReason,
      sessionId,
      stopReason,
      store,
    })
    await finishStartupAttempt(store, {
      status: 'completed',
      ownershipKind: startupOwnership.ownership_kind,
      lastStageId: 'preflight_completed',
      lastReasonCode: runtimeStopReason,
    })
    return createInteractiveResponseBase({
      sessionId,
      providerKind: createDiscoveryProviderKind(),
      readBeforeAct,
      observationRecord,
      runtimeStopReason,
      stopReason,
      phase: 'stopped_pending_finalization',
      status: 'stopped',
    })
  }

  const nextTurnIdValue = await nextTurnId(store)
  await persistCurrentPhase(store, {
    phase: 'proposal_pending',
    session_id: sessionId,
    next_turn_id: nextTurnIdValue,
  })
  await persistCurrentTurnContext(store, buildCurrentTurnContext({
    sessionId,
    phaseState: {
      phase: 'proposal_pending',
      session_id: sessionId,
      next_turn_id: nextTurnIdValue,
    },
    runContract,
    readBeforeAct,
    currentObservation: observationRecord,
    nextTurnId: nextTurnIdValue,
  }))
  await syncCurrentPacketPair(store)
  await finishStartupAttempt(store, {
    status: 'completed',
    ownershipKind: startupOwnership.ownership_kind,
    lastStageId: 'proposal_pending',
  })

  return createInteractiveResponseBase({
    sessionId,
    providerKind: createDiscoveryProviderKind(),
    readBeforeAct,
    observationRecord,
    phase: 'proposal_pending',
    status: 'ready_for_proposal',
  })
}

export async function submitDiscoveryProposal(input = {}) {
  const context = await buildDiscoveryContext(input, {
    rehydrate: true,
    providerKind: createDiscoveryProviderKind(),
  })
  const {
    budget,
    mutationRuntime,
    networkProvider,
    sessionId,
    store,
  } = context

  const runContract = await store.readJson('checkpoints/run-contract.json')
  const preflight = await store.readJson('checkpoints/preflight.json')
  let currentObservation = await readCurrentObservation(store)
  if (!runContract || !preflight || !currentObservation) {
    throw new Error(`Discovery session has not been started: ${sessionId}`)
  }
  if (await store.readJson('final/disposition.json')) {
    throw new Error(`Discovery session already finalized: ${sessionId}`)
  }

  let readBeforeAct = await refreshReadBeforeAct(store, sessionId, runContract, preflight)
  const preActionStopReason = resolvePreActionStopReason(readBeforeAct)
  if (preActionStopReason) {
    const stopReason = normalizeDiscoveryStopReason(preActionStopReason)
    await persistCurrentTurnContext(store, buildCurrentTurnContext({
      sessionId,
      phaseState: {
        phase: 'stopped_pending_finalization',
        session_id: sessionId,
        stop_reason: stopReason,
        runtime_stop_reason: preActionStopReason,
      },
      runContract,
      readBeforeAct,
      currentObservation,
      nextTurnId: null,
      stopReason,
      runtimeStopReason: preActionStopReason,
    }))
    await persistCurrentPhase(store, {
      phase: 'stopped_pending_finalization',
      session_id: sessionId,
      stop_reason: stopReason,
      runtime_stop_reason: preActionStopReason,
    })
    await syncCurrentPacketPair(store)
    return createInteractiveResponseBase({
      sessionId,
      providerKind: createDiscoveryProviderKind(),
      readBeforeAct,
      observationRecord: currentObservation,
      runtimeStopReason: preActionStopReason,
      stopReason,
      phase: 'stopped_pending_finalization',
      status: 'stopped',
    })
  }

  const proposalIngress = await guardProposalIngress({
    sessionId,
    store,
    runContract,
    readBeforeAct,
    currentObservation,
  })
  currentObservation = proposalIngress.currentObservation ?? currentObservation
  if (proposalIngress.blocked) {
    return {
      ...createInteractiveResponseBase({
        sessionId,
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct,
        observationRecord: currentObservation,
        runtimeStopReason: proposalIngress.runtimeStopReason,
        stopReason: proposalIngress.stopReason,
        phase: 'stopped_pending_finalization',
        status: 'stopped',
        turnId: proposalIngress.turnId,
      }),
      routeDiagnostics: await readRouteDiagnostics(store),
    }
  }

  const normalizedPayload = normalizeProposalPayload(input.payload)
  const proposal = {
    proposal_id: input.proposalId ?? input.proposal_id,
    requested_lane: input.requestedLane ?? input.requested_lane,
    action_kind: input.actionKind ?? input.action_kind,
    target_ref: normalizeProposalTargetRef(input.targetRef ?? input.target_ref, normalizedPayload),
    payload: normalizedPayload,
    postcondition_intent: normalizePostconditionIntent(input.postconditionIntent ?? input.postcondition_intent),
    visual_hints: input.visualHints ?? input.visual_hints ?? [],
    risk_class: input.riskClass ?? input.risk_class ?? 'low',
  }

  if (!proposal.proposal_id || !proposal.requested_lane || !proposal.action_kind) {
    throw new Error('submitDiscoveryProposal requires proposal_id, requested_lane, and action_kind.')
  }

  const turnId = await nextTurnId(store)
  if (!isRequestedLaneAllowed(readBeforeAct, proposal.requested_lane)) {
    const refusal = await mutationRuntime.runRuntimeOwnedProposalRefusal({
      turnId,
      proposal,
      refusalCode: 'requested_lane_not_allowed',
      refusalMessage: `Requested lane ${proposal.requested_lane} is not allowed by the pinned control plane.`,
    })
    currentObservation = await persistTurnBoundCurrentObservation(store, currentObservation, turnId)
    const nextTurnIdValue = await nextTurnId(store)
    const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
    await persistCurrentPhase(store, {
      phase: 'proposal_pending',
      session_id: sessionId,
      next_turn_id: nextTurnIdValue,
      last_refusal_code: refusal.lane_refusal?.refusal_code ?? 'requested_lane_not_allowed',
    })
    await persistCurrentTurnContext(store, buildCurrentTurnContext({
      sessionId,
      phaseState: {
        phase: 'proposal_pending',
        session_id: sessionId,
        next_turn_id: nextTurnIdValue,
        last_refusal_code: refusal.lane_refusal?.refusal_code ?? 'requested_lane_not_allowed',
      },
      runContract,
      readBeforeAct,
      currentObservation,
      currentTurnId: turnId,
      currentTurnEntry,
      nextTurnId: nextTurnIdValue,
      stopReason: null,
      runtimeStopReason: null,
    }))
    await syncCurrentPacketPair(store)
    return {
      ...createInteractiveResponseBase({
        sessionId,
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct,
        observationRecord: currentObservation,
        phase: 'proposal_pending',
        status: 'proposal_rejected',
        turnId,
      }),
      refusal: refusal.lane_refusal ?? null,
      turnManifestRef: `turns/${turnId}/manifest.json`,
    }
  }

  const executionContext = {
    turnId,
    proposal,
    snapshot: currentObservation.snapshot,
    stateHash: currentObservation.hashes.state_hash,
    controlPlane: readBeforeAct,
    sessionDiscoveryModel: await store.readJson('checkpoints/session-discovery-model.json'),
    frontierItem: buildProposalFrontierItem(proposal),
    runtimeActionClass: proposal.payload?.runtime_action_class ?? null,
  }
  const actionRequest = {
    action_id: proposal.proposal_id,
    action_kind: proposal.action_kind,
    target_ref: proposal.target_ref ?? null,
    payload: proposal.payload ?? {},
  }
  const proposalRuntimeAttempt = await beginProposalRuntimeAttempt(store, {
    turnId,
    stageId: 'execution',
  })
  const proposalPersistGuard = async () => await isOwnedProposalRuntimeAttemptActive(store, {
    attemptId: proposalRuntimeAttempt.attempt_id,
    turnId,
  })
  let proposalRuntimeAttemptClosed = false
  async function closeProposalRuntimeAttempt(status, lastReasonCode = null) {
    if (proposalRuntimeAttemptClosed) {
      return
    }
    proposalRuntimeAttemptClosed = true
    await finishProposalRuntimeAttempt(store, {
      attemptId: proposalRuntimeAttempt.attempt_id,
      turnId,
      status,
      lastReasonCode,
    })
  }

  let execution = null
  let accumulatedRouteDiagnostics = await readRouteDiagnostics(store)

  try {
    // Once proposal ingress allocates a turn id, the turn must close canonically even if
    // execution or post-action observation times out before the outer MCP caller gives up.
    execution = await runProposalStage({
      stageId: 'execution',
      timeoutMs: resolveProposalStageTimeoutMs(input, 'execution'),
      task: async () => {
        if (proposal.requested_lane === 'network_provider_runtime') {
          return mutationRuntime.runRuntimeOwnedIngressAction({
            networkProvider,
            actionRequest,
            executionContext,
            turnId,
            observationId: proposal.proposal_id,
            summary: 'Recorded discovery ingress execution evidence',
            persistGuard: proposalPersistGuard,
          })
        }

        return mutationRuntime.openreverse_execute_action(actionRequest, {
          mainPath: true,
          executionContext,
          turnId,
          observationId: proposal.proposal_id,
          summary: 'Recorded discovery execution evidence',
          persistGuard: proposalPersistGuard,
          preHook: {
            boundaryObservation: {
              surface_classification: currentObservation.snapshot?.surface_classification ?? 'target_main_window',
              caused_by_target_action: currentObservation.snapshot?.caused_by_target_action ?? false,
              policy_allows_system_dialog: currentObservation.snapshot?.policy_allows_system_dialog ?? false,
            },
          },
        })
      },
    })

    accumulatedRouteDiagnostics = await writeRouteDiagnostics(store, [
      ...(await readRouteDiagnostics(store)),
      ...(execution.route_diagnostics ?? []),
    ])

    if (
      execution?.lane_refusal
      && !(typeof execution?.stop_reason === 'string' && execution.stop_reason.length > 0)
    ) {
      await closeProposalRuntimeAttempt('completed', execution.lane_refusal.refusal_code ?? null)
      currentObservation = await persistTurnBoundCurrentObservation(store, currentObservation, turnId)
      const nextTurnIdValue = await nextTurnId(store)
      const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
      await persistCurrentPhase(store, {
        phase: 'proposal_pending',
        session_id: sessionId,
        next_turn_id: nextTurnIdValue,
        last_refusal_code: execution.lane_refusal.refusal_code ?? null,
      })
      await persistCurrentTurnContext(store, buildCurrentTurnContext({
        sessionId,
        phaseState: {
          phase: 'proposal_pending',
          session_id: sessionId,
          next_turn_id: nextTurnIdValue,
          last_refusal_code: execution.lane_refusal.refusal_code ?? null,
        },
        runContract,
        readBeforeAct,
        currentObservation,
        currentTurnId: turnId,
        currentTurnEntry,
        nextTurnId: nextTurnIdValue,
        stopReason: null,
        runtimeStopReason: null,
      }))
      await syncCurrentPacketPair(store)
      return {
        ...createInteractiveResponseBase({
          sessionId,
          providerKind: createDiscoveryProviderKind(),
          readBeforeAct,
          observationRecord: currentObservation,
          phase: 'proposal_pending',
          status: 'ready_for_proposal',
          turnId,
        }),
        turnManifestRef: `turns/${turnId}/manifest.json`,
        routeDiagnostics: accumulatedRouteDiagnostics,
        laneRefusal: execution.lane_refusal,
        executionProvider: execution.execution_provider ?? null,
        verificationOutcome: execution.verification_outcome ?? null,
      }
    }

    if (typeof execution?.stop_reason === 'string' && execution.stop_reason.length > 0) {
      await closeProposalRuntimeAttempt('completed', execution.stop_reason)
      const stopReason = normalizeDiscoveryStopReason(execution.stop_reason)
      currentObservation = await persistTurnBoundCurrentObservation(store, currentObservation, turnId)
      const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
      await persistCurrentTurnContext(store, buildCurrentTurnContext({
        sessionId,
        phaseState: {
          phase: 'stopped_pending_finalization',
          session_id: sessionId,
          stop_reason: stopReason,
          runtime_stop_reason: execution.stop_reason,
        },
        runContract,
        readBeforeAct,
        currentObservation,
        currentTurnId: turnId,
        currentTurnEntry,
        nextTurnId: null,
        stopReason,
        runtimeStopReason: execution.stop_reason,
      }))
      await persistCurrentPhase(store, {
        phase: 'stopped_pending_finalization',
        session_id: sessionId,
        stop_reason: stopReason,
        runtime_stop_reason: execution.stop_reason,
      })
      await syncCurrentPacketPair(store)
      return {
        ...createInteractiveResponseBase({
          sessionId,
          providerKind: createDiscoveryProviderKind(),
          readBeforeAct,
          observationRecord: currentObservation,
          runtimeStopReason: execution.stop_reason,
          stopReason,
          phase: 'stopped_pending_finalization',
          status: 'stopped',
          turnId,
        }),
        turnManifestRef: `turns/${turnId}/manifest.json`,
        routeDiagnostics: accumulatedRouteDiagnostics,
        laneRefusal: execution.lane_refusal ?? null,
      }
    }

    await updateProposalRuntimeAttemptStage(store, {
      attemptId: proposalRuntimeAttempt.attempt_id,
      turnId,
      stageId: 'post-action-observation',
    })
    const observationAfter = await runProposalStage({
      stageId: 'post-action-observation',
      timeoutMs: resolveProposalStageTimeoutMs(input, 'post-action-observation'),
      task: async () => mutationRuntime.openreverse_observe_state({}, {
        observationContext: {
          phase: 'post-action',
          turnId,
          proposal,
          execution,
          controlPlane: readBeforeAct,
        },
        turnId,
        observationId: `observation-post-action-${proposal.proposal_id}`,
        summary: 'Recorded discovery observation evidence',
        persistGuard: proposalPersistGuard,
      }),
    })
    const nextSnapshot = createStateSnapshot(observationAfter)
    const nextHashes = computeStateHashes(nextSnapshot)

    await mutationRuntime.runRuntimeOwnedTransition({
      turnId,
      from_state_hash: currentObservation.hashes.state_hash,
      to_state_hash: nextHashes.state_hash,
      action_ref: proposal.proposal_id,
      action_origin: proposal.requested_lane,
      execution_provider: execution.execution_provider ?? 'unknown-provider',
      verification_outcome: execution.verification_outcome ?? 'unknown',
      route_diagnostics: execution.route_diagnostics ?? [],
      evidence_refs: execution.evidence_refs ?? [],
      revisited_state: currentObservation.hashes.state_hash === nextHashes.state_hash,
    })

    const observationRecord = createObservationRecord({
      sessionId,
      turnId,
      observation: observationAfter,
      snapshot: nextSnapshot,
      hashes: nextHashes,
    })
    await persistCurrentObservation(store, observationRecord)
    readBeforeAct = await refreshReadBeforeAct(store, sessionId, runContract, preflight)

    const runtimeStopReason = await resolvePostTurnRuntimeStopReason({
      store,
      budget,
      runContract,
    })

    if (runtimeStopReason) {
      await closeProposalRuntimeAttempt('completed', runtimeStopReason)
      const stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
      const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
      await persistCurrentTurnContext(store, buildCurrentTurnContext({
        sessionId,
        phaseState: {
          phase: 'stopped_pending_finalization',
          session_id: sessionId,
          stop_reason: stopReason,
          runtime_stop_reason: runtimeStopReason,
        },
        runContract,
        readBeforeAct,
        currentObservation: observationRecord,
        currentTurnId: turnId,
        currentTurnEntry,
        nextTurnId: null,
        stopReason,
        runtimeStopReason,
      }))
      await persistCurrentPhase(store, {
        phase: 'stopped_pending_finalization',
        session_id: sessionId,
        stop_reason: stopReason,
        runtime_stop_reason: runtimeStopReason,
      })
      await syncCurrentPacketPair(store)
      return {
        ...createInteractiveResponseBase({
          sessionId,
          providerKind: createDiscoveryProviderKind(),
          readBeforeAct,
          observationRecord,
          runtimeStopReason,
          stopReason,
          phase: 'stopped_pending_finalization',
          status: 'stopped',
          turnId,
        }),
        turnManifestRef: `turns/${turnId}/manifest.json`,
        routeDiagnostics: accumulatedRouteDiagnostics,
        executionProvider: execution.execution_provider ?? null,
        verificationOutcome: execution.verification_outcome ?? null,
      }
    }

    await closeProposalRuntimeAttempt('completed')
    const nextTurnIdValue = await nextTurnId(store)
    const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
    await persistCurrentPhase(store, {
      phase: 'proposal_pending',
      session_id: sessionId,
      next_turn_id: nextTurnIdValue,
    })
    await persistCurrentTurnContext(store, buildCurrentTurnContext({
      sessionId,
      phaseState: {
        phase: 'proposal_pending',
        session_id: sessionId,
        next_turn_id: nextTurnIdValue,
      },
      runContract,
      readBeforeAct,
      currentObservation: observationRecord,
      currentTurnId: turnId,
      currentTurnEntry,
      nextTurnId: nextTurnIdValue,
    }))
    await syncCurrentPacketPair(store)

    return {
      ...createInteractiveResponseBase({
        sessionId,
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct,
        observationRecord,
        phase: 'proposal_pending',
        status: 'ready_for_proposal',
        turnId,
      }),
      turnManifestRef: `turns/${turnId}/manifest.json`,
      routeDiagnostics: accumulatedRouteDiagnostics,
      executionProvider: execution.execution_provider ?? null,
      verificationOutcome: execution.verification_outcome ?? null,
    }
  } catch (error) {
    const failureReasonCode = error?.reason_code
      ?? classifyDiscoveryReadinessReason(error instanceof Error ? error.message : String(error), { fallback: 'transport_error' }).reason_code
    await closeProposalRuntimeAttempt(error?.code === 'proposal_stage_timeout' ? 'timed_out' : 'failed', failureReasonCode)
    const persistedFailure = await mutationRuntime.runRuntimeOwnedTurnFailure({
      turnId,
      stage: execution ? 'post-action-observation' : 'execution',
      error,
      execution,
    })
    const runtimeStopReason = await resolvePostTurnRuntimeStopReason({
      store,
      budget,
      runContract,
    })

    if (runtimeStopReason) {
      const stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
      const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
      await persistCurrentTurnContext(store, buildCurrentTurnContext({
        sessionId,
        phaseState: {
          phase: 'stopped_pending_finalization',
          session_id: sessionId,
          stop_reason: stopReason,
          runtime_stop_reason: runtimeStopReason,
        },
        runContract,
        readBeforeAct,
        currentObservation,
        currentTurnId: turnId,
        currentTurnEntry,
        nextTurnId: null,
        stopReason,
        runtimeStopReason,
      }))
      await persistCurrentPhase(store, {
        phase: 'stopped_pending_finalization',
        session_id: sessionId,
        stop_reason: stopReason,
        runtime_stop_reason: runtimeStopReason,
      })
      await syncCurrentPacketPair(store)
      return {
        ...createInteractiveResponseBase({
          sessionId,
          providerKind: createDiscoveryProviderKind(),
          readBeforeAct,
          observationRecord: currentObservation,
          runtimeStopReason,
          stopReason,
          phase: 'stopped_pending_finalization',
          status: 'stopped',
          turnId,
        }),
        turnManifestRef: `turns/${turnId}/manifest.json`,
        routeDiagnostics: accumulatedRouteDiagnostics,
        executionProvider: persistedFailure.execution_provider ?? execution?.execution_provider ?? null,
        verificationOutcome: 'failed',
        failureReasonCode: persistedFailure.reason_code ?? failureReasonCode,
        failureMessage: persistedFailure.reason_message ?? (error instanceof Error ? error.message : String(error)),
      }
    }

    currentObservation = await persistTurnBoundCurrentObservation(store, currentObservation, turnId)
    const nextTurnIdValue = await nextTurnId(store)
    const currentTurnEntry = await readCanonicalTurnEntry(store, turnId)
    await persistCurrentPhase(store, {
      phase: 'proposal_pending',
      session_id: sessionId,
      next_turn_id: nextTurnIdValue,
    })
    await persistCurrentTurnContext(store, buildCurrentTurnContext({
      sessionId,
      phaseState: {
        phase: 'proposal_pending',
        session_id: sessionId,
        next_turn_id: nextTurnIdValue,
      },
      runContract,
      readBeforeAct,
      currentObservation,
      currentTurnId: turnId,
      currentTurnEntry,
      nextTurnId: nextTurnIdValue,
    }))
    await syncCurrentPacketPair(store)

    return {
      ...createInteractiveResponseBase({
        sessionId,
        providerKind: createDiscoveryProviderKind(),
        readBeforeAct,
        observationRecord: currentObservation,
        phase: 'proposal_pending',
        status: 'ready_for_proposal',
        turnId,
      }),
      turnManifestRef: `turns/${turnId}/manifest.json`,
      routeDiagnostics: accumulatedRouteDiagnostics,
      executionProvider: persistedFailure.execution_provider ?? execution?.execution_provider ?? null,
      verificationOutcome: 'failed',
      failureReasonCode: persistedFailure.reason_code ?? failureReasonCode,
      failureMessage: persistedFailure.reason_message ?? (error instanceof Error ? error.message : String(error)),
    }
  }
}

export async function finalizeDiscoverySession(input = {}) {
  const context = await buildDiscoveryContext(input, {
    rehydrate: true,
    providerKind: createDiscoveryProviderKind(),
  })
  const { mutationRuntime, sessionId, store } = context

  const phaseState = await store.readJson(currentPhaseRef)
  const runContract = await store.readJson('checkpoints/run-contract.json')
  if (!runContract) {
    throw new Error(`Discovery session has not been started: ${sessionId}`)
  }

  const summarized = await summarizeSessionArtifacts(store)
  const runtimeStopReason = input.runtimeStopReason
    ?? input.runtime_stop_reason
    ?? phaseState?.runtime_stop_reason
    ?? null
  const stopReason = input.stopReason
    ?? input.stop_reason
    ?? phaseState?.stop_reason
    ?? normalizeDiscoveryStopReason(runtimeStopReason ?? 'explicit-operator-stop')
  const summaryPayload = {
    session_id: sessionId,
    provider_kind: createDiscoveryProviderKind(),
    route_id: discoverySessionCanonicalRouteId,
    stop_reason: stopReason,
    runtime_stop_reason: runtimeStopReason,
    state_count: summarized.state_count,
    transition_count: summarized.transition_count,
    remaining_frontier_count: 0,
    route_diagnostic_count: summarized.route_diagnostic_count,
    turn_count: summarized.turn_count,
    online_discovery_status: 'online_discovery_closed',
    reconciliation_status: 'reconciliation_pending',
    prehook_decision_count: summarized.prehook_decision_count,
    blocked_action_count: summarized.blocked_action_count,
  }

  await store.writeJson(discoverySummaryRef, validateDiscoverySessionSummary(summaryPayload), 'Discovery session summary')
  await store.writeJson(
    reconciliationStatusRef,
    {
      session_id: sessionId,
      status: 'reconciliation_pending',
      created_at: new Date().toISOString(),
    },
    'Post-run reconciliation status',
  )

  const disposition = createDefaultDisposition(summaryPayload)
  const summaryMarkdown = summarizeDisposition(summaryPayload)
  const { bundle } = await mutationRuntime.openreverse_finalize_session({
    disposition,
    summaryText: summaryMarkdown,
    providerKind: createDiscoveryProviderKind(),
    routeDiagnostics: summarized.routeDiagnostics,
    routeGaps: [],
    proposedRoutes: [],
    eventLog: [],
  })
  await persistCurrentPhase(store, {
    phase: 'online_discovery_closed',
    outcome: disposition.outcome,
    reconciliation_status: 'reconciliation_pending',
    stop_reason: stopReason,
    runtime_stop_reason: runtimeStopReason,
  })
  const currentObservation = await readCurrentObservation(store)
  const turnEntries = await readTurnIndex(store)
  const currentTurnEntry = turnEntries.at(-1) ?? null
  await persistCurrentTurnContext(store, buildCurrentTurnContext({
    sessionId,
    phaseState: {
      phase: 'online_discovery_closed',
      outcome: disposition.outcome,
      reconciliation_status: 'reconciliation_pending',
      stop_reason: stopReason,
      runtime_stop_reason: runtimeStopReason,
    },
    runContract,
    readBeforeAct: null,
    currentObservation,
    currentTurnId: currentTurnEntry?.turn_id ?? null,
    currentTurnEntry,
    nextTurnId: null,
    stopReason,
    runtimeStopReason,
  }))
  await syncCurrentPacketPair(store)

  return {
    sessionId,
    routeId: discoverySessionCanonicalRouteId,
    providerKind: createDiscoveryProviderKind(),
    artifactRoot: store.sessionRoot,
    summary: summaryPayload,
    disposition,
    bundle,
    stopReason,
    runtimeStopReason,
  }
}
