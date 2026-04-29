import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { validateSurfaceCatalogCandidateReview } from '../ledgers/ledger-contracts.mjs'

function buildReviewDirectoryPath({ artifactsRoot, targetClass, targetIdentity, targetVersion }) {
  return path.join(
    path.resolve(artifactsRoot),
    'knowledge',
    targetClass,
    targetIdentity,
    targetVersion,
    'surface-catalog-candidate-reviews',
  )
}

async function listReviewFiles(directoryPath) {
  let entries
  try {
    entries = await readdir(directoryPath, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return []
    }
    throw error
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => path.join(directoryPath, entry.name))
    .sort()
}

export async function readSurfaceCatalogCandidateReviewHistory({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
  candidateId,
}) {
  const directoryPath = buildReviewDirectoryPath({
    artifactsRoot,
    targetClass,
    targetIdentity,
    targetVersion,
  })
  const filePaths = await listReviewFiles(directoryPath)
  const allItems = await Promise.all(
    filePaths.map(async (filePath) => validateSurfaceCatalogCandidateReview(JSON.parse(await readFile(filePath, 'utf8')))),
  )
  const items = allItems
    .filter((item) => !candidateId || item.candidate_id === candidateId)
    .sort((left, right) => left.reviewed_at.localeCompare(right.reviewed_at))

  const uriSuffix = candidateId
    ? `/candidate/${candidateId}`
    : ''

  return {
    uri: `openreverse://knowledge/${targetClass}/${targetIdentity}/${targetVersion}/surface-catalog-candidate-review-history${uriSuffix}`,
    mimeType: 'application/json',
    filePath: directoryPath,
    contents: {
      target_ref: {
        target_class: targetClass,
        target_identity: targetIdentity,
        target_version: targetVersion,
      },
      candidate_id: candidateId ?? null,
      review_count: items.length,
      items,
    },
  }
}
