import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

function isWindowsPath(value = '') {
  return /^[a-zA-Z]:\\/.test(value) || /^\\\\/.test(value)
}

function windowsPathToLocalPath(windowsPath) {
  const match = /^([a-zA-Z]):\\(.*)$/.exec(windowsPath)
  if (!match) return undefined
  const drive = match[1].toLowerCase()
  const rest = match[2].replace(/\\/g, '/')
  return `/mnt/${drive}/${rest}`
}

function joinWindowsPath(rootPath, subpath) {
  return path.win32.join(rootPath, ...String(subpath).split(/[\\/]+/).filter(Boolean))
}

export function resolveDefaultManagedCuaRuntimeRoot({
  env = process.env,
  platform = process.platform,
  homedirImpl = os.homedir,
} = {}) {
  if (typeof env.OPENREVERSE_CUA_RUNTIME_ROOT === 'string' && env.OPENREVERSE_CUA_RUNTIME_ROOT.trim()) {
    return env.OPENREVERSE_CUA_RUNTIME_ROOT.trim()
  }

  if (platform === 'win32' && typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()) {
    return path.join(env.LOCALAPPDATA.trim(), 'OpenReverse', 'runtime-deps')
  }

  if (typeof env.XDG_CACHE_HOME === 'string' && env.XDG_CACHE_HOME.trim()) {
    return path.join(env.XDG_CACHE_HOME.trim(), 'openreverse', 'runtime-deps')
  }

  if (typeof env.HOME === 'string' && env.HOME.trim()) {
    return path.join(env.HOME.trim(), '.cache', 'openreverse', 'runtime-deps')
  }

  return path.join(homedirImpl(), '.cache', 'openreverse', 'runtime-deps')
}

export function resolveManagedCuaRuntimeRoots({
  env = process.env,
  platform = process.platform,
  homedirImpl = os.homedir,
} = {}) {
  const managedRuntimeRoot = resolveDefaultManagedCuaRuntimeRoot({
    env,
    platform,
    homedirImpl,
  })
  const managedRuntimeWindowsRoot = isWindowsPath(managedRuntimeRoot)
    ? managedRuntimeRoot
    : null
  const managedRuntimeLocalRoot = platform !== 'win32' && managedRuntimeWindowsRoot
    ? (windowsPathToLocalPath(managedRuntimeWindowsRoot) ?? managedRuntimeRoot)
    : managedRuntimeRoot

  return {
    managedRuntimeRoot,
    managedRuntimeLocalRoot,
    managedRuntimeWindowsRoot,
  }
}

