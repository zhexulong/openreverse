import { createOpenReverseNetworkProvider } from '../../mcp/providers/openreverse-network-provider.mjs'

function requireSuccessfulProviderCall(name, response) {
  if (response?.success === false) {
    const refusalReason = response?.refusal_reason ?? response?.refusalReason ?? 'unknown_refusal'
    const logDetail = Array.isArray(response?.logs) && response.logs.length > 0
      ? ` (${response.logs.map((entry) => entry?.message ?? String(entry)).join(' | ')})`
      : ''
    throw new Error(`${name} refused: ${refusalReason}${logDetail}`)
  }
  return response
}

function resolveCaptureLane(input = {}) {
  return input.lane ?? input.captureLane ?? input.network?.captureLane ?? 'local'
}

function resolveCaptureScope(input = {}, lane = 'local') {
  return input.scope ?? {
    captureLane: lane,
    mode: input.captureMode ?? 'http_observe',
    ...(input.captureScope ?? {}),
    ...(lane === 'local'
      ? {
          captureRawTcpFlows: input.captureScope?.captureRawTcpFlows ?? true,
        }
      : {}),
  }
}

function toCaptureIdentity(startResult, lane) {
  return {
    captureId: startResult.result?.capture_id ?? null,
    captureMode: startResult.result?.capture_mode ?? lane,
    captureLane: startResult.result?.capture_lane ?? lane,
    runtimeTopology: startResult.result?.runtime_topology ?? null,
    runtimePrivilege: startResult.result?.runtime_privilege ?? null,
    status: startResult.result?.status ?? 'running',
    reportRef: startResult.result?.report_ref ?? null,
  }
}

function requireTargetProcessName(input = {}) {
  const targetProcessName = input.processName ?? input.targetProcessName ?? null
  if (typeof targetProcessName === 'string' && targetProcessName.trim().length > 0) {
    return targetProcessName.trim()
  }
  throw new Error('runNetworkCapture requires processName or targetProcessName.')
}

