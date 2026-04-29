import {
  validateIngressProviderProbe,
  validateNetworkIngress,
} from '../../../orchestration/runtime/network-ingress-contract.mjs'
import { compareBoundedOverlayGraphSnapshots } from './bounded-overlay-graph-drift.mjs'
import { loadMihomoBaselineConfigText as loadDefaultMihomoBaselineConfigText } from './mihomo-baseline-config-loader.mjs'
import { buildMihomoBoundedOverlayPayload } from './mihomo-bounded-overlay-builder.mjs'
import { createMihomoControllerClient as createDefaultMihomoControllerClient } from './mihomo-controller-client.mjs'
import { probeMihomoProvider as probeDefaultMihomoProvider } from './mihomo-provider-probe.mjs'
import { summarizeProxyGraph } from './mihomo-proxy-graph-summary.mjs'

function refusal(refusalReason, result = null, logs = []) {
  return {
    success: false,
    refusal_reason: refusalReason,
    result,
    review: null,
    logs,
  }
}

function success(result) {
  return {
    success: true,
    refusal_reason: undefined,
    result,
    review: null,
    logs: [],
  }
}

function buildIngressExecutionEvidence({
  sessionId,
  actionClass,
  summary,
}) {
  return [{
    id: `${actionClass}-${Date.now()}`,
    kind: 'network_ingress_execution',
    summary,
    details: {
      session_id: sessionId ?? null,
      action_class: actionClass,
    },
  }]
}

function resolveMihomoControllerCandidate({
  controllerCandidates = [],
  providerInstanceIdentity = null,
  ingressProviderProbe = null,
  networkIngress = null,
  endpoint = null,
  socketPath = null,
  secret = null,
} = {}) {
  const normalizedCandidates = Array.isArray(controllerCandidates)
    ? controllerCandidates.filter((candidate) => candidate && typeof candidate === 'object')
    : []
  const matchedCandidate = providerInstanceIdentity
    ? normalizedCandidates.find((candidate) => candidate.provider_instance_identity === providerInstanceIdentity)
    : normalizedCandidates[0]

  if (matchedCandidate) {
    return { ...matchedCandidate }
  }

  const controllerTransport = ingressProviderProbe?.controller_transport
    ?? networkIngress?.controller_transport
    ?? 'unknown'

  if (controllerTransport === 'http_controller' && typeof endpoint === 'string' && endpoint.length > 0) {
    return {
      controller_transport: controllerTransport,
      endpoint,
      secret: typeof secret === 'string' ? secret : null,
    }
  }

  if (
    (controllerTransport === 'windows_named_pipe_controller' || controllerTransport === 'unix_socket_controller')
    && typeof socketPath === 'string'
    && socketPath.length > 0
  ) {
    return {
      controller_transport: controllerTransport,
      socket_path: socketPath,
      secret: typeof secret === 'string' ? secret : null,
    }
  }

  return {
    controller_transport: controllerTransport,
    ...(typeof endpoint === 'string' && endpoint.length > 0 ? { endpoint } : {}),
    ...(typeof socketPath === 'string' && socketPath.length > 0 ? { socket_path: socketPath } : {}),
    ...(typeof secret === 'string' ? { secret } : {}),
  }
}

function refusalActivationModel() {
  return refusal('network_ingress_activation_model_withdrawn_pending_rewrite', null, [{
    message: 'The prior Mihomo activation/capture/restore model was withdrawn from the product path pending redesign.',
  }])
}

function refusalLegacyControlPlaneReload() {
  return refusal('ingress_provider_probe_legacy_control_plane_reload_disabled', null, [{
    message: 'Legacy verify-control-plane payload reload is not available on the product path.',
  }])
}

function refusalCaptureVerificationMustBeEvidenceDriven() {
  return refusal('network_ingress_capture_verification_must_be_evidence_driven', null, [{
    message: 'Capture verification is no longer a product-path runtime action and must be derived from session capture evidence.',
  }])
}

function buildBoundedOverlaySnapshot(rawProxyState = null) {
  return {
    probe_kind: 'bounded_overlay_graph_snapshot',
    source: 'provider_read_path',
    proxy_graph_summary: summarizeProxyGraph(rawProxyState),
  }
}

