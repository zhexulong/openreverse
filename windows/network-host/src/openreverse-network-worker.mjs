import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { readdir, readFile, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

import {
  buildMitmdumpRuntimeArgs,
  inspectMitmproxyRuntime,
  inspectWindowsMitmdumpRuntime,
  resolveWindowsLocalCaptureProcessName,
  spawnMitmproxyRuntime,
  stopMitmproxyRuntime,
} from './mitmproxy-runtime.mjs'

function json(status, payload) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: `${JSON.stringify(payload)}\n`,
  }
}

async function readJsonIfPresent(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

function getArtifactsRoot(options = {}) {
  return options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-network-worker-artifacts')
}

function getCaptureRoot({ artifactsRoot, sessionId, captureId }) {
  return path.join(artifactsRoot, sessionId, 'evidence', 'network', captureId)
}

function getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId }) {
  return path.join(getCaptureRoot({ artifactsRoot, sessionId, captureId }), 'spool')
}

function normalizeTargetPidList(values = []) {
  return [...new Set(values
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0))]
}

function normalizeTargetProcessNameList(values = []) {
  return [...new Set(values
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
    .map((value) => value.replace(/\.exe$/i, '')))]
}

function createLocalPathDescriptor(input = {}) {
  const attachedPids = normalizeTargetPidList(input.attachedPids ?? input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
  const attachedProcessNames = normalizeTargetProcessNameList(input.attachedProcessNames ?? input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))
  const mediatorPids = normalizeTargetPidList(input.mediatorPids ?? [])
  const attachmentMode = input.attachmentMode
    ?? (attachedPids.length > 1 ? 'pid_set'
      : attachedPids.length === 1 ? 'single_pid'
        : attachedProcessNames.length > 1 ? 'process_name_set'
          : attachedProcessNames.length === 1 ? 'single_process_name'
            : 'unbound')
  const bindingStrategy = input.bindingStrategy
    ?? ((attachmentMode === 'single_process_name' || attachmentMode === 'process_name_set')
      ? 'process_name_match'
      : (attachmentMode === 'single_pid' || attachmentMode === 'pid_set')
        ? 'pid_snapshot'
        : attachedPids.length > 0
          ? 'pid_snapshot'
          : attachedProcessNames.length > 0
            ? 'process_name_match'
            : null)
  const membershipStability = input.membershipStability
    ?? (bindingStrategy === 'process_name_match'
      ? 'stable'
      : bindingStrategy === 'pid_snapshot'
        ? 'unknown'
        : null)
  const limitations = [...new Set([
    ...(Array.isArray(input.limitations) ? input.limitations : []),
    ...(bindingStrategy === 'pid_snapshot' ? ['process_membership_may_drift'] : []),
  ])]

  return {
    path_kind: 'local',
    readiness_state: input.readinessState ?? 'ready',
    attachment_mode: attachmentMode,
    ...(bindingStrategy ? { binding_strategy: bindingStrategy } : {}),
    ...(membershipStability ? { membership_stability: membershipStability } : {}),
    root_target: input.rootTarget ?? {
      pid: attachedPids[0] ?? input.targetPid ?? null,
      process_name: attachedProcessNames[0] ?? input.targetProcessName ?? null,
    },
    attached_pids: attachedPids,
    attached_process_names: attachedProcessNames,
    ...(input.mediatedByLocalProxy === true ? { mediated_by_local_proxy: true } : {}),
    ...(mediatorPids.length > 0 ? { mediator_pids: mediatorPids } : {}),
    ...(input.sameHostPath === true ? { same_host_path: true } : {}),
    binding_confidence: input.bindingConfidence ?? (attachedPids.length > 0 || attachedProcessNames.length > 0 ? 'medium' : 'low'),
    limitations,
    blocking_reasons: Array.isArray(input.blockingReasons) ? [...input.blockingReasons] : [],
  }
}

