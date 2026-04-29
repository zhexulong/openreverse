import { compileWorkflowFamilyContract } from '../../orchestration/specs/workflow-family-contract-source.mjs'

export async function readWorkflowFamilyContract({ specsRoot, packId }) {
  const contract = await compileWorkflowFamilyContract({
    specsRoot,
    packId,
  })

  return {
    uri: `openreverse://specs/workflow-family/${packId}`,
    mimeType: 'application/json',
    filePath: null,
    contents: contract,
  }
}