export async function resolveWindowsCuaRuntimeDependency({
  repoRoot,
  env = process.env,
  platform = process.platform,
  homedirImpl = os.homedir,
  existsImpl = existsSync,
} = {}) {
  if (!repoRoot) {
    throw new Error('resolveWindowsCuaRuntimeDependency requires repoRoot.')
  }

  const manifestPath = path.join(repoRoot, 'runtime-deps', 'windows-cua-lab', 'manifest.json')
  const manifest = await readJson(manifestPath)
  const installSubpath = manifest?.layout?.install_subpath
  const brokerStartScriptSubpath = manifest?.layout?.broker_start_script ?? null

  if (typeof installSubpath !== 'string' || !installSubpath.trim()) {
    throw new Error(`Invalid windows-cua-lab runtime dependency manifest at ${manifestPath}: missing layout.install_subpath.`)
  }

  const explicitRepoOverride = typeof env.OPENREVERSE_WINDOWS_CUA_REPO === 'string'
    ? env.OPENREVERSE_WINDOWS_CUA_REPO.trim()
    : ''
  const explicitManagedRoot = typeof env.OPENREVERSE_CUA_RUNTIME_ROOT === 'string'
    ? env.OPENREVERSE_CUA_RUNTIME_ROOT.trim()
    : ''
  const {
    managedRuntimeRoot,
    managedRuntimeLocalRoot,
    managedRuntimeWindowsRoot,
  } = resolveManagedCuaRuntimeRoots({
    env,
    platform,
    homedirImpl,
  })
  const managedRuntimePath = path.join(managedRuntimeLocalRoot, installSubpath)
  const runtimeRepoWindowsPath = managedRuntimeWindowsRoot
    ? joinWindowsPath(managedRuntimeWindowsRoot, installSubpath)
    : null
  const brokerStartScriptPath = typeof brokerStartScriptSubpath === 'string' && brokerStartScriptSubpath.trim()
    ? path.join(managedRuntimePath, brokerStartScriptSubpath)
    : null
  const brokerStartScriptWindowsPath = runtimeRepoWindowsPath && typeof brokerStartScriptSubpath === 'string' && brokerStartScriptSubpath.trim()
    ? joinWindowsPath(runtimeRepoWindowsPath, brokerStartScriptSubpath)
    : null
  const legacyRuntimeRepoPath = path.join(repoRoot, 'windows-cua-lab')

  if (explicitRepoOverride) {
    const explicitRepoWindowsPath = isWindowsPath(explicitRepoOverride) ? explicitRepoOverride : null
    return {
      manifestPath,
      manifest,
      managedRuntimeRoot: explicitManagedRoot || null,
      managedRuntimeLocalRoot: explicitManagedRoot ? managedRuntimeLocalRoot : null,
      managedRuntimeWindowsRoot: explicitManagedRoot ? managedRuntimeWindowsRoot : null,
      managedRuntimePath: null,
      legacyRuntimeRepoPath,
      runtimeRepoPath: explicitRepoOverride,
      runtimeRepoWindowsPath: explicitRepoWindowsPath,
      brokerStartScriptPath: typeof brokerStartScriptSubpath === 'string' && brokerStartScriptSubpath.trim()
        ? path.join(explicitRepoOverride, brokerStartScriptSubpath)
        : null,
      brokerStartScriptWindowsPath: explicitRepoWindowsPath && typeof brokerStartScriptSubpath === 'string' && brokerStartScriptSubpath.trim()
        ? joinWindowsPath(explicitRepoWindowsPath, brokerStartScriptSubpath)
        : null,
      runtimePathSource: 'explicit_repo_override',
    }
  }

  if (explicitManagedRoot) {
    return {
      manifestPath,
      manifest,
      managedRuntimeRoot,
      managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot,
      managedRuntimePath,
      legacyRuntimeRepoPath,
      runtimeRepoPath: managedRuntimePath,
      runtimeRepoWindowsPath,
      brokerStartScriptPath,
      brokerStartScriptWindowsPath,
      runtimePathSource: 'configured_managed_runtime_root',
    }
  }

  if (existsImpl(legacyRuntimeRepoPath) && !existsImpl(managedRuntimePath)) {
    return {
      manifestPath,
      manifest,
      managedRuntimeRoot,
      managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot,
      managedRuntimePath,
      legacyRuntimeRepoPath,
      runtimeRepoPath: legacyRuntimeRepoPath,
      runtimeRepoWindowsPath: null,
      brokerStartScriptPath: typeof brokerStartScriptSubpath === 'string' && brokerStartScriptSubpath.trim()
        ? path.join(legacyRuntimeRepoPath, brokerStartScriptSubpath)
        : null,
      brokerStartScriptWindowsPath: null,
      runtimePathSource: 'legacy_repo_checkout',
    }
  }

  return {
    manifestPath,
    manifest,
    managedRuntimeRoot,
    managedRuntimeLocalRoot,
    managedRuntimeWindowsRoot,
    managedRuntimePath,
    legacyRuntimeRepoPath,
    runtimeRepoPath: managedRuntimePath,
    runtimeRepoWindowsPath,
    brokerStartScriptPath,
    brokerStartScriptWindowsPath,
    runtimePathSource: 'default_managed_runtime_root',
  }
}
