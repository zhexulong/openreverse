import { execFile as execFileCallback } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import {
  buildNetworkCapabilityAdviceResourceUri,
  validateNetworkCapabilityAdvice,
} from '../orchestration/runtime/network-capability-advice-contract.mjs'
import { materializeBundledNetworkCapabilityAdvice } from './run-network-capability-advice-harness.mjs'
import { runCodexThreadWatcher } from './codex-thread-watch-lib.mjs'
import { createStdioClientSession } from './run-generic-live-pilot.mjs'

const execFile = promisify(execFileCallback)
const DEFAULT_MCP_TIMEOUT_MS = 60_000
const DEFAULT_CODEX_TIMEOUT_MS = 10_000

function buildRequestTimeoutOptions(timeoutMs) {
  return {
    timeout: timeoutMs,
    maxTotalTimeout: timeoutMs,
    resetTimeoutOnProgress: true,
  }
}

function extractToolErrorMessage(result) {
  const text = Array.isArray(result?.content)
    ? result.content
      .filter((entry) => entry?.type === 'text' && typeof entry.text === 'string' && entry.text.trim())
      .map((entry) => entry.text.trim())
      .join('\n')
    : ''
  return text || result?.message || 'Unknown MCP tool error.'
}

function normalizeStructuredToolResult(result, toolName = 'tool') {
  if (result?.isError) {
    throw new Error(`${toolName} failed: ${extractToolErrorMessage(result)}`)
  }
  if (result && typeof result === 'object' && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent
  }
  return result
}

function normalizePort(url) {
  if (url.port) {
    return url.port
  }
  if (url.protocol === 'https:') {
    return '443'
  }
  if (url.protocol === 'http:') {
    return '80'
  }
  return ''
}

function normalizePathname(pathname) {
  const normalized = typeof pathname === 'string' && pathname.length > 0 ? pathname : '/'
  return normalized.endsWith('/') ? normalized : `${normalized}/`
}

function parseUrlOrNull(value) {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function requestMatchesSelfOwnedUrl(requestSummary, requestDetail, targetUrl) {
  const detailUrl = parseUrlOrNull(requestDetail?.request?.url)
  if (!detailUrl) {
    return false
  }

  const sameProtocol = detailUrl.protocol === targetUrl.protocol
  const sameHost = detailUrl.hostname.toLowerCase() === targetUrl.hostname.toLowerCase()
  const samePort = normalizePort(detailUrl) === normalizePort(targetUrl)
  const requestPath = normalizePathname(detailUrl.pathname)
  const targetPath = normalizePathname(targetUrl.pathname)
  const samePathPrefix = requestPath.startsWith(targetPath)
  const sameSummaryScheme = typeof requestSummary?.scheme === 'string'
    ? `${requestSummary.scheme.toLowerCase()}:` === targetUrl.protocol
    : true
  const sameSummaryHost = typeof requestSummary?.host === 'string'
    ? requestSummary.host.toLowerCase() === targetUrl.hostname.toLowerCase()
    : true

  return sameProtocol && sameHost && samePort && samePathPrefix && sameSummaryScheme && sameSummaryHost
}

async function waitForCodexInitialize(endpoint, timeoutMs, {
  createSocket = (url) => new WebSocket(url),
} = {}) {
  return await new Promise((resolve, reject) => {
    const socket = createSocket(endpoint)
    const requestId = 1
    let settled = false
    let closeRequested = false
    const timer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      closeRequested = true
      try {
        socket.close()
      } catch {
      }
      reject(new Error(`Timed out waiting for Codex initialize at ${endpoint}`))
    }, timeoutMs)

    function settle(callback, value) {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      closeRequested = true
      try {
        socket.close()
      } catch {
      }
      callback(value)
    }

    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({
        id: requestId,
        method: 'initialize',
        params: {
          clientInfo: {
            name: 'openreverse_interactive_live_pilot',
            title: 'OpenReverse Interactive Live Pilot',
            version: '1.0.0',
          },
        },
      }))
    }, { once: true })

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.id !== requestId) {
        return
      }
      if (message.error) {
        settle(reject, new Error(message.error.message ?? `Codex initialize failed for ${endpoint}`))
        return
      }
      socket.send(JSON.stringify({
        method: 'initialized',
        params: {},
      }))
      settle(resolve, message.result ?? {})
    })

    socket.addEventListener('error', (event) => {
      if (closeRequested) {
        return
      }
      const candidate = event?.error instanceof Error ? event.error : new Error(`WebSocket error for ${endpoint}`)
      settle(reject, candidate)
    }, { once: true })

    socket.addEventListener('close', () => {
      if (closeRequested) {
        return
      }
      if (!settled) {
        settle(reject, new Error(`Codex app-server socket closed before initialize finished for ${endpoint}`))
      }
    }, { once: true })
  })
}

