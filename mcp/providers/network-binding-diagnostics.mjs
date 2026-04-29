function normalizeDiagnosticCodes(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value ?? '').trim())
    .filter(Boolean))]
}

function deriveBindingStrategy(baseLocalPath = null) {
  const explicit = String(baseLocalPath?.binding_strategy ?? '').trim()
  if (explicit) {
    return explicit
  }

  const attachmentMode = String(baseLocalPath?.attachment_mode ?? '').trim()
  if (attachmentMode === 'single_process_name' || attachmentMode === 'process_name_set') {
    return 'process_name_match'
  }
  if (attachmentMode === 'single_pid' || attachmentMode === 'pid_set') {
    return 'pid_snapshot'
  }
  return null
}

function deriveMembershipStability(baseLocalPath = null, bindingStrategy = null) {
  const explicit = String(baseLocalPath?.membership_stability ?? '').trim()
  if (explicit) {
    return explicit
  }
  if (bindingStrategy === 'process_name_match') {
    return 'stable'
  }
  if (bindingStrategy === 'pid_snapshot') {
    return 'unknown'
  }
  return null
}

function normalizeMediatorPidList(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0))]
}

function getObservedRequestCount(result = null) {
  return Number.parseInt(String(
    result?.request_count
      ?? result?.summary?.request_count
      ?? result?.requests?.length
      ?? 0,
  ), 10) || 0
}

export function deriveMediatorDiagnosticLimitations(narrowAttachmentResult = null) {
  const limitationCodes = ['same_host_unvalidated']
  if (narrowAttachmentResult?.outcome === 'observed' && getObservedRequestCount(narrowAttachmentResult) === 0) {
    limitationCodes.push('attachment_too_narrow')
  }
  return normalizeDiagnosticCodes(limitationCodes)
}

export function createLocalPathDiagnosticAnnotationInput({
  captureId = null,
  sameHostPath = false,
  mediatedByLocalProxy = false,
  mediatorPids = [],
  bindingConfidence = null,
  limitationCodes = [],
  blockingReasons = [],
} = {}) {
  return {
    ...(captureId ? { captureId } : {}),
    ...(sameHostPath === true ? { sameHostPath: true } : {}),
    ...(mediatedByLocalProxy === true ? { mediatedByLocalProxy: true } : {}),
    ...(normalizeMediatorPidList(mediatorPids).length > 0 ? { mediatorPids: normalizeMediatorPidList(mediatorPids) } : {}),
    ...(bindingConfidence ? { bindingConfidence } : {}),
    ...(normalizeDiagnosticCodes(limitationCodes).length > 0 ? { limitationCodes: normalizeDiagnosticCodes(limitationCodes) } : {}),
    ...(normalizeDiagnosticCodes(blockingReasons).length > 0 ? { blockingReasons: normalizeDiagnosticCodes(blockingReasons) } : {}),
  }
}

