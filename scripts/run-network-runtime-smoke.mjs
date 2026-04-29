import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { isDirectExecution } from './direct-execution.mjs'

function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }

  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function createLocalSmokeServer() {
  const requests = []
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) {
      chunks.push(chunk)
    }

    requests.push({
      method: req.method,
      url: req.url,
      body: Buffer.concat(chunks).toString('utf8'),
    })

    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, path: req.url }))
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const url = `http://127.0.0.1:${address.port}/smoke`

  return {
    url,
    requests,
    async close() {
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
    },
  }
}

function createProxyRequestTimeoutError(requestTimeoutMs) {
  const error = new Error(`Proxy request timed out after ${requestTimeoutMs}ms.`)
  error.code = 'proxy_request_timeout'
  return error
}

function createDirectRequestTimeoutError(requestTimeoutMs) {
  const error = new Error(`Direct request timed out after ${requestTimeoutMs}ms.`)
  error.code = 'direct_request_timeout'
  return error
}

function normalizeProxyRequestError(error, requestTimeoutMs) {
  if (error?.code === 'proxy_request_timeout') {
    return error
  }

  if (error?.code === 'ETIMEDOUT') {
    return createProxyRequestTimeoutError(requestTimeoutMs)
  }

  return error instanceof Error ? error : new Error(String(error))
}

function normalizeDirectRequestError(error, requestTimeoutMs) {
  if (error?.code === 'direct_request_timeout') {
    return error
  }

  if (error?.code === 'ETIMEDOUT') {
    return createDirectRequestTimeoutError(requestTimeoutMs)
  }

  return error instanceof Error ? error : new Error(String(error))
}

export async function executeHttpRequestThroughProxy({
  url,
  proxyEndpoint,
  requestTimeoutMs = 5000,
  httpRequestImpl = http.request,
}) {
  if (!proxyEndpoint?.host || !proxyEndpoint?.port) {
    throw new Error('proxy_endpoint_missing')
  }

  const targetUrl = new URL(url)

  await new Promise((resolve, reject) => {
    let settled = false
    let timeoutId = null
    const settleResolve = (value) => {
      if (settled) {
        return
      }
      settled = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      resolve(value)
    }
    const settleReject = (error) => {
      if (settled) {
        return
      }
      settled = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      reject(normalizeProxyRequestError(error, requestTimeoutMs))
    }

    const request = httpRequestImpl({
      host: proxyEndpoint.host,
      port: proxyEndpoint.port,
      method: 'POST',
      path: url,
      headers: {
        host: targetUrl.host,
        'content-type': 'application/json',
        authorization: 'Bearer smoke-token',
      },
    }, async (response) => {
      const chunks = []
      for await (const chunk of response) {
        chunks.push(chunk)
      }
      settleResolve(Buffer.concat(chunks).toString('utf8'))
    })

    const timeoutHandler = () => {
      const error = createProxyRequestTimeoutError(requestTimeoutMs)
      if (typeof request.destroy === 'function') {
        request.destroy(error)
        return
      }
      settleReject(error)
    }

    timeoutId = setTimeout(timeoutHandler, requestTimeoutMs)
    if (typeof request.setTimeout === 'function') {
      request.setTimeout(requestTimeoutMs, timeoutHandler)
    }

    request.on('error', settleReject)
    request.end(JSON.stringify({ smoke: true }))
  })
}

export async function executeHttpRequestDirect({
  url,
  requestTimeoutMs = 5000,
  httpRequestImpl = http.request,
}) {
  const targetUrl = new URL(url)

  await new Promise((resolve, reject) => {
    let settled = false
    let timeoutId = null
    const settleResolve = (value) => {
      if (settled) {
        return
      }
      settled = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      resolve(value)
    }
    const settleReject = (error) => {
      if (settled) {
        return
      }
      settled = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      reject(normalizeDirectRequestError(error, requestTimeoutMs))
    }

    const request = httpRequestImpl({
      host: targetUrl.hostname,
      port: targetUrl.port,
      method: 'POST',
      path: `${targetUrl.pathname}${targetUrl.search}`,
      headers: {
        host: targetUrl.host,
        'content-type': 'application/json',
        authorization: 'Bearer smoke-token',
      },
    }, async (response) => {
      const chunks = []
      for await (const chunk of response) {
        chunks.push(chunk)
      }
      settleResolve(Buffer.concat(chunks).toString('utf8'))
    })

    const timeoutHandler = () => {
      const error = createDirectRequestTimeoutError(requestTimeoutMs)
      if (typeof request.destroy === 'function') {
        request.destroy(error)
        return
      }
      settleReject(error)
    }

    timeoutId = setTimeout(timeoutHandler, requestTimeoutMs)
    if (typeof request.setTimeout === 'function') {
      request.setTimeout(requestTimeoutMs, timeoutHandler)
    }

    request.on('error', settleReject)
    request.end(JSON.stringify({ smoke: true }))
  })
}

async function waitForRuntimeStability(provider, input, options = {}) {
  const startupTimeoutMs = options.startupTimeoutMs ?? 1200
  const startupPollMs = options.startupPollMs ?? 100

  if (startupTimeoutMs <= 0) {
    return { ready: true }
  }

  const deadline = Date.now() + startupTimeoutMs
  while (Date.now() <= deadline) {
    const status = await provider.status(input)
    if (!status?.success) {
      return {
        ready: false,
        status,
      }
    }

    await sleep(startupPollMs)
  }

  return { ready: true }
}

