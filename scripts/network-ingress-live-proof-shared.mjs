import os from 'node:os'
import path from 'node:path'

import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { loadMihomoBaselineConfigText } from '../mcp/providers/network-ingress/mihomo-baseline-config-loader.mjs'
import { validateNetworkIngress } from '../orchestration/runtime/network-ingress-contract.mjs'

export function resolveArtifactsRoot(options = {}) {
  return options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts')
}

export function parseInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function parseValueArg(argv, index, token) {
  const next = argv[index + 1]
  if (next == null || next.startsWith('--')) {
    throw new Error(`${token} requires a value.`)
  }
  return next
}

export function buildExplicitControllerCandidates(options = {}) {
  const controllerTransport = options.controllerTransport ?? null
  const providerInstanceIdentity = options.providerInstanceIdentity ?? null
  const controllerEndpoint = options.controllerEndpoint ?? null
  const controllerSocketPath = options.controllerSocketPath ?? null
  const controllerSecret = options.controllerSecret ?? null

  if (!controllerTransport) {
    return []
  }

  return [{
    controller_transport: controllerTransport,
    ...(providerInstanceIdentity ? { provider_instance_identity: providerInstanceIdentity } : {}),
    ...(controllerEndpoint ? { endpoint: controllerEndpoint } : {}),
    ...(controllerSocketPath ? { socket_path: controllerSocketPath } : {}),
    ...(controllerSecret ? { secret: controllerSecret } : {}),
  }]
}

function normalizeProxyEndpoint(preflight = {}) {
  const proxyEndpoint = preflight?.proxy_path?.proxy_endpoint
  if (
    proxyEndpoint
    && typeof proxyEndpoint.host === 'string'
    && Number.isInteger(proxyEndpoint.port)
  ) {
    return {
      host: proxyEndpoint.host,
      port: proxyEndpoint.port,
    }
  }

  if (typeof preflight?.worker_endpoint === 'string' && preflight.worker_endpoint.length > 0) {
    try {
      const url = new URL(preflight.worker_endpoint)
      const port = Number(url.port)
      if (url.hostname && Number.isInteger(port) && port > 0) {
        return {
          host: url.hostname,
          port,
        }
      }
    } catch {}
  }

  return {
    host: '127.0.0.1',
    port: 9080,
  }
}

function deriveProbeStatus(ingressProviderProbe = {}) {
  const normalizedProbe = ingressProviderProbe && typeof ingressProviderProbe === 'object'
    ? ingressProviderProbe
    : {}
  if (Array.isArray(normalizedProbe.reason_codes) && normalizedProbe.reason_codes.length > 0) {
    return 'degraded'
  }
  if (normalizedProbe.shared_control_plane_reuse === 'bounded_overlay_injection_verified') {
    return 'write_path_verified'
  }
  if (normalizedProbe.controller_transport && normalizedProbe.controller_transport !== 'unknown') {
    return 'read_path_verified'
  }
  return 'probe_required'
}

function deriveReasonCodes({ ingressProviderProbe = null, probeStatus, existingReasonCodes = [] } = {}) {
  if (Array.isArray(ingressProviderProbe?.reason_codes) && ingressProviderProbe.reason_codes.length > 0) {
    return [...ingressProviderProbe.reason_codes]
  }
  if (probeStatus === 'read_path_verified') {
    return ['external_managed_ingress_control_plane_write_path_unverified']
  }
  if (probeStatus === 'write_path_verified') {
    return ['external_managed_ingress_overlay_activation_required']
  }
  if (probeStatus === 'degraded') {
    return ['external_managed_ingress_probe_degraded']
  }
  if (Array.isArray(existingReasonCodes) && existingReasonCodes.length > 0) {
    return [...existingReasonCodes]
  }
  return ['external_managed_ingress_probe_required']
}

export function synthesizeExternalManagedIngress({
  preflight = {},
  provider = 'mihomo',
  scopeMode = 'process_name',
  scopeTarget,
  ingressProviderProbe = null,
} = {}) {
  const probeStatus = deriveProbeStatus(ingressProviderProbe)
  const activationState = probeStatus === 'write_path_verified'
    ? 'provider_ready'
    : (probeStatus === 'degraded' ? 'degraded' : 'activation_required')

  return validateNetworkIngress({
    ingress_kind: 'external_managed_ingress',
    activation_state: activationState,
    verification_status: 'not_verified',
    reason_codes: deriveReasonCodes({
      ingressProviderProbe,
      probeStatus,
      existingReasonCodes: preflight?.network_ingress?.ingress_kind === 'external_managed_ingress'
        ? (preflight.network_ingress.reason_codes ?? [])
        : [],
    }),
    scope_mode: scopeMode,
    scope_target: scopeTarget,
    target_hints: {
      process_name: scopeTarget,
      process_path: null,
    },
    proxy_endpoint: normalizeProxyEndpoint(preflight),
    trust_preconditions: {},
    exclusion_set: [],
    restore_strategy: 'session_teardown_restore',
    source: 'provider_baseline',
    provider_kind: provider,
    provider_mode: ingressProviderProbe?.provider_mode ?? 'mixed_proxy_only',
    ownership_mode: 'shared_existing_provider',
    coexistence_mode: 'shared_existing_provider',
    controller_transport: ingressProviderProbe?.controller_transport ?? 'unknown',
    probe_status: probeStatus,
    overlay_mode: 'bounded_overlay',
    restore_convergence_state: 'unknown',
    shared_data_plane_reuse: ingressProviderProbe?.shared_data_plane_reuse ?? 'unknown',
    shared_control_plane_reuse: ingressProviderProbe?.shared_control_plane_reuse ?? 'unknown',
    route_control_confidence: ingressProviderProbe?.route_control_confidence ?? 'low',
  })
}

function summarizeActionError(actionClass, error) {
  return {
    action_class: actionClass,
    error_message: error instanceof Error ? error.message : String(error),
    error_code: error && typeof error === 'object' && 'code' in error ? error.code ?? null : null,
  }
}

export async function runIngressProviderActionSafely(provider, input, actionErrors = {}) {
  try {
    return await provider.runIngressProviderAction(input)
  } catch (error) {
    const summary = summarizeActionError(input.actionClass, error)
    actionErrors[input.actionClass] = summary
    return {
      success: false,
      result: null,
      error: summary,
    }
  }
}

export function createNetworkProviderFromOptions(options = {}) {
  const providerFactory = options.createNetworkProvider
    ?? ((providerOptions = {}) => createOpenReverseNetworkProvider(providerOptions))
  return providerFactory(options)
}

export async function loadMihomoOverlayBaseConfig(options = {}) {
  return loadMihomoBaselineConfigText(options)
}