export function extractErrorMessage(error) {
  if (error instanceof Error && typeof error.message === 'string' && error.message.trim().length > 0) {
    return error.message.trim()
  }
  return String(error)
}

export async function readRecommendedNetworkAdvice(options = {}) {
  const createClient = options.createClientSession ?? createStdioClientSession
  const targetClass = options.targetClass
  const endpointClass = options.endpointClass
  if (!targetClass || !endpointClass) {
    return null
  }

  const sessionHandle = await createClient({
    repoRoot: options.repoRoot,
    env: options.env,
    serverScriptPath: options.serverScriptPath,
  })

  try {
    const resource = await sessionHandle.client.readResource({
      uri: buildNetworkCapabilityAdviceResourceUri(targetClass, endpointClass),
    }, buildRequestTimeoutOptions(options.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS))
    const text = resource?.contents?.[0]?.text
    if (typeof text !== 'string') {
      throw new Error('network capability advice resource did not return JSON text content.')
    }
    return validateNetworkCapabilityAdvice(JSON.parse(text))
  } catch (error) {
    const message = extractErrorMessage(error).toLowerCase()
    if (message.includes('not found') || message.includes('enoent')) {
      return null
    }
    throw error
  } finally {
    await sessionHandle.close?.()
  }
}

function resolveArtifactsRoot(options = {}) {
  return options.artifactsRoot
    ?? options.env?.OPENREVERSE_ARTIFACTS_ROOT
    ?? path.join(options.repoRoot, 'artifacts')
}

function selectAdviceEntry(result, targetClass, endpointClass) {
  const entries = Array.isArray(result?.advice)
    ? result.advice
    : result?.target_class
        ? [result]
        : []
  return entries.find((entry) => entry?.target_class === targetClass && entry?.endpoint_class === endpointClass) ?? null
}

export async function resolveRecommendedNetworkAdvice(options = {}) {
  const advice = await readRecommendedNetworkAdvice(options)
  if (advice !== null) {
    return advice
  }

  const materializeNetworkAdvice = options.materializeNetworkAdvice ?? materializeBundledNetworkCapabilityAdvice
  if (typeof materializeNetworkAdvice !== 'function') {
    return null
  }

  const targetClass = options.targetClass
  const endpointClass = options.endpointClass
  const materialized = await materializeNetworkAdvice({
    artifactsRoot: resolveArtifactsRoot(options),
    targetClass,
    endpointClass,
  })
  return selectAdviceEntry(materialized, targetClass, endpointClass)
}

export async function defaultCheckSelfOwnedApi(baseUrl) {
  try {
    const response = await fetch(baseUrl)
    return {
      ready: response.status < 500,
      reason_code: response.status < 500 ? null : 'self_owned_api_unreachable',
      status_code: response.status,
    }
  } catch (error) {
    return {
      ready: false,
      reason_code: 'self_owned_api_unreachable',
      error_message: extractErrorMessage(error),
    }
  }
}

