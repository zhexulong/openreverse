import { createMihomoControllerClient } from './mihomo-controller-client.mjs'
import { buildMihomoVerifyArgs } from './mihomo-controller-verify-args.mjs'
import { discoverWindowsMihomoIngressHints } from './windows-mihomo-hint-discovery.mjs'
import { discoverWindowsMihomoRestorePath } from './windows-mihomo-restore-path-discovery.mjs'

function normalizeCandidate(candidate = {}) {
  return {
    provider_instance_identity: candidate.provider_instance_identity ?? null,
    controller_transport: candidate.controller_transport ?? 'unknown',
    controller_socket_path: candidate.controller_socket_path ?? candidate.socket_path ?? null,
    controller_endpoint: candidate.controller_endpoint ?? candidate.endpoint ?? null,
    controller_secret: candidate.controller_secret ?? candidate.secret ?? null,
    pipe_name: candidate.pipe_name ?? null,
    active_processes: Array.isArray(candidate.active_processes) ? candidate.active_processes : [],
  }
}

function summarizeVersion(value) {
  return value
}

function summarizeConfigs(value = {}) {
  return {
    mode: value?.mode ?? null,
    mixed_port: value?.['mixed-port'] ?? null,
    port: value?.port ?? null,
    socks_port: value?.['socks-port'] ?? null,
    tun_enabled: value?.tun?.enable === true,
    external_controller: value?.['external-controller'] ?? null,
    external_controller_pipe: value?.['external-controller-pipe'] ?? null,
  }
}

function summarizeProxies(value = {}) {
  return {
    proxy_count: Object.keys(value?.proxies ?? {}).length,
  }
}

function summarizeProxyProviders(value = {}) {
  return {
    provider_count: Object.keys(value?.providers ?? {}).length,
  }
}

function summarizeRules(value = {}) {
  const rules = Array.isArray(value?.rules) ? value.rules : []
  return {
    rule_count: rules.length,
    first_rule: rules[0] ?? null,
  }
}

function summarizeReadError(error) {
  return {
    error_message: error instanceof Error ? error.message : String(error),
    error_code: error && typeof error === 'object' && 'code' in error ? error.code ?? null : null,
    status_code: error && typeof error === 'object' && 'statusCode' in error ? error.statusCode ?? null : null,
  }
}

async function runReadStep(name, operation, summarize) {
  try {
    const value = await operation()
    return {
      name,
      status: 'ok',
      summary: summarize(value),
    }
  } catch (error) {
    return {
      name,
      status: 'failed',
      ...summarizeReadError(error),
    }
  }
}

function deriveDiagnosticStatus(readResults = {}) {
  const entries = Object.values(readResults)
  const successCount = entries.filter((entry) => entry?.status === 'ok').length
  if (successCount === entries.length && successCount > 0) {
    return {
      diagnostic_status: 'readable',
      diagnostic_reason_codes: [],
      successful_read_count: successCount,
    }
  }
  if (successCount > 0) {
    return {
      diagnostic_status: 'partially_readable',
      diagnostic_reason_codes: ['controller_partial_read_failure'],
      successful_read_count: successCount,
    }
  }
  return {
    diagnostic_status: 'unreachable',
    diagnostic_reason_codes: ['controller_transport_unreachable'],
    successful_read_count: 0,
  }
}

function diagnosticRankValue(status = 'unreachable') {
  if (status === 'readable') return 0
  if (status === 'partially_readable') return 1
  return 2
}

function candidateSortKey(candidate = {}) {
  return candidate.controller_socket_path
    ?? candidate.controller_endpoint
    ?? candidate.provider_instance_identity
    ?? ''
}

function createUnresolvedRestorePathDiscovery(error) {
  return {
    status: 'unresolved',
    selected_path: null,
    confidence: 'low',
    reason_codes: ['restore_path_discovery_failed'],
    ...(error ? { error_message: error instanceof Error ? error.message : String(error) } : {}),
    candidates: [],
  }
}

