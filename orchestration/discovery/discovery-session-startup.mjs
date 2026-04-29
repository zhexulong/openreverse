import {
  buildCurrentTurnContext,
  nextTurnId,
  persistCurrentObservation,
  persistCurrentPhase,
  persistCurrentTurnContext,
  readTurnIndex,
  rebindObservationRecordToTurn,
  syncCurrentPacketPair,
} from './discovery-session-checkpoints.mjs'
import { refreshReadBeforeAct } from './discovery-session-context.mjs'

const startupAttemptRef = 'checkpoints/startup-attempt.json'
const defaultStartupStageTimeoutMs = 5000

function createTimestamp() {
  return new Date().toISOString()
}

function nextStartupAttemptId(previousAttempt) {
  const nextNumber = (previousAttempt?.attempt_number ?? 0) + 1
  return `startup-attempt-${String(nextNumber).padStart(4, '0')}`
}

function createStartupPendingPreflight() {
  return {
    status: 'startup_pending',
    has_client: false,
    has_cua_provider: false,
    has_observe_impl: false,
    has_execute_impl: false,
    uia_probe_status: 'unknown',
    uia_probe_reason_code: 'startup_pending',
    cua_probe_status: 'unknown',
    cua_probe_reason_code: 'startup_pending',
    target_window_probe_status: 'unknown',
    target_window_probe_reason_code: 'startup_pending',
  }
}

function createStartupStageTimeoutError({ stageId, stageKind, timeoutMs }) {
  const error = new Error(`Startup stage ${stageId} (${stageKind}) timed out after ${timeoutMs}ms`)
  error.code = 'startup_stage_timeout'
  error.stage_id = stageId
  error.stage_kind = stageKind
  error.timeout_ms = timeoutMs
  return error
}

export function resolveStartupStageTimeoutMs(input = {}) {
  return input.startupStageTimeoutMs
    ?? input.startup_stage_timeout_ms
    ?? defaultStartupStageTimeoutMs
}

export function isStartupStageTimeoutError(error) {
  return error?.code === 'startup_stage_timeout'
}

export async function runStartupStage({
  stageId,
  stageKind,
  timeoutMs,
  task,
}) {
  const startedAt = createTimestamp()
  let timeoutHandle = null
  try {
    const value = await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(createStartupStageTimeoutError({ stageId, stageKind, timeoutMs }))
        }, timeoutMs)
      }),
    ])
    return {
      value,
      stage: {
        stage_id: stageId,
        stage_kind: stageKind,
        started_at: startedAt,
        finished_at: createTimestamp(),
        timeout_ms: timeoutMs,
        status: 'completed',
        reason_code: null,
        refusal_reason: null,
      },
    }
  } catch (error) {
    const stageError = isStartupStageTimeoutError(error)
      ? error
      : error
    stageError.startup_stage = {
      stage_id: stageId,
      stage_kind: stageKind,
      started_at: startedAt,
      finished_at: createTimestamp(),
      timeout_ms: timeoutMs,
      status: isStartupStageTimeoutError(error) ? 'timed_out' : 'failed',
      reason_code: isStartupStageTimeoutError(error) ? 'startup_stage_timeout' : null,
      refusal_reason: error instanceof Error ? error.message : String(error),
    }
    throw stageError
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle)
    }
  }
}

export async function readStartupAttempt(store) {
  return store.readJson(startupAttemptRef)
}

export async function isOwnedStartupAttemptActive(store, attemptId) {
  if (typeof attemptId !== 'string' || attemptId.length === 0) {
    return false
  }
  const currentAttempt = await readStartupAttempt(store)
  return currentAttempt?.attempt_id === attemptId && currentAttempt?.status === 'active'
}

export async function recordStartupAttempt(store, payload = {}) {
  const existing = await readStartupAttempt(store)
  const updated = {
    session_id: store.sessionId,
    attempt_id: payload.attempt_id ?? existing?.attempt_id ?? nextStartupAttemptId(existing),
    attempt_number: payload.attempt_number ?? existing?.attempt_number ?? 1,
    status: payload.status ?? existing?.status ?? 'active',
    ownership_kind: payload.ownership_kind ?? existing?.ownership_kind ?? 'new_startup',
    resume_count: payload.resume_count ?? existing?.resume_count ?? 0,
    repair_count: payload.repair_count ?? existing?.repair_count ?? 0,
    last_repair_kind: payload.last_repair_kind ?? existing?.last_repair_kind ?? null,
    previous_attempt_id: payload.previous_attempt_id ?? existing?.previous_attempt_id ?? null,
    last_stage_id: payload.last_stage_id ?? existing?.last_stage_id ?? null,
    last_reason_code: payload.last_reason_code ?? existing?.last_reason_code ?? null,
    started_at: payload.started_at ?? existing?.started_at ?? createTimestamp(),
    finished_at: payload.finished_at ?? existing?.finished_at ?? null,
    updated_at: createTimestamp(),
  }
  await store.writeJson(startupAttemptRef, updated, 'Discovery startup attempt metadata')
  return updated
}

