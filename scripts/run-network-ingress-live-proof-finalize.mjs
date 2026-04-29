import { clearNetworkIngressLiveProofState, readNetworkIngressLiveProofState } from '../evidence/checkpoints/network-ingress-live-proof-state.mjs'
import { collectMatchingRequests } from '../mcp/providers/network-ingress/mihomo-live-capture-proof.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import {
  buildExplicitControllerCandidates,
  createNetworkProviderFromOptions,
  parseValueArg,
  resolveArtifactsRoot,
  runIngressProviderActionSafely,
} from './network-ingress-live-proof-shared.mjs'

export function parseNetworkIngressLiveProofFinalizeArgs(argv = process.argv.slice(2)) {
  const parsed = {
    sessionId: null,
    expectedUrl: null,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    switch (token) {
      case '--session-id':
        parsed.sessionId = parseValueArg(argv, index, token)
        index += 1
        break
      case '--expected-url':
        parsed.expectedUrl = parseValueArg(argv, index, token)
        index += 1
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  if (!parsed.sessionId || !String(parsed.sessionId).trim()) {
    throw new Error('--session-id is required.')
  }
  if (!parsed.expectedUrl || !String(parsed.expectedUrl).trim()) {
    throw new Error('--expected-url is required.')
  }
  return parsed
}

export async function runNetworkIngressLiveProofFinalize(options = {}) {
  const artifactsRoot = resolveArtifactsRoot(options)
  const state = await readNetworkIngressLiveProofState({
    artifactsRoot,
    sessionId: options.sessionId,
  })
  if (!state) {
    return {
      outcome: 'refused',
      session_id: options.sessionId ?? null,
      reason_code: 'active_live_proof_state_missing',
    }
  }

  const provider = createNetworkProviderFromOptions({
    ...options,
    provider: state.provider,
  })
  const actionErrors = {}
  let stopResult = null
  let summaryResult = null
  let matchResult = null
  let restoreResponse = null

  try {
    stopResult = await provider.stopCapture({
      sessionId: state.session_id,
      captureId: state.capture_id,
    })
    summaryResult = await provider.getSummary({
      sessionId: state.session_id,
      captureId: state.capture_id,
    })
    matchResult = await collectMatchingRequests({
      provider,
      sessionId: state.session_id,
      captureId: state.capture_id,
      targetUrl: options.expectedUrl,
    })

    const controllerCandidates = buildExplicitControllerCandidates({
      providerInstanceIdentity: state.provider_instance_identity,
      controllerTransport: state.controller_transport,
      controllerEndpoint: state.controller_endpoint,
      controllerSocketPath: state.controller_socket_path,
      controllerSecret: state.controller_secret,
    })
    restoreResponse = await runIngressProviderActionSafely(provider, {
      sessionId: state.session_id,
      actionClass: 'provider_restore_verify',
      networkIngress: state.network_ingress_after_activate,
      ingressProviderProbe: state.ingress_provider_probe,
      controllerCandidates,
      endpoint: state.controller_endpoint,
      socketPath: state.controller_socket_path,
      secret: state.controller_secret,
      runtimeState: state.runtime_state,
      scopeTarget: state.scope_target,
      healthyTargetUrl: options.expectedUrl,
    }, actionErrors)
  } finally {
    await clearNetworkIngressLiveProofState({
      artifactsRoot,
      sessionId: state.session_id,
    })
  }

  const matchedRequestIds = matchResult?.success
    ? matchResult.matching_requests.map((request) => request.request_id)
    : []
  const restoreVerified = restoreResponse?.success === true
    && restoreResponse.result?.network_ingress?.restore_convergence_state === 'verified'
  const requestObserved = matchedRequestIds.length > 0

  return {
    outcome: restoreVerified
      ? (requestObserved ? 'observed' : 'inconclusive')
      : 'failed',
    session_id: state.session_id,
    capture_id: state.capture_id,
    expected_url: options.expectedUrl,
    request_count: summaryResult?.success ? (summaryResult.result?.request_count ?? 0) : 0,
    matched_request_ids: matchedRequestIds,
    reason_code: requestObserved
      ? null
      : 'expected_request_unobserved',
    stop_capture_status: stopResult?.success === true ? 'stopped' : 'failed',
    restore_convergence: {
      status: restoreVerified ? 'proved' : 'failed',
      proof: restoreResponse?.result?.restore_capture_proof ?? null,
    },
    action_errors: actionErrors,
  }
}

async function main() {
  const parsed = parseNetworkIngressLiveProofFinalizeArgs()
  const result = await runNetworkIngressLiveProofFinalize(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
