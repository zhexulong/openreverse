import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const networkPreparedWorkerStateArtifactPath = 'checkpoints/network-prepared-worker.json'

function getPreparedWorkerStatePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, networkPreparedWorkerStateArtifactPath)
}

function assertString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field}_required`)
  }
}

function assertObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field}_invalid`)
  }
}

function validateTransport(transport) {
  assertObject(transport, 'transport')
  assertString(transport.kind, 'transport.kind')
  if (transport.kind !== 'windows_worker_http') {
    throw new Error('transport.kind_invalid')
  }
  assertString(transport.endpoint, 'transport.endpoint')
  assertString(transport.token, 'transport.token')
  assertString(transport.worker_id, 'transport.worker_id')
  if (!Number.isInteger(transport.process_id) || transport.process_id <= 0) {
    throw new Error('transport.process_id_invalid')
  }
}

function validatePreparedWorkerState(state) {
  assertObject(state, 'state')
  assertString(state.session_id, 'session_id')
  assertString(state.runtime_topology, 'runtime_topology')
  assertString(state.host_state, 'host_state')
  assertString(state.local_lane_state, 'local_lane_state')
  assertString(state.prepared_at, 'prepared_at')
  validateTransport(state.transport)
  if (state.local_path != null) {
    assertObject(state.local_path, 'local_path')
  }
  if (state.target_hint != null) {
    assertObject(state.target_hint, 'target_hint')
  }
  return state
}

export async function readNetworkPreparedWorkerState({ artifactsRoot, sessionId }) {
  const filePath = getPreparedWorkerStatePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  return validatePreparedWorkerState(JSON.parse(await readFile(filePath, 'utf8')))
}

export async function writeNetworkPreparedWorkerState({ artifactsRoot, sessionId, state }) {
  const validatedState = validatePreparedWorkerState({
    ...state,
    session_id: state?.session_id ?? sessionId,
  })
  const filePath = getPreparedWorkerStatePath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(validatedState, null, 2)}\n`, 'utf8')
  return filePath
}

export async function clearNetworkPreparedWorkerState({ artifactsRoot, sessionId }) {
  const filePath = getPreparedWorkerStatePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return false
  }
  await rm(filePath, { force: true })
  return true
}

export async function listNetworkPreparedWorkerStates({ artifactsRoot }) {
  try {
    const sessionEntries = await readdir(artifactsRoot, { withFileTypes: true })
    const states = await Promise.all(sessionEntries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => readNetworkPreparedWorkerState({
        artifactsRoot,
        sessionId: entry.name,
      })))
    return states.filter(Boolean)
  } catch {
    return []
  }
}
