function summarizeRuntime(runtimeResult, extraSummary = {}) {
  return {
    report_outcome: runtimeResult.report?.outcome ?? null,
    replay_step_count: runtimeResult.replayTrace?.steps?.length ?? 0,
    verifier_event_count: Array.isArray(runtimeResult.verifierTrace) ? runtimeResult.verifierTrace.length : 0,
    readiness: runtimeResult.readiness ?? null,
    ...extraSummary,
  }
}

function readReportField(report = {}, snakeKey, camelKey = null) {
  if (report?.[snakeKey] != null) {
    return report[snakeKey]
  }
  if (camelKey && report?.[camelKey] != null) {
    return report[camelKey]
  }
  return null
}

function readTraceField(candidate = {}, snakeKey, camelKey = null) {
  if (candidate?.[snakeKey] != null) {
    return candidate[snakeKey]
  }
  if (camelKey && candidate?.[camelKey] != null) {
    return candidate[camelKey]
  }
  return null
}

function readActionTraceField(runtimeResult, snakeKey, camelKey = null) {
  const actionTrace = Array.isArray(runtimeResult.actionTrace) ? runtimeResult.actionTrace : []
  for (let index = actionTrace.length - 1; index >= 0; index -= 1) {
    const entry = actionTrace[index]
    const candidates = [
      entry?.response?.stateHandle,
      entry?.stateHandle,
      entry?.response,
      entry,
    ]

    for (const candidate of candidates) {
      const value = readTraceField(candidate, snakeKey, camelKey)
      if (value != null) {
        return value
      }
    }
  }

  return null
}

function readRuntimeField(runtimeResult, snakeKey, camelKey = null) {
  const reportValue = readReportField(runtimeResult.report, snakeKey, camelKey)
  if (reportValue != null) {
    return reportValue
  }
  return readActionTraceField(runtimeResult, snakeKey, camelKey)
}

function readRuntimeFieldWithSource(runtimeResult, snakeKey, camelKey = null) {
  const reportValue = readReportField(runtimeResult.report, snakeKey, camelKey)
  if (reportValue != null) {
    return { value: reportValue, source: 'report' }
  }

  const traceValue = readActionTraceField(runtimeResult, snakeKey, camelKey)
  if (traceValue != null) {
    return { value: traceValue, source: 'action_trace' }
  }

  return { value: null, source: null }
}

function readVerificationTraceField(runtimeResult, snakeKey, camelKey = null) {
  const verifierTrace = Array.isArray(runtimeResult.verifierTrace) ? runtimeResult.verifierTrace : []
  for (let index = verifierTrace.length - 1; index >= 0; index -= 1) {
    const entry = verifierTrace[index]
    const candidates = [
      entry?.verification,
      entry,
    ]

    for (const candidate of candidates) {
      const value = readTraceField(candidate, snakeKey, camelKey)
      if (value != null) {
        return value
      }
    }
  }

  const replaySteps = Array.isArray(runtimeResult.replayTrace?.steps) ? runtimeResult.replayTrace.steps : []
  for (let index = replaySteps.length - 1; index >= 0; index -= 1) {
    const step = replaySteps[index]
    const candidates = [
      step?.verification,
      step,
    ]

    for (const candidate of candidates) {
      const value = readTraceField(candidate, snakeKey, camelKey)
      if (value != null) {
        return value
      }
    }
  }

  return null
}

function readVerificationField(runtimeResult, snakeKey, camelKey = null) {
  const reportValue = readReportField(runtimeResult.report, snakeKey, camelKey)
  if (reportValue != null) {
    return reportValue
  }
  return readVerificationTraceField(runtimeResult, snakeKey, camelKey)
}

function readVerificationSummary(runtimeResult) {
  const reportSummary = readReportField(runtimeResult.report, 'diagnosis_summary', 'diagnosisSummary')
    ?? readReportField(runtimeResult.report, 'summary')
  if (typeof reportSummary === 'string' && reportSummary.trim()) {
    return reportSummary.trim()
  }

  const verifierTrace = Array.isArray(runtimeResult.verifierTrace) ? runtimeResult.verifierTrace : []
  for (let index = verifierTrace.length - 1; index >= 0; index -= 1) {
    const summary = verifierTrace[index]?.summary
    if (typeof summary === 'string' && summary.trim()) {
      return summary.trim()
    }
  }

  const replaySteps = Array.isArray(runtimeResult.replayTrace?.steps) ? runtimeResult.replayTrace.steps : []
  for (let index = replaySteps.length - 1; index >= 0; index -= 1) {
    const summary = replaySteps[index]?.verification?.summary
    if (typeof summary === 'string' && summary.trim()) {
      return summary.trim()
    }
  }

  return null
}

