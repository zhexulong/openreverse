import os from 'node:os'
import path from 'node:path'

import {
  buildMediatorDiagnosticResult,
  createLocalPathDiagnosticAnnotationInput,
  createMediatorDiagnosticProofBucket,
} from '../mcp/providers/network-binding-diagnostics.mjs'
import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { inspectWindowsMitmdumpRuntime, isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { createWindowsNetworkLocalMediatorFixtureRuntime, WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT } from './windows-network-local-mediator-fixture-runtime.mjs'
import { runNetworkRuntimeSmoke } from './run-network-runtime-smoke.mjs'
import { createWindowsNetworkMultiprocessFixtureRuntime, WINDOWS_NETWORK_MULTIPROCESS_FIXTURE_ENTRYPOINT } from './windows-network-multiprocess-fixture-runtime.mjs'
import { createWindowsNetworkSmokeTargetRuntime } from './windows-network-smoke-target-runtime.mjs'

export { inspectWindowsMitmdumpRuntime }

function createLog(message) {
  return { message }
}

function createRuntimeMetadata({ isWsl }) {
  return {
    runtime_topology: isWsl ? 'wsl_to_windows' : 'windows_hosted',
    runtime_privilege: 'user_mode',
    diagnostics: {
      capture_mode: 'proxy',
      worker_host: 'windows',
      host_constraints: isWsl ? ['wsl_local_unsupported'] : [],
      privilege_evidence: [],
    },
  }
}

function createProxyProofBucket(result, topology) {
  const requestCount = Number.parseInt(String(
    result?.request_count
      ?? result?.summary?.request_count
      ?? result?.requests?.length
      ?? 0,
  ), 10) || 0
  const proved = result?.outcome === 'observed' && requestCount > 0

  return {
    bucket: 'proxy',
    claim: 'proxy_request_semantics',
    status: proved ? 'proved' : 'failed',
    topology,
    summary: proved
      ? 'Proxy runtime smoke observed at least one request.'
      : `Proxy runtime smoke did not prove proxy request semantics (${result?.refusal_reason ?? result?.outcome ?? 'unknown'}).`,
    ...(result?.capture_id ? { capture_id: result.capture_id } : {}),
    ...(proved ? { request_count: requestCount } : {}),
    ...(!proved && result?.refusal_reason ? { refusal_reason: result.refusal_reason } : {}),
  }
}

function createLocalMultiprocessProofBucket(topology, result = null) {
  if (!result) {
    return {
      bucket: 'local_multiprocess',
      claim: 'local_multi_process_attachment',
      status: 'not_run',
      topology,
      summary: 'Fixture-backed local multiprocess proof was not run by verify:network-runtime.',
      fixture_entrypoint: WINDOWS_NETWORK_MULTIPROCESS_FIXTURE_ENTRYPOINT,
    }
  }

  const requestCount = Number.parseInt(String(
    result?.request_count
      ?? result?.summary?.request_count
      ?? result?.requests?.length
      ?? 0,
  ), 10) || 0
  const proved = result?.outcome === 'observed' && requestCount > 0
  return {
    bucket: 'local_multiprocess',
    claim: 'local_multi_process_attachment',
    status: proved ? 'proved' : 'failed',
    topology,
    summary: proved
      ? 'Fixture-backed local multiprocess proof observed at least one child-owned request through the local lane.'
      : `Fixture-backed local multiprocess proof did not prove local multi-process attachment (${result?.refusal_reason ?? result?.outcome ?? 'unknown'}).`,
    fixture_entrypoint: WINDOWS_NETWORK_MULTIPROCESS_FIXTURE_ENTRYPOINT,
    ...(result?.capture_id ? { capture_id: result.capture_id } : {}),
    ...(result?.target_process_name ? { target_process_name: result.target_process_name } : {}),
    ...(result?.dispatch_mode ? { dispatch_mode: result.dispatch_mode } : {}),
    ...(proved ? { request_count: requestCount } : {}),
    ...(!proved && result?.refusal_reason ? { refusal_reason: result.refusal_reason } : {}),
  }
}

function attachProofBuckets(result, metadata, overrides = {}) {
  const topology = metadata.runtime_topology
  const hostConstraints = metadata?.diagnostics?.host_constraints ?? []
  return {
    ...result,
    ...metadata,
    proof_buckets: {
      proxy: createProxyProofBucket(result, topology),
      local_multiprocess: overrides.localMultiprocess ?? createLocalMultiprocessProofBucket(topology),
      mediator_diagnostics: overrides.mediatorDiagnostics ?? createMediatorDiagnosticProofBucket({ topology, hostConstraints }),
    },
  }
}

async function annotateLocalDiagnosticCapture({
  artifactsRoot,
  providerOptions,
  sessionId,
  captureId,
  sameHostPath = false,
  limitationCodes = [],
  createNetworkProvider = null,
}) {
  if (!artifactsRoot || !sessionId || !captureId) {
    return null
  }

  const annotationInput = createLocalPathDiagnosticAnnotationInput({
    captureId,
    sameHostPath,
    limitationCodes,
  })

  const providerFactory = typeof createNetworkProvider === 'function'
    ? createNetworkProvider
    : (input = {}) => createOpenReverseNetworkProvider(input)
  const provider = providerFactory({
    artifactsRoot,
    ...providerOptions,
  })
  const recorded = await provider.recordLocalPathDiagnostics({
    sessionId,
    ...annotationInput,
  })
  return recorded?.success ? recorded.result?.local_path ?? null : null
}

async function runLocalMultiprocessProof({
  runSmoke,
  targetEndpoint,
  providerOptions,
  options = {},
}) {
  const artifactsRoot = options.localArtifactsRoot
    ?? path.join(os.tmpdir(), 'openreverse-network-runtime-verify-local-multiprocess')
  const fixtureRuntimeFactory = options.createWindowsMultiprocessFixtureRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkMultiprocessFixtureRuntime(runtimeOptions))
  const fixtureRuntime = typeof fixtureRuntimeFactory === 'function'
    ? fixtureRuntimeFactory({
      useShellWrapperForWindowsInterop: true,
      execFileImpl: options.execFileImpl,
      fetchImpl: options.fetchImpl,
      mkdirImpl: options.mkdirImpl,
      writeFileImpl: options.writeFileImpl,
      nodeExecutable: options.nodeExecutable,
      windowsTempPath: options.windowsTempPath,
      pollIntervalMs: options.fixturePollIntervalMs,
      maxAttempts: options.fixtureMaxAttempts,
      startupCommandTimeoutMs: options.startupCommandTimeoutMs,
      powershellPath: options.powershellPath,
      spawnImpl: options.spawnImpl,
    })
    : fixtureRuntimeFactory

  let fixtureHandle
  try {
    fixtureHandle = await fixtureRuntime.start(options.fixtureStartInput ?? {})
    const targetProcessName = String(
      fixtureHandle?.processName
        ?? fixtureHandle?.health?.processName
        ?? '',
    ).trim()
    if (!targetProcessName) {
      return {
        outcome: 'start_failed',
        refusal_reason: 'fixture_process_name_missing',
      }
    }

    const localResult = await runSmoke({
      captureLane: 'local',
      ...options.localSmokeOptions,
      artifactsRoot,
      sessionId: options.localSessionId ?? 'openreverse-network-runtime-verify-local-multiprocess',
      targetProcessName,
      providerOptions,
      serverFactory: async () => ({
        url: targetEndpoint,
        requests: [],
        async close() {},
      }),
      requestExecutor: async ({ url }) => fixtureRuntime.dispatch(fixtureHandle, {
        targetUrl: url,
        dispatchMode: fixtureHandle.defaultDispatchMode ?? 'child_owned_http',
      }),
    })

    return {
      ...localResult,
      target_process_name: targetProcessName,
      dispatch_mode: fixtureHandle.defaultDispatchMode ?? 'child_owned_http',
    }
  } catch (error) {
    return {
      outcome: 'start_failed',
      refusal_reason: 'local_multiprocess_fixture_failed',
      logs: [createLog(`Failed to run local multiprocess fixture: ${error instanceof Error ? error.message : String(error)}`)],
    }
  } finally {
    if (fixtureHandle) {
      await fixtureRuntime.stop(fixtureHandle)
    }
  }
}

