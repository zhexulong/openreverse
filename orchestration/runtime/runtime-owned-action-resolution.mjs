import { adaptCuaProbeToEvidence } from '../../mcp/adapters/cua-trace-adapter.mjs'
import { createDiagnosticEnvelope } from '../../mcp/providers/diagnostic-envelope.mjs'
import { classifyDiscoveryReadinessReason } from './discovery-readiness-classification.mjs'

function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

function assertSuccess(response, message) {
  if (!response?.success) {
    throw new Error(response?.refusal_reason ?? message)
  }
  return response
}

function buildTarget(frontierItem) {
  return {
    automation_id: frontierItem.metadata?.automation_id ?? frontierItem.target_ref,
    name: frontierItem.metadata?.name ?? frontierItem.target_ref,
    control_type: frontierItem.metadata?.control_type ?? null,
  }
}

function buildBrokerPayload(frontierItem) {
  const target = buildTarget(frontierItem)

  switch (frontierItem.action_kind) {
    case 'invoke':
      return { action_type: 'uia_invoke', target }
    case 'expand-collapse':
      return { action_type: 'uia_expand', target }
    case 'select':
      return { action_type: 'uia_select', target }
    case 'scroll':
      return { action_type: 'scroll', target, direction: frontierItem.metadata?.direction ?? 'forward' }
    case 'set-value':
      if (typeof frontierItem.metadata?.value !== 'string') {
        throw new Error(`Discovery action ${frontierItem.frontier_id} requires metadata.value for set-value execution`)
      }
      return { action_type: 'uia_set_value', target, text: frontierItem.metadata.value }
    default:
      throw new Error(`Unsupported discovery action kind: ${frontierItem.action_kind}`)
  }
}

function buildVerifyPayload(frontierItem, snapshot) {
  return {
    expected_condition: 'state-transition',
    target: buildTarget(frontierItem),
    screenshot_ref: snapshot.visual_summary?.screenshot_ref ?? null,
    state_hash: snapshot.state_hash ?? null,
  }
}

function summarizeHints(frontierItem, snapshot, proposal = null) {
  const hints = [
    ...(Array.isArray(proposal?.visual_hints) ? proposal.visual_hints : []),
    ...(Array.isArray(frontierItem.visual_hints) ? frontierItem.visual_hints : []),
    ...(Array.isArray(snapshot.visual_summary?.hints) ? snapshot.visual_summary.hints : []),
  ]
    .map((hint) => hint.description ?? hint.label ?? hint.ref)
    .filter(Boolean)

  return hints.length > 0 ? ` Visual hints: ${hints.join('; ')}.` : ''
}

function summarizePostconditionIntent(postconditionIntent) {
  if (typeof postconditionIntent === 'string' && postconditionIntent.trim()) {
    return postconditionIntent.trim()
  }
  if (!postconditionIntent || typeof postconditionIntent !== 'object') {
    return null
  }

  const firstString = [
    postconditionIntent.summary,
    postconditionIntent.description,
    postconditionIntent.expected,
    postconditionIntent.text,
  ].find((value) => typeof value === 'string' && value.trim())

  return firstString?.trim() ?? null
}

function summarizeProposalIntent(frontierItem, proposal = {}) {
  const label = frontierItem.metadata?.name ?? frontierItem.metadata?.label ?? frontierItem.target_ref
  const payload = proposal.payload ?? {}
  const actionKind = proposal.action_kind ?? frontierItem.action_kind ?? null

  switch (actionKind) {
    case 'click':
      return `Single-click "${label}".`
    case 'double_click':
    case 'double-click':
      return `Double-click "${label}".`
    case 'type':
      if (typeof payload.text === 'string' && payload.text.length > 0) {
        return `Type "${payload.text}" into "${label}".`
      }
      return `Type into "${label}".`
    case 'press_key':
    case 'press-key':
      if (Array.isArray(payload.keys) && payload.keys.length > 0) {
        return `Press key chord ${payload.keys.join('+')}.`
      }
      return `Press the requested key on "${label}".`
    case 'scroll':
      return `Scroll ${payload.direction ?? frontierItem.metadata?.direction ?? 'as needed'} on "${label}".`
    case 'set-value':
      if (typeof payload.value === 'string' && payload.value.length > 0) {
        return `Set "${label}" to "${payload.value}".`
      }
      if (typeof payload.text === 'string' && payload.text.length > 0) {
        return `Set "${label}" to "${payload.text}".`
      }
      return `Set the value of "${label}".`
    case 'run_task':
    case 'run-task':
      if (typeof payload.goal === 'string' && payload.goal.trim()) {
        return payload.goal.trim()
      }
      break
    default:
      break
  }

  return `Perform one bounded ${frontierItem.action_kind} action on "${label}".`
}

