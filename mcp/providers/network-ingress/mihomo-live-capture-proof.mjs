import { isWslEnvironment } from '../mitmproxy-runtime.mjs'
import { createWindowsNetworkSmokeRequesterRuntime } from '../windows-network-smoke-requester-runtime.mjs'

function sleep(ms) {
  if (!(ms > 0)) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizeUrlForComparison(value = '') {
  try {
    const parsed = new URL(String(value ?? ''))
    const pathname = parsed.pathname || '/'
    const normalizedPath = pathname.endsWith('/') && pathname.length > 1
      ? pathname.slice(0, -1)
      : pathname
    return `${parsed.protocol}//${parsed.host}${normalizedPath}${parsed.search}`
  } catch {
    return String(value ?? '').trim()
  }
}

function buildProxyCaptureInput(sessionId, options = {}) {
  const input = {
    sessionId,
    scope: {
      captureLane: 'proxy',
      mode: 'http_observe_with_bodies',
      captureHttpBodies: true,
      captureWebSockets: true,
      bodySizeLimitBytes: 32768,
    },
  }
  if (Number.isFinite(options.timeoutMs)) {
    input.timeoutMs = options.timeoutMs
  }
  return input
}

async function waitForCaptureRunning(provider, { sessionId, captureId }, options = {}) {
  const timeoutMs = options.timeoutMs ?? 3000
  const pollMs = options.pollMs ?? 100
  const deadline = Date.now() + timeoutMs

  while (Date.now() <= deadline) {
    const status = await provider.status({ sessionId, captureId })
    if (!status?.success) {
      return { ok: false, status }
    }
    if (status.result?.capture_id === captureId) {
      return { ok: true, status }
    }
    await sleep(pollMs)
  }

  return {
    ok: false,
    status: {
      success: false,
      refusal_reason: 'capture_status_timeout',
      logs: [{ message: `Timed out waiting for capture ${captureId} to report running state.` }],
    },
  }
}

async function reconcileLateStartTimeout(provider, { sessionId }, options = {}) {
  const status = await provider.status({
    sessionId,
    ...(Number.isFinite(options.timeoutMs) ? { timeoutMs: options.timeoutMs } : {}),
  })
  if (!status?.success) {
    return { ok: false, status }
  }
  const captureId = status.result?.capture_id ?? null
  if (!captureId) {
    return {
      ok: false,
      status: {
        success: false,
        refusal_reason: 'capture_status_missing_identity',
        logs: [{ message: `Capture status for session ${sessionId} did not include capture_id after start timeout.` }],
      },
    }
  }
  return { ok: true, status, captureId }
}

export async function collectMatchingRequests({
  provider,
  sessionId,
  captureId,
  targetUrl,
} = {}) {
  const target = new URL(targetUrl)
  const listed = await provider.listRequests({
    sessionId,
    captureId,
    hostContains: target.hostname,
    pathContains: target.pathname || '/',
  })
  if (!listed?.success) {
    return {
      success: false,
      refusal_reason: listed?.refusal_reason ?? 'capture_list_requests_failed',
      logs: listed?.logs ?? [],
      requests: [],
      request_details: [],
    }
  }

  const requestDetails = await Promise.all(
    (listed.result?.requests ?? []).map(async (request) => {
      const detail = await provider.getRequest({
        sessionId,
        captureId,
        requestId: request.request_id,
      })
      return {
        request,
        detail: detail?.success ? detail.result : null,
      }
    }),
  )

  const normalizedTargetUrl = normalizeUrlForComparison(targetUrl)
  const matching = requestDetails.filter(({ detail }) => {
    const requestUrl = detail?.request?.url
    return normalizeUrlForComparison(requestUrl) === normalizedTargetUrl
  })

  return {
    success: true,
    requests: listed.result?.requests ?? [],
    matching_requests: matching.map(({ request }) => request),
    matching_request_details: matching
      .map(({ detail }) => detail)
      .filter(Boolean),
  }
}

async function withManagedCapture({
  provider,
  sessionId,
  operation,
  warmupMs = 300,
  timeoutMs,
} = {}) {
  const started = await provider.startCapture(buildProxyCaptureInput(sessionId, { timeoutMs }))
  let captureId = started?.result?.capture_id ?? null
  let recoveredViaLateReattach = false

  if (!started?.success) {
    if (started?.refusal_reason !== 'windows_network_worker_timeout') {
      return {
        success: false,
        refusal_reason: started?.refusal_reason ?? 'proxy_capture_start_failed',
        logs: started?.logs ?? [],
        capture_id: null,
      }
    }

    const reconciled = await reconcileLateStartTimeout(provider, { sessionId }, { timeoutMs })
    if (!reconciled.ok) {
      return {
        success: false,
        refusal_reason: started?.refusal_reason ?? 'proxy_capture_start_failed',
        logs: [
          ...(started?.logs ?? []),
          ...(reconciled.status?.logs ?? []),
        ],
        capture_id: null,
      }
    }

    captureId = reconciled.captureId
    recoveredViaLateReattach = true
  }

  if (!captureId) {
    return {
      success: false,
      refusal_reason: 'proxy_capture_identity_missing',
      logs: [{ message: `Capture start for session ${sessionId} did not return a capture_id.` }],
      capture_id: null,
    }
  }
  try {
    const running = await waitForCaptureRunning(provider, {
      sessionId,
      captureId,
    }, { timeoutMs })
    if (!running.ok) {
      return {
        success: false,
        refusal_reason: running.status?.refusal_reason ?? 'proxy_capture_status_failed',
        logs: [
          ...(started?.logs ?? []),
          ...(running.status?.logs ?? []),
        ],
        capture_id: captureId,
        recovered_via_late_reattach: recoveredViaLateReattach,
      }
    }

    await sleep(warmupMs)
    const operationResult = await operation({ captureId })
    await sleep(warmupMs)

    const stopped = await provider.stopCapture({ sessionId, captureId })
    if (!stopped?.success) {
      return {
        success: false,
        refusal_reason: stopped?.refusal_reason ?? 'proxy_capture_stop_failed',
        logs: stopped?.logs ?? [],
        capture_id: captureId,
        operation_result: operationResult,
        recovered_via_late_reattach: recoveredViaLateReattach,
      }
    }

    const summary = await provider.getSummary({ sessionId, captureId })
    const requests = await provider.listRequests({ sessionId, captureId })
    return {
      success: summary?.success === true && requests?.success === true,
      refusal_reason: summary?.refusal_reason ?? requests?.refusal_reason ?? null,
      logs: [
        ...(summary?.logs ?? []),
        ...(requests?.logs ?? []),
      ],
      capture_id: captureId,
      operation_result: operationResult,
      summary: summary?.success ? summary.result : null,
      requests: requests?.success ? requests.result?.requests ?? [] : [],
      recovered_via_late_reattach: recoveredViaLateReattach,
    }
  } catch (error) {
    try {
      await provider.stopCapture({ sessionId, captureId })
    } catch {}
    throw error
  }
}

function createRequesterRuntime(options = {}) {
  const factory = options.createWindowsSmokeRequesterRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkSmokeRequesterRuntime(runtimeOptions))
  return typeof factory === 'function'
    ? factory({
      useShellWrapperForWindowsInterop: options.useShellWrapperForWindowsInterop,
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
    : factory
}

function buildHealthyCaptureProof({
  targetUrl,
  captureResult,
  matchingRequests,
  dispatchResult,
} = {}) {
  return {
    status: matchingRequests.length > 0 ? 'proved' : 'inconclusive',
    target_url: targetUrl,
    capture_id: captureResult?.capture_id ?? null,
    request_count: matchingRequests.length,
    dispatch_response_status: dispatchResult?.responseStatus ?? dispatchResult?.response_status ?? null,
    request_ids: matchingRequests.map((request) => request.request_id),
    reason_code: matchingRequests.length > 0
      ? null
      : 'healthy_localhost_capture_unobserved',
  }
}

function buildNonexistentInterpretationProof({
  targetUrl,
  captureResult,
  matchingRequests,
  dispatchResult,
  dispatchError,
} = {}) {
  const responseStatus = dispatchResult?.responseStatus
    ?? dispatchResult?.response_status
    ?? dispatchError?.responseStatus
    ?? dispatchError?.response_status
    ?? null
  const familySpecific = matchingRequests.length === 0
    && (responseStatus === 502 || dispatchError)

  return {
    status: familySpecific ? 'proved' : 'inconclusive',
    target_url: targetUrl,
    capture_id: captureResult?.capture_id ?? null,
    matched_request_count: matchingRequests.length,
    dispatch_response_status: responseStatus,
    dispatch_error: dispatchError
      ? (dispatchError instanceof Error ? dispatchError.message : String(dispatchError))
      : null,
    interpretation: familySpecific
      ? 'family_specific_not_explicit_proxy_equivalent'
      : 'unproved',
    reason_code: familySpecific
      ? null
      : 'nonexistent_localhost_interpretation_unproved',
  }
}

export async function runMihomoIngressCaptureProof(options = {}) {
  const provider = options.provider
  const targetProcessName = String(options.targetProcessName ?? options.scopeTarget ?? '').trim()
  const healthyTargetUrl = String(options.healthyTargetUrl ?? '').trim()
  const nonexistentTargetUrl = String(options.nonexistentTargetUrl ?? '').trim()
  if (!provider) {
    throw new Error('provider is required')
  }
  if (!targetProcessName) {
    throw new Error('targetProcessName is required')
  }
  if (!healthyTargetUrl) {
    throw new Error('healthyTargetUrl is required')
  }
  if (!nonexistentTargetUrl) {
    throw new Error('nonexistentTargetUrl is required')
  }

  const isWsl = (options.isWslEnvironmentImpl ?? isWslEnvironment)(options)
  const requesterRuntime = createRequesterRuntime({
    ...options,
    useShellWrapperForWindowsInterop: options.useShellWrapperForWindowsInterop ?? isWsl,
  })
  const requesterHandle = await requesterRuntime.start({ processName: targetProcessName })

  try {
    const captureResult = await withManagedCapture({
      provider,
      sessionId: options.sessionId,
      warmupMs: options.warmupMs ?? 300,
      timeoutMs: options.timeoutMs ?? 60000,
      operation: async () => {
        const healthyDispatch = await requesterRuntime.dispatch(requesterHandle, {
          targetUrl: healthyTargetUrl,
        })
        let nonexistentDispatch = null
        let nonexistentError = null
        try {
          nonexistentDispatch = await requesterRuntime.dispatch(requesterHandle, {
            targetUrl: nonexistentTargetUrl,
          })
        } catch (error) {
          nonexistentError = error
        }
        return {
          healthy_dispatch: healthyDispatch,
          nonexistent_dispatch: nonexistentDispatch,
          nonexistent_error: nonexistentError,
        }
      },
    })

    if (!captureResult.success) {
      return {
        verified: false,
        degraded: true,
        reason_codes: ['external_managed_ingress_capture_probe_failed'],
        healthy_localhost_capture: {
          status: 'inconclusive',
          target_url: healthyTargetUrl,
          reason_code: captureResult.refusal_reason ?? 'capture_probe_failed',
        },
        nonexistent_localhost_interpretation: {
          status: 'inconclusive',
          target_url: nonexistentTargetUrl,
          reason_code: captureResult.refusal_reason ?? 'capture_probe_failed',
        },
        capture_proof: captureResult,
      }
    }

    const healthyMatches = await collectMatchingRequests({
      provider,
      sessionId: options.sessionId,
      captureId: captureResult.capture_id,
      targetUrl: healthyTargetUrl,
    })
    const nonexistentMatches = await collectMatchingRequests({
      provider,
      sessionId: options.sessionId,
      captureId: captureResult.capture_id,
      targetUrl: nonexistentTargetUrl,
    })

    if (!healthyMatches.success || !nonexistentMatches.success) {
      return {
        verified: false,
        degraded: true,
        reason_codes: ['external_managed_ingress_capture_probe_failed'],
        healthy_localhost_capture: {
          status: 'inconclusive',
          target_url: healthyTargetUrl,
          reason_code: healthyMatches.refusal_reason ?? nonexistentMatches.refusal_reason ?? 'request_match_failed',
        },
        nonexistent_localhost_interpretation: {
          status: 'inconclusive',
          target_url: nonexistentTargetUrl,
          reason_code: healthyMatches.refusal_reason ?? nonexistentMatches.refusal_reason ?? 'request_match_failed',
        },
        capture_proof: captureResult,
      }
    }

    const healthyProof = buildHealthyCaptureProof({
      targetUrl: healthyTargetUrl,
      captureResult,
      matchingRequests: healthyMatches.matching_requests,
      dispatchResult: captureResult.operation_result?.healthy_dispatch,
    })
    const nonexistentProof = buildNonexistentInterpretationProof({
      targetUrl: nonexistentTargetUrl,
      captureResult,
      matchingRequests: nonexistentMatches.matching_requests,
      dispatchResult: captureResult.operation_result?.nonexistent_dispatch,
      dispatchError: captureResult.operation_result?.nonexistent_error,
    })

    return {
      verified: healthyProof.status === 'proved',
      degraded: false,
      reason_codes: healthyProof.status === 'proved'
        ? []
        : ['external_managed_ingress_capture_verification_pending'],
      healthy_localhost_capture: healthyProof,
      nonexistent_localhost_interpretation: nonexistentProof,
      capture_proof: {
        capture_id: captureResult.capture_id,
        request_count: captureResult.summary?.request_count ?? captureResult.requests.length,
        recovered_via_late_reattach: captureResult.recovered_via_late_reattach === true,
        healthy_request_ids: healthyMatches.matching_requests.map((request) => request.request_id),
        nonexistent_request_ids: nonexistentMatches.matching_requests.map((request) => request.request_id),
      },
    }
  } finally {
    await requesterRuntime.stop(requesterHandle).catch(() => {})
  }
}

export async function evaluateMihomoRestoreConvergenceViaProxyCapture(options = {}) {
  const provider = options.provider
  const targetProcessName = String(options.targetProcessName ?? options.scopeTarget ?? '').trim()
  const healthyTargetUrl = String(options.healthyTargetUrl ?? '').trim()
  if (!provider) {
    throw new Error('provider is required')
  }
  if (!targetProcessName) {
    throw new Error('targetProcessName is required')
  }
  if (!healthyTargetUrl) {
    throw new Error('healthyTargetUrl is required')
  }

  const isWsl = (options.isWslEnvironmentImpl ?? isWslEnvironment)(options)
  const requesterRuntime = createRequesterRuntime({
    ...options,
    useShellWrapperForWindowsInterop: options.useShellWrapperForWindowsInterop ?? isWsl,
  })
  const requesterHandle = await requesterRuntime.start({ processName: targetProcessName })

  try {
    const captureResult = await withManagedCapture({
      provider,
      sessionId: options.sessionId,
      warmupMs: options.warmupMs ?? 300,
      timeoutMs: options.timeoutMs ?? 60000,
      operation: async () => requesterRuntime.dispatch(requesterHandle, {
        targetUrl: healthyTargetUrl,
      }),
    })

    if (!captureResult.success) {
      return {
        state: 'pending',
        reason_codes: ['external_managed_ingress_restore_convergence_pending'],
        restore_capture_proof: captureResult,
      }
    }

    const healthyMatches = await collectMatchingRequests({
      provider,
      sessionId: options.sessionId,
      captureId: captureResult.capture_id,
      targetUrl: healthyTargetUrl,
    })
    if (!healthyMatches.success) {
      return {
        state: 'pending',
        reason_codes: ['external_managed_ingress_restore_convergence_pending'],
        restore_capture_proof: captureResult,
      }
    }

    return {
      state: healthyMatches.matching_requests.length === 0 ? 'verified' : 'degraded',
      reason_codes: healthyMatches.matching_requests.length === 0
        ? []
        : ['external_managed_ingress_restore_capture_still_observed'],
      restore_capture_proof: {
        capture_id: captureResult.capture_id,
        request_count: captureResult.summary?.request_count ?? captureResult.requests.length,
        matched_request_ids: healthyMatches.matching_requests.map((request) => request.request_id),
      },
    }
  } finally {
    await requesterRuntime.stop(requesterHandle).catch(() => {})
  }
}