async function runMediatorDiagnosticProof({
  runSmoke,
  targetEndpoint,
  providerOptions,
  options = {},
}) {
  const artifactsRoot = options.mediatorArtifactsRoot
    ?? path.join(os.tmpdir(), 'openreverse-network-runtime-verify-mediator-diagnostic')
  const fixtureRuntimeFactory = options.createWindowsLocalMediatorFixtureRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkLocalMediatorFixtureRuntime(runtimeOptions))
  const fixtureRuntime = typeof fixtureRuntimeFactory === 'function'
    ? fixtureRuntimeFactory({
      useShellWrapperForWindowsInterop: true,
      execFileImpl: options.execFileImpl,
      fetchImpl: options.fetchImpl,
      mkdirImpl: options.mkdirImpl,
      writeFileImpl: options.writeFileImpl,
      nodeExecutable: options.nodeExecutable,
      windowsTempPath: options.windowsTempPath,
      pollIntervalMs: options.fixturePollIntervalMs,
      maxAttempts: options.fixtureMaxAttempts,
      startupCommandTimeoutMs: options.startupCommandTimeoutMs,
      powershellPath: options.powershellPath,
      spawnImpl: options.spawnImpl,
    })
    : fixtureRuntimeFactory

  let fixtureHandle
  try {
    fixtureHandle = await fixtureRuntime.start(options.mediatorFixtureStartInput ?? {})
    const targetProcessName = String(
      fixtureHandle?.processName
        ?? fixtureHandle?.health?.processName
        ?? '',
    ).trim()
    if (!targetProcessName) {
      return {
        status: 'failed',
        summary: 'Local mediator diagnostic fixture did not expose a target process name.',
        limitation_codes: ['mediator_fixture_process_name_missing'],
        refusal_reason: 'fixture_process_name_missing',
        fixture_entrypoint: WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT,
      }
    }

    await fixtureRuntime.dispatch(fixtureHandle, {
      targetUrl: targetEndpoint,
      dispatchMode: fixtureHandle.defaultDispatchMode ?? 'in_process_http',
    })

    const narrowAttachmentResult = await runSmoke({
      captureLane: 'local',
      ...options.mediatorLocalSmokeOptions,
      artifactsRoot,
      sessionId: options.mediatorLocalSessionId ?? 'openreverse-network-runtime-verify-mediator-diagnostic',
      targetPid: fixtureHandle.pid,
      providerOptions,
      serverFactory: async () => ({
        url: targetEndpoint,
        requests: [],
        async close() {},
      }),
      requestExecutor: async ({ url }) => fixtureRuntime.dispatch(fixtureHandle, {
        targetUrl: url,
        dispatchMode: 'child_owned_http',
      }),
    })

    const annotatedLocalPath = await annotateLocalDiagnosticCapture({
      artifactsRoot,
      providerOptions,
      sessionId: options.mediatorLocalSessionId ?? 'openreverse-network-runtime-verify-mediator-diagnostic',
      captureId: narrowAttachmentResult?.capture_id ?? null,
      sameHostPath: true,
      limitationCodes: buildMediatorDiagnosticResult({
        narrowAttachmentResult,
      }).limitation_codes,
      createNetworkProvider: options.createNetworkProvider,
    })

    return buildMediatorDiagnosticResult({
      fixtureEntrypoint: WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT,
      targetProcessName,
      dispatchMode: fixtureHandle.defaultDispatchMode ?? 'in_process_http',
      narrowAttachmentResult,
      localPath: annotatedLocalPath,
    })
  } catch (error) {
    return {
      status: 'failed',
      summary: `Local mediator diagnostic fixture failed (${error instanceof Error ? error.message : String(error)}).`,
      limitation_codes: ['mediator_diagnostic_fixture_failed'],
      refusal_reason: 'local_mediator_fixture_failed',
      fixture_entrypoint: WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT,
    }
  } finally {
    if (fixtureHandle) {
      await fixtureRuntime.stop(fixtureHandle)
    }
  }
}

