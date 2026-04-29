import path from 'node:path'

import { createArtifactStore } from '../../evidence/store/artifact-store.mjs'
import { classifyDiscoveryReadinessReason } from '../runtime/discovery-readiness-classification.mjs'
import { createSessionMutationRuntime } from '../runtime/session-mutation-runtime.mjs'
import { validateReadBeforeActSnapshot } from '../runtime/target-agnostic-discovery-contracts.mjs'
import { resolveStartupStageTimeoutMs, runStartupStage } from './discovery-session-startup.mjs'
import {
  buildReadBeforeActSnapshot,
  resolveBudget,
  resolveClient,
  resolveCuaProvider,
  resolveTargetHint,
  resolveTargetWindow,
} from './discovery-session-shared.mjs'

export async function buildDiscoveryContext(input = {}, {
  rehydrate = false,
  providerKind = 'discovery-session',
} = {}) {
  const bootstrapContext = await buildDiscoveryBootstrapContext(input, {
    rehydrate,
    providerKind,
  })
  return attachDiscoveryRuntimeContext(bootstrapContext, input)
}

export async function buildDiscoveryBootstrapContext(input = {}, {
  rehydrate = false,
  providerKind = 'discovery-session',
} = {}) {
  const repoRoot = input.repoRoot ?? process.cwd()
  const artifactsRoot = input.artifactsRoot ?? path.join(repoRoot, 'artifacts')
  const sessionId = input.sessionId ?? 'openreverse-discovery-session-01'
  let targetWindow = resolveTargetWindow(input)
  let targetHint = resolveTargetHint(input)
  const budget = resolveBudget(input)
  const store = await createArtifactStore({ artifactsRoot, sessionId })
  if (rehydrate && (!targetWindow || !targetHint)) {
    const runContract = await store.readJson('checkpoints/run-contract.json')
    if (!targetHint && runContract?.target_hint) {
      targetHint = runContract.target_hint
    }
    if (!targetWindow && runContract?.target_hint) {
      targetWindow = resolveTargetWindow({ targetHint: runContract.target_hint })
    }
  }
  const mutationRuntime = createSessionMutationRuntime({
    store,
    sessionId,
    providerKind,
    rehydrate,
  })

  return {
    repoRoot,
    artifactsRoot,
    sessionId,
    targetWindow,
    targetHint,
    budget,
    store,
    mutationRuntime,
  }
}

export async function attachDiscoveryRuntimeContext(bootstrapContext, input = {}) {
  const {
    mutationRuntime,
    sessionId,
    targetWindow,
  } = bootstrapContext
  const client = await resolveClient(input, sessionId, targetWindow)
  const cuaProvider = resolveCuaProvider(input)
  const discoveryAdapters = await mutationRuntime.configureRuntimeOwnedDiscovery({
    observeImpl: input.observe ?? null,
    executeImpl: input.execute ?? null,
    client,
    cuaProvider,
    brokerEndpoint: input.brokerEndpoint,
    sessionId,
    targetWindow,
    goalTemplate: input.cuaGoalTemplate,
    stepBudget: input.cuaStepBudget,
  })

  return {
    ...bootstrapContext,
    client,
    cuaProvider,
    networkProvider: input.networkProvider ?? null,
    discoveryAdapters,
  }
}

async function probeUiaLane(client) {
  if (!client || typeof client.enumerateControls !== 'function') {
    return {
      status: 'not_run',
      reason_code: 'client_probe_unavailable',
      evidence_strength: 'missing_probe_adapter',
    }
  }

  try {
    const response = await client.enumerateControls({})
    if (response?.success !== true) {
      const classified = classifyDiscoveryReadinessReason(response?.refusal_reason, { fallback: 'transport_error' })
      return {
        status: 'blocked',
        reason_code: classified.reason_code,
        evidence_strength: classified.evidence_strength,
      }
    }
    const nodes = Array.isArray(response?.result?.nodes) ? response.result.nodes : []
    return {
      status: 'ready',
      reason_code: nodes.length === 0 ? 'empty_tree' : null,
      evidence_strength: 'direct_probe',
    }
  } catch (error) {
    const classified = classifyDiscoveryReadinessReason(error instanceof Error ? error.message : String(error), { fallback: 'transport_error' })
    return {
      status: 'blocked',
      reason_code: classified.reason_code,
      evidence_strength: classified.evidence_strength,
    }
  }
}

