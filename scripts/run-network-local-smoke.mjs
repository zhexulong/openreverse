import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { runNetworkRuntimeSmoke } from './run-network-runtime-smoke.mjs'
import { inspectWindowsMitmdumpRuntime } from './run-network-runtime-verify.mjs'
import { createWindowsNetworkSmokeRequesterRuntime } from './windows-network-smoke-requester-runtime.mjs'

const execFileAsync = promisify(execFile)
const DEFAULT_SMOKE_TARGET_URLS = Object.freeze([
  'http://postman-echo.com/post',
  'http://httpbin.org/post',
])

function createLog(message) {
  return { message }
}

function didOutboundRequestFailDueToDns(result = {}) {
  const text = [...(result.logs ?? [])]
    .map((entry) => entry?.message ?? '')
    .join('\n')
  return /\bENOTFOUND\b/i.test(text) || /getaddrinfo/i.test(text)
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

function didLocalCaptureProduceNoArtifacts(result = {}) {
  if (result?.outcome !== 'stop_failed') {
    return false
  }

  const text = [...(result.logs ?? [])]
    .map((entry) => entry?.message ?? '')
    .join('\n')
  return /capture_not_found/i.test(text)
}

function observedTrafficWithoutCaptureArtifacts({
  result,
  requesterHealth,
  targetUrl,
}) {
  return didLocalCaptureProduceNoArtifacts(result)
    && Number(requesterHealth?.dispatchCount ?? 0) > 0
    && (!targetUrl || requesterHealth?.lastTargetUrl === targetUrl)
}

function resolveSmokeTargetUrls(options = {}) {
  const envValues = [
    process.env.OPENREVERSE_NETWORK_LOCAL_SMOKE_TARGET_URL,
    ...String(process.env.OPENREVERSE_NETWORK_LOCAL_SMOKE_TARGET_URLS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  ]
  const values = [
    options.smokeTargetUrl,
    ...(Array.isArray(options.smokeTargetUrls) ? options.smokeTargetUrls : []),
    ...(Array.isArray(options.smokeOptions?.smokeTargetUrls) ? options.smokeOptions.smokeTargetUrls : []),
    ...envValues,
  ]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)

  if (values.length === 0) {
    return [...DEFAULT_SMOKE_TARGET_URLS]
  }

  return [...new Set(values)]
}

function createRemoteTargetServer(url) {
  return {
    url,
    requests: [],
    async close() {},
  }
}

async function runSmokeAgainstTarget({
  runSmoke,
  targetUrl,
  requestExecutor,
  baseOptions = {},
}) {
  return runSmoke({
    ...baseOptions,
    serverFactory: async () => createRemoteTargetServer(targetUrl),
    ...(requestExecutor ? {
      requestExecutor: async () => requestExecutor(targetUrl),
    } : {}),
  })
}

async function runSmokeWithFallback({
  runSmoke,
  targetUrls,
  requestExecutor,
  baseOptions = {},
}) {
  const attemptLogs = []
  let finalTargetUrl = targetUrls[0] ?? null
  let finalResult = {
    outcome: 'request_failed',
    refusal_reason: 'outbound_target_failed',
    logs: [],
  }

  for (let index = 0; index < targetUrls.length; index += 1) {
    const targetUrl = targetUrls[index]
    const result = await runSmokeAgainstTarget({
      runSmoke,
      targetUrl,
      requestExecutor,
      baseOptions,
    })

    finalTargetUrl = targetUrl
    finalResult = result

    const targetFailed = result?.outcome === 'request_failed'
      && (result?.refusal_reason === 'direct_request_failed' || result?.refusal_reason === 'direct_request_timeout')

    if (!targetFailed || index === targetUrls.length - 1) {
      break
    }

    attemptLogs.push(
      ...(result.logs ?? []),
      createLog(`Outbound smoke target failed for ${targetUrl}. Trying the next candidate.`),
    )
  }

  return {
    targetUrl: finalTargetUrl,
    result: {
      ...finalResult,
      logs: [
        ...attemptLogs,
        ...(finalResult.logs ?? []),
      ],
    },
  }
}

function normalizeOutboundFailureResult(result = {}, targetUrl) {
  if (result?.outcome !== 'request_failed') {
    return result
  }

  const normalizedReason = result.refusal_reason === 'direct_request_timeout'
    ? 'outbound_target_timeout'
    : didOutboundRequestFailDueToDns(result)
      ? 'outbound_target_dns_failed'
    : 'outbound_target_failed'

  return {
    ...result,
    refusal_reason: normalizedReason,
    target_endpoint: targetUrl,
    logs: [
      ...(result.logs ?? []),
      createLog(`Failed to complete the outbound local smoke request against ${targetUrl}.`),
    ],
  }
}

export async function inspectWindowsElevation(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const powershellPath = options.powershellPath ?? 'powershell.exe'

  try {
    const { stdout = '' } = await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-Command',
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    ], {
      maxBuffer: 4 * 1024 * 1024,
    })

    const elevated = /^true$/i.test(String(stdout).trim())
    return {
      elevated,
      logs: elevated ? [] : ['Windows session is not elevated. Local capture may require Administrator privileges.'],
    }
  } catch (error) {
    return {
      elevated: null,
      logs: [`Windows elevation check failed: ${error instanceof Error ? error.message : String(error)}`],
    }
  }
}

