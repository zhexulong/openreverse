import { randomUUID } from 'node:crypto'

import { writeNetworkIngressLiveProofState, readNetworkIngressLiveProofState } from '../evidence/checkpoints/network-ingress-live-proof-state.mjs'
import { discoverWindowsMihomoRestorePath } from '../mcp/providers/network-ingress/windows-mihomo-restore-path-discovery.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import {
  buildExplicitControllerCandidates,
  createNetworkProviderFromOptions,
  loadMihomoOverlayBaseConfig,
  parseInteger,
  parseValueArg,
  resolveArtifactsRoot,
  runIngressProviderActionSafely,
  synthesizeExternalManagedIngress,
} from './network-ingress-live-proof-shared.mjs'

function normalizeStartedCaptureProxyEndpoint(started = {}, fallback = null) {
  const proxyEndpoint = started?.result?.proxy_endpoint ?? null
  if (
    proxyEndpoint
    && typeof proxyEndpoint.host === 'string'
    && Number.isInteger(proxyEndpoint.port)
    && proxyEndpoint.port > 0
  ) {
    return {
      host: proxyEndpoint.host,
      port: proxyEndpoint.port,
    }
  }
  return fallback
}

export function parseNetworkIngressLiveProofPrepareArgs(argv = process.argv.slice(2)) {
  const parsed = {
    provider: null,
    ingressFamily: null,
    scopeMode: null,
    scopeTarget: null,
    providerInstanceIdentity: null,
    controllerTransport: null,
    controllerEndpoint: null,
    controllerSocketPath: null,
    controllerSecret: null,
    restorePath: null,
    sessionId: null,
    timeoutMs: 60000,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    switch (token) {
      case '--provider':
        parsed.provider = parseValueArg(argv, index, token)
        index += 1
        break
      case '--ingress-family':
        parsed.ingressFamily = parseValueArg(argv, index, token)
        index += 1
        break
      case '--scope-mode':
        parsed.scopeMode = parseValueArg(argv, index, token)
        index += 1
        break
      case '--scope-target':
        parsed.scopeTarget = parseValueArg(argv, index, token)
        index += 1
        break
      case '--provider-instance-identity':
        parsed.providerInstanceIdentity = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-transport':
        parsed.controllerTransport = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-endpoint':
        parsed.controllerEndpoint = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-socket-path':
        parsed.controllerSocketPath = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-secret':
        parsed.controllerSecret = parseValueArg(argv, index, token)
        index += 1
        break
      case '--restore-path':
        parsed.restorePath = parseValueArg(argv, index, token)
        index += 1
        break
      case '--session-id':
        parsed.sessionId = parseValueArg(argv, index, token)
        index += 1
        break
      case '--timeout-ms':
        parsed.timeoutMs = parseInteger(parseValueArg(argv, index, token), parsed.timeoutMs)
        index += 1
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  if (parsed.provider !== 'mihomo') {
    throw new Error('--provider must currently be "mihomo".')
  }
  if (parsed.ingressFamily !== 'external_managed_ingress') {
    throw new Error('--ingress-family must currently be "external_managed_ingress".')
  }
  if (parsed.scopeMode !== 'process_name') {
    throw new Error('--scope-mode must currently be "process_name".')
  }
  if (!parsed.scopeTarget || !String(parsed.scopeTarget).trim()) {
    throw new Error('--scope-target is required.')
  }
  if (parsed.controllerTransport === 'http_controller' && !parsed.controllerEndpoint) {
    throw new Error('--controller-endpoint is required when --controller-transport is "http_controller".')
  }
  if (
    ['windows_named_pipe_controller', 'unix_socket_controller'].includes(parsed.controllerTransport)
    && !parsed.controllerSocketPath
  ) {
    throw new Error('--controller-socket-path is required for socket/named-pipe controller transports.')
  }

  return parsed
}

export async function runNetworkIngressLiveProofPrepare(options = {}) {
  const discoverWindowsMihomoRestorePathImpl = options.discoverWindowsMihomoRestorePathImpl
    ?? discoverWindowsMihomoRestorePath
  const loadMihomoOverlayBaseConfigImpl = options.loadMihomoOverlayBaseConfigImpl
    ?? loadMihomoOverlayBaseConfig
  const artifactsRoot = resolveArtifactsRoot(options)
  const sessionId = options.sessionId ?? `openreverse-network-ingress-live-proof-${randomUUID()}`
  const existing = await readNetworkIngressLiveProofState({
    artifactsRoot,
    sessionId,
  })
  if (existing) {
    return {
      outcome: 'refused',
      session_id: sessionId,
      reason_code: 'active_live_proof_state_exists',
    }
  }

  const provider = createNetworkProviderFromOptions(options)
  const controllerCandidates = buildExplicitControllerCandidates(options)
  const actionErrors = {}
  const preflight = await provider.preflight({
    sessionId,
    timeoutMs: options.timeoutMs ?? 60000,
    scope: { captureLane: 'proxy' },
  })
  const preflightResult = preflight?.result ?? {}
  const networkIngressBefore = synthesizeExternalManagedIngress({
    preflight: preflightResult,
    provider: options.provider,
    scopeMode: options.scopeMode,
    scopeTarget: options.scopeTarget,
  })

  const providerProbeResponse = await runIngressProviderActionSafely(provider, {
    sessionId,
    actionClass: 'provider_probe',
    networkIngress: networkIngressBefore,
    providerInstanceIdentity: options.providerInstanceIdentity ?? null,
    controllerCandidates,
    endpoint: options.controllerEndpoint ?? null,
    socketPath: options.controllerSocketPath ?? null,
    secret: options.controllerSecret ?? null,
  }, actionErrors)
  const ingressProviderProbe = providerProbeResponse?.result?.ingress_provider_probe ?? null
  const providerReadPathTruth = providerProbeResponse?.result?.read_path_truth ?? null

  if (providerProbeResponse?.success !== true || !ingressProviderProbe) {
    return {
      outcome: 'failed',
      session_id: sessionId,
      reason_code: 'provider_probe_failed',
      action_errors: actionErrors,
    }
  }

  let resolvedRestorePath = options.restorePath ?? null
  let restorePathResolution = resolvedRestorePath
    ? {
      status: 'provided',
      selected_path: resolvedRestorePath,
      confidence: 'high',
      reason_codes: ['restore_path_provided_explicitly'],
      candidates: [],
    }
    : {
      status: 'not_attempted',
      selected_path: null,
      confidence: 'low',
      reason_codes: [],
      candidates: [],
    }

  if (
    !resolvedRestorePath
    && ingressProviderProbe.controller_transport === 'windows_named_pipe_controller'
    && providerReadPathTruth?.configs
  ) {
    try {
      restorePathResolution = await discoverWindowsMihomoRestorePathImpl({
        ...options,
        configSummary: providerReadPathTruth.configs,
        controllerSocketPath: options.controllerSocketPath ?? null,
      })
      if (restorePathResolution?.status === 'resolved' && restorePathResolution.selected_path) {
        resolvedRestorePath = restorePathResolution.selected_path
      }
    } catch (error) {
      restorePathResolution = {
        status: 'unresolved',
        selected_path: null,
        confidence: 'low',
        reason_codes: ['restore_path_discovery_failed'],
        error_message: error instanceof Error ? error.message : String(error),
        candidates: [],
      }
    }
  }

  if (!resolvedRestorePath) {
    return {
      outcome: 'failed',
      session_id: sessionId,
      reason_code: 'restore_path_missing',
      restore_path_resolution: restorePathResolution,
      action_errors: actionErrors,
    }
  }

  let overlayBaseConfig
  try {
    overlayBaseConfig = await loadMihomoOverlayBaseConfigImpl({
      ...options,
      restorePath: resolvedRestorePath,
    })
  } catch (error) {
    actionErrors.overlay_base_config_load = {
      action_class: 'overlay_base_config_load',
      error_message: error instanceof Error ? error.message : String(error),
      error_code: error && typeof error === 'object' && 'code' in error ? error.code ?? null : null,
    }
    return {
      outcome: 'failed',
      session_id: sessionId,
      reason_code: 'overlay_base_config_load_failed',
      restore_path_resolution: restorePathResolution,
      action_errors: actionErrors,
    }
  }

  const started = await provider.startCapture({
    sessionId,
    scope: {
      captureLane: 'proxy',
      mode: 'http_observe_with_bodies',
      captureHttpBodies: true,
      captureWebSockets: true,
      bodySizeLimitBytes: 32768,
    },
  })
  if (started?.success !== true) {
    return {
      outcome: 'failed',
      session_id: sessionId,
      reason_code: started?.refusal_reason ?? 'proxy_capture_start_failed',
      action_errors: actionErrors,
    }
  }

  const captureId = started.result?.capture_id ?? null
  const networkIngressAfterProbe = synthesizeExternalManagedIngress({
    preflight: preflightResult,
    provider: options.provider,
    scopeMode: options.scopeMode,
    scopeTarget: options.scopeTarget,
    ingressProviderProbe,
  })
  const authoritativeProxyEndpoint = normalizeStartedCaptureProxyEndpoint(
    started,
    networkIngressAfterProbe.proxy_endpoint,
  )
  const networkIngressForActivation = {
    ...networkIngressAfterProbe,
    proxy_endpoint: authoritativeProxyEndpoint,
  }

  const overlayActivation = await runIngressProviderActionSafely(provider, {
    sessionId,
    actionClass: 'provider_overlay_activate',
    networkIngress: networkIngressForActivation,
    ingressProviderProbe,
    readPathTruth: providerReadPathTruth,
    controllerCandidates,
    endpoint: options.controllerEndpoint ?? null,
    socketPath: options.controllerSocketPath ?? null,
    secret: options.controllerSecret ?? null,
    baseConfig: overlayBaseConfig,
    restorePath: resolvedRestorePath,
  }, actionErrors)

  if (overlayActivation?.success !== true) {
    try {
      await provider.stopCapture({
        sessionId,
        captureId,
      })
    } catch {}
    return {
      outcome: 'failed',
      session_id: sessionId,
      reason_code: 'overlay_activation_failed',
      action_errors: actionErrors,
    }
  }

  const networkIngressAfterActivate = overlayActivation.result?.network_ingress ?? networkIngressForActivation
  const runtimeState = overlayActivation.result?.network_ingress_runtime_state ?? {}
  await writeNetworkIngressLiveProofState({
    artifactsRoot,
    sessionId,
    state: {
      session_id: sessionId,
      provider: options.provider,
      ingress_family: options.ingressFamily,
      scope_mode: options.scopeMode,
      scope_target: options.scopeTarget,
      provider_instance_identity: options.providerInstanceIdentity ?? ingressProviderProbe.provider_instance_identity ?? null,
      controller_transport: options.controllerTransport ?? ingressProviderProbe.controller_transport ?? 'unknown',
      controller_socket_path: options.controllerSocketPath ?? null,
      controller_endpoint: options.controllerEndpoint ?? null,
      controller_secret: options.controllerSecret ?? null,
      restore_path: resolvedRestorePath,
      capture_id: captureId,
      proxy_endpoint: networkIngressAfterActivate.proxy_endpoint,
      ingress_provider_probe: ingressProviderProbe,
      network_ingress_after_activate: networkIngressAfterActivate,
      runtime_state: runtimeState,
      prepared_at: new Date().toISOString(),
    },
  })

  return {
    outcome: 'prepared',
    session_id: sessionId,
    capture_id: captureId,
    scope_target: options.scopeTarget,
    restore_path: resolvedRestorePath,
    proxy_endpoint: networkIngressAfterActivate.proxy_endpoint,
    next_step: 'dispatch_real_app_request_then_finalize',
    restore_path_resolution: restorePathResolution,
    action_errors: actionErrors,
  }
}

async function main() {
  const parsed = parseNetworkIngressLiveProofPrepareArgs()
  const result = await runNetworkIngressLiveProofPrepare(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'prepared' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