function buildGoalTemplate(frontierItem, snapshot, options = {}, proposal = null) {
  if (typeof options.goalTemplate === 'function') {
    return options.goalTemplate({ frontierItem, snapshot, proposal })
  }
  if (typeof options.goalTemplate === 'string' && options.goalTemplate.trim()) {
    return options.goalTemplate
  }

  const baseIntent = summarizeProposalIntent(frontierItem, proposal ?? {})
  const postconditionIntent = summarizePostconditionIntent(proposal?.postcondition_intent)
  return [
    `${baseIntent} In ${snapshot.target_window?.process_name ?? options.targetWindow?.process_name ?? 'the target app'}.`,
    summarizeHints(frontierItem, snapshot, proposal).trim(),
    postconditionIntent ? `Expected postcondition: ${postconditionIntent}.` : null,
  ]
    .filter(Boolean)
    .join(' ')
}

function normalizeCuaEvidence(frontierItem, adapted, sequence) {
  return adapted.evidence.map((entry, index) => ({
    ...entry,
    id: `ev-discovery-cua-${sequence}-${index + 1}-${frontierItem.target_ref}`,
  }))
}

function normalizeUiaVerificationOutcome(verificationResult = {}) {
  if (verificationResult?.verified_state === 'verified_true' || verificationResult?.verified === true) {
    return 'verified'
  }

  // Generic broker verification is conservative. A negative result usually means
  // "not proven by host verification" rather than "action definitely failed".
  return 'inconclusive'
}

function readErrorMessage(error) {
  if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim()
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim()
  }
  return String(error)
}

function classifyUiaLaneVerdict(error) {
  const reasonMessage = readErrorMessage(error)
  const normalized = reasonMessage.toUpperCase()

  if (normalized.includes('TARGET_APP_NOT_FOREGROUND')) {
    return {
      refusal_code: 'target_not_foreground',
      reason_code: 'TARGET_APP_NOT_FOREGROUND',
      diagnosis_code: 'target_not_foreground',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: null,
    }
  }

  if (normalized.includes('ELEMENT_NOT_FOUND')) {
    return {
      refusal_code: 'lane_not_applicable',
      reason_code: 'ELEMENT_NOT_FOUND',
      diagnosis_code: 'lane_not_applicable',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: null,
    }
  }

  if (normalized.includes('UIA_BLINDSPOT') || normalized.includes('TIMEOUT')) {
    return {
      refusal_code: 'lane_not_ready',
      reason_code: normalized.includes('TIMEOUT') ? 'TIMEOUT' : 'UIA_BLINDSPOT',
      diagnosis_code: 'verifier_blindspot',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: true,
      host_refused: null,
    }
  }

  const readiness = classifyDiscoveryReadinessReason(reasonMessage, { fallback: null })
  if (readiness.reason_code === 'host_refused') {
    return {
      refusal_code: 'lane_not_ready',
      reason_code: 'host_refused',
      diagnosis_code: 'host_refused',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: null,
      host_refused: true,
    }
  }

  if (readiness.reason_code === 'target_not_found') {
    return {
      refusal_code: 'lane_not_ready',
      reason_code: 'target_not_found',
      diagnosis_code: 'target_not_found',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: null,
      host_refused: false,
    }
  }

  if (readiness.reason_code === 'transport_error') {
    return {
      refusal_code: 'lane_not_ready',
      reason_code: 'transport_error',
      diagnosis_code: 'transport_error',
      diagnosis_summary: reasonMessage,
      verifier_blindspot: null,
      host_refused: false,
    }
  }

  return null
}

