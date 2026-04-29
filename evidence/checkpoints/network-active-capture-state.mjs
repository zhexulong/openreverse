import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

import { readLatestNetworkCaptureSequence as readLatestCompletedCaptureSequence } from '../indexes/network-capture-index.mjs'

const activeCaptureStatePath = 'checkpoints/network-active-capture.json'
const activeCaptureClaimPath = 'checkpoints/network-active-capture.lock.json'
const captureSequencePath = 'checkpoints/.network-capture-sequence'
const captureSequenceLockPath = 'checkpoints/.network-capture-sequence.lock'

function getActiveCaptureStatePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, activeCaptureStatePath)
}

function getActiveCaptureClaimPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, activeCaptureClaimPath)
}

function getCaptureSequencePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, captureSequencePath)
}

function getCaptureSequenceLockPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, captureSequenceLockPath)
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
  if (transport.kind === 'windows_worker_http') {
    assertString(transport.endpoint, 'transport.endpoint')
    assertString(transport.token, 'transport.token')
    assertString(transport.worker_id, 'transport.worker_id')
    if (!Number.isInteger(transport.process_id) || transport.process_id <= 0) {
      throw new Error('transport.process_id_invalid')
    }
    return
  }

  if (transport.kind === 'local_process') {
    if (!Number.isInteger(transport.process_id) || transport.process_id <= 0) {
      throw new Error('transport.process_id_invalid')
    }
    return
  }

  throw new Error('transport.kind_invalid')
}

function validateActiveCaptureState(state) {
  assertObject(state, 'state')
  assertString(state.session_id, 'session_id')
  assertString(state.capture_id, 'capture_id')
  assertString(state.state_label, 'state_label')
  assertString(state.capture_mode, 'capture_mode')
  assertString(state.capture_lane, 'capture_lane')
  assertString(state.runtime_topology, 'runtime_topology')
  assertString(state.started_at, 'started_at')
  validateTransport(state.transport)
  if (state.proxy_endpoint != null) {
    assertObject(state.proxy_endpoint, 'proxy_endpoint')
  }
  if (state.target_process != null) {
    assertObject(state.target_process, 'target_process')
  }
  return state
}

function parseCaptureSequence(captureId) {
  const match = /^cap-(\d+)$/.exec(captureId ?? '')
  if (!match) {
    return Number.NEGATIVE_INFINITY
  }
  return Number.parseInt(match[1], 10)
}