export async function runNetworkRuntimeVerify(options = {}) {
  const runSmoke = options.runNetworkRuntimeSmoke ?? runNetworkRuntimeSmoke
  const isWsl = (options.isWslEnvironment ?? isWslEnvironment)(options)
  const runtimeMetadata = createRuntimeMetadata({ isWsl })

  if (!isWsl) {
    const result = await runSmoke({
      captureLane: 'proxy',
      ...options.smokeOptions,
    })
    return attachProofBuckets(result, runtimeMetadata)
  }

  const inspectWindowsRuntime = options.inspectWindowsMitmdumpRuntime ?? inspectWindowsMitmdumpRuntime
  const windowsRuntime = await inspectWindowsRuntime(options)
  if (!windowsRuntime.ok) {
    return attachProofBuckets({
      outcome: windowsRuntime.code === 'windows_mitmproxy_not_installed' ? 'missing_runtime' : 'start_failed',
      refusal_reason: windowsRuntime.code ?? 'windows_mitmproxy_probe_failed',
      logs: (windowsRuntime.logs ?? []).map(createLog),
      install_plan: windowsRuntime.installPlan ?? null,
    }, runtimeMetadata)
  }

  const targetRuntimeFactory = options.createWindowsSmokeTargetRuntime ?? ((runtimeOptions = {}) => createWindowsNetworkSmokeTargetRuntime(runtimeOptions))
  const targetRuntime = typeof targetRuntimeFactory === 'function'
    ? targetRuntimeFactory({
      useShellWrapperForWindowsInterop: isWsl,
      execFileImpl: options.execFileImpl,
      fetchImpl: options.fetchImpl,
      powershellPath: options.powershellPath,
      pollIntervalMs: options.targetPollIntervalMs,
      maxAttempts: options.targetMaxAttempts,
    })
    : targetRuntimeFactory

  let targetHandle
  try {
    targetHandle = await targetRuntime.start(options.targetStartInput ?? {})
  } catch (error) {
      return attachProofBuckets({
        outcome: 'target_failed',
        refusal_reason: 'windows_smoke_target_failed',
        logs: [createLog(`Failed to start Windows smoke target: ${error instanceof Error ? error.message : String(error)}`)],
      }, runtimeMetadata)
  }

  try {
    const result = await runSmoke({
      captureLane: 'proxy',
      ...options.smokeOptions,
      providerOptions: {
        ...(options.smokeOptions?.providerOptions ?? {}),
        runtimeTopology: 'wsl_to_windows',
        networkHostRuntimeOptions: {
          ...(options.smokeOptions?.providerOptions?.networkHostRuntimeOptions ?? {}),
          ...(windowsRuntime.executable ? { mitmdumpExecutable: windowsRuntime.executable } : {}),
          forceRestart: true,
        },
      },
      serverFactory: async () => ({
        url: targetHandle.endpoint,
        requests: [],
        async close() {},
      }),
    })

    let targetHealth = null
    try {
      targetHealth = await targetRuntime.healthCheck(targetHandle)
    } catch (error) {
        return attachProofBuckets({
          ...result,
          outcome: result.outcome === 'observed' ? 'inconclusive' : result.outcome,
          refusal_reason: result.outcome === 'observed'
            ? 'windows_smoke_target_health_failed'
            : result.refusal_reason,
          target_endpoint: targetHandle.endpoint,
          target_health: null,
          logs: [
          ...(result.logs ?? []),
          createLog(`Failed to read Windows smoke target health: ${error instanceof Error ? error.message : String(error)}`),
        ],
      }, runtimeMetadata)
    }

    if (result.outcome === 'observed' && Number(targetHealth?.requestCount ?? 0) < 1) {
      return attachProofBuckets({
        ...result,
        outcome: 'inconclusive',
        refusal_reason: 'windows_smoke_target_unobserved',
        target_endpoint: targetHandle.endpoint,
        target_health: targetHealth,
        logs: [
          ...(result.logs ?? []),
          createLog('Windows smoke target did not observe any requests.'),
        ],
      }, runtimeMetadata)
    }

    const localMultiprocessResult = await runLocalMultiprocessProof({
      runSmoke,
      targetEndpoint: targetHandle.endpoint,
      providerOptions: {
        ...(options.smokeOptions?.providerOptions ?? {}),
        runtimeTopology: 'wsl_to_windows',
        networkHostRuntimeOptions: {
          ...(options.smokeOptions?.providerOptions?.networkHostRuntimeOptions ?? {}),
          ...(windowsRuntime.executable ? { mitmdumpExecutable: windowsRuntime.executable } : {}),
          forceRestart: true,
        },
      },
      options,
    })
    const mediatorDiagnosticResult = await runMediatorDiagnosticProof({
      runSmoke,
      targetEndpoint: targetHandle.endpoint,
      providerOptions: {
        ...(options.smokeOptions?.providerOptions ?? {}),
        runtimeTopology: 'wsl_to_windows',
        networkHostRuntimeOptions: {
          ...(options.smokeOptions?.providerOptions?.networkHostRuntimeOptions ?? {}),
          ...(windowsRuntime.executable ? { mitmdumpExecutable: windowsRuntime.executable } : {}),
          forceRestart: true,
        },
      },
      options,
    })

    return attachProofBuckets({
      ...result,
      target_endpoint: targetHandle.endpoint,
      target_health: targetHealth,
    }, runtimeMetadata, {
      localMultiprocess: createLocalMultiprocessProofBucket(runtimeMetadata.runtime_topology, localMultiprocessResult),
      mediatorDiagnostics: createMediatorDiagnosticProofBucket({
        topology: runtimeMetadata.runtime_topology,
        hostConstraints: runtimeMetadata?.diagnostics?.host_constraints ?? [],
        result: mediatorDiagnosticResult,
      }),
    })
  } finally {
    await targetRuntime.stop(targetHandle)
  }
}

async function main() {
  const result = await runNetworkRuntimeVerify()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.proof_buckets?.proxy?.status === 'proved' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
