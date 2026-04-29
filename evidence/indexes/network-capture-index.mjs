import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'

function getIndexPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, 'evidence', 'network-capture-index.jsonl')
}

function normalizeCaptureSequence(captureId) {
  const match = /^cap-(\d+)$/.exec(captureId ?? '')
  if (!match) {
    return Number.NEGATIVE_INFINITY
  }

  return Number.parseInt(match[1], 10)
}

export async function readLatestNetworkCaptureSequence({ artifactsRoot, sessionId }) {
  const latestEntry = await readLatestNetworkCaptureIndexEntry({ artifactsRoot, sessionId })
  return latestEntry ? normalizeCaptureSequence(latestEntry.captureId) : Number.NEGATIVE_INFINITY
}

function compareEntries(left, right) {
  const leftCapture = normalizeCaptureSequence(left.captureId)
  const rightCapture = normalizeCaptureSequence(right.captureId)
  if (leftCapture !== rightCapture) {
    return rightCapture - leftCapture
  }

  const leftFinished = Date.parse(left.finishedAt ?? '')
  const rightFinished = Date.parse(right.finishedAt ?? '')
  if (leftFinished !== rightFinished) {
    return rightFinished - leftFinished
  }

  return 0
}

function assertLatestEntryIsUnique(entries) {
  if (entries.length < 2) {
    return
  }

  if (compareEntries(entries[0], entries[1]) === 0) {
    throw new Error('capture_index_corrupt')
  }
}

export async function appendNetworkCaptureIndexEntry({ artifactsRoot, sessionId, entry }) {
  const filePath = getIndexPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await appendFile(filePath, `${JSON.stringify({ sessionId, ...entry })}\n`, 'utf8')
  return filePath
}

export async function readNetworkCaptureIndexEntries({ artifactsRoot, sessionId }) {
  const filePath = getIndexPath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return []
  }

  const raw = await readFile(filePath, 'utf8')
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

export async function readLatestNetworkCaptureIndexEntry({ artifactsRoot, sessionId }) {
  const entries = await readNetworkCaptureIndexEntries({ artifactsRoot, sessionId })
  if (entries.length === 0) {
    return null
  }

  const sortedEntries = [...entries].sort(compareEntries)
  assertLatestEntryIsUnique(sortedEntries)
  return sortedEntries[0]
}
