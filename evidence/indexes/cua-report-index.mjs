import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'

function getIndexPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, 'evidence', 'cua-report-index.jsonl')
}

function normalizeRunSequence(runId) {
  const match = /^run-(\d+)$/.exec(runId ?? '')
  return match ? Number.parseInt(match[1], 10) : Number.NaN
}

function compareEntries(left, right) {
  const leftRun = normalizeRunSequence(left.runId)
  const rightRun = normalizeRunSequence(right.runId)
  if (leftRun !== rightRun) {
    return rightRun - leftRun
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
    throw new Error('last_report_index_corrupt')
  }
}

export async function appendCuaReportIndexEntry({ artifactsRoot, sessionId, entry }) {
  const filePath = getIndexPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await appendFile(filePath, `${JSON.stringify({ sessionId, ...entry })}\n`, 'utf8')
  return filePath
}

export async function readCuaReportIndexEntries({ artifactsRoot, sessionId }) {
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

export async function readLatestCuaReportIndexEntry({ artifactsRoot, sessionId }) {
  const entries = await readCuaReportIndexEntries({ artifactsRoot, sessionId })
  if (entries.length === 0) {
    return null
  }

  const sortedEntries = [...entries].sort(compareEntries)
  assertLatestEntryIsUnique(sortedEntries)
  return sortedEntries[0]
}