async function probeCuaLane(cuaProvider, {
  sessionId,
  targetWindow,
  brokerEndpoint = null,
} = {}) {
  if (!cuaProvider || typeof cuaProvider.preflight !== 'function') {
    return {
      status: 'not_run',
      reason_code: 'cua_probe_unavailable',
      evidence_strength: 'missing_probe_adapter',
    }
  }

  try {
    const response = await cuaProvider.preflight({
      sessionId,
      ...(targetWindow ? { targetWindow } : {}),
      ...(brokerEndpoint ? { brokerEndpoint } : {}),
    })
    if (response?.success !== true) {
      const classified = classifyDiscoveryReadinessReason(response?.refusal_reason, { fallback: 'transport_error' })
      return {
        status: 'blocked',
        reason_code: classified.reason_code,
        evidence_strength: classified.evidence_strength,
      }
    }
    return {
      status: 'ready',
      reason_code: null,
      evidence_strength: 'direct_probe',
    }
  } catch (error) {
    const classified = classifyDiscoveryReadinessReason(error instanceof Error ? error.message : String(error), { fallback: 'transport_error' })
    return {
      status: 'blocked',
      reason_code: classified.reason_code,
      evidence_strength: classified.evidence_strength,
    }
  }
}

async function probeTargetWindow(client, targetWindow) {
  if (!targetWindow) {
    return {
      status: 'not_run',
      reason_code: 'target_window_unspecified',
      evidence_strength: 'missing_probe_target',
    }
  }
  if (!client || typeof client.focusTargetWindow !== 'function') {
    return {
      status: 'not_run',
      reason_code: 'client_probe_unavailable',
      evidence_strength: 'missing_probe_adapter',
    }
  }

  try {
    const response = await client.focusTargetWindow({})
    if (response?.success !== true) {
      const classified = classifyDiscoveryReadinessReason(response?.refusal_reason, { fallback: 'transport_error' })
      return {
        status: 'blocked',
        reason_code: classified.reason_code,
        evidence_strength: classified.evidence_strength,
      }
    }
    if (response?.result?.target_resolved === false) {
      return {
        status: 'blocked',
        reason_code: 'target_not_found',
        evidence_strength: 'direct_probe',
      }
    }
    if (response?.result?.target_activated === false) {
      return {
        status: 'blocked',
        reason_code: 'target_not_foreground',
        evidence_strength: 'direct_probe',
      }
    }
    return {
      status: 'ready',
      reason_code: null,
      evidence_strength: 'direct_probe',
    }
  } catch (error) {
    const classified = classifyDiscoveryReadinessReason(error instanceof Error ? error.message : String(error), { fallback: 'transport_error' })
    return {
      status: 'blocked',
      reason_code: classified.reason_code,
      evidence_strength: classified.evidence_strength,
    }
  }
}

async function probeNetworkProxyLane(networkProvider, {
  sessionId,
  targetWindow,
  runContract,
} = {}) {
  if (!networkProvider || typeof networkProvider.preflight !== 'function') {
    return {
      status: 'not_run',
      reason_code: 'network_probe_unavailable',
      evidence_strength: 'missing_probe_adapter',
      preflight_result: null,
    }
  }

  try {
    const response = await networkProvider.preflight({
      sessionId,
      ...(targetWindow?.process_name ? { targetProcessName: targetWindow.process_name } : {}),
      scope: {
        captureLane: 'proxy',
      },
      ...(Array.isArray(runContract?.accepted_ingress_families)
        ? { acceptedIngressFamilies: runContract.accepted_ingress_families }
        : {}),
      ...(typeof runContract?.preferred_ingress_family === 'string' && runContract.preferred_ingress_family.length > 0
        ? { preferredIngressFamily: runContract.preferred_ingress_family }
        : {}),
      ...(runContract?.external_managed_provider_hints
        && typeof runContract.external_managed_provider_hints === 'object'
        && !Array.isArray(runContract.external_managed_provider_hints)
        ? { externalManagedProviderHints: runContract.external_managed_provider_hints }
        : {}),
    })
    if (response?.success !== true) {
      const refusalReason = response?.refusal_reason ?? response?.refusalReason ?? null
      const blockingReason = Array.isArray(response?.result?.blocking_reasons)
        ? response.result.blocking_reasons.find((entry) => typeof entry === 'string' && entry.length > 0) ?? null
        : null
      const classified = classifyDiscoveryReadinessReason(refusalReason ?? blockingReason, { fallback: 'transport_error' })
      return {
        status: 'blocked',
        reason_code: classified.reason_code,
        evidence_strength: classified.evidence_strength,
        preflight_result: response?.result ?? null,
      }
    }
    return {
      status: 'ready',
      reason_code: null,
      evidence_strength: 'direct_probe',
      preflight_result: response?.result ?? null,
    }
  } catch (error) {
    const classified = classifyDiscoveryReadinessReason(error instanceof Error ? error.message : String(error), { fallback: 'transport_error' })
    return {
      status: 'blocked',
      reason_code: classified.reason_code,
      evidence_strength: classified.evidence_strength,
      preflight_result: null,
    }
  }
}