function buildLaneVerdictResult({ frontierItem, proposal, options, verdict }) {
  const diagnostic = createDiagnosticEnvelope({
    sessionId: options.sessionId,
    routeId: proposal?.proposal_id ?? frontierItem?.frontier_id ?? undefined,
    category: 'lane-verdict',
    primaryProvider: 'uia-action-provider',
    triggerType: 'lane-verdict',
    reasonCode: verdict.reason_code,
    reasonMessage: verdict.diagnosis_summary,
    outcome: 'not-attempted',
    evidenceRefs: [],
  })

  return {
    execution_provider: 'uia-action-provider',
    verification_outcome: 'blocked',
    verification_basis: 'lane_refusal',
    diagnosis_code: verdict.diagnosis_code,
    diagnosis_summary: verdict.diagnosis_summary,
    focus_drift: null,
    text_entry_observed: null,
    verifier_blindspot: verdict.verifier_blindspot,
    host_refused: verdict.host_refused ?? null,
    route_diagnostics: [diagnostic],
    evidence_refs: [],
    emitted_evidence: [],
    observed_effects: [],
    expected_postcondition: proposal?.postcondition_intent ?? null,
    lane_refusal: {
      refused_proposal_ref: proposal?.proposal_id ?? null,
      requested_lane: proposal?.requested_lane ?? 'uia',
      refusal_code: verdict.refusal_code,
      blocking_reasons: [verdict.refusal_code],
      target_ref: proposal?.target_ref ?? frontierItem?.target_ref ?? null,
      action_kind: proposal?.action_kind ?? frontierItem?.action_kind ?? null,
      evidence_refs: [],
      refused_at: new Date().toISOString(),
    },
  }
}

function buildUiaObservedEffects(actionResult = {}, verificationResult = null) {
  const effects = [{
    source: 'execute_action',
    target_activated: actionResult?.target_activated ?? null,
    actual_window_title: actionResult?.actual_window_title ?? null,
    actual_process_name: actionResult?.actual_process_name ?? null,
    focused_element_after: actionResult?.focused_element_after ?? null,
    foreground_after: actionResult?.foreground_after ?? null,
  }]

  if (verificationResult) {
    effects.push({
      source: 'verify_postcondition',
      verified_state: verificationResult?.verified_state ?? null,
      verification_error_code: verificationResult?.verification_error_code ?? null,
      evidence: Array.isArray(verificationResult?.evidence) ? verificationResult.evidence : [],
      summary: verificationResult?.summary ?? null,
    })
  }

  return effects
}

function normalizeCuaActionKind(actionKind) {
  return typeof actionKind === 'string'
    ? actionKind.trim().toLowerCase().replace(/-/g, '_')
    : null
}

function readFirstNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function normalizeVisualTarget(value) {
  if (!value) {
    return null
  }
  if (typeof value === 'string' && value.trim()) {
    return { text: value.trim() }
  }
  if (typeof value !== 'object') {
    return null
  }

  const text = readFirstNonEmptyString(value.text, value.name, value.label)
  const description = readFirstNonEmptyString(value.description)
  const nearText = readFirstNonEmptyString(value.nearText, value.near_text)
  if (!text && !description && !nearText) {
    return null
  }

  return {
    ...(text ? { text } : {}),
    ...(description ? { description } : {}),
    ...(nearText ? { nearText } : {}),
  }
}

function normalizeRegionHint(value) {
  if (!value || typeof value !== 'object') {
    return null
  }

  const bounds = value.bounds && typeof value.bounds === 'object'
    ? {
      x: value.bounds.x,
      y: value.bounds.y,
      width: value.bounds.width,
      height: value.bounds.height,
    }
    : null

  return {
    ...(readFirstNonEmptyString(value.label) ? { label: readFirstNonEmptyString(value.label) } : {}),
    ...(bounds ? { bounds } : {}),
  }
}

function resolveExplicitTypeTargetingMode(actionKind, payload = {}) {
  if (actionKind !== 'type') {
    return null
  }

  if (payload.targeting_mode != null) {
    if (payload.targeting_mode === 'visual_target' || payload.targeting_mode === 'focus_path') {
      return payload.targeting_mode
    }
    throw new Error(`Unsupported targeting_mode for explicit CUA type actions: ${payload.targeting_mode}`)
  }

  if (payload.focusPath === true) {
    return 'focus_path'
  }

  return 'visual_target'
}

function shouldBootstrapCuaSnapshot(actionKind, operationInput = {}) {
  switch (actionKind) {
    case 'click':
    case 'double_click':
      return !operationInput.target
    case 'move':
    case 'drag':
      return true
    case 'type':
      return Boolean(operationInput.target)
    case 'scroll':
      return !operationInput.regionHint
    case 'wait_for':
    case 'wait':
      return ['visual_target_appears', 'visual_target_disappears', 'region_stable']
        .includes(operationInput.condition?.type)
    default:
      return false
  }
}

