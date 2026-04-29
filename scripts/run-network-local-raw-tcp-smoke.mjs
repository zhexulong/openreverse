import os from 'node:os'
import path from 'node:path'

import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { inspectWindowsMitmdumpRuntime, isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { inspectWindowsElevation } from './run-network-local-smoke.mjs'
import { createWindowsNetworkSmokeRequesterRuntime } from './windows-network-smoke-requester-runtime.mjs'

function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }

  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createLog(message) {
  return { message }
}

function createRuntimeMetadata({ isWsl, privilegeEvidence = [] }) {
  const normalizedPrivilegeEvidence = [...new Set(privilegeEvidence.filter(Boolean))]
  return {
    runtime_topology: isWsl ? 'wsl_to_windows' : 'windows_hosted',
    runtime_privilege: normalizedPrivilegeEvidence.includes('elevation_required_by_runtime')
      ? 'elevation_required'
      : 'elevation_may_be_required',
    diagnostics: {
      capture_mode: 'local',
      worker_host: 'windows',
      host_constraints: isWsl ? ['wsl_local_unsupported'] : [],
      privilege_evidence: normalizedPrivilegeEvidence,
    },
  }
}

function resolveTargetHost(options = {}) {
  return String(
    options.targetHost
      ?? process.env.OPENREVERSE_NETWORK_LOCAL_RAW_TCP_TARGET_HOST
      ?? 'github.com',
  ).trim()
}

function resolveTargetHosts(options = {}) {
  if (Array.isArray(options.targetHosts) && options.targetHosts.length > 0) {
    return [...new Set(options.targetHosts
      .map((value) => String(value ?? '').trim())
      .filter(Boolean))]
  }

  const envValue = String(process.env.OPENREVERSE_NETWORK_LOCAL_RAW_TCP_TARGET_HOSTS ?? '').trim()
  if (envValue) {
    return [...new Set(envValue
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean))]
  }

  if (options.targetHost != null || process.env.OPENREVERSE_NETWORK_LOCAL_RAW_TCP_TARGET_HOST) {
    const targetHost = resolveTargetHost(options)
    return targetHost ? [targetHost] : []
  }

  return ['github.com', 'gitlab.com', 'bitbucket.org']
}

function resolveTargetPort(options = {}) {
  const port = Number.parseInt(String(
    options.targetPort
      ?? process.env.OPENREVERSE_NETWORK_LOCAL_RAW_TCP_TARGET_PORT
      ?? 22,
  ), 10)
  return Number.isFinite(port) && port > 0 ? port : 22
}

async function waitForRuntimeStability(provider, {
  sessionId,
  captureId,
}, options = {}) {
  const startupPollMs = options.startupPollMs ?? 100
  const startupAttempts = options.startupAttempts ?? 30

  for (let attempt = 0; attempt < startupAttempts; attempt += 1) {
    const status = await provider.status({ sessionId, captureId })
    if (!status?.success) {
      return { ready: false, status }
    }

    const state = String(status.result?.status ?? status.result?.state_label ?? '').toLowerCase()
    if (state === 'running' || state === 'ready') {
      return { ready: true, status }
    }

    await sleep(startupPollMs)
  }

  return { ready: true }
}

async function waitForFlowObservation(provider, {
  sessionId,
  captureId,
}, options = {}) {
  const flowPollIntervalMs = options.flowPollIntervalMs ?? 250
  const flowPollTimeoutMs = options.flowPollTimeoutMs ?? 15000
  const deadline = Date.now() + Math.max(0, flowPollTimeoutMs)
  let lastFlowSummary = null

  for (;;) {
    lastFlowSummary = await provider.getFlowSummary({ sessionId, captureId })
    if (lastFlowSummary?.success && Number(lastFlowSummary.result?.flow_count ?? 0) > 0) {
      return lastFlowSummary
    }

    if (Date.now() >= deadline) {
      return lastFlowSummary
    }

    await sleep(flowPollIntervalMs)
  }
}

