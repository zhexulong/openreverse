import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { readLatestCuaReportIndexEntry } from '../../evidence/indexes/cua-report-index.mjs'

function defaultArtifactsRoot(artifactsRoot) {
  return artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts')
}

function formatSequence(prefix, value) {
  return `${prefix}-${String(value).padStart(4, '0')}`
}

function parseRunSequence(runId) {
  const match = /^run-(\d+)$/.exec(runId ?? '')
  return match ? Number.parseInt(match[1], 10) : 0
}

function getCuaArtifactsRoot(artifactsRoot, sessionId) {
  return path.join(defaultArtifactsRoot(artifactsRoot), sessionId, 'evidence', 'cua')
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
        throw createLockError('cua_run_id_lock_timeout')
      }

      await sleep(pollIntervalMs)
    }
  }
}

export function parseCuaSnapshotRef(snapshotRef) {
  const match = /^openreverse:\/\/session\/([^/]+)\/cua\/snapshots\/([^/]+)$/.exec(snapshotRef ?? '')
  if (!match) {
    return null
  }
  return {
    sessionId: match[1],
    snapshotId: match[2],
  }
}

export async function readPersistedCuaSnapshot({ artifactsRoot, sessionId, snapshotId }) {
  const filePath = path.join(getCuaArtifactsRoot(artifactsRoot, sessionId), 'snapshots', `${snapshotId}.json`)
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export async function allocateCuaRunId({ artifactsRoot, sessionId, lockStaleMs, lockAcquireTimeoutMs, lockPollIntervalMs, now }) {
  const root = getCuaArtifactsRoot(artifactsRoot, sessionId)
  const lockPath = path.join(root, '.run-id-lock')
  const counterPath = path.join(root, '.run-id-sequence')
  await mkdir(root, { recursive: true })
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
      const latestEntry = await readLatestCuaReportIndexEntry({
        artifactsRoot: defaultArtifactsRoot(artifactsRoot),
        sessionId,
      })
      nextSequence = parseRunSequence(latestEntry?.runId) + 1
    }

    await writeFile(counterPath, `${nextSequence}\n`, 'utf8')
    return formatSequence('run', nextSequence)
  } finally {
    await rm(lockPath, { recursive: true, force: true })
  }
}

export function createCuaRefs({ sessionId, runId, snapshotId, includeReport, includeReplay, includeVerifier }) {
  return {
    snapshot_ref: snapshotId ? `openreverse://session/${sessionId}/cua/snapshots/${snapshotId}` : null,
    report_ref: includeReport ? `openreverse://session/${sessionId}/cua/report/${runId}` : null,
    replay_ref: includeReplay ? `openreverse://session/${sessionId}/cua/replay/${runId}` : null,
    verifier_ref: includeVerifier ? `openreverse://session/${sessionId}/cua/verifier/${runId}` : null,
  }
}

export async function persistCuaArtifacts({
  artifactsRoot,
  sessionId,
  runId,
  snapshotId,
  snapshotPayload,
  report,
  replayTrace,
  verifierTrace,
}) {
  const root = getCuaArtifactsRoot(artifactsRoot, sessionId)
  await Promise.all([
    mkdir(path.join(root, 'reports'), { recursive: true }),
    mkdir(path.join(root, 'replay'), { recursive: true }),
    mkdir(path.join(root, 'verifier'), { recursive: true }),
    mkdir(path.join(root, 'snapshots'), { recursive: true }),
  ])

  const refs = createCuaRefs({
    sessionId,
    runId,
    snapshotId,
    includeReport: Boolean(report),
    includeReplay: Boolean(replayTrace),
    includeVerifier: Array.isArray(verifierTrace) ? verifierTrace.length > 0 : Boolean(verifierTrace),
  })

  const artifacts = []

  if (snapshotPayload && refs.snapshot_ref) {
    await writeFile(
      path.join(root, 'snapshots', `${snapshotId}.json`),
      `${JSON.stringify(snapshotPayload, null, 2)}\n`,
      'utf8',
    )
    artifacts.push({
      ref: refs.snapshot_ref,
      kind: 'screenshot',
      label: `CUA snapshot ${snapshotId}`,
      mimeType: 'application/json',
    })
  }

  if (report && refs.report_ref) {
    await writeFile(path.join(root, 'reports', `${runId}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    artifacts.push({
      ref: refs.report_ref,
      kind: 'run_report',
      label: `CUA report ${runId}`,
      mimeType: 'application/json',
    })
  }

  if (replayTrace && refs.replay_ref) {
    await writeFile(path.join(root, 'replay', `${runId}.json`), `${JSON.stringify(replayTrace, null, 2)}\n`, 'utf8')
    artifacts.push({
      ref: refs.replay_ref,
      kind: 'replay_trace',
      label: `CUA replay ${runId}`,
      mimeType: 'application/json',
    })
  }

  if (Array.isArray(verifierTrace) && verifierTrace.length > 0 && refs.verifier_ref) {
    await writeFile(path.join(root, 'verifier', `${runId}.json`), `${JSON.stringify(verifierTrace, null, 2)}\n`, 'utf8')
    artifacts.push({
      ref: refs.verifier_ref,
      kind: 'verifier_trace',
      label: `CUA verifier ${runId}`,
      mimeType: 'application/json',
    })
  }

  return {
    refs,
    artifacts,
    artifactsRoot: defaultArtifactsRoot(artifactsRoot),
  }
}