export async function checkNetworkCaptureReadiness(options = {}) {
  const mode = options.networkCaptureMode
  if (mode !== 'proxy' && mode !== 'local') {
    return {
      ready: false,
      reason_code: 'unsupported_network_capture_mode',
      mode,
    }
  }

  const createClient = options.createClientSession ?? createStdioClientSession
  const timeoutMs = Number.parseInt(String(options.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS), 10)
  const sessionHandle = await createClient({
    repoRoot: options.repoRoot,
    env: options.env,
    serverScriptPath: options.serverScriptPath,
  })

  try {
    const preflightResult = normalizeStructuredToolResult(await sessionHandle.client.callTool({
      name: 'network_preflight',
      arguments: {
        sessionId: options.sessionId,
        scope: {
          captureLane: mode,
        },
        ...(Array.isArray(options.acceptedIngressFamilies)
          ? { acceptedIngressFamilies: options.acceptedIngressFamilies }
          : {}),
        ...(typeof options.preferredIngressFamily === 'string' && options.preferredIngressFamily.trim().length > 0
          ? { preferredIngressFamily: options.preferredIngressFamily }
          : {}),
        ...(options.externalManagedProviderHints
          && typeof options.externalManagedProviderHints === 'object'
          && !Array.isArray(options.externalManagedProviderHints)
          ? { externalManagedProviderHints: options.externalManagedProviderHints }
          : {}),
      },
    }, undefined, buildRequestTimeoutOptions(timeoutMs)), 'network_preflight')
    const success = preflightResult?.success === true
    const readinessState = preflightResult?.result?.readiness_state ?? null
    const blockingReasons = Array.isArray(preflightResult?.result?.blocking_reasons)
      ? preflightResult.result.blocking_reasons
      : []
    const preflightPathTruth = {
      requested_path: preflightResult?.result?.requested_path ?? null,
      proxy_path: preflightResult?.result?.proxy_path ?? null,
      local_path: preflightResult?.result?.local_path ?? null,
    }
    const preflightIngressTruth = {
      network_ingress: preflightResult?.result?.network_ingress ?? null,
      ingress_provider_probe: preflightResult?.result?.ingress_provider_probe ?? null,
      target_actionability: preflightResult?.result?.target_actionability ?? null,
      proxy_ingress: preflightResult?.result?.proxy_ingress ?? null,
    }
    const materializeProxyCapture = options.materializeProxyCapture === true

    if (
      mode === 'local'
      && success === false
      && (preflightResult?.refusalReason === 'local_prepare_required' || blockingReasons.includes('local_prepare_required'))
    ) {
      const prepareResult = normalizeStructuredToolResult(await sessionHandle.client.callTool({
        name: 'network_prepare_local_capture',
        arguments: {
          sessionId: options.sessionId,
          timeoutMs,
        },
      }), 'network_prepare_local_capture')
      const prepareSuccess = prepareResult?.success === true
      const prepareReadinessState = prepareResult?.result?.readiness_state ?? null
      const prepareBlockingReasons = Array.isArray(prepareResult?.result?.blocking_reasons)
        ? prepareResult.result.blocking_reasons
        : []
      const preparedPathTruth = {
        requested_path: prepareResult?.result?.requested_path ?? preflightPathTruth.requested_path,
        proxy_path: prepareResult?.result?.proxy_path ?? preflightPathTruth.proxy_path,
        local_path: prepareResult?.result?.local_path ?? preflightPathTruth.local_path,
      }

      return {
        ready: prepareSuccess && prepareReadinessState === 'ready',
        reason_code: prepareSuccess && prepareReadinessState === 'ready'
          ? null
          : prepareResult?.refusalReason
            ?? prepareBlockingReasons[0]
            ?? `network_capture_${prepareReadinessState ?? 'unknown'}`,
        mode,
        readiness_state: prepareReadinessState,
        blocking_reasons: prepareBlockingReasons,
        preflight_result: preflightResult?.result ?? null,
        prepared_result: prepareResult?.result ?? null,
        ...preflightIngressTruth,
        ...preparedPathTruth,
      }
    }

    if (
      mode === 'proxy'
      && success === true
      && readinessState === 'ready'
      && materializeProxyCapture
    ) {
      const startResult = normalizeStructuredToolResult(await sessionHandle.client.callTool({
        name: 'network_start_proxy_capture',
        arguments: {
          sessionId: options.sessionId,
          timeoutMs,
        },
      }), 'network_start_proxy_capture')

      if (startResult?.success === true) {
        const startedProxyPath = startResult?.result?.proxy_path ?? preflightPathTruth.proxy_path ?? null
        return {
          ready: true,
          reason_code: null,
          mode,
          readiness_state: readinessState,
          blocking_reasons: [],
          capture_id: startResult?.result?.capture_id ?? null,
          preflight_result: preflightResult?.result ?? null,
          started_result: startResult?.result ?? null,
          ...preflightIngressTruth,
          requested_path: startedProxyPath ?? preflightPathTruth.requested_path,
          proxy_path: startedProxyPath,
          local_path: preflightPathTruth.local_path,
        }
      }

      if (startResult?.refusalReason === 'capture_already_running') {
        const statusResult = normalizeStructuredToolResult(await sessionHandle.client.callTool({
          name: 'network_status',
          arguments: {
            sessionId: options.sessionId,
          },
        }), 'network_status')
        if (statusResult?.success === true) {
          const activeProxyPath = statusResult?.result?.proxy_path ?? preflightPathTruth.proxy_path ?? null
          return {
            ready: true,
            reason_code: null,
            mode,
            readiness_state: readinessState,
            blocking_reasons: [],
            capture_id: statusResult?.result?.capture_id ?? null,
            preflight_result: preflightResult?.result ?? null,
            started_result: null,
            status_result: statusResult?.result ?? null,
            ...preflightIngressTruth,
            requested_path: activeProxyPath ?? preflightPathTruth.requested_path,
            proxy_path: activeProxyPath,
            local_path: preflightPathTruth.local_path,
          }
        }
      }

      return {
        ready: false,
        reason_code: startResult?.refusalReason ?? 'proxy_capture_start_failed',
        mode,
        readiness_state: readinessState,
        blocking_reasons: startResult?.refusalReason ? [startResult.refusalReason] : [],
        preflight_result: preflightResult?.result ?? null,
        started_result: startResult?.result ?? null,
        ...preflightIngressTruth,
        ...preflightPathTruth,
      }
    }

    return {
      ready: success && readinessState === 'ready',
      reason_code: success && readinessState === 'ready'
        ? null
        : preflightResult?.refusalReason
          ?? blockingReasons[0]
          ?? `network_capture_${readinessState ?? 'unknown'}`,
      mode,
      readiness_state: readinessState,
      blocking_reasons: blockingReasons,
      preflight_result: preflightResult?.result ?? null,
      ...preflightIngressTruth,
      ...preflightPathTruth,
    }
  } catch (error) {
    return {
      ready: false,
      reason_code: 'network_preflight_failed',
      mode,
      error_message: extractErrorMessage(error),
    }
  } finally {
    await sessionHandle.close()
  }
}