export async function runNetworkLocalRawTcpSmoke(options = {}) {
  const isWsl = (options.isWslEnvironment ?? isWslEnvironment)(options)
  const targetHosts = resolveTargetHosts(options)
  const targetHost = targetHosts[0] ?? resolveTargetHost(options)
  const targetPort = resolveTargetPort(options)
  const connectDelayMs = options.connectDelayMs ?? 10000
  const closeDelayMs = options.closeDelayMs ?? 5000
  const socketTimeoutMs = options.socketTimeoutMs ?? 10000
  const warmupMs = options.warmupMs ?? 300

  if (isWsl) {
    const inspectWindowsRuntime = options.inspectWindowsMitmdumpRuntime ?? inspectWindowsMitmdumpRuntime
    const windowsRuntime = await inspectWindowsRuntime(options)
    if (!windowsRuntime.ok) {
      return {
        outcome: windowsRuntime.code === 'windows_mitmproxy_not_installed' ? 'missing_runtime' : 'start_failed',
        refusal_reason: windowsRuntime.code ?? 'windows_mitmproxy_probe_failed',
        logs: (windowsRuntime.logs ?? []).map(createLog),
        install_plan: windowsRuntime.installPlan ?? null,
        ...createRuntimeMetadata({ isWsl }),
      }
    }
  }

  const elevation = await (options.inspectWindowsElevation ?? inspectWindowsElevation)(options)
  const privilegeEvidence = elevation?.elevated === false ? ['windows_not_elevated'] : []
  const elevationLogs = (elevation?.logs ?? []).map(createLog)

  const requesterRuntimeFactory = options.createWindowsSmokeRequesterRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkSmokeRequesterRuntime(runtimeOptions))
  const requesterRuntime = typeof requesterRuntimeFactory === 'function'
    ? requesterRuntimeFactory({
      useShellWrapperForWindowsInterop: isWsl,
      execFileImpl: options.execFileImpl,
      fetchImpl: options.fetchImpl,
      powershellPath: options.powershellPath,
    })
    : requesterRuntimeFactory

  const providerOptions = {
    ...(options.providerOptions ?? {}),
    ...(isWsl ? {
      runtimeTopology: 'wsl_to_windows',
      networkHostRuntimeOptions: {
        ...(options.providerOptions?.networkHostRuntimeOptions ?? {}),
        forceRestart: true,
      },
    } : {}),
  }
  const provider = options.provider
    ?? (typeof options.createProvider === 'function'
      ? options.createProvider({
        artifactsRoot: options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts'),
        ...providerOptions,
      })
      : createOpenReverseNetworkProvider({
        artifactsRoot: options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts'),
        ...providerOptions,
      }))

  let requesterHandle
  try {
    requesterHandle = await requesterRuntime.start(options.requesterStartInput ?? {})

    const sessionId = options.sessionId ?? 'openreverse-network-local-raw-tcp-smoke'
    const scope = {
      captureLane: 'local',
      captureRawTcpFlows: true,
      tcpHostPatterns: options.tcpHostPatterns ?? ['.*'],
      ...(options.scope ?? {}),
    }

    const prepared = await provider.prepareLocalCapture({
      sessionId,
      scope,
    })
    if (!prepared?.success) {
      return {
        outcome: 'start_failed',
        refusal_reason: prepared?.refusal_reason ?? 'unknown_prepare_failure',
        logs: [
          ...(prepared?.logs ?? []),
          ...elevationLogs,
        ],
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
      }
    }

    const started = await provider.startCapture({
      sessionId,
      targetPid: requesterHandle.pid,
      scope,
    })
    if (!started?.success) {
      return {
        outcome: 'start_failed',
        refusal_reason: started?.refusal_reason ?? 'unknown_start_failure',
        logs: [
          ...(started?.logs ?? []),
          ...elevationLogs,
        ],
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
      }
    }

    const captureId = started.result?.capture_id
    const startup = await waitForRuntimeStability(provider, {
      sessionId,
      captureId,
    }, options)
    if (!startup.ready) {
      return {
        outcome: 'runtime_failed',
        refusal_reason: startup.status?.refusal_reason ?? 'unknown_runtime_failure',
        capture_id: captureId,
        logs: [
          ...(startup.status?.logs ?? []),
          ...elevationLogs,
        ],
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
      }
    }

    let selectedTargetHost = targetHost
    let dispatchError = null

    await sleep(warmupMs)
    for (const candidateTargetHost of targetHosts) {
      try {
        await requesterRuntime.dispatch(requesterHandle, {
          targetHost: candidateTargetHost,
          targetPort,
          connectDelayMs,
          closeDelayMs,
          socketTimeoutMs,
        })
        selectedTargetHost = candidateTargetHost
        dispatchError = null
        break
      } catch (error) {
        dispatchError = error
      }
    }

    if (dispatchError) {
      throw dispatchError
    }

    const observedFlowSummary = await waitForFlowObservation(provider, {
      sessionId,
      captureId,
    }, options)

    const stopped = await provider.stopCapture({ sessionId, captureId })
    if (!stopped?.success) {
      return {
        outcome: 'stop_failed',
        refusal_reason: stopped?.refusal_reason ?? 'unknown_stop_failure',
        capture_id: captureId,
        logs: [
          ...(stopped?.logs ?? []),
          ...elevationLogs,
        ],
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
      }
    }

    const flows = await provider.listFlows({ sessionId, captureId })
    const flowSummary = observedFlowSummary?.success
      ? observedFlowSummary
      : await provider.getFlowSummary({ sessionId, captureId })
    const firstFlowId = flows?.result?.flows?.[0]?.flow_id
    const firstFlow = firstFlowId
      ? await provider.getFlow({ sessionId, captureId, flowId: firstFlowId })
      : null

    let requesterHealth = null
    try {
      requesterHealth = await requesterRuntime.healthCheck(requesterHandle)
    } catch (error) {
      requesterHealth = {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      }
    }

    const flowCount = Number(flowSummary?.result?.flow_count ?? flows?.result?.flows?.length ?? 0)
    const outcome = flowCount > 0 ? 'observed' : 'inconclusive'
    const refusalReason = flowCount > 0 ? undefined : 'raw_tcp_flow_unobserved'

    return {
      outcome,
      ...(refusalReason ? { refusal_reason: refusalReason } : {}),
      capture_id: captureId,
      flow_count: flowCount,
      flows: flows?.result?.flows ?? [],
      flow_summary: flowSummary?.result ?? null,
      first_flow: firstFlow?.result ?? null,
      target_endpoint: `tcp://${selectedTargetHost}:${targetPort}`,
      requester_endpoint: requesterHandle.endpoint,
      requester_health: requesterHealth,
      logs: elevationLogs,
      ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
    }
  } finally {
    if (requesterHandle) {
      await requesterRuntime.stop?.(requesterHandle)
    }
    await provider.stopRuntime?.()
  }
}

async function main() {
  const result = await runNetworkLocalRawTcpSmoke()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
