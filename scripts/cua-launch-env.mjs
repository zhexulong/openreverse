import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { resolveWindowsCuaRuntimeDependency } from './cua-runtime-dependency.mjs'

function parseDotEnv(content = '') {
  const values = {}
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const pivot = line.indexOf('=')
    if (pivot <= 0) {
      continue
    }
    values[line.slice(0, pivot).trim()] = line.slice(pivot + 1).trim()
  }
  return values
}

async function readDotEnvFile(envFilePath) {
  if (!envFilePath) {
    return {}
  }
  try {
    return parseDotEnv(await readFile(envFilePath, 'utf8'))
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return {}
    }
    throw error
  }
}

function firstDefinedString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

export async function resolveCuaServerLaunchConfig({ repoRoot, env = process.env } = {}) {
  const envFilePath = firstDefinedString(
    env.OPENREVERSE_CUA_ENV_FILE,
    repoRoot ? path.join(repoRoot, '.env.local') : null,
  )
  const fileEnv = await readDotEnvFile(envFilePath)
  const aiBaseUrl = firstDefinedString(
    env.OPENREVERSE_CUA_AI_BASE_URL,
    env.URL,
    env.url,
    fileEnv.OPENREVERSE_CUA_AI_BASE_URL,
    fileEnv.URL,
    fileEnv.url,
  )
  const aiApiKey = firstDefinedString(
    env.OPENREVERSE_CUA_AI_API_KEY,
    env.KEY,
    env.key,
    fileEnv.OPENREVERSE_CUA_AI_API_KEY,
    fileEnv.KEY,
    fileEnv.key,
  )
  const runtimeResolution = repoRoot
    ? await resolveWindowsCuaRuntimeDependency({ repoRoot, env })
    : {
      runtimeRepoPath: null,
      runtimeRepoWindowsPath: null,
      brokerStartScriptPath: null,
      brokerStartScriptWindowsPath: null,
      runtimePathSource: null,
      managedRuntimeRoot: null,
      managedRuntimeLocalRoot: null,
      managedRuntimeWindowsRoot: null,
      managedRuntimePath: null,
      manifestPath: null,
      manifest: null,
    }

  return {
    envFilePath,
    runtimeRepoPath: runtimeResolution.runtimeRepoPath,
    runtimeRepoWindowsPath: runtimeResolution.runtimeRepoWindowsPath ?? null,
    brokerStartScriptPath: runtimeResolution.brokerStartScriptPath ?? null,
    brokerStartScriptWindowsPath: runtimeResolution.brokerStartScriptWindowsPath ?? null,
    runtimePathSource: runtimeResolution.runtimePathSource,
    managedRuntimeRoot: runtimeResolution.managedRuntimeRoot,
    managedRuntimeLocalRoot: runtimeResolution.managedRuntimeLocalRoot ?? null,
    managedRuntimeWindowsRoot: runtimeResolution.managedRuntimeWindowsRoot ?? null,
    managedRuntimePath: runtimeResolution.managedRuntimePath,
    runtimeDependencyManifestPath: runtimeResolution.manifestPath,
    runtimeDependencyManifest: runtimeResolution.manifest,
    brokerEndpoint: firstDefinedString(
      env.OPENREVERSE_WINDOWS_CUA_BROKER_ENDPOINT,
      env.WINDOWS_BROKER_ENDPOINT,
      fileEnv.OPENREVERSE_WINDOWS_CUA_BROKER_ENDPOINT,
      fileEnv.WINDOWS_BROKER_ENDPOINT,
    ),
    ai: {
      baseUrl: aiBaseUrl,
      apiKey: aiApiKey,
    },
  }
}
