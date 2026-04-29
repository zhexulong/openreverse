import { compileVerificationSurfaceCatalog } from '../../orchestration/specs/verification-surface-catalog-source.mjs'

export async function readVerificationSurfaceCatalog({ specsRoot, packId }) {
  const catalog = await compileVerificationSurfaceCatalog({
    specsRoot,
    packId,
  })

  return {
    uri: `openreverse://specs/verification-surface/${packId}`,
    mimeType: 'application/json',
    filePath: null,
    contents: catalog,
  }
}