function formatCaptureId(sequence) {
  return `cap-${String(sequence).padStart(4, '0')}`
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function nowFrom(inputNow) {
  return typeof inputNow === 'function' ? inputNow() : Date.now()
}

function createLockError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

async function readLockMetadata(lockPath) {
  try {
    const raw = await readFile(path.join(lockPath, 'owner.json'), 'utf8')
    return JSON.parse(raw)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function isLockStale(lockPath, staleMs, now) {
  const metadata = await readLockMetadata(lockPath)
  const candidateTimestamp = Date.parse(metadata?.createdAt ?? '')
  if (Number.isFinite(candidateTimestamp)) {
    return candidateTimestamp + staleMs <= now
  }

  try {
    const lockStats = await stat(lockPath)
    return lockStats.mtimeMs + staleMs <= now
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

async function acquireSessionLock(lockPath, options = {}) {
  const staleMs = options.lockStaleMs ?? 30_000
  const acquireTimeoutMs = options.lockAcquireTimeoutMs ?? 5_000
  const pollIntervalMs = options.lockPollIntervalMs ?? 10
  const startedAt = nowFrom(options.now)
  const owner = {
    pid: process.pid,
    createdAt: new Date(startedAt).toISOString(),
  }

  while (true) {
    try {
      await mkdir(lockPath)
      await writeFile(path.join(lockPath, 'owner.json'), `${JSON.stringify(owner)}\n`, 'utf8')
      return
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw error
      }

      const currentTime = nowFrom(options.now)
      if (await isLockStale(lockPath, staleMs, currentTime)) {
        await rm(lockPath, { recursive: true, force: true })
        continue
      }

      if (currentTime - startedAt >= acquireTimeoutMs) {
        throw createLockError('network_capture_id_lock_timeout')
      }

      await sleep(pollIntervalMs)
    }
  }
}

function validateClaimRecord(record) {
  assertObject(record, 'claim')
  assertString(record.claim_id, 'claim_id')
  assertString(record.claimed_at, 'claimed_at')
  return record
}

export async function readNetworkActiveCaptureState({ artifactsRoot, sessionId }) {
  const filePath = getActiveCaptureStatePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  return validateActiveCaptureState(JSON.parse(await readFile(filePath, 'utf8')))
}

export async function writeNetworkActiveCaptureState({ artifactsRoot, sessionId, state }) {
  const validatedState = validateActiveCaptureState({
    ...state,
    session_id: state?.session_id ?? sessionId,
  })
  const filePath = getActiveCaptureStatePath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(validatedState, null, 2)}\n`, 'utf8')
  return filePath
}

export async function listNetworkActiveCaptureStates({ artifactsRoot }) {
  try {
    const sessionEntries = await readdir(artifactsRoot, { withFileTypes: true })
    const states = await Promise.all(sessionEntries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => readNetworkActiveCaptureState({
        artifactsRoot,
        sessionId: entry.name,
      })))
    return states.filter(Boolean)
  } catch {
    return []
  }
}

export async function claimNetworkActiveCaptureStart({
  artifactsRoot,
  sessionId,
  staleAfterMs = 30000,
}) {
  const filePath = getActiveCaptureClaimPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })

  const tryClaim = async () => {
    const claim = {
      claim_id: randomUUID(),
      claimed_at: new Date().toISOString(),
    }
    await writeFile(filePath, `${JSON.stringify(claim, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    })
    return {
      claimed: true,
      claimId: claim.claim_id,
      claimedAt: claim.claimed_at,
    }
  }

  try {
    return await tryClaim()
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') {
      throw error
    }
  }

  try {
    const existingClaim = validateClaimRecord(JSON.parse(await readFile(filePath, 'utf8')))
    const ageMs = Date.now() - Date.parse(existingClaim.claimed_at)
    if (Number.isFinite(ageMs) && ageMs > staleAfterMs) {
      await rm(filePath, { force: true })
      return await tryClaim()
    }
    return {
      claimed: false,
      claimId: existingClaim.claim_id,
      claimedAt: existingClaim.claimed_at,
    }
  } catch {
    await rm(filePath, { force: true })
    return await tryClaim()
  }
}

export async function releaseNetworkActiveCaptureStartClaim({
  artifactsRoot,
  sessionId,
  claimId,
}) {
  if (typeof claimId !== 'string' || claimId.trim().length === 0) {
    return false
  }
  const filePath = getActiveCaptureClaimPath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return false
  }
  try {
    const existingClaim = validateClaimRecord(JSON.parse(await readFile(filePath, 'utf8')))
    if (existingClaim.claim_id !== claimId) {
      return false
    }
  } catch {
    return false
  }
  await rm(filePath, { force: true })
  return true
}

export async function clearNetworkActiveCaptureState({ artifactsRoot, sessionId, captureId }) {
  const currentState = await readNetworkActiveCaptureState({ artifactsRoot, sessionId })
  if (!currentState) {
    return false
  }
  if (captureId && currentState.capture_id !== captureId) {
    return false
  }
  await rm(getActiveCaptureStatePath({ artifactsRoot, sessionId }), { force: true })
  return true
}

export async function readLatestNetworkCaptureSequence({ artifactsRoot, sessionId }) {
  const [activeState, completedSequence] = await Promise.all([
    readNetworkActiveCaptureState({ artifactsRoot, sessionId }),
    readLatestCompletedCaptureSequence({ artifactsRoot, sessionId }),
  ])
  return Math.max(
    completedSequence,
    activeState ? parseCaptureSequence(activeState.capture_id) : Number.NEGATIVE_INFINITY,
  )
}

export async function allocateNetworkCaptureId({
  artifactsRoot,
  sessionId,
  lockStaleMs,
  lockAcquireTimeoutMs,
  lockPollIntervalMs,
  now,
}) {
  const counterPath = getCaptureSequencePath({ artifactsRoot, sessionId })
  const lockPath = getCaptureSequenceLockPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(counterPath), { recursive: true })
  await acquireSessionLock(lockPath, {
    lockStaleMs,
    lockAcquireTimeoutMs,
    lockPollIntervalMs,
    now,
  })

  try {
    let nextSequence
    try {
      const counterValue = await readFile(counterPath, 'utf8')
      nextSequence = Number.parseInt(counterValue.trim(), 10) + 1
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error
      }
      const latestSequence = await readLatestNetworkCaptureSequence({ artifactsRoot, sessionId })
      nextSequence = Number.isFinite(latestSequence) && latestSequence > 0
        ? latestSequence + 1
        : 1
    }

    await writeFile(counterPath, `${nextSequence}\n`, 'utf8')
    return formatCaptureId(nextSequence)
  } finally {
    await rm(lockPath, { recursive: true, force: true })
  }
}

export { activeCaptureStatePath as networkActiveCaptureStateArtifactPath }
