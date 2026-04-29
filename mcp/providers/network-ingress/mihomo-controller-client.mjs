import http from 'node:http'
import https from 'node:https'

import { isWslEnvironment } from '../mitmproxy-runtime.mjs'
import { runWindowsProcessToCompletion } from '../windows-bootstrap-process.mjs'

const supportedControllerTransports = new Set([
  'http_controller',
  'unix_socket_controller',
  'windows_named_pipe_controller',
])

function buildWindowsNamedPipeRequestRunnerSource() {
  return [
    "const http = require('http')",
    "const chunks = []",
    "process.stdin.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))",
    "process.stdin.on('end', () => {",
    "const rawInput = Buffer.concat(chunks).toString('utf8') || Buffer.from(process.argv[1] || '', 'base64').toString('utf8')",
    'const input = JSON.parse(rawInput)',
    "const requestPath = `${input.pathname}${input.queryString || ''}`",
    'const request = http.request({',
    '  socketPath: input.socketPath,',
    '  path: requestPath,',
    '  method: input.method,',
    '  headers: input.headers || {},',
    "  host: 'localhost',",
    '}, (response) => {',
    '  const chunks = []',
    "  response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))",
    "  response.on('end', () => process.stdout.write(JSON.stringify({ ok: true, statusCode: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })))",
    '})',
    "request.on('error', (error) => process.stdout.write(JSON.stringify({ ok: false, message: error?.message ?? String(error), code: error?.code ?? null, errno: error?.errno ?? null, syscall: error?.syscall ?? null, address: error?.address ?? null, path: error?.path ?? null })))",
    'if (input.requestTimeoutMs > 0) {',
    "  request.setTimeout(input.requestTimeoutMs, () => request.destroy(new Error(`Mihomo controller request timed out after ${input.requestTimeoutMs}ms.`)))",
    '}',
    "if (typeof input.body === 'string') { request.write(input.body) }",
    'request.end()',
    '})',
  ].join('\n')
}

function createWindowsNamedPipeTransportError(payload = {}) {
  const error = new Error(payload.message || 'Windows named-pipe controller request failed.')
  error.code = payload.code ?? null
  error.errno = payload.errno ?? null
  error.syscall = payload.syscall ?? null
  error.address = payload.address ?? null
  error.path = payload.path ?? null
  return error
}

function normalizeControllerTransport(transport = {}) {
  const controllerTransport = transport.controller_transport
  if (!supportedControllerTransports.has(controllerTransport)) {
    throw new Error(`Unsupported Mihomo controller transport: ${controllerTransport ?? 'unknown'}`)
  }

  if (controllerTransport === 'http_controller') {
    if (typeof transport.endpoint !== 'string' || transport.endpoint.length === 0) {
      throw new Error('HTTP Mihomo controller transport requires endpoint.')
    }
    return {
      controller_transport: controllerTransport,
      endpoint: transport.endpoint,
      secret: typeof transport.secret === 'string' ? transport.secret : null,
    }
  }

  if (typeof transport.socket_path !== 'string' || transport.socket_path.length === 0) {
    throw new Error(`${controllerTransport} requires socket_path.`)
  }
  return {
    controller_transport: controllerTransport,
    socket_path: transport.socket_path,
    secret: typeof transport.secret === 'string' ? transport.secret : null,
  }
}

function buildHeaders(transport, body) {
  const headers = {
    accept: 'application/json',
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
  }
  if (transport.controller_transport === 'http_controller' && transport.secret) {
    headers.authorization = `Bearer ${transport.secret}`
  }
  return headers
}

function parseResponseBody(rawBody) {
  if (!rawBody) {
    return null
  }
  try {
    return JSON.parse(rawBody)
  } catch {
    return rawBody
  }
}

function createControllerRequestError({ method, target, statusCode, payload }) {
  const error = new Error(`Mihomo controller request failed: ${method} ${target} (${statusCode})`)
  error.statusCode = statusCode
  error.payload = payload
  return error
}