function normalizeForegroundWindow(value) {
  if (!value || typeof value !== 'object') {
    return null
  }

  const normalized = {
    hwnd: value.hwnd ?? null,
    pid: value.pid ?? null,
    process_name: value.process_name ?? value.processName ?? null,
    window_title: value.window_title ?? value.windowTitle ?? null,
  }

  for (const [key, entryValue] of Object.entries(value)) {
    if (
      entryValue != null
      && !['hwnd', 'pid', 'process_name', 'processName', 'window_title', 'windowTitle'].includes(key)
    ) {
      normalized[key] = entryValue
    }
  }

  return normalized
}

function createUnavailableForegroundWindow(reason, extra = {}) {
  return normalizeForegroundWindow({
    hwnd: null,
    pid: null,
    process_name: null,
    window_title: null,
    unavailable_reason: reason,
    ...extra,
  })
}

function inferForegroundBefore(runtimeResult, targetActivated) {
  const explicitForegroundResult = readRuntimeFieldWithSource(runtimeResult, 'foreground_before', 'foregroundBefore')
  const explicitForeground = normalizeForegroundWindow(explicitForegroundResult.value)
  if (explicitForeground) {
    if (!explicitForeground.evidence_basis) {
      explicitForeground.evidence_basis = explicitForegroundResult.source === 'report'
        ? 'runtime_observed_foreground'
        : 'action_trace_observed_foreground'
    }
    return explicitForeground
  }

  if (targetActivated === true) {
    return createUnavailableForegroundWindow('not_emitted_by_runtime', {
      evidence_basis: 'action_trace_inference',
    })
  }

  return null
}

function inferForegroundAfter(runtimeResult, targetResolved, targetActivated) {
  const explicitForegroundResult = readRuntimeFieldWithSource(runtimeResult, 'foreground_after', 'foregroundAfter')
  const explicitForeground = normalizeForegroundWindow(explicitForegroundResult.value)
  if (explicitForeground) {
    if (!explicitForeground.evidence_basis) {
      explicitForeground.evidence_basis = explicitForegroundResult.source === 'report'
        ? 'runtime_observed_foreground'
        : 'action_trace_observed_foreground'
    }
    return explicitForeground
  }

  const actualProcessName = readActionTraceField(runtimeResult, 'actual_process_name', 'actualProcessName')
  const actualWindowTitle = readActionTraceField(runtimeResult, 'actual_window_title', 'actualWindowTitle')
  const actualPid = readActionTraceField(runtimeResult, 'actual_pid', 'actualPid')
  const actualHwnd = readActionTraceField(runtimeResult, 'actual_hwnd', 'actualHwnd')
  if (actualProcessName || actualWindowTitle || actualPid || actualHwnd) {
    return normalizeForegroundWindow({
      hwnd: actualHwnd ?? null,
      pid: actualPid ?? null,
      process_name: actualProcessName ?? null,
      window_title: actualWindowTitle ?? null,
      evidence_basis: 'action_trace_actual_target',
    })
  }

  if (targetResolved === true || targetActivated === true) {
    return createUnavailableForegroundWindow('not_emitted_by_runtime', {
      evidence_basis: 'action_trace_inference',
    })
  }

  return null
}

function inferTargetActivationReason(runtimeResult, targetActivated, foregroundBefore, foregroundAfter) {
  const explicitReason = readRuntimeField(runtimeResult, 'target_activation_reason', 'targetActivationReason')
  if (typeof explicitReason === 'string' && explicitReason.trim()) {
    return explicitReason.trim()
  }

  if (targetActivated !== true) {
    return null
  }

  if (foregroundBefore?.process_name && foregroundAfter?.process_name) {
    return `Target was foregrounded from ${foregroundBefore.process_name} to ${foregroundAfter.process_name} before action execution.`
  }

  if (foregroundBefore?.unavailable_reason) {
    const processName = foregroundAfter?.process_name ?? 'target window'
    const windowTitle = foregroundAfter?.window_title ? ` (${foregroundAfter.window_title})` : ''
    return `Activation inferred from action trace only; foreground_before unavailable from runtime trace. Resolved target after activation: ${processName}${windowTitle}.`
  }

  return 'Target was activated before action execution.'
}