export async function checkCodexAppServerReachability(endpoint, options = {}) {
  try {
    const result = await waitForCodexInitialize(endpoint, options.timeoutMs ?? DEFAULT_CODEX_TIMEOUT_MS, {
      createSocket: options.createSocket,
    })
    return {
      ready: true,
      reason_code: null,
      endpoint,
      codex_home: result?.codexHome ?? null,
    }
  } catch (error) {
    return {
      ready: false,
      reason_code: 'codex_app_server_unreachable',
      endpoint,
      error_message: extractErrorMessage(error),
    }
  }
}

export async function defaultWatchThread(options) {
  const watchThreadImpl = options.watchThreadImpl ?? runCodexThreadWatcher
  const result = await watchThreadImpl({
    ws: options.threadWatchEndpoint,
    cwd: options.repoRoot,
    json: true,
    once: true,
    intervalMs: 5000,
    limit: 10,
    threadId: options.threadId ?? null,
    failOnNoMatch: options.threadId != null,
  })
  return result?.snapshot ?? null
}

export function parseWatcherSnapshot(stdout) {
  const lines = String(stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index])
      if (parsed?.kind === 'codex_thread_watch_snapshot') {
        return parsed
      }
    } catch {
    }
  }

  return null
}

export function buildPendingThreadBindingSnapshot(options) {
  return {
    kind: 'codex_thread_watch_snapshot',
    endpoint: options.threadWatchEndpoint,
    codex_home: null,
    requested_cwd: options.repoRoot,
    selected_thread_id: null,
    subscription_state: 'awaiting_explicit_thread_binding',
    diagnostic_code: 'explicit_thread_id_required',
    thread_status: null,
    latest_notification: null,
  }
}