export async function beginStartupAttempt(store, {
  mode = 'new',
  ownershipKind = 'new_startup',
  repairKind = null,
} = {}) {
  const existing = await readStartupAttempt(store)
  return recordStartupAttempt(store, {
    attempt_id: nextStartupAttemptId(existing),
    attempt_number: (existing?.attempt_number ?? 0) + 1,
    status: 'active',
    ownership_kind: ownershipKind,
    resume_count: (existing?.resume_count ?? 0) + (mode === 'resume' ? 1 : 0),
    repair_count: (existing?.repair_count ?? 0) + (repairKind ? 1 : 0),
    last_repair_kind: repairKind,
    previous_attempt_id: existing?.attempt_id ?? null,
    last_stage_id: null,
    last_reason_code: null,
    started_at: createTimestamp(),
    finished_at: null,
  })
}

export async function finishStartupAttempt(store, {
  status,
  ownershipKind = null,
  lastStageId = null,
  lastReasonCode = null,
} = {}) {
  return recordStartupAttempt(store, {
    status,
    ...(ownershipKind ? { ownership_kind: ownershipKind } : {}),
    last_stage_id: lastStageId,
    last_reason_code: lastReasonCode,
    finished_at: status === 'active' ? null : createTimestamp(),
  })
}

export function classifyStartupOwnership(state = {}) {
  if (!state.runContract) {
    return {
      reentry_kind: 'fresh_startup',
      attempt_mode: 'new',
      ownership_kind: 'new_startup',
      repair_kind: null,
    }
  }

  if (state.currentPhase?.phase === 'startup_pending') {
    if (state.startupAttempt?.status === 'active') {
      return {
        reentry_kind: 'resume_active_startup',
        attempt_mode: 'resume',
        ownership_kind: 'resumed_active_startup',
        repair_kind: 'resume_active_startup',
      }
    }
    return {
      reentry_kind: 'repair_stale_startup_pending',
      attempt_mode: 'resume',
      ownership_kind: 'repaired_stale_startup_pending',
      repair_kind: 'repair_stale_startup_pending',
    }
  }

  if (!state.currentPhase || !state.currentSessionPacket || !state.currentTurnPacket) {
    return {
      reentry_kind: 'repair_legacy_partial_startup',
      attempt_mode: 'resume',
      ownership_kind: 'repaired_legacy_partial_startup',
      repair_kind: 'repair_legacy_partial_startup',
    }
  }

  return {
    reentry_kind: 'resume_existing_startup',
    attempt_mode: 'resume',
    ownership_kind: 'resumed_existing_startup',
    repair_kind: 'resume_existing_startup',
  }
}

export async function publishStartupBootstrapBoundary({
  mutationRuntime,
  runContract,
  sessionId,
  store,
}) {
  const preflight = await mutationRuntime.openreverse_record_preflight(createStartupPendingPreflight())
  const phaseState = await persistCurrentPhase(store, {
    phase: 'startup_pending',
    session_id: sessionId,
  })
  const readBeforeAct = await refreshReadBeforeAct(store, sessionId, runContract, preflight)
  const turnContext = buildCurrentTurnContext({
    sessionId,
    phaseState,
    runContract,
    readBeforeAct,
    currentObservation: null,
    nextTurnId: null,
  })
  await persistCurrentTurnContext(store, turnContext)
  await syncCurrentPacketPair(store)
  return {
    preflight,
    phaseState,
    readBeforeAct,
    turnContext,
  }
}

export async function persistStartupBoundaryPhase({
  currentObservation = null,
  phase,
  readBeforeAct,
  runContract,
  runtimeStopReason = null,
  sessionId,
  stopReason = null,
  store,
}) {
  const phaseState = await persistCurrentPhase(store, {
    phase,
    session_id: sessionId,
    ...(stopReason ? { stop_reason: stopReason } : {}),
    ...(runtimeStopReason ? { runtime_stop_reason: runtimeStopReason } : {}),
  })
  const turnContext = buildCurrentTurnContext({
    sessionId,
    phaseState,
    runContract,
    readBeforeAct,
    currentObservation,
    nextTurnId: phaseState.next_turn_id ?? null,
    stopReason,
    runtimeStopReason,
  })
  await persistCurrentTurnContext(store, turnContext)
  await syncCurrentPacketPair(store)
  return {
    phaseState,
    turnContext,
  }
}