async function readCaptureArtifacts({ artifactsRoot, sessionId, captureId }) {
  const captureRoot = getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId })
  const summary = await readJsonIfPresent(path.join(captureRoot, 'summary.json'))
  const report = await readJsonIfPresent(path.join(captureRoot, 'report.json'))
  const requests = await readJsonIfPresent(path.join(captureRoot, 'requests.index.json'))
  const flowSummary = await readJsonIfPresent(path.join(captureRoot, 'flow-summary.json'))
  const flowReport = await readJsonIfPresent(path.join(captureRoot, 'flow-report.json'))
  const flows = await readJsonIfPresent(path.join(captureRoot, 'flows.index.json'))

  return {
    captureRoot,
    summary,
    report,
    requests: Array.isArray(requests) ? requests : [],
    flowSummary,
    flowReport,
    flows: Array.isArray(flows) ? flows : [],
  }
}

function applyRequestFilters(requests, input = {}) {
  const normalizedMethod = input.method?.toUpperCase()

  let filtered = requests.filter((request) => {
    if (input.hostContains && !String(request.host ?? '').includes(input.hostContains)) {
      return false
    }
    if (input.pathContains && !String(request.path ?? '').includes(input.pathContains)) {
      return false
    }
    if (normalizedMethod && String(request.method ?? '').toUpperCase() !== normalizedMethod) {
      return false
    }
    if (input.statusCode && Number(request.status_code) !== Number(input.statusCode)) {
      return false
    }
    return true
  })

  if (input.limit) {
    filtered = filtered.slice(0, input.limit)
  }

  return filtered
}

function applyFlowFilters(flows, input = {}) {
  const normalizedProtocol = String(input.protocol ?? '').trim().toLowerCase()
  const normalizedDirection = String(input.direction ?? '').trim().toLowerCase()

  let filtered = flows.filter((flow) => {
    if (input.hostContains && !String(flow.host ?? flow.endpoint?.host ?? '').includes(input.hostContains)) {
      return false
    }
    if (normalizedProtocol && String(flow.protocol ?? '').trim().toLowerCase() !== normalizedProtocol) {
      return false
    }
    if (normalizedDirection && String(flow.direction ?? '').trim().toLowerCase() !== normalizedDirection) {
      return false
    }
    return true
  })

  if (input.limit) {
    filtered = filtered.slice(0, input.limit)
  }

  return filtered
}

function summarizeFlows(flows = []) {
  const summary = {
    capture_id: null,
    flow_count: flows.length,
    protocol_buckets: {},
    direction_buckets: {},
    first_seen_at: null,
    last_seen_at: null,
  }

  for (const flow of flows) {
    if (!summary.capture_id && flow?.capture_id) {
      summary.capture_id = flow.capture_id
    }

    const protocol = String(flow.protocol ?? '').trim().toLowerCase()
    if (protocol) {
      summary.protocol_buckets[protocol] = (summary.protocol_buckets[protocol] ?? 0) + 1
    }

    const direction = String(flow.direction ?? '').trim().toLowerCase()
    if (direction) {
      summary.direction_buckets[direction] = (summary.direction_buckets[direction] ?? 0) + 1
    }

    const firstSeenAt = String(flow.first_seen_at ?? '').trim()
    if (firstSeenAt && (!summary.first_seen_at || firstSeenAt < summary.first_seen_at)) {
      summary.first_seen_at = firstSeenAt
    }

    const lastSeenAt = String(flow.last_seen_at ?? '').trim()
    if (lastSeenAt && (!summary.last_seen_at || lastSeenAt > summary.last_seen_at)) {
      summary.last_seen_at = lastSeenAt
    }
  }

  return summary
}

async function listSpoolEntries(rootPath, prefix = '') {
  let entries = []
  const dirEntries = await readdir(rootPath, { withFileTypes: true })
  for (const dirEntry of dirEntries) {
    const logicalPath = prefix ? `${prefix}/${dirEntry.name}` : dirEntry.name
    const absolutePath = path.join(rootPath, dirEntry.name)
    if (dirEntry.isDirectory()) {
      entries = entries.concat(await listSpoolEntries(absolutePath, logicalPath))
      continue
    }

    const stats = await stat(absolutePath)
    entries.push({
      logicalPath,
      size: stats.size,
      mtimeMs: stats.mtimeMs,
    })
  }

  return entries.sort((left, right) => left.logicalPath.localeCompare(right.logicalPath))
}

function createErrorResponse(status, code, message, extra = {}) {
  return json(status, {
    code,
    message,
    ...extra,
  })
}

