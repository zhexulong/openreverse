function normalizeEndpoint(endpoint) {
  return String(endpoint ?? '').replace(/\/+$/, '')
}

async function parseResponsePayload(response) {
  if (typeof response?.text === 'function') {
    const text = await response.text()
    if (!text.trim()) {
      return undefined
    }
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }

  if (typeof response?.json === 'function') {
    try {
      return await response.json()
    } catch {
      return undefined
    }
  }

  return undefined
}

function createWorkerError({ method, url, response, payload }) {
  const parts = [`Windows network worker request failed: ${method} ${url}`]
  if (response?.status) {
    parts.push(`status=${response.status}`)
  }
  if (typeof payload === 'string' && payload.trim()) {
    parts.push(payload.trim())
  } else if (payload && typeof payload === 'object') {
    parts.push(JSON.stringify(payload))
  }
  const error = new Error(parts.join(' '))
  error.status = response?.status
  error.payload = payload
  error.code = typeof payload?.code === 'string' && payload.code.trim()
    ? payload.code.trim()
    : 'windows_network_worker_http_error'
  return error
}

function createWorkerTimeoutError({ method, url, requestTimeoutMs }) {
  const error = new Error(`Windows network worker request timed out: ${method} ${url} after ${requestTimeoutMs}ms`)
  error.code = 'windows_network_worker_timeout'
  return error
}

export function createWindowsNetworkWorkerClient({
  endpoint,
  token,
  fetchImpl = globalThis.fetch,
  requestTimeoutMs = 5000,
  AbortControllerImpl = globalThis.AbortController,
} = {}) {
  // This client speaks the internal Windows worker transport used by the
  // WSL-hosted provider. Public MCP consumers should read the canonical
  // provider/resource contract instead of calling these raw worker endpoints.
  if (!fetchImpl) {
    throw new Error('A fetch implementation is required for the Windows network worker client.')
  }

  const baseUrl = normalizeEndpoint(endpoint)
  if (!baseUrl) {
    throw new Error('Windows network worker client requires an endpoint.')
  }

  async function request(method, pathname, body) {
    const requestUrl = `${baseUrl}${pathname}`
    const headers = {}
    if (token) {
      headers['x-openreverse-worker-token'] = token
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
    }

    const abortController = requestTimeoutMs > 0 && AbortControllerImpl
      ? new AbortControllerImpl()
      : null
    const fetchPromise = fetchImpl(requestUrl, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abortController?.signal,
    }).catch((error) => {
      if (abortController?.signal?.aborted && error?.name === 'AbortError') {
        throw createWorkerTimeoutError({ method, url: requestUrl, requestTimeoutMs })
      }
      throw error
    })

    let timeoutId
    let response
    try {
      response = await (requestTimeoutMs > 0
        ? Promise.race([
          fetchPromise,
          new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              const error = createWorkerTimeoutError({ method, url: requestUrl, requestTimeoutMs })
              abortController?.abort?.(error)
              reject(error)
            }, requestTimeoutMs)
          }),
        ])
        : fetchPromise)
    } finally {
      clearTimeout(timeoutId)
    }

    const payload = await parseResponsePayload(response)
    if (!response.ok) {
      throw createWorkerError({
        method,
        url: requestUrl,
        response,
        payload,
      })
    }

    return payload
  }

  return {
    endpoint: baseUrl,
    healthCheck() {
      return request('GET', '/health')
    },
    startCapture(input = {}) {
      return request('POST', '/captures/start', input)
    },
    stopCapture(input = {}) {
      return request('POST', '/captures/stop', input)
    },
    getCaptureStatus(input = {}) {
      if (!input.sessionId || !input.captureId) {
        throw new Error('sessionId and captureId are required for getCaptureStatus().')
      }
      return request('POST', '/captures/status', input)
    },
    getCaptureBySession({ sessionId } = {}) {
      if (!sessionId) {
        throw new Error('sessionId is required for getCaptureBySession().')
      }
      return request('POST', '/captures/session', { sessionId })
    },
    listRequests(input = {}) {
      return request('POST', '/requests/list', input)
    },
    getRequest(input = {}) {
      return request('POST', '/requests/get', input)
    },
    listFlows(input = {}) {
      return request('POST', '/flows/list', input)
    },
    getFlow(input = {}) {
      return request('POST', '/flows/get', input)
    },
    getFlowSummary(input = {}) {
      return request('POST', '/flows/summary', input)
    },
    getSpoolManifest(input = {}) {
      if (!input.sessionId || !input.captureId) {
        throw new Error('sessionId and captureId are required for getSpoolManifest().')
      }
      return request('POST', '/captures/spool/manifest', input)
    },
    pullSpool(input = {}) {
      if (!input.sessionId || !input.captureId) {
        throw new Error('sessionId and captureId are required for pullSpool().')
      }
      return request('POST', '/captures/spool/pull', input)
    },
  }
}