export function createRecordedLocalPathDescriptor({
  sessionId = null,
  baseLocalPath = null,
  sameHostPath = false,
  mediatedByLocalProxy = false,
  mediatorPids = [],
  bindingConfidence = null,
  limitationCodes = [],
  blockingReasons = [],
} = {}) {
  const normalizedMediatorPids = normalizeMediatorPidList([
    ...(Array.isArray(baseLocalPath?.mediator_pids) ? baseLocalPath.mediator_pids : []),
    ...mediatorPids,
  ])
  const normalizedLimitations = normalizeDiagnosticCodes([
    ...(Array.isArray(baseLocalPath?.limitations) ? baseLocalPath.limitations : []),
    ...limitationCodes,
  ])
  const normalizedBlockingReasons = normalizeDiagnosticCodes([
    ...(Array.isArray(baseLocalPath?.blocking_reasons) ? baseLocalPath.blocking_reasons : []),
    ...blockingReasons,
  ])
  const bindingStrategy = deriveBindingStrategy(baseLocalPath)
  const membershipStability = deriveMembershipStability(baseLocalPath, bindingStrategy)
  const limitations = bindingStrategy === 'pid_snapshot'
    ? [...normalizedLimitations, 'process_membership_may_drift']
    : normalizedLimitations

  return {
    path_kind: 'local',
    ...(baseLocalPath?.session_id ?? sessionId ? { session_id: baseLocalPath?.session_id ?? sessionId } : {}),
    readiness_state: baseLocalPath?.readiness_state ?? 'ready',
    attachment_mode: baseLocalPath?.attachment_mode ?? 'unbound',
    ...(bindingStrategy ? { binding_strategy: bindingStrategy } : {}),
    ...(membershipStability ? { membership_stability: membershipStability } : {}),
    ...(baseLocalPath?.root_target ? { root_target: baseLocalPath.root_target } : {}),
    attached_pids: Array.isArray(baseLocalPath?.attached_pids) ? [...baseLocalPath.attached_pids] : [],
    attached_process_names: Array.isArray(baseLocalPath?.attached_process_names) ? [...baseLocalPath.attached_process_names] : [],
    ...((baseLocalPath?.mediated_by_local_proxy === true || mediatedByLocalProxy === true) ? { mediated_by_local_proxy: true } : {}),
    ...(normalizedMediatorPids.length > 0 ? { mediator_pids: normalizedMediatorPids } : {}),
    ...((baseLocalPath?.same_host_path === true || sameHostPath === true) ? { same_host_path: true } : {}),
    ...(bindingConfidence ?? baseLocalPath?.binding_confidence ? { binding_confidence: bindingConfidence ?? baseLocalPath?.binding_confidence } : {}),
    limitations: normalizeDiagnosticCodes(limitations),
    blocking_reasons: normalizedBlockingReasons,
  }
}

export function buildMediatorDiagnosticResult({
  fixtureEntrypoint,
  targetProcessName,
  dispatchMode,
  narrowAttachmentResult = null,
  localPath = null,
} = {}) {
  const limitationCodes = deriveMediatorDiagnosticLimitations(narrowAttachmentResult)
  const summary = limitationCodes.includes('attachment_too_narrow')
    ? 'Repo-owned local diagnostic fixtures ran; same-host remains bounded and a root-pid attachment stayed too narrow for child-owned traffic.'
    : 'Repo-owned same-host local diagnostic fixture ran; same-host traffic remains a bounded limitation, not a proved local capability.'

  return {
    status: 'diagnostic',
    summary,
    limitation_codes: limitationCodes,
    ...(fixtureEntrypoint ? { fixture_entrypoint: fixtureEntrypoint } : {}),
    ...(targetProcessName ? { target_process_name: targetProcessName } : {}),
    ...(dispatchMode ? { dispatch_mode: dispatchMode } : {}),
    ...(narrowAttachmentResult?.capture_id ? { capture_id: narrowAttachmentResult.capture_id } : {}),
    ...(localPath ? { local_path: localPath } : {}),
  }
}

export function createMediatorDiagnosticProofBucket({ topology, hostConstraints, result = null }) {
  if (!result) {
    return {
      bucket: 'mediator_diagnostics',
      claim: 'mediator_diagnosis_only',
      status: topology === 'wsl_to_windows' ? 'diagnostic' : 'not_run',
      topology,
      summary: topology === 'wsl_to_windows'
        ? 'WSL runtime verify currently contributes only bounded local-path host diagnostics.'
        : 'No mediator-only diagnostic proof ran during verify:network-runtime.',
      limitation_codes: normalizeDiagnosticCodes(hostConstraints),
    }
  }

  return {
    bucket: 'mediator_diagnostics',
    claim: 'mediator_diagnosis_only',
    status: result.status ?? 'diagnostic',
    topology,
    summary: result.summary ?? 'Repo-owned local mediator diagnostics ran with bounded output.',
    limitation_codes: normalizeDiagnosticCodes([
      ...(Array.isArray(result?.limitation_codes) ? result.limitation_codes : []),
      ...(Array.isArray(hostConstraints) ? hostConstraints : []),
    ]),
    ...(result.fixture_entrypoint ? { fixture_entrypoint: result.fixture_entrypoint } : {}),
    ...(result.target_process_name ? { target_process_name: result.target_process_name } : {}),
    ...(result.dispatch_mode ? { dispatch_mode: result.dispatch_mode } : {}),
    ...(result.capture_id ? { capture_id: result.capture_id } : {}),
    ...(result.refusal_reason ? { refusal_reason: result.refusal_reason } : {}),
    ...(result.local_path ? { local_path: result.local_path } : {}),
  }
}