async function readJsonBody(request) {
  const chunks = []
  for await (const chunk of request) {
    chunks.push(chunk)
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) {
    return {}
  }

  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('invalid_json')
  }
}

function createDispatchRequest({ method = 'GET', url = '/', headers = {}, body } = {}) {
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      if (body === undefined || body === null) {
        return
      }
      if (typeof body === 'string') {
        yield Buffer.from(body, 'utf8')
        return
      }
      yield Buffer.from(JSON.stringify(body), 'utf8')
    },
  }
}

async function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : null
      server.close((error) => {
        if (error) {
          reject(error)
          return
        }
        if (!port) {
          reject(new Error('proxy_port_unavailable'))
          return
        }
        resolve(port)
      })
    })
  })
}

async function waitForProxyEndpointReady(input = {}) {
  const host = String(input.proxyEndpoint?.host ?? '127.0.0.1').trim() || '127.0.0.1'
  const port = Number(input.proxyEndpoint?.port)
  const timeoutMs = Math.max(1, Number(input.timeoutMs ?? 5000))
  const pollIntervalMs = Math.max(10, Number(input.pollIntervalMs ?? 100))

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error('proxy_port_required')
  }

  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() <= deadline) {
    try {
      await new Promise((resolve, reject) => {
        const socket = net.createConnection({ host, port })
        let settled = false
        const finish = (handler, value) => {
          if (settled) {
            return
          }
          settled = true
          socket.removeAllListeners()
          socket.destroy()
          handler(value)
        }
        socket.once('connect', () => finish(resolve))
        socket.once('error', (error) => finish(reject, error))
      })
      return
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
    }
  }

  throw new Error(`Proxy listener did not become ready at ${host}:${port} within ${timeoutMs}ms${lastError instanceof Error ? ` (${lastError.message})` : ''}`)
}

function createRequestTracker() {
  const runningCapturesBySession = new Map()
  const knownCapturesByKey = new Map()

  function captureKey(sessionId, captureId) {
    return `${String(sessionId ?? '')}::${String(captureId ?? '')}`
  }

  return {
    getBySession(sessionId) {
      return runningCapturesBySession.get(sessionId) ?? null
    },
    getBySessionAndId(sessionId, captureId) {
      return knownCapturesByKey.get(captureKey(sessionId, captureId)) ?? null
    },
    set(sessionId, capture) {
      runningCapturesBySession.set(sessionId, capture)
      knownCapturesByKey.set(captureKey(sessionId, capture.captureId), capture)
    },
    markStopped(capture, stateLabel = 'completed') {
      capture.stateLabel = stateLabel
      runningCapturesBySession.delete(capture.sessionId)
      knownCapturesByKey.set(captureKey(capture.sessionId, capture.captureId), capture)
    },
    delete(capture) {
      runningCapturesBySession.delete(capture.sessionId)
      knownCapturesByKey.delete(captureKey(capture.sessionId, capture.captureId))
    },
    runningValues() {
      return [...runningCapturesBySession.values()]
    },
  }
}

function createCapturePayload(capture, { requestCount } = {}) {
  return {
    captureId: capture.captureId,
    captureMode: capture.captureMode,
    stateLabel: capture.stateLabel ?? 'running',
    startedAt: capture.startedAt,
    proxyEndpoint: capture.proxyEndpoint,
    targetProcess: capture.targetProcess,
    localPath: capture.localPath,
    ...(requestCount === undefined ? {} : { requestCount }),
  }
}

