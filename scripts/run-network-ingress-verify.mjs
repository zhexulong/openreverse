import { randomUUID } from 'node:crypto'

import { validateNetworkIngress } from '../orchestration/runtime/network-ingress-contract.mjs'
import { writeBoundedOverlayGraphSnapshotState } from '../evidence/checkpoints/bounded-overlay-graph-snapshot-state.mjs'
import { writeIngressProviderProbeState } from '../evidence/checkpoints/ingress-provider-probe-state.mjs'
import { writeNetworkIngressState } from '../evidence/checkpoints/network-ingress-state.mjs'
import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { createIngressProviderActionRunner } from '../mcp/providers/network-ingress/provider-action-runner.mjs'
import { probeMihomoProvider } from '../mcp/providers/network-ingress/mihomo-provider-probe.mjs'
import { summarizeProxyGraph } from '../mcp/providers/network-ingress/mihomo-proxy-graph-summary.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { resolveMihomoControllerIntake } from './network-ingress-controller-intake.mjs'

function parseValueArg(argv, index, token) {
  const next = argv[index + 1]
  if (next == null || next.startsWith('--')) {
    throw new Error(`${token} requires a value.`)
  }
  return next
}

function parseBoolean(value, fallback = true) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  }
  return fallback
}

function parseInteger(value, field) {
  const parsed = Number.parseInt(String(value), 10)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${field} must be a positive integer.`)
  }
  return parsed
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') {
      return value
    }
  }
  return null
}

function createProofBucket({ bucket, claim, status, summary, extra = {} }) {
  return {
    bucket,
    claim,
    status,
    summary,
    ...extra,
  }
}

function createSessionResourceUri(sessionId, ref) {
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    return ref
  }
  const normalized = ref
    .replace(/\.json$/u, '')
    .replace(/\\/gu, '/')
  return `openreverse://session/${sessionId}/${normalized}`
}

function buildNotRunBucket(bucket, summary, reasonCode) {
  return createProofBucket({
    bucket,
    claim: bucket,
    status: 'not_run',
    summary,
    extra: reasonCode ? { reason_code: reasonCode } : {},
  })
}

function buildInconclusiveBucket(bucket, summary, reasonCode) {
  return createProofBucket({
    bucket,
    claim: bucket,
    status: 'inconclusive',
    summary,
    extra: reasonCode ? {
      reason_code: reasonCode,
      blocking_reasons: [reasonCode],
      runtime_state: 'blocked',
    } : {},
  })
}

function buildFailedBucket(bucket, summary, reasonCode) {
  return createProofBucket({
    bucket,
    claim: bucket,
    status: 'failed',
    summary,
    extra: reasonCode ? {
      reason_code: reasonCode,
      blocking_reasons: [reasonCode],
      runtime_state: 'blocked',
    } : {},
  })
}

function normalizeProbeControllerCandidates(controllerCandidates = []) {
  return controllerCandidates.map((candidate) => ({
    provider_instance_identity: candidate.provider_instance_identity ?? null,
    controller_transport: candidate.controller_transport ?? 'unknown',
    ...(candidate.controller_socket_path ? { socket_path: candidate.controller_socket_path } : {}),
    ...(candidate.controller_endpoint ? { endpoint: candidate.controller_endpoint } : {}),
    ...(candidate.secret ? { secret: candidate.secret } : {}),
  }))
}

function normalizeProxyEndpoint(readPathTruth = {}) {
  const configs = readPathTruth?.configs ?? {}
  const port = firstDefined(
    Number.isInteger(configs?.['mixed-port']) ? configs['mixed-port'] : null,
    Number.isInteger(configs?.port) ? configs.port : null,
    Number.isInteger(configs?.['socks-port']) ? configs['socks-port'] : null,
  )
  return {
    host: '127.0.0.1',
    port: Number.isInteger(port) && port > 0 ? port : 9080,
  }
}

