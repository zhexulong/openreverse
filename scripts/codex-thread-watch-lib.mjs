function numericTimestamp(value) {
  return typeof value === 'number' ? value : 0
}

function defaultWriteLine(line) {
  process.stdout.write(`${line}\n`)
}

function normalizeWebSocketError(error) {
  if (error?.error instanceof Error) {
    return error.error
  }
  if (error instanceof Error) {
    return error
  }
  return new Error('WebSocket error')
}

async function waitForSocketOpen(socket) {
  await new Promise((resolve, reject) => {
    function cleanup() {
      socket.removeEventListener('open', handleOpen)
      socket.removeEventListener('error', handleError)
    }

    function handleOpen() {
      cleanup()
      resolve()
    }

    function handleError(error) {
      cleanup()
      reject(normalizeWebSocketError(error))
    }

    socket.addEventListener('open', handleOpen)
    socket.addEventListener('error', handleError)
  })
}

async function waitForSocketClose(socket, timeoutMs = 200) {
  await new Promise((resolve) => {
    let settled = false

    function cleanup() {
      socket.removeEventListener('close', handleClose)
      clearTimeout(timer)
    }

    function settle() {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve()
    }

    function handleClose() {
      settle()
    }

    const timer = setTimeout(settle, timeoutMs)
    socket.addEventListener('close', handleClose, { once: true })
    try {
      socket.close()
    } catch {
      settle()
    }
  })
}

export function chooseThreadToWatch(input) {
  const listedThreads = Array.isArray(input.listedThreads) ? input.listedThreads : []
  const loadedThreadIds = new Set(Array.isArray(input.loadedThreadIds) ? input.loadedThreadIds : [])
  const requestedThreadId = input.requestedThreadId ?? null
  const requestedCwd = input.requestedCwd ?? null

  if (requestedThreadId) {
    return listedThreads.find((thread) => thread.id === requestedThreadId) ?? null
  }

  const byCwd = requestedCwd
    ? listedThreads.filter((thread) => thread.cwd === requestedCwd)
    : listedThreads.slice()

  const scored = byCwd
    .map((thread) => ({
      thread,
      score: scoreThread(thread, loadedThreadIds),
    }))
    .sort((left, right) => right.score - left.score || numericTimestamp(right.thread.updatedAt) - numericTimestamp(left.thread.updatedAt))

  return scored[0]?.thread ?? null
}

function scoreThread(thread, loadedThreadIds) {
  const statusType = thread?.status?.type ?? 'notLoaded'
  let score = 0
  if (loadedThreadIds.has(thread.id)) score += 100
  if (statusType === 'active') score += 20
  if (statusType === 'idle') score += 10
  return score
}

export function summarizeThreadForWatch(thread) {
  if (!thread) {
    return null
  }

  return {
    thread_id: thread.id ?? null,
    cwd: thread.cwd ?? null,
    status: thread.status?.type ?? 'unknown',
    active_flags: Array.isArray(thread.status?.activeFlags) ? thread.status.activeFlags : [],
    preview: typeof thread.preview === 'string' && thread.preview.trim().length > 0
      ? thread.preview.trim()
      : null,
    updated_at: thread.updatedAt ?? null,
  }
}

export function formatThreadStatus(thread) {
  const statusType = thread?.status?.type ?? 'unknown'
  const activeFlags = Array.isArray(thread?.status?.activeFlags) && thread.status.activeFlags.length > 0
    ? ` flags=${thread.status.activeFlags.join(',')}`
    : ''
  const preview = typeof thread?.preview === 'string' && thread.preview.trim().length > 0
    ? ` preview=${thread.preview.trim()}`
    : ''
  const cwd = thread?.cwd ? ` cwd=${thread.cwd}` : ''
  const updatedAt = thread?.updatedAt ? ` updatedAt=${thread.updatedAt}` : ''
  return `thread=${thread?.id ?? 'unknown'} status=${statusType}${activeFlags}${cwd}${updatedAt}${preview}`
}

export function summarizeNotification(message) {
  const method = message?.method ?? 'unknown'
  const params = message?.params ?? {}

  if (method === 'thread/status/changed') {
    const flags = Array.isArray(params.status?.activeFlags) && params.status.activeFlags.length > 0
      ? ` flags=${params.status.activeFlags.join(',')}`
      : ''
    return `${method} thread=${params.threadId ?? 'unknown'} status=${params.status?.type ?? 'unknown'}${flags}`
  }

  if (method === 'turn/started' || method === 'turn/completed') {
    return `${method} thread=${params.turn?.threadId ?? params.threadId ?? 'unknown'} turn=${params.turn?.id ?? 'unknown'} status=${params.turn?.status ?? 'unknown'}`
  }

  if (method.startsWith('item/')) {
    return `${method} thread=${params.threadId ?? 'unknown'} turn=${params.turnId ?? 'unknown'} item=${params.item?.type ?? params.item?.id ?? 'unknown'}`
  }

  return method
}

