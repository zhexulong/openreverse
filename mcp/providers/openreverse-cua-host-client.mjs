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

function createHostError({ method, url, response, payload }) {
  const parts = [`OpenReverse CUA host request failed: ${method} ${url}`]
  if (response?.status) {
    parts.push(`status=${response.status}`)
  }
  if (typeof payload === 'string' && payload.trim()) {
    parts.push(payload.trim())
  } else if (payload && typeof payload === 'object') {
    parts.push(JSON.stringify(payload))
  }
  return new Error(parts.join(' '))
}

function normalizeHealthPayload(payload = {}) {
  return {
    ...payload,
    host_state: payload.host_state ?? payload.hostState ?? null,
    host_version: payload.host_version ?? payload.hostVersion ?? null,
    process_id: payload.process_id ?? payload.processId ?? null,
    engine_kind: payload.engine_kind ?? payload.engineKind ?? null,
    engine_loaded: payload.engine_loaded ?? payload.engineLoaded ?? null,
    broker_endpoint: payload.broker_endpoint ?? payload.brokerEndpoint ?? null,
    broker_health: payload.broker_health ?? payload.brokerHealth ?? null,
  }
}

function normalizeExecutePayload(payload = {}) {
  return {
    outputDir: payload.output_dir ?? payload.outputDir ?? null,
    stdout: payload.stdout ?? '',
    stderr: payload.stderr ?? '',
    exitCode: payload.exit_code ?? payload.exitCode ?? 0,
    readiness: payload.readiness ?? null,
    report: payload.raw_report ?? payload.report ?? null,
    replayTrace: payload.raw_replay_trace ?? payload.replayTrace ?? null,
    verifierTrace: payload.raw_verifier_trace ?? payload.verifierTrace ?? null,
    actionTrace: payload.raw_action_trace ?? payload.actionTrace ?? [],
  }
}

export function createOpenReverseCuaHostClient({
  endpoint,
  token,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!fetchImpl) {
    throw new Error('A fetch implementation is required for the OpenReverse CUA host client.')
  }

  const baseUrl = normalizeEndpoint(endpoint)
  if (!baseUrl) {
    throw new Error('OpenReverse CUA host client requires an endpoint.')
  }

  async function request(method, pathname, body) {
    const headers = {}
    if (token) {
      headers['x-openreverse-cua-host-token'] = token
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
    }

    const response = await fetchImpl(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const payload = await parseResponsePayload(response)

    if (!response.ok) {
      throw createHostError({
        method,
        url: `${baseUrl}${pathname}`,
        response,
        payload,
      })
    }

    return payload
  }

  return {
    endpoint: baseUrl,
    async healthCheck() {
      return normalizeHealthPayload(await request('GET', '/health'))
    },
    preflight(input = {}) {
      return request('POST', '/preflight', input)
    },
    async execute(input = {}) {
      return normalizeExecutePayload(await request('POST', '/execute', input))
    },
    stop() {
      return request('POST', '/stop', {})
    },
  }
}