export function createOpenReverseNetworkWorker(options = {}) {
  const artifactsRoot = getArtifactsRoot(options)
  const workerId = options.workerId ?? `openreverse-network-worker-${randomUUID()}`
  const token = options.token ?? null
  const logInfo = options.logInfo ?? ((payload) => console.log(JSON.stringify(payload)))
  const logError = options.logError ?? ((payload) => console.error(JSON.stringify(payload)))
  const inspectRuntime = options.inspectWindowsMitmdumpRuntime
    ?? options.inspectMitmproxyRuntime
    ?? inspectWindowsMitmdumpRuntime
  const spawnRuntime = options.spawnMitmproxyRuntime ?? spawnMitmproxyRuntime
  const stopRuntime = options.stopMitmproxyRuntime ?? stopMitmproxyRuntime
  const allocatePort = options.allocateLoopbackPort ?? allocateLoopbackPort
  const waitForProxyReady = options.waitForProxyEndpointReady ?? waitForProxyEndpointReady
  const tracker = createRequestTracker()
  let server

  function isAuthorized(request) {
    if (!token) {
      return true
    }
    return request.headers['x-openreverse-worker-token'] === token
  }

  function writeWorkerLog(kind, payload = {}) {
    const record = {
      kind,
      workerId,
      ...payload,
    }
    if (kind === 'error') {
      logError(record)
      return
    }
    logInfo(record)
  }

  function attachChildStreamLogs(child, streamName, basePayload) {
    const stream = child?.[streamName]
    if (!stream?.on) {
      return
    }

    let buffer = ''
    stream.on('data', (chunk) => {
      buffer += Buffer.from(chunk).toString('utf8')
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const message = line.trim()
        if (!message) {
          continue
        }
        writeWorkerLog(streamName === 'stderr' ? 'error' : 'info', {
          event: `mitmdump_${streamName}`,
          message,
          ...basePayload,
        })
      }
    })
    stream.on('end', () => {
      const message = buffer.trim()
      if (!message) {
        return
      }
      writeWorkerLog(streamName === 'stderr' ? 'error' : 'info', {
        event: `mitmdump_${streamName}`,
        message,
        ...basePayload,
      })
    })
  }

  async function startCapture(input = {}) {
    const captureMode = input.captureMode === 'local' ? 'local' : 'proxy'
    if (!input.sessionId || !input.captureId) {
      return createErrorResponse(400, 'invalid_request', 'sessionId and captureId are required.')
    }
    const targetPids = normalizeTargetPidList(input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
    const targetProcessNames = normalizeTargetProcessNameList(input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))
    if (captureMode === 'local' && targetPids.length === 0 && targetProcessNames.length === 0) {
      return createErrorResponse(400, 'target_process_missing', 'Local capture requires targetProcessName, targetProcessNames, targetPid, or targetPids.')
    }
    const existingCapture = tracker.getBySession(input.sessionId)
    if (existingCapture) {
      return createErrorResponse(409, 'capture_already_running', 'Capture already running.', {
        activeCapture: createCapturePayload(existingCapture),
      })
    }

    const runtime = await inspectRuntime({
      platform: 'win32',
      execFileImpl: options.execFileImpl,
      executable: options.mitmdumpExecutable,
    })
    if (!runtime.ok) {
      return createErrorResponse(409, runtime.code ?? 'mitmproxy_start_failed', runtime.summary ?? 'mitmproxy unavailable.', {
        logs: runtime.logs ?? [],
      })
    }

    const proxyEndpoint = captureMode === 'proxy'
      ? {
        scheme: 'http',
        host: String(input.proxy?.host ?? '127.0.0.1').trim() || '127.0.0.1',
        port: Number(input.proxy?.port) > 0 ? Number(input.proxy.port) : await allocatePort(),
      }
      : null

    const runtimeInput = captureMode === 'local' && targetPids.length === 0
      ? {
        ...input,
        targetProcessNames: await Promise.all(targetProcessNames.map((name) => resolveWindowsLocalCaptureProcessName(name, {
          execFileImpl: options.execFileImpl,
          powershellPath: options.powershellPath,
          listWindowsProcessesImpl: options.listWindowsProcessesImpl,
        }))),
        targetProcessName: await resolveWindowsLocalCaptureProcessName(targetProcessNames[0] ?? input.targetProcessName, {
          execFileImpl: options.execFileImpl,
          powershellPath: options.powershellPath,
          listWindowsProcessesImpl: options.listWindowsProcessesImpl,
        }),
        targetPids,
      }
      : {
        ...input,
        targetProcessNames,
        targetPids,
      }

    const args = buildMitmdumpRuntimeArgs({
      ...runtimeInput,
      targetPid: runtimeInput.targetPid,
      targetProcessName: runtimeInput.targetProcessName,
      proxy: proxyEndpoint,
      scope: {
        ...runtimeInput.scope,
        captureLane: captureMode,
      },
    })
    const executable = options.mitmdumpExecutable ?? runtime.executable ?? 'mitmdump'
    const child = await spawnRuntime({
      executable,
      args,
      spawnImpl: options.spawnImpl,
      spawnOptions: {
        ...options.spawnOptions,
        env: {
          ...process.env,
          ...options.spawnOptions?.env,
          OPENREVERSE_SESSION_ID: input.sessionId,
          OPENREVERSE_CAPTURE_ID: input.captureId,
          OPENREVERSE_ARTIFACTS_ROOT: artifactsRoot,
          OPENREVERSE_CAPTURE_LANE: captureMode,
          OPENREVERSE_CAPTURE_HTTP_BODIES: input.scope?.captureHttpBodies === false ? '0' : '1',
          OPENREVERSE_CAPTURE_WEBSOCKETS: input.scope?.captureWebSockets === false ? '0' : '1',
          OPENREVERSE_BODY_SIZE_LIMIT_BYTES: String(input.scope?.bodySizeLimitBytes ?? 32768),
          OPENREVERSE_PROXY_HOST: proxyEndpoint?.host ?? '',
          OPENREVERSE_PROXY_PORT: proxyEndpoint?.port ? String(proxyEndpoint.port) : '',
        },
      },
    })
    const baseLogPayload = {
      sessionId: input.sessionId,
      captureId: input.captureId,
      captureMode,
      executable,
      args,
      processId: child?.pid ?? null,
    }
    writeWorkerLog('info', {
      event: 'mitmdump_started',
      ...baseLogPayload,
    })
    attachChildStreamLogs(child, 'stdout', baseLogPayload)
    attachChildStreamLogs(child, 'stderr', baseLogPayload)
    child.once?.('exit', (code, signal) => {
      const payload = {
        event: 'mitmdump_exited',
        exitCode: code,
        signal,
        ...baseLogPayload,
      }
      if ((code ?? 0) === 0 && !signal) {
        writeWorkerLog('info', payload)
        return
      }
      writeWorkerLog('error', payload)
    })

    if (captureMode === 'proxy' && proxyEndpoint) {
      try {
        await waitForProxyReady({
          proxyEndpoint,
          captureId: input.captureId,
          sessionId: input.sessionId,
        })
      } catch (error) {
        await stopRuntime(child)
        return createErrorResponse(
          409,
          'mitmproxy_start_failed',
          'Proxy listener did not become ready.',
          {
            logs: [
              `Failed to wait for proxy listener readiness: ${error instanceof Error ? error.message : String(error)}`,
            ],
          },
        )
      }
    }

    const capture = {
      sessionId: input.sessionId,
      captureId: input.captureId,
      captureMode,
      stateLabel: 'running',
      proxyEndpoint,
      startedAt: new Date().toISOString(),
      child,
      targetProcess: captureMode === 'local'
        ? {
          process_name: runtimeInput.targetProcessName ?? targetProcessNames[0] ?? null,
          pid: runtimeInput.targetPid ?? targetPids[0] ?? null,
          process_names: targetProcessNames,
          pids: targetPids,
        }
        : null,
      localPath: captureMode === 'local'
        ? createLocalPathDescriptor({
          targetPid: runtimeInput.targetPid ?? targetPids[0] ?? null,
          targetProcessName: runtimeInput.targetProcessName ?? targetProcessNames[0] ?? null,
          targetPids,
          targetProcessNames,
        })
        : null,
    }
    tracker.set(input.sessionId, capture)

    return json(200, createCapturePayload(capture))
  }

  async function getCaptureBySession(input = {}) {
    if (!input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId is required.')
    }
    const capture = tracker.getBySession(input.sessionId)
    if (!capture) {
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }
    return json(200, createCapturePayload(capture))
  }

  async function getCaptureStatus(input = {}) {
    if (!input.sessionId || !input.captureId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }
    const capture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    if (!capture) {
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    const artifacts = await readCaptureArtifacts({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })

    return json(200, createCapturePayload(capture, {
      requestCount: artifacts.summary?.request_count ?? artifacts.requests.length,
    }))
  }

  async function stopCapture(input = {}) {
    const capture = input.captureId
      ? tracker.getBySessionAndId(input.sessionId, input.captureId)
      : tracker.getBySession(input.sessionId)
    if (!capture) {
      return createErrorResponse(404, 'capture_not_running', 'Capture not running.')
    }

    await stopRuntime(capture.child)
    const artifacts = await readCaptureArtifacts({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    tracker.markStopped(capture, artifacts.report?.state_label ?? 'completed')

    return json(200, createCapturePayload(capture, {
      requestCount: artifacts.summary?.request_count ?? artifacts.requests.length,
    }))
  }

  async function listRequests(input = {}) {
    if (!input.captureId || !input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }

    const activeCapture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    const artifacts = await readCaptureArtifacts({
      artifactsRoot,
      sessionId: input.sessionId,
      captureId: input.captureId,
    })
    if (!artifacts.summary && artifacts.requests.length === 0) {
      if (activeCapture?.sessionId === input.sessionId) {
        return json(200, {
          requests: [],
        })
      }
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    return json(200, {
      requests: applyRequestFilters(artifacts.requests, input),
    })
  }

  async function getRequest(input = {}) {
    if (!input.captureId || !input.sessionId || !input.requestId) {
      return createErrorResponse(400, 'request_not_found', 'sessionId, captureId, and requestId are required.')
    }

    const detail = await readJsonIfPresent(
      path.join(
        getCaptureSpoolRoot({
          artifactsRoot,
          sessionId: input.sessionId,
          captureId: input.captureId,
        }),
        `request-${input.requestId}.json`,
      ),
    )
    if (!detail) {
      return createErrorResponse(404, 'request_not_found', 'Request not found.')
    }

    return json(200, detail)
  }

  async function listFlows(input = {}) {
    if (!input.captureId || !input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }

    // The Windows worker serves raw spool-compatible flow entries for the
    // internal WSL<->Windows transport. Canonical flow projection happens in
    // the higher-level provider/resource layers after artifact sync.
    const activeCapture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    const artifacts = await readCaptureArtifacts({
      artifactsRoot,
      sessionId: input.sessionId,
      captureId: input.captureId,
    })
    if (!artifacts.flowSummary && artifacts.flows.length === 0) {
      if (activeCapture?.sessionId === input.sessionId) {
        return json(200, {
          flows: [],
        })
      }
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    return json(200, {
      flows: applyFlowFilters(artifacts.flows, input),
    })
  }

  async function getFlow(input = {}) {
    if (!input.captureId || !input.sessionId || !input.flowId) {
      return createErrorResponse(400, 'flow_not_found', 'sessionId, captureId, and flowId are required.')
    }

    // Keep returning the raw detail JSON written into spool. Downstream
    // canonicalization is intentionally deferred to public-facing layers.
    const detail = await readJsonIfPresent(
      path.join(
        getCaptureSpoolRoot({
          artifactsRoot,
          sessionId: input.sessionId,
          captureId: input.captureId,
        }),
        `flow-${input.flowId}.json`,
      ),
    )
    if (!detail) {
      return createErrorResponse(404, 'flow_not_found', 'Flow not found.')
    }

    return json(200, detail)
  }

  async function getFlowSummary(input = {}) {
    if (!input.captureId || !input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }

    // This summary mirrors spool compatibility fields such as protocol_buckets
    // and first_seen_at/last_seen_at. MCP-facing canonical fields are added
    // later when the provider normalizes the captured artifacts.
    const activeCapture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    const artifacts = await readCaptureArtifacts({
      artifactsRoot,
      sessionId: input.sessionId,
      captureId: input.captureId,
    })
    if (!artifacts.flowSummary) {
      if (activeCapture?.sessionId === input.sessionId) {
        return json(200, {
          ...summarizeFlows(artifacts.flows),
          capture_id: input.captureId,
        })
      }
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    return json(200, artifacts.flowSummary)
  }

  async function getSpoolManifest(input = {}) {
    if (!input.captureId || !input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }
    const capture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    if (!capture) {
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    // Manifest/pull expose raw spool fragments so the WSL provider can sync
    // them verbatim before materializing canonical evidence files.
    const spoolRoot = getCaptureSpoolRoot({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    const entries = await listSpoolEntries(spoolRoot)
    return json(200, {
      captureId: capture.captureId,
      entries,
    })
  }

  async function pullSpool(input = {}) {
    if (!input.captureId || !input.sessionId) {
      return createErrorResponse(400, 'capture_not_found', 'sessionId and captureId are required.')
    }
    const capture = tracker.getBySessionAndId(input.sessionId, input.captureId)
    if (!capture) {
      return createErrorResponse(404, 'capture_not_found', 'Capture not found.')
    }

    // WSL pulls raw spool fragments verbatim so it can materialize canonical
    // artifacts on its side without treating worker payloads as the public API.
    const requestedEntries = Array.isArray(input.entries) ? input.entries : []
    const spoolRoot = getCaptureSpoolRoot({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    const files = await Promise.all(requestedEntries.map(async (logicalPath) => {
      const absolutePath = path.join(spoolRoot, logicalPath)
      const content = await readFile(absolutePath)
      return {
        logicalPath,
        encoding: 'base64',
        contentBase64: content.toString('base64'),
      }
    }))

    return json(200, {
      captureId: capture.captureId,
      files,
    })
  }

  async function route(request) {
    if (!isAuthorized(request)) {
      return createErrorResponse(401, 'unauthorized', 'Missing or invalid worker token.')
    }

    if (request.method === 'GET' && request.url === '/health') {
      return json(200, {
        status: 'ok',
        processId: process.pid,
        workerId,
        captureCount: tracker.runningValues().length,
      })
    }
    if (request.method === 'POST' && request.url === '/captures/start') {
      return startCapture(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/captures/stop') {
      return stopCapture(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/captures/status') {
      return getCaptureStatus(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/captures/session') {
      return getCaptureBySession(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/requests/list') {
      return listRequests(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/requests/get') {
      return getRequest(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/flows/list') {
      return listFlows(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/flows/get') {
      return getFlow(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/flows/summary') {
      return getFlowSummary(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/captures/spool/manifest') {
      return getSpoolManifest(await readJsonBody(request))
    }
    if (request.method === 'POST' && request.url === '/captures/spool/pull') {
      return pullSpool(await readJsonBody(request))
    }
    return createErrorResponse(404, 'not_found', 'Route not found.')
  }

  async function handle(request, response) {
    try {
      const result = await route(request)
      response.writeHead(result.status, result.headers)
      response.end(result.body)
    } catch (error) {
      const failure = error instanceof Error && error.message === 'invalid_json'
        ? createErrorResponse(400, 'invalid_json', 'Request body is not valid JSON.')
        : createErrorResponse(500, 'internal_error', error instanceof Error ? error.message : String(error))
      response.writeHead(failure.status, failure.headers)
      response.end(failure.body)
    }
  }

  return {
    workerId,
    token,
    artifactsRoot,
    async dispatch(input = {}) {
      try {
        const result = await route(createDispatchRequest(input))
        return {
          status: result.status,
          headers: result.headers,
          async json() {
            return JSON.parse(result.body)
          },
          async text() {
            return result.body
          },
        }
      } catch (error) {
        const failure = error instanceof Error && error.message === 'invalid_json'
          ? createErrorResponse(400, 'invalid_json', 'Request body is not valid JSON.')
          : createErrorResponse(500, 'internal_error', error instanceof Error ? error.message : String(error))
        return {
          status: failure.status,
          headers: failure.headers,
          async json() {
            return JSON.parse(failure.body)
          },
          async text() {
            return failure.body
          },
        }
      }
    },
    async listen({ host = '127.0.0.1', port = 0 } = {}) {
      if (server) {
        const address = server.address()
        return {
          host,
          port: typeof address === 'object' && address ? address.port : port,
          endpoint: `http://${host}:${typeof address === 'object' && address ? address.port : port}`,
          workerId,
          processId: process.pid,
          token,
        }
      }

      server = http.createServer(handle)
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, resolve)
      })
      const address = server.address()
      const boundPort = typeof address === 'object' && address ? address.port : port
      return {
        host,
        port: boundPort,
        endpoint: `http://${host}:${boundPort}`,
        workerId,
        processId: process.pid,
        token,
      }
    },
    async close() {
      const captures = tracker.runningValues()
      await Promise.all(captures.map(async (capture) => {
        await stopRuntime(capture.child)
        tracker.delete(capture)
      }))

      if (!server) {
        return
      }

      const activeServer = server
      server = undefined
      await new Promise((resolve, reject) => {
        activeServer.close((error) => (error ? reject(error) : resolve()))
      })
    },
  }
}