export function buildThreadWatchReachability(snapshot, endpoint) {
  if (!snapshot || snapshot.kind !== 'codex_thread_watch_snapshot') {
    return {
      ready: false,
      reason_code: 'thread_watch_unreachable',
      endpoint,
    }
  }

  return {
    ready: true,
    reason_code: null,
    endpoint,
    diagnostic_code: snapshot.diagnostic_code ?? null,
    selected_thread_id: snapshot.selected_thread_id ?? null,
    subscription_state: snapshot.subscription_state ?? null,
  }
}

const disabledForegroundHorseMcpServers = Object.freeze([
  'augment-context-engine',
  'context7',
  'github',
  'tavily',
  'tavily-hikari',
])

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

export function createSuggestedRemoteCommand(options) {
  const configOverrides = disabledForegroundHorseMcpServers
    .map((serverName) => `-c ${shellQuote(`mcp_servers.${serverName}.enabled=false`)}`)
    .join(' ')

  return `codex --remote ${shellQuote(options.appServerEndpoint)} -C ${shellQuote(options.repoRoot)} ${configOverrides}`
}

export function buildTargetHintSummary(targetHint = {}) {
  return [
    targetHint.process_name ?? null,
    targetHint.window_title ?? null,
    targetHint.target_description ?? null,
  ].filter(Boolean).join(' | ')
}

export function ensureReadyPreflight(name, result) {
  if (!result?.ready) {
    const reasonCode = result?.reason_code ?? `${name}_not_ready`
    throw new Error(`${name} preflight failed: ${reasonCode}`)
  }
}

export function ensureExplicitThreadBinding(resolved, watcher) {
  if (!resolved.threadId) {
    return
  }

  if (watcher?.selected_thread_id !== resolved.threadId || watcher?.subscription_state !== 'subscribed') {
    const diagnosticCode = watcher?.diagnostic_code ?? 'thread_binding_unconfirmed'
    throw new Error(`explicit thread binding failed: ${resolved.threadId} (${diagnosticCode})`)
  }
}

export function buildSupportingArtifactRefs(outputs) {
  const refs = [
    `openreverse://session/${outputs.sessionId}/final/session-manifest`,
    `openreverse://session/${outputs.sessionId}/bundle`,
    `openreverse://session/${outputs.sessionId}/disposition`,
  ]

  if (outputs.captureId) {
    refs.push(`openreverse://session/${outputs.sessionId}/network/report/${outputs.captureId}`)
    refs.push(`openreverse://session/${outputs.sessionId}/network/flow-report/${outputs.captureId}`)
    refs.push(`openreverse://session/${outputs.sessionId}/network/requests/${outputs.captureId}`)
  }
  if (outputs.reconciliation.summary) {
    refs.push(`openreverse://session/${outputs.sessionId}/final/reconciliation-summary`)
  }

  return refs
}

export function buildSelfOwnedHttpEvidence(outputs, selfOwnedApiBaseUrl) {
  if (typeof selfOwnedApiBaseUrl !== 'string' || selfOwnedApiBaseUrl.trim().length === 0) {
    return {
      matched: false,
      reason_code: 'self_owned_api_base_url_missing',
      supporting_artifact_refs: [],
    }
  }

  const targetUrl = parseUrlOrNull(selfOwnedApiBaseUrl)
  if (!targetUrl) {
    return {
      matched: false,
      reason_code: 'self_owned_api_base_url_invalid',
      supporting_artifact_refs: [],
    }
  }

  const requests = Array.isArray(outputs.network?.requests) ? outputs.network.requests : []
  const requestDetails = new Map(
    (Array.isArray(outputs.network?.requestDetails) ? outputs.network.requestDetails : [])
      .filter(Boolean)
      .map((detail) => [detail.request_id, detail]),
  )
  const matchingRequests = requests.filter((requestSummary) =>
    requestMatchesSelfOwnedUrl(requestSummary, requestDetails.get(requestSummary?.request_id), targetUrl),
  )

  if (matchingRequests.length === 0) {
    return {
      matched: false,
      reason_code: requests.length > 0
        ? 'self_owned_http_request_not_observed'
        : 'no_correlated_http_interaction',
      supporting_artifact_refs: [],
    }
  }

  return {
    matched: true,
    reason_code: null,
    supporting_artifact_refs: matchingRequests.map((requestSummary) =>
      `openreverse://session/${outputs.sessionId}/network/request/${outputs.captureId}/${requestSummary.request_id}`,
    ),
  }
}