function resolveCuaProviderMethodName(actionKind) {
  switch (actionKind) {
    case 'click':
      return 'click'
    case 'double_click':
      return 'doubleClick'
    case 'type':
      return 'type'
    case 'press_key':
    case 'keypress':
      return 'pressKey'
    case 'scroll':
      return 'scroll'
    case 'move':
      return 'move'
    case 'drag':
      return 'drag'
    case 'wait_for':
    case 'wait':
      return 'waitFor'
    case 'run_task':
      return 'runTask'
    default:
      return null
  }
}

function buildExplicitCuaVisualHint(frontierItem, proposal, snapshot) {
  return readFirstNonEmptyString(
    ...(Array.isArray(proposal?.visual_hints) ? proposal.visual_hints : []).map(
      (hint) => hint?.description ?? hint?.label ?? hint?.ref,
    ),
    ...(Array.isArray(frontierItem?.visual_hints) ? frontierItem.visual_hints : []).map(
      (hint) => hint?.description ?? hint?.label ?? hint?.ref,
    ),
    ...(Array.isArray(snapshot?.visual_summary?.hints) ? snapshot.visual_summary.hints : []).map(
      (hint) => hint?.description ?? hint?.label ?? hint?.ref,
    ),
  )
}

function buildExplicitCuaTarget(frontierItem, proposal) {
  const payload = proposal?.payload ?? {}
  return normalizeVisualTarget(payload.target)
    ?? normalizeVisualTarget(payload.visualTarget)
    ?? normalizeVisualTarget(payload.visual_target)
    ?? normalizeVisualTarget(payload.expectedTarget)
    ?? normalizeVisualTarget(payload.expected_target)
    ?? normalizeVisualTarget(payload.name)
    ?? normalizeVisualTarget(payload.label)
    ?? normalizeVisualTarget(frontierItem?.metadata?.name)
    ?? normalizeVisualTarget(proposal?.target_ref)
    ?? normalizeVisualTarget(frontierItem?.target_ref)
}

function buildExplicitCuaOperationInput(frontierItem, proposal, snapshot, options = {}) {
  const payload = proposal?.payload ?? {}
  const actionKind = normalizeCuaActionKind(proposal?.action_kind ?? frontierItem?.action_kind)
  const targetingMode = resolveExplicitTypeTargetingMode(actionKind, payload)
  const operationInput = {
    sessionId: options.sessionId,
    brokerEndpoint: options.brokerEndpoint,
    targetWindow: snapshot.target_window ?? options.targetWindow,
    target: buildExplicitCuaTarget(frontierItem, proposal),
    sourceTarget: normalizeVisualTarget(payload.sourceTarget ?? payload.source_target),
    destinationTarget: normalizeVisualTarget(payload.destinationTarget ?? payload.destination_target),
    text: typeof payload.text === 'string' ? payload.text : undefined,
    clearFirst: payload.clearFirst ?? payload.clear_first,
    keys: Array.isArray(payload.keys) ? payload.keys : undefined,
    button: typeof payload.button === 'string' ? payload.button : undefined,
    deltaX: typeof payload.deltaX === 'number' ? payload.deltaX : payload.delta_x,
    deltaY: typeof payload.deltaY === 'number' ? payload.deltaY : payload.delta_y,
    regionHint: normalizeRegionHint(payload.regionHint ?? payload.region_hint),
    sourceRegionHint: normalizeRegionHint(payload.sourceRegionHint ?? payload.source_region_hint),
    destinationRegionHint: normalizeRegionHint(payload.destinationRegionHint ?? payload.destination_region_hint),
    condition: payload.condition ?? undefined,
    timeoutMs: typeof payload.timeoutMs === 'number' ? payload.timeoutMs : payload.timeout_ms,
    pollIntervalMs: typeof payload.pollIntervalMs === 'number' ? payload.pollIntervalMs : payload.poll_interval_ms,
    expectedPostcondition: proposal?.postcondition_intent ?? null,
    visualHint: buildExplicitCuaVisualHint(frontierItem, proposal, snapshot),
    snapshotRef: typeof payload.snapshotRef === 'string'
      ? payload.snapshotRef
      : (typeof payload.snapshot_ref === 'string' ? payload.snapshot_ref : undefined),
  }

  if (actionKind === 'type' && !operationInput.text) {
    operationInput.text = typeof payload.value === 'string' ? payload.value : undefined
  }

  if (targetingMode) {
    operationInput.targetingMode = targetingMode
  }

  if (actionKind === 'type' && targetingMode === 'focus_path') {
    delete operationInput.target
  }

  return operationInput
}