async function diagnoseCandidate(candidate, options = {}) {
  const normalized = normalizeCandidate(candidate)
  const createMihomoControllerClientImpl = options.createMihomoControllerClientImpl
    ?? ((input) => createMihomoControllerClient(input))
  const discoverWindowsMihomoRestorePathImpl = options.discoverWindowsMihomoRestorePathImpl
    ?? discoverWindowsMihomoRestorePath
  const transport = {
    controller_transport: normalized.controller_transport,
    ...(normalized.controller_socket_path ? { socket_path: normalized.controller_socket_path } : {}),
    ...(normalized.controller_endpoint ? { endpoint: normalized.controller_endpoint } : {}),
    ...(normalized.controller_secret ? { secret: normalized.controller_secret } : {}),
  }
  const client = createMihomoControllerClientImpl({ transport })
  const read_results = {
    version: await runReadStep('version', () => client.version(), summarizeVersion),
    configs: await runReadStep('configs', () => client.getConfigs(), summarizeConfigs),
    proxies: await runReadStep('proxies', () => client.getProxies(), summarizeProxies),
    proxy_providers: await runReadStep('proxy_providers', () => client.getProxyProviders(), summarizeProxyProviders),
    rules: await runReadStep('rules', () => client.getRules(), summarizeRules),
  }
  const diagnostic = deriveDiagnosticStatus(read_results)
  let restorePathDiscovery = {
    status: 'not_attempted',
    selected_path: null,
    confidence: 'low',
    reason_codes: ['restore_path_read_summary_missing'],
    candidates: [],
  }
  if (read_results.configs?.status === 'ok') {
    try {
      restorePathDiscovery = await discoverWindowsMihomoRestorePathImpl({
        ...options,
        configSummary: read_results.configs.summary,
        controllerSocketPath: normalized.controller_socket_path,
      })
    } catch (error) {
      restorePathDiscovery = createUnresolvedRestorePathDiscovery(error)
    }
  }

  return {
    ...normalized,
    ...diagnostic,
    read_results,
    restore_path_discovery: restorePathDiscovery,
    verify_args: buildMihomoVerifyArgs({
      scopeTarget: options.scopeTarget ?? null,
      providerInstanceIdentity: normalized.provider_instance_identity,
      controllerTransport: normalized.controller_transport,
      controllerSocketPath: normalized.controller_socket_path,
      controllerEndpoint: normalized.controller_endpoint,
      restorePath: restorePathDiscovery?.status === 'resolved'
        ? restorePathDiscovery.selected_path
        : null,
    }),
  }
}

export async function diagnoseWindowsMihomoControllers(options = {}) {
  const scopeTarget = options.scopeTarget ?? null
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5
  const controllerCandidates = Array.isArray(options.controllerCandidates) && options.controllerCandidates.length > 0
    ? options.controllerCandidates
    : (await (options.discoverWindowsMihomoIngressHintsImpl ?? discoverWindowsMihomoIngressHints)({
      ...options,
      scopeTarget,
      limit,
      includeProbe: false,
    })).candidates

  const diagnosedCandidates = await Promise.all(
    controllerCandidates
      .slice(0, limit)
      .map((candidate) => diagnoseCandidate(candidate, options)),
  )

  const candidates = diagnosedCandidates.sort((left, right) => {
    const statusDelta = diagnosticRankValue(left.diagnostic_status) - diagnosticRankValue(right.diagnostic_status)
    if (statusDelta !== 0) {
      return statusDelta
    }
    const countDelta = (right.successful_read_count ?? 0) - (left.successful_read_count ?? 0)
    if (countDelta !== 0) {
      return countDelta
    }
    return candidateSortKey(left).localeCompare(candidateSortKey(right))
  })

  return {
    provider: 'mihomo',
    ingress_family: 'external_managed_ingress',
    provider_profile: 'windows_mihomo',
    diagnosis_outcome: candidates.length > 0 ? 'candidates_diagnosed' : 'no_candidates',
    recommended_candidate: candidates[0] ?? null,
    candidates,
  }
}