export async function defaultMihomoControllerRequest({
  transport,
  method,
  pathname,
  searchParams = null,
  body = undefined,
  headers = {},
  requestTimeoutMs = 5000,
  isWslEnvironmentImpl = isWslEnvironment,
  runWindowsProcessToCompletionImpl = runWindowsProcessToCompletion,
  spawnImpl,
  windowsNodeExecutable = 'node.exe',
  platform,
  release,
}) {
  const queryString = searchParams ? `?${searchParams.toString()}` : ''
  const requestPath = `${pathname}${queryString}`
  const requestBody = body === undefined ? undefined : JSON.stringify(body)
  const normalizedTransport = normalizeControllerTransport(transport)

  if (
    normalizedTransport.controller_transport === 'windows_named_pipe_controller'
    && isWslEnvironmentImpl({ platform, release })
  ) {
    const requestEnvelope = JSON.stringify({
      socketPath: normalizedTransport.socket_path,
      method,
      pathname,
      queryString,
      headers,
      body: requestBody,
      requestTimeoutMs,
    })
    const result = await runWindowsProcessToCompletionImpl({
      spawnImpl,
      file: windowsNodeExecutable,
      args: [
        '-e',
        buildWindowsNamedPipeRequestRunnerSource(),
      ],
      stdinText: requestEnvelope,
      label: 'Windows Mihomo named-pipe request',
      timeoutMs: Math.max(requestTimeoutMs + 1000, 5000),
      maxBuffer: 4 * 1024 * 1024,
    })

    const payload = JSON.parse(String(result.stdout ?? '').trim() || '{}')
    if (payload?.ok !== true) {
      throw createWindowsNamedPipeTransportError(payload)
    }

    const responsePayload = parseResponseBody(payload.body ?? '')
    if ((payload.statusCode ?? 500) < 200 || (payload.statusCode ?? 500) >= 300) {
      throw createControllerRequestError({
        method,
        target: `${normalizedTransport.socket_path}${requestPath}`,
        statusCode: payload.statusCode ?? 500,
        payload: responsePayload,
      })
    }
    return responsePayload
  }

  return new Promise((resolve, reject) => {
    let requestImpl = http.request
    let requestOptions
    let target = requestPath

    if (normalizedTransport.controller_transport === 'http_controller') {
      const url = new URL(normalizedTransport.endpoint)
      requestImpl = url.protocol === 'https:' ? https.request : http.request
      requestOptions = {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port ? Number(url.port) : undefined,
        path: requestPath,
        method,
        headers,
      }
      target = `${url.origin}${requestPath}`
    } else {
      requestOptions = {
        socketPath: normalizedTransport.socket_path,
        path: requestPath,
        method,
        headers,
        host: 'localhost',
      }
      target = `${normalizedTransport.socket_path}${requestPath}`
    }

    const request = requestImpl(requestOptions, (response) => {
      const chunks = []
      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      })
      response.on('end', () => {
        const payload = parseResponseBody(Buffer.concat(chunks).toString('utf8'))
        if ((response.statusCode ?? 500) < 200 || (response.statusCode ?? 500) >= 300) {
          reject(createControllerRequestError({
            method,
            target,
            statusCode: response.statusCode ?? 500,
            payload,
          }))
          return
        }
        resolve(payload)
      })
    })

    request.on('error', reject)
    if (requestTimeoutMs > 0) {
      request.setTimeout(requestTimeoutMs, () => {
        request.destroy(new Error(`Mihomo controller request timed out after ${requestTimeoutMs}ms.`))
      })
    }
    if (requestBody !== undefined) {
      request.write(requestBody)
    }
    request.end()
  })
}

function buildRequestArgs({
  transport,
  method,
  pathname,
  searchParams = null,
  body = undefined,
  requestTimeoutMs,
  isWslEnvironmentImpl,
  runWindowsProcessToCompletionImpl,
  spawnImpl,
  windowsNodeExecutable,
  platform,
  release,
}) {
  return {
    transport,
    method,
    pathname,
    searchParams,
    body,
    headers: buildHeaders(transport, body),
    requestTimeoutMs,
    isWslEnvironmentImpl,
    runWindowsProcessToCompletionImpl,
    spawnImpl,
    windowsNodeExecutable,
    platform,
    release,
  }
}

export function createMihomoControllerClient({
  transport,
  requestImpl = defaultMihomoControllerRequest,
  requestTimeoutMs = 5000,
  isWslEnvironmentImpl = isWslEnvironment,
  runWindowsProcessToCompletionImpl = runWindowsProcessToCompletion,
  spawnImpl,
  windowsNodeExecutable = 'node.exe',
  platform,
  release,
} = {}) {
  const normalizedTransport = normalizeControllerTransport(transport)

  async function request(method, pathname, { searchParams = null, body = undefined } = {}) {
    return requestImpl(buildRequestArgs({
      transport: normalizedTransport,
      method,
      pathname,
      searchParams,
      body,
      requestTimeoutMs,
      isWslEnvironmentImpl,
      runWindowsProcessToCompletionImpl,
      spawnImpl,
      windowsNodeExecutable,
      platform,
      release,
    }))
  }

  return {
    transport: normalizedTransport,
    version() {
      return request('GET', '/version')
    },
    getConfigs() {
      return request('GET', '/configs')
    },
    getProxies() {
      return request('GET', '/proxies')
    },
    getProxyProviders() {
      return request('GET', '/providers/proxies')
    },
    getRules() {
      return request('GET', '/rules')
    },
    reloadConfigsFromPath({ path, force = true } = {}) {
      const searchParams = new URLSearchParams()
      if (force) {
        searchParams.set('force', 'true')
      }
      return request('PUT', '/configs', {
        searchParams,
        body: { path },
      })
    },
    reloadConfigsFromPayload({ payload, force = true } = {}) {
      const searchParams = new URLSearchParams()
      if (force) {
        searchParams.set('force', 'true')
      }
      return request('PUT', '/configs', {
        searchParams,
        body: { payload },
      })
    },
    selectProxyGroup({ group, proxy } = {}) {
      return request('PUT', `/proxies/${encodeURIComponent(group)}`, {
        body: { name: proxy },
      })
    },
  }
}