function synthesizeReadOnlyExternalManagedIngress({
  scopeMode = 'process_name',
  scopeTarget = null,
  ingressProviderProbe = null,
  readPathTruth = null,
} = {}) {
  if (!ingressProviderProbe || !readPathTruth?.configs) {
    return null
  }

  const probeDegraded = Array.isArray(ingressProviderProbe.reason_codes) && ingressProviderProbe.reason_codes.length > 0
  const reasonCodes = probeDegraded
    ? [...ingressProviderProbe.reason_codes]
    : ['external_managed_ingress_overlay_activation_required']

  const probeStatus = probeDegraded ? 'degraded' : 'read_path_verified'

  return validateNetworkIngress({
    ingress_kind: 'external_managed_ingress',
    activation_state: probeDegraded ? 'degraded' : 'provider_ready',
    verification_status: 'not_verified',
    reason_codes: reasonCodes,
    scope_mode: scopeMode,
    scope_target: scopeTarget,
    target_hints: {
      process_name: scopeTarget,
      process_path: null,
    },
    proxy_endpoint: normalizeProxyEndpoint(readPathTruth),
    trust_preconditions: {},
    exclusion_set: [],
    restore_strategy: 'session_teardown_restore',
    source: 'provider_baseline',
    provider_kind: ingressProviderProbe.provider_kind ?? 'mihomo',
    provider_mode: ingressProviderProbe.provider_mode ?? 'mixed_proxy_only',
    ownership_mode: 'shared_existing_provider',
    coexistence_mode: 'shared_existing_provider',
    controller_transport: ingressProviderProbe.controller_transport ?? 'unknown',
    probe_status: probeStatus,
    overlay_mode: 'bounded_overlay',
    restore_convergence_state: 'unknown',
    shared_data_plane_reuse: ingressProviderProbe.shared_data_plane_reuse ?? 'unknown',
    shared_control_plane_reuse: ingressProviderProbe.shared_control_plane_reuse ?? 'unknown',
    route_control_confidence: ingressProviderProbe.route_control_confidence ?? 'low',
  })
}

function buildRestorePathResolution(options = {}, intake = null) {
  if (options.restorePath) {
    return {
      status: 'provided',
      selected_path: options.restorePath,
    }
  }
  if (intake?.resolved_controller?.restore_path) {
    return {
      status: 'resolved',
      selected_path: intake.resolved_controller.restore_path,
    }
  }
  return {
    status: 'not_attempted',
    selected_path: null,
  }
}

function buildRequestedVerificationInputs(options = {}) {
  return {
    timeout_ms: options.timeoutMs ?? 60000,
    healthy_target_url: options.healthyTargetUrl ?? null,
    nonexistent_target_url: options.nonexistentTargetUrl ?? null,
    restore_check: options.restoreCheck ?? true,
  }
}

function buildSupportProbes({
  providerProbe = null,
} = {}) {
  const proxies = providerProbe?.read_path_truth?.proxies
  if (proxies && typeof proxies === 'object') {
    return {
      bounded_overlay_graph_snapshot: {
        status: 'captured',
        probe_kind: 'bounded_overlay_graph_snapshot',
        source: 'provider_read_path',
        proxy_graph_summary: summarizeProxyGraph(proxies),
      },
    }
  }

  return {
    bounded_overlay_graph_snapshot: {
      status: 'not_run',
      probe_kind: 'bounded_overlay_graph_snapshot',
      source: 'provider_read_path',
      reason_code: 'proxy_graph_read_path_unavailable',
    },
  }
}

function buildBoundedOverlayRestoreGuard({
  checkpointArtifacts = null,
} = {}) {
  const snapshotRef = checkpointArtifacts?.bounded_overlay_graph_snapshot?.ref ?? null
  const snapshotUri = checkpointArtifacts?.bounded_overlay_graph_snapshot?.uri ?? null
  if (snapshotRef && snapshotUri) {
    return {
      status: 'ready',
      strategy: 'compare_bounded_overlay_graph_snapshot',
      before_snapshot_ref: snapshotRef,
      before_snapshot_uri: snapshotUri,
      allowed_temporary_group_prefixes: ['OPENREVERSE-'],
      drift_signal_field: 'unexpected_drift',
    }
  }

  return {
    status: 'unavailable',
    strategy: 'compare_bounded_overlay_graph_snapshot',
    before_snapshot_ref: null,
    before_snapshot_uri: null,
    allowed_temporary_group_prefixes: ['OPENREVERSE-'],
    drift_signal_field: 'unexpected_drift',
    reason_code: 'bounded_overlay_graph_snapshot_unavailable',
  }
}