async function runBoundedProbeStage({
  stageId,
  stageKind,
  timeoutMs,
  task,
}) {
  try {
    const { value } = await runStartupStage({
      stageId,
      stageKind,
      timeoutMs,
      task,
    })
    return value
  } catch (error) {
    if (error?.code !== 'startup_stage_timeout') {
      throw error
    }
    return {
      status: 'blocked',
      reason_code: 'startup_stage_timeout',
      refusal_reason: error.message,
      evidence_strength: 'stage_timeout',
      stage_id: stageId,
      stage_kind: stageKind,
      timeout_ms: timeoutMs,
    }
  }
}

function normalizePreparedProxyPath(preparedProxyPath = null) {
  if (!preparedProxyPath || typeof preparedProxyPath !== 'object' || Array.isArray(preparedProxyPath)) {
    return null
  }
  if (preparedProxyPath.path_kind !== 'proxy') {
    return null
  }

  const normalized = {
    ...preparedProxyPath,
  }
  const endpoint = preparedProxyPath.proxy_endpoint
  if (
    endpoint
    && typeof endpoint === 'object'
    && !Array.isArray(endpoint)
    && typeof endpoint.host === 'string'
    && Number.isInteger(endpoint.port)
    && endpoint.port > 0
  ) {
    normalized.proxy_endpoint = {
      ...(typeof endpoint.scheme === 'string' && endpoint.scheme.length > 0
        ? { scheme: endpoint.scheme }
        : {}),
      host: endpoint.host,
      port: endpoint.port,
    }
  } else {
    normalized.proxy_endpoint = null
  }
  return normalized
}

function applyPreparedProxyPathToPreflight(preflight = {}, preparedProxyPath = null) {
  const normalizedPreparedProxyPath = normalizePreparedProxyPath(preparedProxyPath)
  if (!normalizedPreparedProxyPath) {
    return preflight
  }

  const mergedPreflight = {
    ...preflight,
    proxy_path:
      preflight?.proxy_path
      && typeof preflight.proxy_path === 'object'
      && !Array.isArray(preflight.proxy_path)
        ? {
            ...preflight.proxy_path,
            ...normalizedPreparedProxyPath,
          }
        : normalizedPreparedProxyPath,
  }
  const preparedEndpoint = normalizedPreparedProxyPath.proxy_endpoint
  if (!preparedEndpoint?.host || !preparedEndpoint?.port) {
    return mergedPreflight
  }
  if (!mergedPreflight.network_ingress || typeof mergedPreflight.network_ingress !== 'object') {
    return mergedPreflight
  }

  return {
    ...mergedPreflight,
    network_ingress: {
      ...mergedPreflight.network_ingress,
      proxy_endpoint: {
        host: preparedEndpoint.host,
        port: preparedEndpoint.port,
      },
    },
  }
}