export async function runNetworkCapture(input = {}) {
  const provider = input.provider
    ?? input.networkProvider
    ?? input.network?.provider
    ?? createOpenReverseNetworkProvider({
      ...(input.network ?? {}),
      artifactsRoot: input.artifactsRoot ?? input.network?.artifactsRoot,
    })
  const providerKind = provider.providerKind ?? 'openreverse-network'
  const lane = resolveCaptureLane(input)
  const scope = resolveCaptureScope(input, lane)
  const sessionId = input.sessionId
  const targetProcessName = requireTargetProcessName(input)
  const targetPid = input.targetPid
  const timeoutMs = input.timeoutMs

  let preflight = null
  if (lane === 'local') {
    preflight = await provider.preflight({
      sessionId,
      scope,
      timeoutMs,
    })
    if (
      preflight?.success === false
      && preflight?.refusal_reason !== 'local_prepare_required'
    ) {
      return {
        providerKind,
        lane,
        scope,
        blocked: true,
        blockedStage: 'preflight',
        blockedResponse: preflight,
        preflight,
        prepared: null,
        startResult: null,
        capture: null,
      }
    }
  }

  let prepared = null
  if (lane === 'local') {
    prepared = await provider.prepareLocalCapture({
      sessionId,
      targetProcessName,
      targetPid,
      timeoutMs,
    })
    if (prepared?.success === false) {
      return {
        providerKind,
        lane,
        scope,
        blocked: true,
        blockedStage: 'prepare_local_capture',
        blockedResponse: prepared,
        preflight,
        prepared,
        startResult: null,
        capture: null,
      }
    }
  }

  const startResult = await provider.startCapture({
    sessionId,
    targetProcessName,
    targetPid,
    scope,
    timeoutMs,
  })
  if (startResult?.success === false) {
    return {
      providerKind,
      lane,
      scope,
      blocked: true,
      blockedStage: 'start_capture',
      blockedResponse: startResult,
      preflight,
      prepared,
      startResult,
      capture: null,
    }
  }

  const capture = toCaptureIdentity(startResult, lane)
  const seenRequestIds = new Set()
  const seenFlowIds = new Set()

  return {
    providerKind,
    lane,
    scope,
    blocked: false,
    blockedStage: null,
    blockedResponse: null,
    preflight,
    prepared,
    startResult,
    capture,
    async collectStepNetwork(stepInput = {}) {
      const listRequests = requireSuccessfulProviderCall('network_list_requests', await provider.listRequests({
        sessionId,
        captureId: capture.captureId,
        ...stepInput,
      }))
      const summary = requireSuccessfulProviderCall('network_get_summary', await provider.getSummary({
        sessionId,
        captureId: capture.captureId,
        ...stepInput,
      }))
      const listFlows = requireSuccessfulProviderCall('network_list_flows', await provider.listFlows({
        sessionId,
        captureId: capture.captureId,
        ...stepInput,
      }))
      const flowSummary = requireSuccessfulProviderCall('network_get_flow_summary', await provider.getFlowSummary({
        sessionId,
        captureId: capture.captureId,
        ...stepInput,
      }))

      const listedRequests = Array.isArray(listRequests.result?.requests) ? listRequests.result.requests : []
      const listedFlows = Array.isArray(listFlows.result?.flows) ? listFlows.result.flows : []
      const newRequests = []
      const newFlows = []

      for (const request of listedRequests) {
        if (!request?.request_id || seenRequestIds.has(request.request_id)) {
          continue
        }
        seenRequestIds.add(request.request_id)
        const requestDetail = requireSuccessfulProviderCall('network_get_request', await provider.getRequest({
          sessionId,
          captureId: capture.captureId,
          requestId: request.request_id,
          ...stepInput,
        }))
        newRequests.push(requestDetail.result ?? request)
      }

      for (const flow of listedFlows) {
        if (!flow?.flow_id || seenFlowIds.has(flow.flow_id)) {
          continue
        }
        seenFlowIds.add(flow.flow_id)
        const flowDetail = requireSuccessfulProviderCall('network_get_flow', await provider.getFlow({
          sessionId,
          captureId: capture.captureId,
          flowId: flow.flow_id,
          ...stepInput,
        }))
        newFlows.push(flowDetail.result ?? flow)
      }

      return {
        requestCount: summary.result?.request_count ?? listedRequests.length,
        summary: summary.result ?? null,
        newRequests,
        flowCount: flowSummary.result?.flow_count ?? listedFlows.length,
        flowSummary: flowSummary.result ?? null,
        newFlows,
        rawListResult: listRequests,
        rawFlowListResult: listFlows,
      }
    },
    async stop(stopInput = {}) {
      const includeFlowReport = stopInput.includeFlowReport ?? input.includeFlowReport ?? true
      const allowMissingLastReport = stopInput.allowMissingLastReport ?? input.allowMissingLastReport ?? false
      const allowMissingFlowReport = stopInput.allowMissingFlowReport ?? input.allowMissingFlowReport ?? false

      const stopResult = requireSuccessfulProviderCall('network_stop_capture', await provider.stopCapture({
        sessionId,
        captureId: capture.captureId,
        ...stopInput,
      }))

      const lastReportResponse = await provider.getLastReport({
        sessionId,
        captureId: capture.captureId,
        ...stopInput,
      })
      const lastReport = allowMissingLastReport
        ? lastReportResponse
        : requireSuccessfulProviderCall('network_get_last_report', lastReportResponse)

      let lastFlowReport = null
      if (includeFlowReport) {
        const lastFlowReportResponse = await provider.getLastFlowReport({
          sessionId,
          captureId: capture.captureId,
          ...stopInput,
        })
        lastFlowReport = allowMissingFlowReport
          ? lastFlowReportResponse
          : requireSuccessfulProviderCall('network_get_last_flow_report', lastFlowReportResponse)
      }

      return {
        stopResult,
        lastReport,
        lastFlowReport,
      }
    },
  }
}