async function ensureExplicitCuaSnapshot(frontierItem, proposal, snapshot, options, operationInput) {
  if (operationInput.snapshotRef || !shouldBootstrapCuaSnapshot(normalizeCuaActionKind(proposal?.action_kind ?? frontierItem?.action_kind), operationInput)) {
    return null
  }

  const snapshotResult = await options.cuaProvider.snapshot({
    sessionId: options.sessionId,
    brokerEndpoint: options.brokerEndpoint,
    targetWindow: snapshot.target_window ?? options.targetWindow,
  })
  if (!snapshotResult?.success) {
    throw new Error(snapshotResult?.refusal_reason ?? 'The CUA provider refused to capture a snapshot for the requested action.')
  }
  const snapshotRef = snapshotResult?.result?.snapshot_ref
  if (!snapshotRef) {
    throw new Error('The CUA provider did not return a snapshot_ref for the requested action.')
  }
  operationInput.snapshotRef = snapshotRef
  return snapshotResult
}

function buildCuaAtomicEvidence(frontierItem, result = {}, sequence, bootstrappedSnapshotRef = null, extraDetails = {}) {
  const emittedEvidence = []
  const seenRefs = new Set()

  const artifacts = Array.isArray(result.artifacts) ? result.artifacts : []
  for (const artifact of artifacts) {
    const ref = typeof artifact?.ref === 'string' ? artifact.ref : null
    if (!ref || seenRefs.has(ref)) {
      continue
    }
    seenRefs.add(ref)
    emittedEvidence.push({
      id: `ev-discovery-cua-${sequence}-${emittedEvidence.length + 1}-${frontierItem.target_ref}`,
      kind: artifact.kind ?? 'cua-artifact',
      summary: artifact.label ?? `Captured ${artifact.kind ?? 'CUA artifact'} for ${frontierItem.target_ref}`,
      details: {
        ref,
        mime_type: artifact.mimeType ?? null,
        ...extraDetails,
      },
    })
  }

  if (bootstrappedSnapshotRef && !seenRefs.has(bootstrappedSnapshotRef)) {
    emittedEvidence.push({
      id: `ev-discovery-cua-${sequence}-${emittedEvidence.length + 1}-${frontierItem.target_ref}`,
      kind: 'cua-snapshot-binding',
      summary: `Captured a CUA snapshot binding for ${frontierItem.target_ref}`,
      details: {
        ref: bootstrappedSnapshotRef,
        ...extraDetails,
      },
    })
  }

  return emittedEvidence
}

function normalizeCuaVerificationOutcome(result = {}, expectedPostcondition = null) {
  if (result?.host_refused === true || result?.diagnosis_code === 'host_refused') {
    return 'failed'
  }
  if (!summarizePostconditionIntent(expectedPostcondition)) {
    return result?.execution_error_code ? 'failed' : 'inconclusive'
  }

  if (result?.verification_state === 'verified_true') {
    return 'verified'
  }
  if (result?.execution_error_code) {
    return 'failed'
  }
  return 'inconclusive'
}

function buildCuaDiagnosis(result = {}) {
  return {
    diagnosis_code: readFirstNonEmptyString(result?.diagnosis_code, result?.verification_error_code),
    diagnosis_summary: readFirstNonEmptyString(result?.diagnosis_summary),
    focus_drift: typeof result?.focus_drift === 'boolean' ? result.focus_drift : null,
    text_entry_observed: typeof result?.text_entry_observed === 'boolean' ? result.text_entry_observed : null,
    verifier_blindspot: typeof result?.verifier_blindspot === 'boolean' ? result.verifier_blindspot : null,
    host_refused: typeof result?.host_refused === 'boolean' ? result.host_refused : null,
  }
}

