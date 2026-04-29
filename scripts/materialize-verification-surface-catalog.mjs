import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isDirectExecution } from './direct-execution.mjs'
import { writeVerificationSurfaceCatalog } from '../orchestration/specs/verification-surface-catalog-source.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function resolveMaterializeVerificationSurfaceCatalogOptions(options = {}) {
  const argv = Array.isArray(options.argv) ? options.argv : process.argv.slice(2)
  const resolvedRepoRoot = options.repoRoot ?? repoRoot

  let packId = null
  let specsRoot = path.join(resolvedRepoRoot, 'specs')
  let outputPath = path.join(resolvedRepoRoot, 'specs', 'catalogs', 'verification-surface-catalog.json')

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--pack') {
      packId = argv[index + 1] ?? null
      index += 1
      continue
    }
    if (token === '--specs-root') {
      specsRoot = argv[index + 1] ?? specsRoot
      index += 1
      continue
    }
    if (token === '--output') {
      outputPath = argv[index + 1] ?? outputPath
      index += 1
      continue
    }
  }

  if (!packId) {
    throw new Error('--pack is required for materialize-verification-surface-catalog')
  }

  return {
    packId,
    specsRoot,
    outputPath,
  }
}

export async function main(options = {}) {
  const resolved = resolveMaterializeVerificationSurfaceCatalogOptions(options)
  const catalog = await writeVerificationSurfaceCatalog(resolved)
  process.stdout.write(`${JSON.stringify({
    packId: resolved.packId,
    outputPath: resolved.outputPath,
    catalogId: catalog.catalog_id,
    entryCount: catalog.entries.length,
  }, null, 2)}\n`)
  return catalog
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