async function persistCheckpointArtifacts({
  artifactsRoot,
  sessionId,
  networkIngress,
  ingressProviderProbe,
  supportProbes,
} = {}) {
  if (
    typeof artifactsRoot !== 'string'
    || artifactsRoot.trim().length === 0
    || typeof sessionId !== 'string'
    || sessionId.trim().length === 0
  ) {
    return null
  }

  const networkIngressPath = await writeNetworkIngressState({
    artifactsRoot,
    sessionId,
    state: networkIngress,
  })
  const ingressProviderProbePath = await writeIngressProviderProbeState({
    artifactsRoot,
    sessionId,
    state: ingressProviderProbe,
  })
  const boundedOverlayGraphSnapshot = supportProbes?.bounded_overlay_graph_snapshot
  const boundedOverlayGraphSnapshotPath = boundedOverlayGraphSnapshot?.status === 'captured'
    ? await writeBoundedOverlayGraphSnapshotState({
      artifactsRoot,
      sessionId,
      state: boundedOverlayGraphSnapshot,
    })
    : null

  return {
    network_ingress_state: {
      ref: 'checkpoints/network-ingress-state.json',
      uri: createSessionResourceUri(sessionId, 'checkpoints/network-ingress-state.json'),
      file_path: networkIngressPath,
    },
    ingress_provider_probe: {
      ref: 'checkpoints/ingress-provider-probe.json',
      uri: createSessionResourceUri(sessionId, 'checkpoints/ingress-provider-probe.json'),
      file_path: ingressProviderProbePath,
    },
    ...(boundedOverlayGraphSnapshotPath ? {
      bounded_overlay_graph_snapshot: {
        ref: 'checkpoints/bounded-overlay-graph-snapshot.json',
        uri: createSessionResourceUri(sessionId, 'checkpoints/bounded-overlay-graph-snapshot.json'),
        file_path: boundedOverlayGraphSnapshotPath,
      },
    } : {}),
  }
}

function buildBlockedReadGuidance({
  sessionId = null,
  reasonCode,
  proofBuckets = {},
  checkpointArtifacts = null,
} = {}) {
  const pendingProofBuckets = Object.values(proofBuckets)
    .filter((bucket) => {
      if (bucket?.status === 'proved') {
        return false
      }
      if (
        bucket?.bucket === 'restore_convergence'
        && bucket?.status === 'not_run'
        && bucket?.reason_code === 'network_ingress_restore_check_skipped'
      ) {
        return false
      }
      return true
    })
    .map((bucket) => bucket.bucket)

  const refs = []
  if (checkpointArtifacts?.ingress_provider_probe?.ref) {
    refs.push(checkpointArtifacts.ingress_provider_probe.ref)
  }
  if (checkpointArtifacts?.network_ingress_state?.ref) {
    refs.push(checkpointArtifacts.network_ingress_state.ref)
  }
  if (checkpointArtifacts?.bounded_overlay_graph_snapshot?.ref) {
    refs.push(checkpointArtifacts.bounded_overlay_graph_snapshot.ref)
  }
  if (refs.length === 0) {
    refs.push(
      'checkpoints/ingress-provider-probe.json',
      'checkpoints/network-ingress-state.json',
    )
  }

  const blockingReasons = reasonCode ? [reasonCode] : []
  const blocked = pendingProofBuckets.length > 0 || blockingReasons.length > 0

  return {
    runtime_state: blocked ? 'blocked' : 'ready',
    blocking_reasons: blockingReasons,
    blocked_goal: blocked ? 'request_send_and_capture' : null,
    recommended_probe_kind: blocked ? 'ingress_verification_followup_required' : null,
    pending_proof_buckets: pendingProofBuckets,
    recommended_read_refs: refs.map((ref) => createSessionResourceUri(sessionId, ref)),
  }
}

