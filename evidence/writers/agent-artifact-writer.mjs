import {
  createRuntimeOwnedPathError,
  getRuntimeOwnedPathPolicy,
} from '../policies/runtime-owned-path-policy.mjs'

function normalizeRelativePath(value) {
  return String(value)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
}

function assertAgentWritablePath(relativePath) {
  const normalizedPath = normalizeRelativePath(relativePath)
  const policy = getRuntimeOwnedPathPolicy(normalizedPath)
  if (policy.blocked) {
    throw createRuntimeOwnedPathError(normalizedPath)
  }
  if (!normalizedPath.startsWith('analysis/')) {
    const error = new Error(
      `Agent-authored artifacts must be written under analysis/: ${normalizedPath}`,
    )
    error.code = 'AGENT_ARTIFACT_PATH'
    error.path = normalizedPath
    throw error
  }
  return normalizedPath
}

export function createAgentArtifactWriter({ store } = {}) {
  if (!store) {
    throw new Error('createAgentArtifactWriter requires a store')
  }

  return {
    async writeJson(relativePath, value, description = '') {
      const normalizedPath = await assertAgentWritablePath(relativePath)
      return store.writeJson(normalizedPath, value, description)
    },

    async writeText(relativePath, value, description = '') {
      const normalizedPath = await assertAgentWritablePath(relativePath)
      return store.writeText(normalizedPath, value, description)
    },

    async appendJsonl(relativePath, value, description = '') {
      const normalizedPath = await assertAgentWritablePath(relativePath)
      return store.appendJsonl(normalizedPath, value, description)
    },
  }
}