export async function runNetworkRuntimeSmoke(options = {}) {
  const provider = options.provider ?? createOpenReverseNetworkProvider({
    artifactsRoot: options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts'),
    ...options.providerOptions,
  })
  const sessionId = options.sessionId ?? 'openreverse-network-runtime-smoke'
  const warmupMs = options.warmupMs ?? 300
  const captureLane = options.captureLane ?? 'proxy'
  const captureInput = {
    sessionId,
    scope: options.scope ?? {
      captureLane,
      mode: 'http_observe_with_bodies',
      captureHttpBodies: true,
      captureWebSockets: true,
      bodySizeLimitBytes: 32768,
    },
  }
  if (captureLane === 'local') {
    if (options.targetPid) {
      captureInput.targetPid = options.targetPid
    } else if (options.targetProcessName) {
      captureInput.targetProcessName = options.targetProcessName
    } else {
      captureInput.targetPid = process.pid
    }
  }

  if (captureLane === 'local' && typeof provider.prepareLocalCapture === 'function') {
    const prepared = await provider.prepareLocalCapture({
      sessionId,
      scope: captureInput.scope,
    })
    if (!prepared?.success) {
      return {
        outcome: 'start_failed',
        refusal_reason: prepared?.refusal_reason ?? 'unknown_prepare_failure',
        logs: prepared?.logs ?? [],
      }
    }
  }

  const started = await provider.startCapture(captureInput)
  if (!started?.success) {
    return {
      outcome: started?.refusal_reason === 'mitmproxy_not_installed' ? 'missing_runtime' : 'start_failed',
      refusal_reason: started?.refusal_reason ?? 'unknown_start_failure',
      logs: started?.logs ?? [],
    }
  }

  const captureId = started.result?.capture_id
  const proxyEndpoint = started.result?.proxy_endpoint ?? null
  let server

  try {
    const startup = await waitForRuntimeStability(provider, {
      sessionId,
      captureId,
    }, options)
    if (!startup.ready) {
      return {
        outcome: 'runtime_failed',
        refusal_reason: startup.status?.refusal_reason ?? 'unknown_runtime_failure',
        capture_id: captureId,
        logs: startup.status?.logs ?? [],
      }
    }

    server = options.serverFactory
      ? await options.serverFactory()
      : await createLocalSmokeServer()
    const requestExecutor = options.requestExecutor
      ?? (captureLane === 'local'
        ? options.directRequestExecutor ?? executeHttpRequestDirect
        : executeHttpRequestThroughProxy)

    await sleep(warmupMs)
    try {
      await requestExecutor({
        url: server.url,
        sessionId,
        captureId,
        proxyEndpoint,
        requestTimeoutMs: options.requestTimeoutMs,
      })
    } catch (error) {
      const timeoutReason = error?.code === 'proxy_request_timeout' || error?.code === 'direct_request_timeout'
        ? error.code
        : null
      const failureReason = timeoutReason ?? (captureLane === 'local' ? 'direct_request_failed' : 'proxy_request_failed')
      const failureMode = captureLane === 'local' ? 'directly' : 'through the proxy'
      return {
        outcome: 'request_failed',
        refusal_reason: failureReason,
        capture_id: captureId,
        logs: [{
          message: `Failed to execute the smoke request ${failureMode}: ${error instanceof Error ? error.message : String(error)}`,
        }],
      }
    }
    if (captureLane === 'proxy' && typeof provider.recordProxyBindingTruth === 'function') {
      await provider.recordProxyBindingTruth({
        sessionId,
        captureId,
        proxyEndpoint,
        evidenceRefs: [
          `openreverse://session/${sessionId}/network/summary/${captureId}`,
          `openreverse://session/${sessionId}/network/report/${captureId}`,
        ],
      })
    }
    await sleep(warmupMs)

    const stopped = await provider.stopCapture({ sessionId, captureId })
    if (!stopped?.success) {
      return {
        outcome: 'stop_failed',
        refusal_reason: stopped?.refusal_reason ?? 'unknown_stop_failure',
        capture_id: captureId,
        logs: stopped?.logs ?? [],
      }
    }

    const summary = await provider.getSummary({ sessionId, captureId })
    const requests = await provider.listRequests({ sessionId, captureId })

    if (!summary?.success || !requests?.success) {
      return {
        outcome: 'inconclusive',
        capture_id: captureId,
        summary_success: summary?.success === true,
        requests_success: requests?.success === true,
        refusal_reason: summary?.refusal_reason ?? requests?.refusal_reason ?? null,
        logs: [
          ...(stopped.logs ?? []),
          ...(summary.logs ?? []),
          ...(requests.logs ?? []),
        ],
      }
    }

    return {
      outcome: 'observed',
      capture_id: captureId,
      request_count: summary.result?.request_count ?? 0,
      requests: requests.result?.requests ?? [],
      summary: summary.result ?? null,
      proxy_path: summary.result?.proxy_path ?? requests.result?.proxy_path ?? null,
      server_requests: server.requests,
    }
  } finally {
    if (server) {
      await server.close()
    }
    await provider.stopRuntime?.()
  }
}

async function main() {
  const result = await runNetworkRuntimeSmoke()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
