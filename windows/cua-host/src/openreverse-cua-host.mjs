import http from 'node:http'
import { randomUUID } from 'node:crypto'

function json(status, payload) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: `${JSON.stringify(payload)}\n`,
  }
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

export function createOpenReverseCuaHost(options = {}) {
  const token = options.token ?? null
  const adapter = options.adapter ?? {}
  const hostHandleId = options.hostHandleId ?? `cua-host-${randomUUID()}`
  const engineKind = options.engineKind ?? 'windows-cua-lab'
  const hostVersion = options.hostVersion ?? '0.1.0'
  let server
  let hostState = 'started'

  function isAuthorized(request) {
    if (request.method === 'GET' && request.url === '/health') {
      return true
    }
    if (!token) {
      return true
    }
    return request.headers['x-openreverse-cua-host-token'] === token
  }

  async function route(request) {
    if (!isAuthorized(request)) {
      return createErrorResponse(401, 'unauthorized', 'Missing or invalid CUA host token.')
    }

    if (request.method === 'GET' && request.url === '/health') {
      return json(200, {
        status: 'ok',
        host_state: hostState,
        host_version: hostVersion,
        process_id: process.pid,
        hostHandleId,
        engine_kind: engineKind,
        engine_loaded: Boolean(adapter),
        broker_endpoint: options.brokerEndpoint ?? null,
        broker_health: options.brokerHealth ?? 'unknown',
        // Temporary aliases for callers that still read the pre-design field names.
        hostState,
        hostVersion,
        processId: process.pid,
        engineKind,
        engineLoaded: Boolean(adapter),
        brokerEndpoint: options.brokerEndpoint ?? null,
        brokerHealth: options.brokerHealth ?? 'unknown',
      })
    }

    if (request.method === 'POST' && request.url === '/preflight') {
      const payload = await adapter.preflight?.(await readJsonBody(request)) ?? {}
      return json(200, {
        host_state: hostState,
        host_version: hostVersion,
        process_id: process.pid,
        engine_kind: engineKind,
        ...payload,
        transport_mode: 'openreverse_cua_host_http',
      })
    }

    if (request.method === 'POST' && request.url === '/execute') {
      const payload = await adapter.execute?.(await readJsonBody(request)) ?? {}
      return json(200, {
        engine_kind: engineKind,
        ...payload,
      })
    }

    if (request.method === 'POST' && request.url === '/stop') {
      hostState = 'stopping'
      await adapter.close?.()
      hostState = 'stopped'
      return json(200, {
        stopped: true,
        host_handle_id: hostHandleId,
        process_id: process.pid,
      })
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
    token,
    hostHandleId,
    engineKind,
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
        const boundPort = typeof address === 'object' && address ? address.port : port
        return {
          host,
          port: boundPort,
          endpoint: `http://${host}:${boundPort}`,
          hostHandleId,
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
        hostHandleId,
        processId: process.pid,
        token,
      }
    },
    async close() {
      await adapter.close?.()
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