export async function readStartupReentryState(store) {
  const [
    runContract,
    finalDisposition,
    startupFailure,
    currentPhase,
    currentTurnContext,
    currentTurnPacket,
    currentSessionPacket,
    readBeforeAct,
    currentObservation,
    startupAttempt,
  ] = await Promise.all([
    store.readJson('checkpoints/run-contract.json'),
    store.readJson('final/disposition.json'),
    store.readJson('checkpoints/startup-failure.json'),
    store.readJson('checkpoints/current-phase.json'),
    store.readJson('checkpoints/current-turn-context.json'),
    store.readJson('checkpoints/current-turn-packet.json'),
    store.readJson('checkpoints/current-session-packet.json'),
    store.readJson('checkpoints/read-before-act-snapshot.json'),
    store.readJson('checkpoints/current-runtime-observation.json'),
    store.readJson(startupAttemptRef),
  ])
  return {
    runContract,
    finalDisposition,
    startupFailure,
    currentPhase,
    currentTurnContext,
    currentTurnPacket,
    currentSessionPacket,
    readBeforeAct,
    currentObservation,
    startupAttempt,
  }
}

export async function repairProposalPendingReentryState(store, state = {}) {
  if (state.currentPhase?.phase !== 'proposal_pending') {
    return state
  }

  const turnEntries = await readTurnIndex(store)
  const currentTurnEntry = turnEntries.length > 0 ? turnEntries[turnEntries.length - 1] : null
  const currentTurnId = currentTurnEntry?.turn_id ?? null
  const nextTurnIdValue = await nextTurnId(store)
  const currentObservation = rebindObservationRecordToTurn(state.currentObservation, currentTurnId)

  const contextDrift = !state.currentTurnContext
    || (state.currentTurnContext.current_turn_id ?? null) !== currentTurnId
    || (state.currentTurnContext.current_turn_entry?.turn_id ?? null) !== (currentTurnEntry?.turn_id ?? null)
    || (state.currentTurnContext.current_observation?.turn_id ?? null) !== (currentObservation?.turn_id ?? null)
    || (state.currentTurnContext.next_turn_id ?? null) !== nextTurnIdValue
  const phaseDrift = (state.currentPhase?.next_turn_id ?? null) !== nextTurnIdValue
  const observationDrift = currentObservation !== state.currentObservation
  const turnPacketDrift = !state.currentTurnPacket
    || (state.currentTurnPacket.current_turn_id ?? null) !== currentTurnId
    || (state.currentTurnPacket.active_turn_id ?? null) !== (currentTurnId ?? nextTurnIdValue)
  const sessionPacketDrift = !state.currentSessionPacket
    || (state.currentSessionPacket.active_turn_id ?? null) !== (currentTurnId ?? nextTurnIdValue)

  if (!contextDrift && !phaseDrift && !observationDrift && !turnPacketDrift && !sessionPacketDrift) {
    return state
  }

  if (observationDrift) {
    await persistCurrentObservation(store, currentObservation)
  }

  const phaseState = await persistCurrentPhase(store, {
    ...state.currentPhase,
    phase: 'proposal_pending',
    session_id: state.currentPhase?.session_id ?? store.sessionId,
    next_turn_id: nextTurnIdValue,
  })
  const turnContext = buildCurrentTurnContext({
    sessionId: store.sessionId,
    phaseState,
    runContract: state.runContract,
    readBeforeAct: state.readBeforeAct,
    currentObservation,
    currentTurnId,
    currentTurnEntry,
    nextTurnId: nextTurnIdValue,
  })
  await persistCurrentTurnContext(store, turnContext)
  await syncCurrentPacketPair(store)

  const [currentTurnPacket, currentSessionPacket] = await Promise.all([
    store.readJson('checkpoints/current-turn-packet.json'),
    store.readJson('checkpoints/current-session-packet.json'),
  ])

  return {
    ...state,
    currentPhase: phaseState,
    currentTurnContext: turnContext,
    currentTurnPacket,
    currentSessionPacket,
    currentObservation,
  }
}