function inferVerifierSemanticState(runtimeResult) {
  const verifierTrace = Array.isArray(runtimeResult.verifierTrace) ? runtimeResult.verifierTrace : []
  for (let index = verifierTrace.length - 1; index >= 0; index -= 1) {
    const semanticState = verifierTrace[index]?.semanticState
    if (semanticState) {
      return semanticState
    }
  }

  const replaySteps = Array.isArray(runtimeResult.replayTrace?.steps) ? runtimeResult.replayTrace.steps : []
  for (let index = replaySteps.length - 1; index >= 0; index -= 1) {
    const semanticState = replaySteps[index]?.verification?.semanticState
    if (semanticState) {
      return semanticState
    }
  }

  return null
}

function semanticStateToVerification(semanticState) {
  if (!semanticState) {
    return null
  }

  const normalized = String(semanticState).toLowerCase()
  if (normalized.includes('success') || normalized.includes('pass') || normalized.includes('verified_true')) {
    return 'verified_true'
  }
  if (normalized.includes('fail') || normalized.includes('verified_false') || normalized.includes('error')) {
    return 'verified_false'
  }
  return null
}

function deriveVerificationState(runtimeResult, expectedPostcondition) {
  if (!expectedPostcondition) {
    return {
      verification_state: 'not_checked',
      verification_error_code: null,
      verification_basis: 'none',
    }
  }

  const reportVerificationState = runtimeResult.report?.verification_state
  if (reportVerificationState) {
    return {
      verification_state: reportVerificationState,
      verification_error_code: runtimeResult.report?.verification_error_code ?? null,
      verification_basis: 'report',
    }
  }

  if (!Array.isArray(runtimeResult.verifierTrace) || runtimeResult.verifierTrace.length === 0) {
    return {
      verification_state: 'verification_inconclusive',
      verification_error_code: 'verifier_unavailable',
      verification_basis: 'none',
    }
  }

  const semanticVerification = semanticStateToVerification(inferVerifierSemanticState(runtimeResult))
  if (semanticVerification) {
    return {
      verification_state: semanticVerification,
      verification_error_code: semanticVerification === 'verified_false' ? 'verification_blindspot' : null,
      verification_basis: 'verifier_trace',
    }
  }

  return {
    verification_state: 'verification_inconclusive',
    verification_error_code: 'verification_blindspot',
    verification_basis: 'verifier_trace',
  }
}

function normalizeDiagnosisCode(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  switch (value.trim()) {
    case 'postcondition_not_observed':
      return 'verification_blindspot'
    default:
      return value.trim()
  }
}

function deriveDiagnosis(runtimeResult, { actionKind, expectedPostcondition, verificationState }) {
  const focusDrift = readVerificationField(runtimeResult, 'focus_drift', 'focusDrift')
  const textEntryObserved = readVerificationField(runtimeResult, 'text_entry_observed', 'textEntryObserved')
  const verifierBlindspot = readVerificationField(runtimeResult, 'verifier_blindspot', 'verifierBlindspot')
  const hostRefused = readVerificationField(runtimeResult, 'host_refused', 'hostRefused')
  const targetAmbiguous = readVerificationField(runtimeResult, 'target_ambiguous', 'targetAmbiguous')

  let diagnosisCode = normalizeDiagnosisCode(
    readVerificationField(runtimeResult, 'diagnosis_code', 'diagnosisCode')
      ?? readVerificationField(runtimeResult, 'verification_error_code', 'verificationErrorCode'),
  )

  if (!expectedPostcondition && diagnosisCode == null) {
    return {
      diagnosis_code: null,
      diagnosis_summary: null,
      focus_drift: typeof focusDrift === 'boolean' ? focusDrift : null,
      text_entry_observed: typeof textEntryObserved === 'boolean' ? textEntryObserved : null,
      verifier_blindspot: typeof verifierBlindspot === 'boolean' ? verifierBlindspot : null,
      host_refused: typeof hostRefused === 'boolean' ? hostRefused : null,
    }
  }

  if (!diagnosisCode) {
    if (hostRefused === true || runtimeResult.exitCode !== 0) {
      diagnosisCode = 'host_refused'
    } else if (focusDrift === true) {
      diagnosisCode = 'focus_drift'
    } else if (targetAmbiguous === true) {
      diagnosisCode = 'target_ambiguous'
    } else if (actionKind === 'type' && textEntryObserved === false) {
      diagnosisCode = 'text_not_observed'
    } else if (verifierBlindspot === true) {
      diagnosisCode = 'verification_blindspot'
    } else if (!Array.isArray(runtimeResult.verifierTrace) || runtimeResult.verifierTrace.length === 0) {
      diagnosisCode = 'verifier_unavailable'
    } else if (verificationState !== 'verified_true') {
      diagnosisCode = 'verification_blindspot'
    }
  }

  return {
    diagnosis_code: diagnosisCode,
    diagnosis_summary: readVerificationSummary(runtimeResult),
    focus_drift: typeof focusDrift === 'boolean' ? focusDrift : null,
    text_entry_observed: typeof textEntryObserved === 'boolean' ? textEntryObserved : null,
    verifier_blindspot: typeof verifierBlindspot === 'boolean' ? verifierBlindspot : (diagnosisCode === 'verification_blindspot'),
    host_refused: typeof hostRefused === 'boolean' ? hostRefused : (diagnosisCode === 'host_refused'),
  }
}

