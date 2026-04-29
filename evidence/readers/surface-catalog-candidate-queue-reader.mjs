import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { validateSurfaceCatalogCandidateQueue } from '../ledgers/ledger-contracts.mjs'

function buildQueuePath({ artifactsRoot, targetClass, targetIdentity, targetVersion }) {
  return path.join(
    path.resolve(artifactsRoot),
    'knowledge',
    targetClass,
    targetIdentity,
    targetVersion,
    'surface-catalog-candidate-queue.json',
  )
}

async function readQueueFile(input) {
  const filePath = buildQueuePath(input)
  const contents = validateSurfaceCatalogCandidateQueue(JSON.parse(await readFile(filePath, 'utf8')))
  return { filePath, contents }
}

export async function readSurfaceCatalogCandidateQueue({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
}) {
  const { filePath, contents } = await readQueueFile({
    artifactsRoot,
    targetClass,
    targetIdentity,
    targetVersion,
  })

  return {
    uri: `openreverse://knowledge/${targetClass}/${targetIdentity}/${targetVersion}/surface-catalog-candidate-queue`,
    mimeType: 'application/json',
    filePath,
    contents,
  }
}

export async function readCurrentSurfaceCatalogCandidates({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
}) {
  const { filePath, contents } = await readQueueFile({
    artifactsRoot,
    targetClass,
    targetIdentity,
    targetVersion,
  })
  const items = contents.items.filter((item) => item.queue_status === 'queued' || item.queue_status === 'in_review')

  return {
    uri: `openreverse://knowledge/${targetClass}/${targetIdentity}/${targetVersion}/current-surface-catalog-candidates`,
    mimeType: 'application/json',
    filePath,
    contents: {
      target_ref: contents.target_ref,
      active_count: items.length,
      items,
    },
  }
}
