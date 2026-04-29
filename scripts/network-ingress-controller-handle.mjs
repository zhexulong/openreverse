function shellQuote(value) {
  const stringValue = String(value)
  return /[\s"\\]/.test(stringValue)
    ? JSON.stringify(stringValue)
    : stringValue
}

export function buildSuggestedVerifyCommand(verifyArgs = []) {
  if (!Array.isArray(verifyArgs) || verifyArgs.length === 0) {
    return null
  }
  return `npm run verify:network-ingress -- ${verifyArgs.map(shellQuote).join(' ')}`
}

export function projectRecommendedControllerHandle({
  result = {},
  scopeMode = null,
  scopeTarget = null,
} = {}) {
  const candidate = result?.recommended_candidate ?? null
  if (!candidate) {
    return {
      resolution_outcome: 'controller_unresolved',
      provider: result?.provider ?? 'mihomo',
      ingress_family: result?.ingress_family ?? 'external_managed_ingress',
      provider_profile: result?.provider_profile ?? 'windows_mihomo',
      scope_mode: scopeMode,
      scope_target: scopeTarget,
      provider_instance_identity: null,
      controller_transport: null,
      controller_endpoint: null,
      controller_socket_path: null,
      restore_path: null,
      probe_status: null,
      reason_codes: ['recommended_controller_unresolved'],
      verify_args: [],
      suggested_verify_command: null,
    }
  }

  const verifyArgs = Array.isArray(candidate.verify_args) ? [...candidate.verify_args] : []
  return {
    resolution_outcome: 'controller_resolved',
    provider: result?.provider ?? 'mihomo',
    ingress_family: result?.ingress_family ?? 'external_managed_ingress',
    provider_profile: result?.provider_profile ?? 'windows_mihomo',
    scope_mode: scopeMode,
    scope_target: scopeTarget,
    provider_instance_identity: candidate.provider_instance_identity ?? null,
    controller_transport: candidate.controller_transport ?? null,
    controller_endpoint: candidate.controller_endpoint ?? null,
    controller_socket_path: candidate.controller_socket_path ?? null,
    restore_path: candidate?.restore_path_discovery?.selected_path ?? null,
    probe_status: candidate.probe_status ?? null,
    reason_codes: Array.isArray(candidate.probe_reason_codes) ? [...candidate.probe_reason_codes] : [],
    verify_args: verifyArgs,
    suggested_verify_command: buildSuggestedVerifyCommand(verifyArgs),
  }
}

export function buildExplicitControllerCandidates(options = {}) {
  if (!options.controllerTransport) {
    return null
  }
  return [{
    provider_instance_identity: options.providerInstanceIdentity ?? null,
    controller_transport: options.controllerTransport,
    controller_socket_path: options.controllerSocketPath ?? null,
    controller_endpoint: options.controllerEndpoint ?? null,
    secret: options.controllerSecret ?? null,
  }]
}

function isUsableResolvedControllerHandle(resolved = null) {
  if (!resolved || typeof resolved !== 'object') {
    return false
  }
  if (
    resolved.resolution_outcome != null
    && resolved.resolution_outcome !== 'controller_resolved'
  ) {
    return false
  }
  if (typeof resolved.controller_transport !== 'string' || resolved.controller_transport.length === 0) {
    return false
  }
  if (resolved.controller_transport === 'http_controller') {
    return typeof resolved.controller_endpoint === 'string' && resolved.controller_endpoint.length > 0
  }
  return typeof resolved.controller_socket_path === 'string' && resolved.controller_socket_path.length > 0
}

function assertUsableResolvedControllerHandle(resolved = null) {
  if (!isUsableResolvedControllerHandle(resolved)) {
    throw new Error('Controller resolution did not return a usable controller handle.')
  }
}

export function buildResolvedControllerCandidates(resolved = null) {
  assertUsableResolvedControllerHandle(resolved)
  return [{
    provider_instance_identity: resolved.provider_instance_identity ?? null,
    controller_transport: resolved.controller_transport ?? null,
    controller_socket_path: resolved.controller_socket_path ?? null,
    controller_endpoint: resolved.controller_endpoint ?? null,
    secret: null,
  }]
}

export function buildTransportFromResolvedController(resolved = null) {
  assertUsableResolvedControllerHandle(resolved)
  const controllerTransport = resolved?.controller_transport ?? null
  if (!controllerTransport) {
    throw new Error('Controller resolution did not return a usable controller handle.')
  }
  if (controllerTransport === 'http_controller') {
    if (typeof resolved?.controller_endpoint !== 'string' || resolved.controller_endpoint.length === 0) {
      throw new Error('Controller resolution did not return a usable controller handle.')
    }
    return {
      controller_transport: controllerTransport,
      endpoint: resolved.controller_endpoint,
    }
  }
  if (
    (controllerTransport === 'windows_named_pipe_controller'
      || controllerTransport === 'unix_socket_controller')
    && typeof resolved?.controller_socket_path === 'string'
    && resolved.controller_socket_path.length > 0
  ) {
    return {
      controller_transport: controllerTransport,
      socket_path: resolved.controller_socket_path,
    }
  }
  throw new Error('Controller resolution did not return a usable controller handle.')
}

export function summarizeResolvedControllerHandle(resolved = null) {
  assertUsableResolvedControllerHandle(resolved)
  return {
    provider_instance_identity: resolved.provider_instance_identity ?? null,
    controller_transport: resolved.controller_transport ?? null,
    controller_endpoint: resolved.controller_endpoint ?? null,
    controller_socket_path: resolved.controller_socket_path ?? null,
    restore_path: resolved.restore_path ?? null,
    probe_status: resolved.probe_status ?? null,
    reason_codes: Array.isArray(resolved.reason_codes) ? [...resolved.reason_codes] : [],
    verify_args: Array.isArray(resolved.verify_args) ? [...resolved.verify_args] : [],
    suggested_verify_command: resolved.suggested_verify_command ?? null,
  }
}