function buildCuaObservedEffects(result = {}, targetingMode = null) {
  const diagnosis = buildCuaDiagnosis(result)
  return [{
    source: 'cua_runtime',
    verification_state: result?.verification_state ?? null,
    verification_basis: result?.verification_basis ?? null,
    execution_error_code: result?.execution_error_code ?? null,
    verification_error_code: result?.verification_error_code ?? null,
    diagnosis_code: diagnosis.diagnosis_code,
    diagnosis_summary: diagnosis.diagnosis_summary,
    targeting_mode: targetingMode,
    focus_drift: diagnosis.focus_drift,
    text_entry_observed: diagnosis.text_entry_observed,
    verifier_blindspot: diagnosis.verifier_blindspot,
    host_refused: diagnosis.host_refused,
    foreground_before: result?.foreground_before ?? null,
    foreground_after: result?.foreground_after ?? null,
    target_resolved: result?.target_resolved ?? null,
    target_activated: result?.target_activated ?? null,
    action_executed: result?.action_executed ?? null,
    goal_state: result?.goal_state ?? null,
    goal_summary: result?.goal_summary ?? null,
    focus_evidence_ref: result?.focus_evidence_ref ?? null,
  }]
}

function createCuaExecutionError(response = {}, actionKind) {
  const diagnosisCode = readFirstNonEmptyString(
    response?.result?.diagnosis_code,
    response?.result?.verification_error_code,
  )
  const diagnosisSummary = readFirstNonEmptyString(
    response?.result?.diagnosis_summary,
    response?.refusal_reason,
  )
  const error = new Error(
    diagnosisSummary ?? `The CUA provider refused the requested ${actionKind} action.`,
  )
  if (diagnosisCode) {
    error.reason_code = diagnosisCode
  }
  if (response?.result && typeof response.result === 'object') {
    error.cua_result = response.result
  }
  return error
}

async function executeExplicitAtomicCua(input) {
  const { frontierItem, proposal, snapshot, options, sequence } = input
  const actionKind = normalizeCuaActionKind(proposal?.action_kind ?? frontierItem?.action_kind)
  const methodName = resolveCuaProviderMethodName(actionKind)
  if (!methodName || typeof options.cuaProvider?.[methodName] !== 'function') {
    return null
  }

  const operationInput = buildExplicitCuaOperationInput(frontierItem, proposal, snapshot, options)
  const targetingMode = resolveExplicitTypeTargetingMode(actionKind, proposal?.payload ?? {})
  const snapshotResult = await ensureExplicitCuaSnapshot(frontierItem, proposal, snapshot, options, operationInput)
  const response = await options.cuaProvider[methodName](operationInput)
  if (!response?.success) {
    throw createCuaExecutionError(response, actionKind)
  }

  const atomicResult = response.result ?? {}
  const diagnosis = buildCuaDiagnosis(atomicResult)
  const emittedEvidence = buildCuaAtomicEvidence(
    frontierItem,
    atomicResult,
    sequence,
    snapshotResult?.result?.snapshot_ref ?? null,
    {
      ...(targetingMode ? { targeting_mode: targetingMode } : {}),
      ...(diagnosis.diagnosis_code ? { diagnosis_code: diagnosis.diagnosis_code } : {}),
    },
  )

  return {
    execution_provider: response.providerKind ?? options.cuaProvider.providerKind ?? 'windows-cua-lab',
    verification_outcome: normalizeCuaVerificationOutcome(atomicResult, proposal?.postcondition_intent ?? null),
    verification_basis: atomicResult.verification_basis ?? null,
    targeting_mode: targetingMode,
    diagnosis_code: diagnosis.diagnosis_code,
    diagnosis_summary: diagnosis.diagnosis_summary,
    focus_drift: diagnosis.focus_drift,
    text_entry_observed: diagnosis.text_entry_observed,
    verifier_blindspot: diagnosis.verifier_blindspot,
    host_refused: diagnosis.host_refused,
    route_diagnostics: [],
    evidence_refs: emittedEvidence.map((entry) => entry.id),
    emitted_evidence: emittedEvidence,
    observed_effects: buildCuaObservedEffects(atomicResult, targetingMode),
    expected_postcondition: proposal?.postcondition_intent ?? null,
    raw_result: response,
  }
}