function inferGoalState(runtimeResult, verificationState) {
  if (runtimeResult.exitCode !== 0) {
    return 'refused'
  }

  const reportOutcome = runtimeResult.report?.outcome
  if (reportOutcome === 'pass') return 'achieved'
  if (reportOutcome === 'fail') return 'not_achieved'
  if (reportOutcome === 'inconclusive' || reportOutcome === 'escalate') return 'inconclusive'

  if (verificationState === 'verified_true') return 'achieved'
  if (verificationState === 'verified_false') return 'not_achieved'
  return 'inconclusive'
}

function inferGoalSummary(runtimeResult) {
  if (typeof runtimeResult.report?.goal_summary === 'string' && runtimeResult.report.goal_summary.trim()) {
    return runtimeResult.report.goal_summary.trim()
  }

  const replaySteps = Array.isArray(runtimeResult.replayTrace?.steps) ? runtimeResult.replayTrace.steps : []
  for (let index = replaySteps.length - 1; index >= 0; index -= 1) {
    const summary = replaySteps[index]?.verification?.summary
    if (typeof summary === 'string' && summary.trim()) {
      return summary.trim()
    }
  }

  return null
}

function inferActivationSummary(runtimeResult, targetActivated, foregroundBefore, foregroundAfter, targetActivationReason) {
  if (typeof targetActivationReason === 'string' && targetActivationReason.trim()) {
    return targetActivationReason.trim()
  }
  if (targetActivated === true && foregroundBefore?.process_name && foregroundAfter?.process_name) {
    return `Target was foregrounded from ${foregroundBefore.process_name} to ${foregroundAfter.process_name} before action execution.`
  }
  if (targetActivated === true && foregroundBefore?.unavailable_reason) {
    return 'Activation inferred from action trace only; foreground_before unavailable from runtime trace.'
  }
  if (targetActivated === true) {
    return 'Target was activated before action execution.'
  }
  return null
}

function inferPrimaryEvidenceRef(runtimeResult) {
  const replaySteps = Array.isArray(runtimeResult.replayTrace?.steps) ? runtimeResult.replayTrace.steps : []
  for (let index = replaySteps.length - 1; index >= 0; index -= 1) {
    const refs = replaySteps[index]?.verification?.evidenceRefs
    if (Array.isArray(refs) && refs.length > 0) {
      return refs[0]
    }
  }

  const verifierTrace = Array.isArray(runtimeResult.verifierTrace) ? runtimeResult.verifierTrace : []
  for (let index = verifierTrace.length - 1; index >= 0; index -= 1) {
    const refs = verifierTrace[index]?.evidenceRefs
    if (Array.isArray(refs) && refs.length > 0) {
      return refs[0]
    }
  }

  return null
}