export function buildThreadWatchSnapshot({
  endpoint,
  codexHome = null,
  requestedCwd = null,
  selectedThread = null,
  subscriptionState = 'pending',
  diagnosticCode = null,
  latestNotification = null,
} = {}) {
  return {
    kind: 'codex_thread_watch_snapshot',
    endpoint: endpoint ?? null,
    codex_home: codexHome,
    requested_cwd: requestedCwd,
    selected_thread_id: selectedThread?.id ?? null,
    subscription_state: subscriptionState,
    diagnostic_code: diagnosticCode,
    thread_status: summarizeThreadForWatch(selectedThread),
    latest_notification: latestNotification,
  }
}

export function createJsonRpcTracker() {
  let requestId = 0
  const pending = new Map()

  return {
    nextRequest(method) {
      requestId += 1
      const id = requestId
      const promise = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, method })
      })
      return { id, promise }
    },
    resolve(message) {
      const entry = pending.get(message.id)
      if (!entry) return false
      pending.delete(message.id)
      if (message.error) {
        entry.reject(new Error(message.error.message ?? `JSON-RPC error in ${entry.method}`))
      } else {
        entry.resolve(message.result)
      }
      return true
    },
    rejectAll(error) {
      for (const entry of pending.values()) {
        entry.reject(error)
      }
      pending.clear()
    },
  }
}

export async function runCodexThreadWatcher(options = {}, dependencies = {}) {
  const tracker = createJsonRpcTracker()
  const createSocket = dependencies.createSocket ?? ((endpoint) => new WebSocket(endpoint))
  const writeLine = dependencies.writeLine ?? defaultWriteLine
  const sleepImpl = dependencies.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const socket = createSocket(options.ws)
  let currentThreadId = options.threadId ?? null
  let connected = false
  let latestNotification = null
  let lastSnapshot = null
  let closeRequested = false
  let exitCode = 0

  function emitWatcherSnapshot(snapshot) {
    if (options.json) {
      writeLine(JSON.stringify(snapshot))
    }
  }

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (typeof message.id !== 'undefined') {
      tracker.resolve(message)
      return
    }
    latestNotification = summarizeNotification(message)
    writeLine(`[notify] ${latestNotification}`)
  })

  socket.addEventListener('close', () => {
    if (!closeRequested) {
      tracker.rejectAll(new Error('Codex app-server socket closed'))
    }
    if (connected) {
      writeLine('[watcher] websocket closed')
    }
  })

  socket.addEventListener('error', (error) => {
    if (closeRequested) {
      return
    }
    tracker.rejectAll(normalizeWebSocketError(error))
  })

  await waitForSocketOpen(socket)
  connected = true

  async function request(method, params = {}) {
    const { id, promise } = tracker.nextRequest(method)
    socket.send(JSON.stringify({ id, method, params }))
    return promise
  }

  function notify(method, params = {}) {
    socket.send(JSON.stringify({ method, params }))
  }

  const initializeResult = await request('initialize', {
    clientInfo: {
      name: 'openreverse_codex_watcher',
      title: 'OpenReverse Codex Watcher',
      version: '0.1.0',
    },
  })
  notify('initialized', {})
  writeLine(`[watcher] initialized codexHome=${initializeResult.codexHome ?? 'unknown'} endpoint=${options.ws}`)

  while (true) {
    const loaded = await request('thread/loaded/list')
    const listed = await request('thread/list', {
      cwd: options.cwd,
      limit: options.limit,
      sortKey: 'updated_at',
    })

    const selected = chooseThreadToWatch({
      requestedThreadId: currentThreadId,
      requestedCwd: options.cwd,
      loadedThreadIds: loaded?.data ?? [],
      listedThreads: listed?.data ?? [],
    })

    if (!selected) {
      lastSnapshot = buildThreadWatchSnapshot({
        endpoint: options.ws,
        codexHome: initializeResult.codexHome ?? null,
        requestedCwd: options.cwd,
        selectedThread: null,
        subscriptionState: 'waiting_for_thread',
        diagnosticCode: 'no_matching_thread',
        latestNotification,
      })
      emitWatcherSnapshot(lastSnapshot)
      writeLine(`[watcher] no matching Codex thread yet for cwd=${options.cwd}`)
      if (options.failOnNoMatch) {
        exitCode = 2
        break
      }
      if (options.once) {
        break
      }
      await sleepImpl(options.intervalMs)
      continue
    }

    if (!currentThreadId || currentThreadId !== selected.id) {
      currentThreadId = selected.id
      try {
        await request('thread/resume', { threadId: currentThreadId, cwd: options.cwd })
        writeLine(`[watcher] subscribed thread=${currentThreadId}`)
      } catch (error) {
        writeLine(`[watcher] resume failed for thread=${currentThreadId}: ${error.message}`)
      }
    }

    const snapshot = await request('thread/read', { threadId: currentThreadId, includeTurns: false })
    lastSnapshot = buildThreadWatchSnapshot({
      endpoint: options.ws,
      codexHome: initializeResult.codexHome ?? null,
      requestedCwd: options.cwd,
      selectedThread: snapshot.thread,
      subscriptionState: 'subscribed',
      diagnosticCode: null,
      latestNotification,
    })
    emitWatcherSnapshot(lastSnapshot)
    writeLine(`[snapshot] ${formatThreadStatus(snapshot.thread)}`)

    if (options.once) {
      break
    }
    await sleepImpl(options.intervalMs)
  }

  closeRequested = true
  await waitForSocketClose(socket)

  return {
    exitCode,
    snapshot: lastSnapshot,
  }
}