export async function buildOperationalPreflight({
  sessionId,
  runContract,
  targetWindow,
  client,
  cuaProvider,
  networkProvider,
  discoveryAdapters,
  brokerEndpoint = null,
  startupStageTimeoutMs = null,
  preparedProxyPath = null,
}) {
  const hasObserveImpl = discoveryAdapters.has_observe_adapter === true
  const hasExecuteImpl = discoveryAdapters.has_execute_adapter === true
  const timeoutMs = startupStageTimeoutMs ?? resolveStartupStageTimeoutMs()
  const [uiaProbe, cuaProbe, targetWindowProbe, networkProbe] = await Promise.all([
    runBoundedProbeStage({
      stageId: 'uia_enumerate_probe',
      stageKind: 'uia_probe',
      timeoutMs,
      task: () => probeUiaLane(client),
    }),
    runBoundedProbeStage({
      stageId: 'cua_preflight_probe',
      stageKind: 'cua_probe',
      timeoutMs,
      task: () => probeCuaLane(cuaProvider, { sessionId, targetWindow, brokerEndpoint }),
    }),
    runBoundedProbeStage({
      stageId: 'target_window_probe',
      stageKind: 'target_window_probe',
      timeoutMs,
      task: () => probeTargetWindow(client, targetWindow),
    }),
    runBoundedProbeStage({
      stageId: 'network_proxy_preflight_probe',
      stageKind: 'network_probe',
      timeoutMs,
      task: () => probeNetworkProxyLane(networkProvider, { sessionId, targetWindow, runContract }),
    }),
  ])

  let status = 'ready'
  if (!hasObserveImpl || !hasExecuteImpl) {
    status = 'blocked'
  } else if ([uiaProbe, cuaProbe, targetWindowProbe, networkProbe].some((probe) => probe.status === 'blocked')) {
    status = 'degraded'
  }

  return applyPreparedProxyPathToPreflight({
    status,
    has_client: client !== null,
    has_cua_provider: cuaProvider !== null,
    has_observe_impl: hasObserveImpl,
    has_execute_impl: hasExecuteImpl,
    uia_probe_status: uiaProbe.status,
    uia_probe_reason_code: uiaProbe.reason_code,
    uia_probe_evidence_strength: uiaProbe.evidence_strength ?? null,
    uia_probe_stage_id: uiaProbe.stage_id ?? null,
    uia_probe_stage_kind: uiaProbe.stage_kind ?? null,
    uia_probe_timeout_ms: uiaProbe.timeout_ms ?? null,
    cua_probe_status: cuaProbe.status,
    cua_probe_reason_code: cuaProbe.reason_code,
    cua_probe_evidence_strength: cuaProbe.evidence_strength ?? null,
    cua_probe_stage_id: cuaProbe.stage_id ?? null,
    cua_probe_stage_kind: cuaProbe.stage_kind ?? null,
    cua_probe_timeout_ms: cuaProbe.timeout_ms ?? null,
    target_window_probe_status: targetWindowProbe.status,
    target_window_probe_reason_code: targetWindowProbe.reason_code,
    target_window_probe_evidence_strength: targetWindowProbe.evidence_strength ?? null,
    target_window_probe_stage_id: targetWindowProbe.stage_id ?? null,
    target_window_probe_stage_kind: targetWindowProbe.stage_kind ?? null,
    target_window_probe_timeout_ms: targetWindowProbe.timeout_ms ?? null,
    network_probe_status: networkProbe.status,
    network_probe_reason_code: networkProbe.reason_code ?? null,
    network_probe_evidence_strength: networkProbe.evidence_strength ?? null,
    network_probe_stage_id: networkProbe.stage_id ?? null,
    network_probe_stage_kind: networkProbe.stage_kind ?? null,
    network_probe_timeout_ms: networkProbe.timeout_ms ?? null,
    worker_endpoint: networkProbe.preflight_result?.worker_endpoint ?? null,
    proxy_path: networkProbe.preflight_result?.proxy_path ?? null,
    network_ingress: networkProbe.preflight_result?.network_ingress ?? undefined,
    ingress_provider_probe: networkProbe.preflight_result?.ingress_provider_probe ?? undefined,
    network_ingress_runtime_state: networkProbe.preflight_result?.network_ingress_runtime_state ?? undefined,
    proxy_ingress: networkProbe.preflight_result?.proxy_ingress ?? undefined,
  }, preparedProxyPath)
}

export async function refreshReadBeforeAct(store, sessionId, runContract, preflight) {
  const readBeforeAct = validateReadBeforeActSnapshot(await buildReadBeforeActSnapshot({
    artifactsRoot: store.artifactsRoot,
    sessionId,
    runContract,
    preflight,
  }))
  await store.writeJson(
    'checkpoints/read-before-act-snapshot.json',
    readBeforeAct,
    'Read-before-act control-plane snapshot',
  )
  return readBeforeAct
}