async function executeViaCua(input) {
  const { frontierItem, proposal, snapshot, options, sequence } = input
  if (!options.cuaProvider) {
    throw new Error('A CUA provider is required for visual discovery actions.')
  }

  if (proposal?.requested_lane === 'cua') {
    const explicitAtomicResult = await executeExplicitAtomicCua({
      frontierItem,
      proposal,
      snapshot,
      options,
      sequence,
    })
    if (explicitAtomicResult) {
      return explicitAtomicResult
    }
  }

  const probeResult = await options.cuaProvider.runProbe({
    sessionId: options.sessionId,
    brokerEndpoint: options.brokerEndpoint,
    targetWindow: snapshot.target_window ?? options.targetWindow,
    goalTemplate: buildGoalTemplate(frontierItem, snapshot, options, proposal),
    stepBudget: options.stepBudget ?? 1,
  })

  if (probeResult.refused) {
    throw new Error(probeResult.refusal_reason ?? 'The CUA provider refused the requested discovery action.')
  }

  const adapted = adaptCuaProbeToEvidence(probeResult)
  const emittedEvidence = normalizeCuaEvidence(frontierItem, adapted, sequence)

  return {
    execution_provider: probeResult.providerKind,
    verification_outcome: 'inconclusive',
    route_diagnostics: [],
    evidence_refs: emittedEvidence.map((entry) => entry.id),
    emitted_evidence: emittedEvidence,
    raw_result: probeResult,
  }
}

export function createRuntimeOwnedActionResolver(options = {}) {
  let sequence = 0

  return async function resolveAction(input) {
    sequence += 1
    const frontierItem = input.frontierItem
    const proposal = input.proposal ?? null
    const snapshot = input.snapshot ?? {}

    if (frontierItem.origin === 'visual' || frontierItem.origin === 'cua') {
      return executeViaCua({
        frontierItem,
        proposal,
        snapshot,
        options,
        sequence,
      })
    }

    if (!options.client) {
      return buildLaneVerdictResult({
        frontierItem,
        proposal,
        options,
        verdict: {
          refusal_code: 'lane_not_applicable',
          reason_code: 'UIA_CLIENT_UNAVAILABLE',
          diagnosis_code: 'lane_not_applicable',
          diagnosis_summary: 'A Windows broker client is required for UIA discovery actions.',
          verifier_blindspot: null,
        },
      })
    }

    const actionEvidenceId = `ev-discovery-action-${sequence}-${frontierItem.target_ref}`
    const verifyEvidenceId = `ev-discovery-verify-${sequence}-${frontierItem.target_ref}`

    try {
      const payload = buildBrokerPayload(frontierItem)
      const response = assertSuccess(
        await options.client.executeAction(payload, frontierItem.risk_class ?? 'low'),
        `Failed to execute discovery action ${frontierItem.frontier_id}`,
      )

      const emittedEvidence = [
        makeEvidence(actionEvidenceId, 'execute_action', `Executed discovery action ${frontierItem.frontier_id}`, {
          frontier_id: frontierItem.frontier_id,
          payload,
          result: response.result ?? null,
          review: response.review ?? null,
          logs: response.logs ?? [],
        }),
      ]
      const evidenceRefs = [actionEvidenceId]
      let verificationOutcome = 'inconclusive'
      let verificationBasis = 'execute_action_only'
      let observedEffects = buildUiaObservedEffects(response.result ?? null, null)

      if (typeof options.client.verifyPostcondition === 'function') {
        const verifyPayload = buildVerifyPayload(frontierItem, snapshot)
        const verification = assertSuccess(
          await options.client.verifyPostcondition(verifyPayload, frontierItem.risk_class ?? 'low'),
          `Failed to verify discovery action ${frontierItem.frontier_id}`,
        )
        emittedEvidence.push(
          makeEvidence(verifyEvidenceId, 'verify_postcondition', `Verified discovery action ${frontierItem.frontier_id}`, {
            frontier_id: frontierItem.frontier_id,
            payload: verifyPayload,
            result: verification.result ?? null,
            review: verification.review ?? null,
            logs: verification.logs ?? [],
          }),
        )
        evidenceRefs.push(verifyEvidenceId)
        verificationOutcome = normalizeUiaVerificationOutcome(verification.result ?? {})
        verificationBasis = 'execute_action_plus_host_verify'
        observedEffects = buildUiaObservedEffects(response.result ?? null, verification.result ?? null)
      }

      return {
        execution_provider: 'uia-action-provider',
        verification_outcome: verificationOutcome,
        verification_basis: verificationBasis,
        observed_effects: observedEffects,
        route_diagnostics: [],
        evidence_refs: evidenceRefs,
        emitted_evidence: emittedEvidence,
        raw_result: response,
      }
    } catch (error) {
      const verdict = classifyUiaLaneVerdict(error)
      if (!verdict) {
        throw error
      }
      return buildLaneVerdictResult({ frontierItem, proposal, options, verdict })
    }
  }
}