export function normalizeCuaActionResult({
  actionKind,
  runtimeResult,
  targetSummary,
  artifacts,
  refs,
  observationRef,
  observationOrigin,
  verificationRefreshed,
  expectedPostcondition,
  focusedTarget,
  focusEvidenceRef,
  warnings = [],
  extraSummary = {},
  goalStateOverride = null,
  goalSummaryOverride = null,
}) {
  const verification = deriveVerificationState(runtimeResult, expectedPostcondition)
  const diagnosis = deriveDiagnosis(runtimeResult, {
    actionKind,
    expectedPostcondition,
    verificationState: verification.verification_state,
  })
  const goalSummary = goalSummaryOverride ?? inferGoalSummary(runtimeResult)
  const targetResolved = readRuntimeField(runtimeResult, 'target_resolved', 'targetResolved')
  const targetActivated = readRuntimeField(runtimeResult, 'target_activated', 'targetActivated')
  const actionExecuted = readRuntimeField(runtimeResult, 'action_executed', 'actionExecuted')
  const foregroundBefore = inferForegroundBefore(runtimeResult, targetActivated)
  const foregroundAfter = inferForegroundAfter(runtimeResult, targetResolved, targetActivated)
  const targetActivationReason = inferTargetActivationReason(runtimeResult, targetActivated, foregroundBefore, foregroundAfter)
  const activationSummary = inferActivationSummary(
    runtimeResult,
    targetActivated,
    foregroundBefore,
    foregroundAfter,
    targetActivationReason,
  )

  return {
    state_label: runtimeResult.exitCode === 0 ? 'completed' : 'failed',
    action_kind: actionKind,
    target_summary: targetSummary ?? null,
    artifacts,
    warnings,
    verification_state: verification.verification_state,
    perception_error_code: null,
    execution_error_code: runtimeResult.exitCode === 0 ? null : 'runtime_failed',
    verification_error_code: diagnosis.diagnosis_code ?? verification.verification_error_code,
    verification_basis: verification.verification_basis,
    diagnosis_code: diagnosis.diagnosis_code,
    diagnosis_summary: diagnosis.diagnosis_summary,
    report_ref: refs.report_ref,
    replay_ref: refs.replay_ref,
    verifier_ref: refs.verifier_ref,
    observation_ref: observationRef,
    observation_origin: observationOrigin,
    verification_refreshed: verificationRefreshed,
    foreground_before: foregroundBefore,
    foreground_after: foregroundAfter,
    target_activation_reason: targetActivationReason,
    target_resolved: typeof targetResolved === 'boolean' ? targetResolved : null,
    target_activated: typeof targetActivated === 'boolean' ? targetActivated : null,
    action_executed: typeof actionExecuted === 'boolean' ? actionExecuted : (runtimeResult.exitCode === 0),
    goal_state: goalStateOverride ?? inferGoalState(runtimeResult, verification.verification_state),
    goal_summary: goalSummary,
    primary_evidence_ref: inferPrimaryEvidenceRef(runtimeResult),
    focus_drift: diagnosis.focus_drift,
    text_entry_observed: diagnosis.text_entry_observed,
    verifier_blindspot: diagnosis.verifier_blindspot,
    host_refused: diagnosis.host_refused,
    focused_target: focusedTarget ?? null,
    focus_evidence_ref: focusEvidenceRef ?? null,
    summary: summarizeRuntime(runtimeResult, {
      activation_summary: activationSummary,
      diagnosis_code: diagnosis.diagnosis_code,
      ...extraSummary,
    }),
  }
}

export function normalizeCuaSnapshotResult({ runtimeResult, artifacts, snapshotRef, snapshotPayload }) {
  return {
    state_label: runtimeResult.exitCode === 0 ? 'completed' : 'failed',
    snapshot_ref: snapshotRef,
    artifacts,
    viewport: snapshotPayload.viewport ?? null,
    focused_target: snapshotPayload.focused_target ?? null,
    summary: summarizeRuntime(runtimeResult),
  }
}

export function normalizeCuaLastReportResult(entry) {
  if (!entry) {
    return null
  }

  const artifacts = [
    entry.report_ref ? { ref: entry.report_ref, kind: 'run_report', label: `CUA report ${entry.runId}`, mimeType: 'application/json' } : null,
    entry.replay_ref ? { ref: entry.replay_ref, kind: 'replay_trace', label: `CUA replay ${entry.runId}`, mimeType: 'application/json' } : null,
    entry.verifier_ref ? { ref: entry.verifier_ref, kind: 'verifier_trace', label: `CUA verifier ${entry.runId}`, mimeType: 'application/json' } : null,
  ].filter(Boolean)

  return {
    state_label: 'completed',
    action_kind: 'get_last_report',
    target_summary: null,
    artifacts,
    warnings: [],
    verification_state: 'not_checked',
    perception_error_code: null,
    execution_error_code: null,
    verification_error_code: null,
    verification_basis: 'none',
    report_ref: entry.report_ref ?? null,
    replay_ref: entry.replay_ref ?? null,
    verifier_ref: entry.verifier_ref ?? null,
    observation_ref: null,
    observation_origin: null,
    verification_refreshed: false,
    foreground_before: null,
    foreground_after: null,
    target_activation_reason: null,
    target_resolved: null,
    target_activated: null,
    action_executed: null,
    goal_state: null,
    goal_summary: null,
    primary_evidence_ref: null,
    summary: entry.summary ?? null,
    last_action_kind: entry.actionKind ?? null,
    last_state_label: entry.state_label ?? null,
  }
}