function buildFailureResult({
  options = {},
  reasonCode,
  errorMessage = null,
  controllerIntake = null,
} = {}) {
  const providerDiscovery = createProofBucket({
    bucket: 'provider_discovery',
    claim: 'provider_discovery',
    status: 'failed',
    summary: 'Ingress controller intake did not return a usable provider handle.',
    extra: { reason_code: reasonCode },
  })
  const controlPlaneRead = createProofBucket({
    bucket: 'control_plane_read',
    claim: 'control_plane_read',
    status: 'failed',
    summary: 'Ingress provider read-path truth could not be established.',
    extra: { reason_code: reasonCode },
  })

  const proofBuckets = {
    provider_discovery: providerDiscovery,
    control_plane_read: controlPlaneRead,
    control_plane_write: buildInconclusiveBucket(
      'control_plane_write',
      'Ingress write-path verification remains withdrawn pending rewrite.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    process_scoped_ingress: buildInconclusiveBucket(
      'process_scoped_ingress',
      'Process-scoped ingress verification remains withdrawn pending rewrite.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    healthy_localhost_capture: buildNotRunBucket(
      'healthy_localhost_capture',
      'Healthy localhost capture was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    nonexistent_localhost_interpretation: buildNotRunBucket(
      'nonexistent_localhost_interpretation',
      'Nonexistent localhost interpretation was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    restore_convergence: buildNotRunBucket(
      'restore_convergence',
      'Restore convergence was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
  }

  return {
    outcome: 'failed',
    reason_code: reasonCode,
    ...(errorMessage ? { error_message: errorMessage } : {}),
    provider: options.provider ?? 'mihomo',
    ingress_family: options.ingressFamily ?? 'external_managed_ingress',
    scope_mode: options.scopeMode ?? 'process_name',
    scope_target: options.scopeTarget ?? null,
    controller_intake: controllerIntake,
    ingress_provider_probe: null,
    requested_verification_inputs: buildRequestedVerificationInputs(options),
    restore_path_resolution: buildRestorePathResolution(options, controllerIntake),
    checkpoint_artifacts: null,
    support_probes: buildSupportProbes({ providerProbe: null }),
    bounded_overlay_restore_guard: buildBoundedOverlayRestoreGuard({
      checkpointArtifacts: null,
    }),
    blocked_read_guidance: buildBlockedReadGuidance({
      sessionId: options.sessionId,
      reasonCode,
      proofBuckets,
      checkpointArtifacts: null,
    }),
    network_ingress_before: null,
    network_ingress_after_activate: null,
    network_ingress_after_restore: null,
    proof_buckets: proofBuckets,
  }
}

export function parseNetworkIngressVerifyArgs(argv = process.argv.slice(2)) {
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
    sessionId: null,
    artifactsRoot: null,
    timeoutMs: 60000,
    healthyTargetUrl: null,
    nonexistentTargetUrl: null,
    restorePath: null,
    restoreCheck: true,
    allowLiveMutate: false,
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
      case '--session-id':
        parsed.sessionId = parseValueArg(argv, index, token)
        index += 1
        break
      case '--artifacts-root':
        parsed.artifactsRoot = parseValueArg(argv, index, token)
        index += 1
        break
      case '--timeout-ms':
        parsed.timeoutMs = parseInteger(parseValueArg(argv, index, token), '--timeout-ms')
        index += 1
        break
      case '--healthy-target-url':
        parsed.healthyTargetUrl = parseValueArg(argv, index, token)
        index += 1
        break
      case '--nonexistent-target-url':
        parsed.nonexistentTargetUrl = parseValueArg(argv, index, token)
        index += 1
        break
      case '--restore-path':
        parsed.restorePath = parseValueArg(argv, index, token)
        index += 1
        break
      case '--restore-check':
        parsed.restoreCheck = parseBoolean(parseValueArg(argv, index, token), true)
        index += 1
        break
      case '--allow-live-mutate':
        parsed.allowLiveMutate = parseBoolean(parseValueArg(argv, index, token), false)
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
  if (!parsed.scopeTarget) {
    throw new Error('--scope-target is required.')
  }

  return parsed
}

export async function runNetworkIngressVerify(options = {}) {
  const resolvedSessionId = typeof options.sessionId === 'string' && options.sessionId.trim().length > 0
    ? options.sessionId.trim()
    : `openreverse-network-ingress-verify-${randomUUID()}`
  options = {
    ...options,
    sessionId: resolvedSessionId,
  }
  const resolveMihomoControllerIntakeImpl = options.resolveMihomoControllerIntakeImpl
    ?? resolveMihomoControllerIntake
  const probeMihomoProviderImpl = options.probeMihomoProviderImpl
    ?? probeMihomoProvider
  const createNetworkProviderImpl = options.createNetworkProvider
    ?? ((providerOptions = {}) => createOpenReverseNetworkProvider(providerOptions))
  const createIngressProviderActionRunnerImpl = options.createIngressProviderActionRunner
    ?? (() => createIngressProviderActionRunner())
  let networkProvider = null

  function resolveNetworkProvider() {
    if (!networkProvider) {
      networkProvider = createNetworkProviderImpl(options)
    }
    return networkProvider
  }

  let intake
  try {
    intake = await resolveMihomoControllerIntakeImpl(options)
  } catch (error) {
    return buildFailureResult({
      options,
      reasonCode: 'network_ingress_controller_intake_failed',
      errorMessage: error instanceof Error ? error.message : String(error),
      controllerIntake: null,
    })
  }

  const controllerCandidates = normalizeProbeControllerCandidates(intake.controller_candidates ?? [])
  const providerInstanceIdentity = firstDefined(
    options.providerInstanceIdentity,
    intake.resolved_controller?.provider_instance_identity,
    intake.controller_candidates?.[0]?.provider_instance_identity,
    null,
  )

  let providerProbe
  try {
    providerProbe = await probeMihomoProviderImpl({
      providerInstanceIdentity,
      controllerCandidates,
    })
  } catch (error) {
    return buildFailureResult({
      options,
      reasonCode: 'network_ingress_control_plane_read_failed',
      errorMessage: error instanceof Error ? error.message : String(error),
      controllerIntake: intake,
    })
  }

  const ingressProviderProbe = providerProbe?.ingress_provider_probe ?? null
  const controlPlaneReadable = !!(
    ingressProviderProbe
    && ingressProviderProbe.controller_transport
    && ingressProviderProbe.controller_transport !== 'unknown'
    && providerProbe?.read_path_truth?.configs
  )

  if (!ingressProviderProbe || !controlPlaneReadable) {
    return buildFailureResult({
      options,
      reasonCode: 'network_ingress_control_plane_read_failed',
      errorMessage: null,
      controllerIntake: intake,
    })
  }

  const networkIngressBefore = synthesizeReadOnlyExternalManagedIngress({
    scopeMode: options.scopeMode ?? 'process_name',
    scopeTarget: options.scopeTarget ?? null,
    ingressProviderProbe,
    readPathTruth: providerProbe.read_path_truth,
  })
  const proofBuckets = {
    provider_discovery: createProofBucket({
      bucket: 'provider_discovery',
      claim: 'provider_discovery',
      status: 'proved',
      summary: 'Ingress controller intake and provider probe produced canonical provider discovery truth.',
    }),
    control_plane_read: createProofBucket({
      bucket: 'control_plane_read',
      claim: 'control_plane_read',
      status: 'proved',
      summary: 'Ingress provider read-path truth is available from the resolved live controller handle.',
    }),
    control_plane_write: buildInconclusiveBucket(
      'control_plane_write',
      'Ingress control-plane write verification remains withdrawn pending rewrite.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    process_scoped_ingress: buildInconclusiveBucket(
      'process_scoped_ingress',
      'Process-scoped ingress verification remains withdrawn pending rewrite.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    healthy_localhost_capture: buildNotRunBucket(
      'healthy_localhost_capture',
      'Healthy localhost capture was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    nonexistent_localhost_interpretation: buildNotRunBucket(
      'nonexistent_localhost_interpretation',
      'Nonexistent localhost interpretation was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
    restore_convergence: buildNotRunBucket(
      'restore_convergence',
      'Restore convergence was not attempted in the read-only verify skeleton.',
      'network_ingress_write_path_withdrawn_pending_rewrite',
    ),
  }
  const supportProbes = buildSupportProbes({
    providerProbe,
  })
  const restorePathResolution = buildRestorePathResolution(options, intake)

  if (options.allowLiveMutate === true) {
    const ingressActionRunner = createIngressProviderActionRunnerImpl(options)
    const activationResponse = await ingressActionRunner.run({
      actionClass: 'provider_overlay_activate',
      sessionId: options.sessionId,
      networkIngress: networkIngressBefore,
      ingressProviderProbe,
      controllerCandidates,
      readPathTruth: providerProbe.read_path_truth,
      restorePath: restorePathResolution.selected_path,
    })

    if (activationResponse?.success !== true) {
      const reasonCode = activationResponse?.refusal_reason ?? 'network_ingress_control_plane_write_failed'
      proofBuckets.control_plane_write = buildFailedBucket(
        'control_plane_write',
        'Ingress control-plane write verification failed during bounded overlay activation.',
        reasonCode,
      )
      const checkpointArtifacts = await persistCheckpointArtifacts({
        artifactsRoot: options.artifactsRoot,
        sessionId: options.sessionId,
        networkIngress: networkIngressBefore,
        ingressProviderProbe,
        supportProbes,
      })
      return {
        outcome: 'failed',
        reason_code: reasonCode,
        provider: options.provider,
        ingress_family: options.ingressFamily,
        scope_mode: options.scopeMode,
        scope_target: options.scopeTarget,
        controller_intake: intake,
        ingress_provider_probe: ingressProviderProbe,
        requested_verification_inputs: buildRequestedVerificationInputs(options),
        restore_path_resolution: restorePathResolution,
        checkpoint_artifacts: checkpointArtifacts,
        support_probes: supportProbes,
        bounded_overlay_restore_guard: buildBoundedOverlayRestoreGuard({
          checkpointArtifacts,
        }),
        blocked_read_guidance: buildBlockedReadGuidance({
          sessionId: options.sessionId,
          reasonCode,
          proofBuckets,
          checkpointArtifacts,
        }),
        network_ingress_before: networkIngressBefore,
        network_ingress_after_activate: null,
        network_ingress_after_restore: null,
        proof_buckets: proofBuckets,
      }
    }

    const networkIngressAfterActivate = activationResponse?.result?.network_ingress ?? null
    proofBuckets.control_plane_write = createProofBucket({
      bucket: 'control_plane_write',
      claim: 'control_plane_write',
      status: 'proved',
      summary: 'Ingress control-plane write path activated a bounded Mihomo overlay through the live controller.',
    })
    let networkIngressAfterCapture = networkIngressAfterActivate
    let captureProofReasonCode = 'network_ingress_capture_verification_pending'
    let finalOutcome = 'inconclusive'
    let finalReasonCode = 'network_ingress_capture_verification_pending'

    proofBuckets.process_scoped_ingress = buildInconclusiveBucket(
      'process_scoped_ingress',
      'Process-scoped overlay was installed, but product-path capture verification now requires later session capture evidence instead of a standalone runtime probe.',
      'network_ingress_capture_verification_pending',
    )
    proofBuckets.healthy_localhost_capture = buildNotRunBucket(
      'healthy_localhost_capture',
      options.healthyTargetUrl
        ? 'Healthy localhost capture input was recorded, but product-path capture verification no longer runs as a standalone runtime probe.'
        : 'Healthy localhost capture inputs were not provided for opt-in live verification.',
      'network_ingress_capture_verification_pending',
    )
    proofBuckets.nonexistent_localhost_interpretation = buildNotRunBucket(
      'nonexistent_localhost_interpretation',
      options.nonexistentTargetUrl
        ? 'Nonexistent localhost input was recorded, but product-path capture verification no longer runs as a standalone runtime probe.'
        : 'Nonexistent localhost inputs were not provided for opt-in live verification.',
      'network_ingress_capture_verification_pending',
    )

    let networkIngressAfterRestore = null
    if (options.restoreCheck !== false) {
      const restoreResponse = await ingressActionRunner.run({
        actionClass: 'provider_restore_verify',
        sessionId: options.sessionId,
        networkIngress: networkIngressAfterCapture,
        ingressProviderProbe,
        controllerCandidates,
        timeoutMs: options.timeoutMs ?? 60000,
        runtimeState: activationResponse?.result?.network_ingress_runtime_state ?? null,
      })

      if (restoreResponse?.success !== true) {
        const reasonCode = restoreResponse?.refusal_reason ?? 'network_ingress_restore_convergence_failed'
        proofBuckets.restore_convergence = buildFailedBucket(
          'restore_convergence',
          'Restore convergence verification failed after bounded overlay activation.',
          reasonCode,
        )
        const checkpointArtifacts = await persistCheckpointArtifacts({
          artifactsRoot: options.artifactsRoot,
          sessionId: options.sessionId,
          networkIngress: networkIngressAfterActivate ?? networkIngressBefore,
          ingressProviderProbe,
          supportProbes,
        })
        return {
          outcome: 'failed',
          reason_code: reasonCode,
          provider: options.provider,
          ingress_family: options.ingressFamily,
          scope_mode: options.scopeMode,
          scope_target: options.scopeTarget,
          controller_intake: intake,
          ingress_provider_probe: ingressProviderProbe,
          requested_verification_inputs: buildRequestedVerificationInputs(options),
          restore_path_resolution: restorePathResolution,
          checkpoint_artifacts: checkpointArtifacts,
          support_probes: supportProbes,
          bounded_overlay_restore_guard: buildBoundedOverlayRestoreGuard({
            checkpointArtifacts,
          }),
          blocked_read_guidance: buildBlockedReadGuidance({
            sessionId: options.sessionId,
            reasonCode,
            proofBuckets,
            checkpointArtifacts,
          }),
          network_ingress_before: networkIngressBefore,
          network_ingress_after_activate: networkIngressAfterActivate,
          network_ingress_after_restore: null,
          proof_buckets: proofBuckets,
        }
      }

      networkIngressAfterRestore = restoreResponse?.result?.network_ingress ?? null
      proofBuckets.restore_convergence = createProofBucket({
        bucket: 'restore_convergence',
        claim: 'restore_convergence',
        status: 'proved',
        summary: 'Restore convergence was verified through path reload and bounded graph comparison.',
      })
    } else {
      proofBuckets.restore_convergence = buildNotRunBucket(
        'restore_convergence',
        'Restore convergence verification was skipped because --restore-check was false.',
        'network_ingress_restore_check_skipped',
      )
    }

    const finalNetworkIngress = networkIngressAfterRestore ?? networkIngressAfterActivate ?? networkIngressBefore
    const checkpointArtifacts = await persistCheckpointArtifacts({
      artifactsRoot: options.artifactsRoot,
      sessionId: options.sessionId,
      networkIngress: finalNetworkIngress,
      ingressProviderProbe,
      supportProbes,
    })

    return {
      outcome: finalOutcome,
      reason_code: finalReasonCode,
      provider: options.provider,
      ingress_family: options.ingressFamily,
      scope_mode: options.scopeMode,
      scope_target: options.scopeTarget,
      controller_intake: intake,
      ingress_provider_probe: ingressProviderProbe,
      requested_verification_inputs: buildRequestedVerificationInputs(options),
      restore_path_resolution: restorePathResolution,
      checkpoint_artifacts: checkpointArtifacts,
      support_probes: supportProbes,
      bounded_overlay_restore_guard: buildBoundedOverlayRestoreGuard({
        checkpointArtifacts,
      }),
      blocked_read_guidance: buildBlockedReadGuidance({
        sessionId: options.sessionId,
        reasonCode: finalReasonCode ?? captureProofReasonCode,
        proofBuckets,
        checkpointArtifacts,
      }),
      network_ingress_before: networkIngressBefore,
      network_ingress_after_activate: networkIngressAfterActivate,
      network_ingress_after_restore: networkIngressAfterRestore,
      proof_buckets: proofBuckets,
    }
  }

  const checkpointArtifacts = await persistCheckpointArtifacts({
    artifactsRoot: options.artifactsRoot,
    sessionId: options.sessionId,
    networkIngress: networkIngressBefore,
    ingressProviderProbe,
    supportProbes,
  })

  return {
    outcome: 'inconclusive',
    reason_code: 'network_ingress_write_path_withdrawn_pending_rewrite',
    provider: options.provider,
    ingress_family: options.ingressFamily,
    scope_mode: options.scopeMode,
    scope_target: options.scopeTarget,
    controller_intake: intake,
    ingress_provider_probe: ingressProviderProbe,
    requested_verification_inputs: buildRequestedVerificationInputs(options),
    restore_path_resolution: restorePathResolution,
    checkpoint_artifacts: checkpointArtifacts,
    support_probes: supportProbes,
    bounded_overlay_restore_guard: buildBoundedOverlayRestoreGuard({
      checkpointArtifacts,
    }),
    blocked_read_guidance: buildBlockedReadGuidance({
      sessionId: options.sessionId,
      reasonCode: 'network_ingress_write_path_withdrawn_pending_rewrite',
      proofBuckets,
      checkpointArtifacts,
    }),
    network_ingress_before: networkIngressBefore,
    network_ingress_after_activate: null,
    network_ingress_after_restore: null,
    proof_buckets: proofBuckets,
  }
}

async function main() {
  const parsed = parseNetworkIngressVerifyArgs()
  const result = await runNetworkIngressVerify(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