export function createIngressProviderActionRunner(options = {}) {
  const createMihomoControllerClient = options.createMihomoControllerClient
    ?? ((transport) => createDefaultMihomoControllerClient({ transport }))
  const probeMihomoProvider = options.probeMihomoProvider ?? probeDefaultMihomoProvider
  const loadMihomoBaselineConfigText = options.loadMihomoBaselineConfigText
    ?? loadDefaultMihomoBaselineConfigText

  async function runMihomoProviderProbeAction(input = {}) {
    const providerInstanceIdentity = input.providerInstanceIdentity
      ?? input.ingressProviderProbe?.provider_instance_identity
      ?? null

    if (input.probeId === 'ingress-provider-probe-verify-control-plane') {
      return refusalLegacyControlPlaneReload()
    }

    const probeResult = await probeMihomoProvider({
      providerInstanceIdentity,
      controllerCandidates: input.controllerCandidates ?? [],
      createControllerClient: (candidate) => createMihomoControllerClient(candidate),
    })

    return success({
      execution_provider: 'openreverse-network-provider',
      verification_outcome: Array.isArray(probeResult.ingress_provider_probe?.reason_codes)
        && probeResult.ingress_provider_probe.reason_codes.length > 0
        ? 'inconclusive'
        : 'verified',
      executed_at: new Date().toISOString(),
      ingress_provider_probe: probeResult.ingress_provider_probe,
      coexistence_truth: probeResult.coexistence_truth ?? null,
      read_path_truth: probeResult.read_path_truth ?? null,
      emitted_evidence: buildIngressExecutionEvidence({
        sessionId: input.sessionId,
        actionClass: 'provider_probe',
        summary: 'Recorded Mihomo provider probe truth.',
      }),
    })
  }

  async function runMihomoOverlayActivationAction(input = {}) {
    const restorePath = input.restorePath
      ?? input.runtimeState?.restore_context?.restore_path
      ?? null
    if (typeof restorePath !== 'string' || restorePath.length === 0) {
      return refusal('mihomo_restore_path_missing', null, [{
        message: 'Bounded overlay activation requires a restore path for verified closure.',
      }])
    }
    let readPathTruth = input.readPathTruth ?? null
    if (!readPathTruth?.proxies) {
      const reprobeResult = await probeMihomoProvider({
        providerInstanceIdentity:
          input.ingressProviderProbe?.provider_instance_identity
          ?? input.providerInstanceIdentity
          ?? null,
        controllerCandidates: input.controllerCandidates ?? [],
        createControllerClient: (candidate) => createMihomoControllerClient(candidate),
      })
      readPathTruth = reprobeResult?.read_path_truth ?? null
    }
    if (!readPathTruth?.proxies) {
      return refusal('mihomo_read_path_truth_missing', null, [{
        message: 'Bounded overlay activation requires live provider read-path truth.',
      }])
    }

    const transport = resolveMihomoControllerCandidate({
      controllerCandidates: input.controllerCandidates,
      providerInstanceIdentity: input.ingressProviderProbe?.provider_instance_identity ?? input.providerInstanceIdentity ?? null,
      ingressProviderProbe: input.ingressProviderProbe,
      networkIngress: input.networkIngress,
      endpoint: input.endpoint,
      socketPath: input.socketPath,
      secret: input.secret,
    })
    const client = createMihomoControllerClient(transport)
    const baselineConfigText = await loadMihomoBaselineConfigText({
      ...input,
      restorePath,
    })
    const beforeSnapshot = buildBoundedOverlaySnapshot(readPathTruth.proxies)
    const overlay = buildMihomoBoundedOverlayPayload({
      sessionId: input.sessionId,
      baseConfigText: baselineConfigText,
      proxyEndpoint: input.networkIngress?.proxy_endpoint ?? input.proxyEndpoint,
      scopeMode: input.networkIngress?.scope_mode ?? input.scopeMode,
      scopeTarget: input.networkIngress?.scope_target ?? input.scopeTarget ?? null,
      targetHints: input.networkIngress?.target_hints ?? input.targetHints ?? {},
      domainTargets: input.domainTargets ?? [],
      restorePath,
      liveProxyState: readPathTruth.proxies,
    })

    await client.reloadConfigsFromPayload({ payload: overlay.payload })
    for (const selection of overlay.preservedSelectorSelections) {
      await client.selectProxyGroup(selection)
    }
    await client.selectProxyGroup({
      group: overlay.selectGroupName,
      proxy: overlay.proxyName,
    })
    const afterProxyState = await client.getProxies()
    const activationGraphComparison = compareBoundedOverlayGraphSnapshots({
      beforeSnapshot,
      afterSnapshot: buildBoundedOverlaySnapshot(afterProxyState),
    })

    if (activationGraphComparison.outcome === 'unexpected_drift') {
      try {
        await client.reloadConfigsFromPath({ path: restorePath })
      } catch {}

      return refusal('mihomo_bounded_overlay_unexpected_graph_drift', {
        activation_graph_comparison: activationGraphComparison,
      }, [{
        message: 'Activation introduced unexpected shared graph drift outside the temporary OPENREVERSE overlay scope.',
      }])
    }

    return success({
      execution_provider: 'openreverse-network-provider',
      verification_outcome: 'verified',
      executed_at: new Date().toISOString(),
      network_ingress: validateNetworkIngress({
        ...input.networkIngress,
        source: 'session_runtime',
        activation_state: 'overlay_applied',
        verification_status: 'not_verified',
        probe_status: 'write_path_verified',
        shared_control_plane_reuse: 'bounded_overlay_injection_verified',
        restore_convergence_state: 'unknown',
        reason_codes: ['external_managed_ingress_capture_verification_pending'],
      }),
      network_ingress_runtime_state: {
        restore_context: {
          ...overlay.restoreContext,
          before_snapshot: beforeSnapshot,
          activation_graph_comparison: activationGraphComparison,
          controller_transport: input.networkIngress?.controller_transport ?? input.ingressProviderProbe?.controller_transport ?? 'unknown',
          provider_instance_identity: input.ingressProviderProbe?.provider_instance_identity ?? input.providerInstanceIdentity ?? null,
        },
      },
      activation_graph_comparison: activationGraphComparison,
      emitted_evidence: buildIngressExecutionEvidence({
        sessionId: input.sessionId,
        actionClass: 'provider_overlay_activate',
        summary: 'Activated a bounded Mihomo overlay through payload reload.',
      }),
    })
  }

  async function runMihomoRestoreVerificationAction(input = {}) {
    const restoreContext = input.runtimeState?.restore_context ?? null
    const restorePath = restoreContext?.restore_path ?? null
    const beforeSnapshot = restoreContext?.before_snapshot ?? null

    if (typeof restorePath !== 'string' || restorePath.length === 0) {
      return refusal('mihomo_restore_context_missing', null, [{
        message: 'Restore verification requires a previously recorded Mihomo restore_path.',
      }])
    }
    if (!beforeSnapshot?.proxy_graph_summary) {
      return refusal('mihomo_restore_baseline_snapshot_missing', null, [{
        message: 'Restore verification requires a previously recorded bounded overlay baseline snapshot.',
      }])
    }

    const transport = resolveMihomoControllerCandidate({
      controllerCandidates: input.controllerCandidates,
      providerInstanceIdentity: input.ingressProviderProbe?.provider_instance_identity ?? input.providerInstanceIdentity ?? null,
      ingressProviderProbe: input.ingressProviderProbe,
      networkIngress: input.networkIngress,
      endpoint: input.endpoint,
      socketPath: input.socketPath,
      secret: input.secret,
    })
    const client = createMihomoControllerClient(transport)
    await client.reloadConfigsFromPath({ path: restorePath })
    const afterProxyState = await client.getProxies()
    const restoreGraphComparison = compareBoundedOverlayGraphSnapshots({
      beforeSnapshot,
      afterSnapshot: buildBoundedOverlaySnapshot(afterProxyState),
    })
    const verified = restoreGraphComparison.outcome === 'no_unexpected_drift'

    return success({
      execution_provider: 'openreverse-network-provider',
      verification_outcome: verified ? 'verified' : 'blocked',
      executed_at: new Date().toISOString(),
      network_ingress: validateNetworkIngress({
        ...input.networkIngress,
        source: 'session_runtime',
        activation_state: verified ? 'provider_ready' : 'degraded',
        verification_status: 'not_verified',
        probe_status: 'write_path_verified',
        shared_control_plane_reuse: 'bounded_overlay_injection_verified',
        restore_convergence_state: verified ? 'verified' : 'degraded',
        reason_codes: verified
          ? ['external_managed_ingress_overlay_activation_required']
          : ['external_managed_ingress_restore_graph_drift_detected'],
      }),
      network_ingress_runtime_state: {
        restore_context: verified ? null : restoreContext,
      },
      restore_graph_comparison: restoreGraphComparison,
      emitted_evidence: buildIngressExecutionEvidence({
        sessionId: input.sessionId,
        actionClass: 'provider_restore_verify',
        summary: verified
          ? 'Verified Mihomo restore convergence after path reload.'
          : 'Mihomo restore completed with unexpected shared graph drift.',
      }),
    })
  }

  async function run(input = {}) {
    const actionClass = input.actionClass ?? input.runtimeActionClass ?? null
    const providerKind = input.networkIngress?.provider_kind ?? input.ingressProviderProbe?.provider_kind ?? 'mihomo'

    if (providerKind !== 'mihomo') {
      return refusal('ingress_provider_kind_unsupported', null, [{
        message: `Unsupported ingress provider kind: ${providerKind}`,
      }])
    }

    if (actionClass === 'provider_probe') {
      return runMihomoProviderProbeAction(input)
    }
    if (actionClass === 'provider_overlay_activate') {
      return runMihomoOverlayActivationAction(input)
    }
    if (actionClass === 'provider_capture_verify') {
      return refusalCaptureVerificationMustBeEvidenceDriven()
    }
    if (actionClass === 'provider_restore_verify') {
      return runMihomoRestoreVerificationAction(input)
    }

    return refusal('ingress_provider_action_unsupported', null, [{
      message: `Unsupported ingress provider action: ${actionClass ?? 'unknown'}`,
    }])
  }

  return { run }
}