export async function runNetworkLocalSmoke(options = {}) {
  const runSmoke = options.runNetworkRuntimeSmoke ?? runNetworkRuntimeSmoke
  const isWsl = (options.isWslEnvironment ?? isWslEnvironment)(options)
  const smokeTargetUrls = resolveSmokeTargetUrls(options)

  if (!isWsl) {
    const { result, targetUrl } = await runSmokeWithFallback({
      runSmoke,
      targetUrls: smokeTargetUrls,
      baseOptions: {
        captureLane: 'local',
        ...options.smokeOptions,
      },
    })
    const normalized = didLocalCaptureProduceNoArtifacts(result)
      ? {
        ...result,
        refusal_reason: 'windows_local_capture_unobserved',
      }
      : normalizeOutboundFailureResult(result, targetUrl)
    return {
      ...normalized,
      target_endpoint: targetUrl,
      ...createRuntimeMetadata({ isWsl }),
    }
  }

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

  const elevation = await (options.inspectWindowsElevation ?? inspectWindowsElevation)(options)
  const privilegeEvidence = elevation?.elevated === false ? ['windows_not_elevated'] : []
  const elevationLogs = (elevation?.logs ?? []).map(createLog)
  const requesterRuntimeFactory = options.createWindowsSmokeRequesterRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkSmokeRequesterRuntime(runtimeOptions))
  const runtimeOptions = {
    useShellWrapperForWindowsInterop: isWsl,
    execFileImpl: options.execFileImpl,
    fetchImpl: options.fetchImpl,
    powershellPath: options.powershellPath,
  }
  const requesterRuntime = typeof requesterRuntimeFactory === 'function'
    ? requesterRuntimeFactory(runtimeOptions)
    : requesterRuntimeFactory

  let requesterHandle
  try {
    requesterHandle = await requesterRuntime.start(options.requesterStartInput ?? {})
  } catch (error) {
    return {
      outcome: 'target_failed',
      refusal_reason: 'windows_smoke_requester_failed',
      logs: [
        createLog(`Failed to start Windows smoke requester: ${error instanceof Error ? error.message : String(error)}`),
        ...elevationLogs,
      ],
      ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
    }
  }

  try {
    const { result: rawResult, targetUrl } = await runSmokeWithFallback({
      runSmoke,
      targetUrls: smokeTargetUrls,
      requestExecutor: (candidateTargetUrl) => requesterRuntime.dispatch(requesterHandle, {
        targetUrl: candidateTargetUrl,
      }),
      baseOptions: {
        captureLane: 'local',
        ...(requesterHandle.targetProcessName
          ? { targetProcessName: requesterHandle.targetProcessName }
          : { targetPid: requesterHandle.pid }),
        ...options.smokeOptions,
        providerOptions: {
          ...(options.smokeOptions?.providerOptions ?? {}),
          runtimeTopology: 'wsl_to_windows',
          networkHostRuntimeOptions: {
            ...(options.smokeOptions?.providerOptions?.networkHostRuntimeOptions ?? {}),
            forceRestart: true,
          },
        },
      },
    })
    const result = normalizeOutboundFailureResult(rawResult, targetUrl)

    let requesterHealth = null
    try {
      requesterHealth = await requesterRuntime.healthCheck(requesterHandle)
    } catch (error) {
      return {
        ...result,
        outcome: result.outcome === 'observed' ? 'inconclusive' : result.outcome,
        refusal_reason: result.outcome === 'observed'
          ? 'windows_smoke_requester_health_failed'
          : result.refusal_reason,
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
        target_endpoint: targetUrl,
        target_health: null,
        requester_endpoint: requesterHandle.endpoint,
        requester_health: null,
        logs: [
          ...(result.logs ?? []),
          ...elevationLogs,
          createLog(`Failed to read Windows smoke requester health: ${error instanceof Error ? error.message : String(error)}`),
        ],
      }
    }

    if (
      elevation?.elevated === false
      && observedTrafficWithoutCaptureArtifacts({
        result,
        requesterHealth,
        targetUrl,
      })
    ) {
      return {
        ...result,
        refusal_reason: 'windows_elevation_required',
        ...createRuntimeMetadata({
          isWsl,
          privilegeEvidence: [
            ...privilegeEvidence,
            'elevation_required_by_runtime',
          ],
        }),
        logs: [
          ...(result.logs ?? []),
          ...elevationLogs,
          createLog('Windows local capture observed successful target/requester traffic but produced no captured artifacts. Inference: current Windows session likely needs elevation for this local-capture path.'),
        ],
        target_endpoint: targetUrl,
        target_health: null,
        requester_endpoint: requesterHandle.endpoint,
        requester_health: requesterHealth,
      }
    }

    if (observedTrafficWithoutCaptureArtifacts({
      result,
      requesterHealth,
      targetUrl,
    })) {
      return {
        ...result,
        refusal_reason: 'windows_local_capture_unobserved',
        ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
        logs: [
          ...(result.logs ?? []),
          ...elevationLogs,
          createLog('Windows local capture observed successful target/requester traffic over the smoke path but mitmproxy did not produce captured artifacts. Inference: the current Windows local-capture path remains unobserved even after bootstrap and traffic checks passed.'),
        ],
        target_endpoint: targetUrl,
        target_health: null,
        requester_endpoint: requesterHandle.endpoint,
        requester_health: requesterHealth,
      }
    }

    return {
      ...result,
      ...createRuntimeMetadata({ isWsl, privilegeEvidence }),
      target_endpoint: targetUrl,
      target_health: null,
      requester_endpoint: requesterHandle.endpoint,
      requester_health: requesterHealth,
      logs: [
        ...(result.logs ?? []),
        ...elevationLogs,
      ],
    }
  } finally {
    if (requesterHandle) {
      await requesterRuntime.stop?.(requesterHandle)
    }
  }
}

async function main() {
  const result = await runNetworkLocalSmoke()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
