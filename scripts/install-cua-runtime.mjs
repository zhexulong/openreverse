import { execFile } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { resolveManagedCuaRuntimeRoots } from './cua-runtime-dependency.mjs'
import { isDirectExecution } from './direct-execution.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function resolveNpmCommand(platform = process.platform) {
  return platform === 'win32' ? 'npm.cmd' : 'npm'
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function fileExists(filePath, accessImpl = access) {
  try {
    await accessImpl(filePath)
    return true
  } catch {
    return false
  }
}

async function moveDirectoryIntoPlace({
  stagePath,
  runtimeRepoPath,
  mkdirImpl,
  renameImpl,
  rmImpl,
  cpImpl,
}) {
  await mkdirImpl(path.dirname(runtimeRepoPath), { recursive: true })
  await rmImpl(runtimeRepoPath, { recursive: true, force: true })

  try {
    await renameImpl(stagePath, runtimeRepoPath)
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EXDEV') {
      throw error
    }

    await cpImpl(stagePath, runtimeRepoPath, { recursive: true })
    await rmImpl(stagePath, { recursive: true, force: true })
  }
}

function renderManualInstallCommands({ targetPath, sourceRemote, pinnedRevision, platform }) {
  const npmCommand = resolveNpmCommand(platform)
  return [
    `git clone ${sourceRemote} ${targetPath}`,
    `git -C ${targetPath} checkout ${pinnedRevision}`,
    `${npmCommand} install`,
    `${npmCommand} run build`,
  ]
}

async function inspectInstalledRuntime({
  targetPath,
  manifest,
  execFileImpl,
  accessImpl,
}) {
  const runnerEntrypointPath = path.join(targetPath, manifest.layout.runner_entrypoint)
  const brokerStartScriptPath = path.join(targetPath, manifest.layout.broker_start_script)
  if (!(await fileExists(runnerEntrypointPath, accessImpl)) || !(await fileExists(brokerStartScriptPath, accessImpl))) {
    return {
      ok: false,
      reason: 'runtime_artifacts_missing',
    }
  }

  try {
    const { stdout = '' } = await execFileImpl('git', ['-C', targetPath, 'rev-parse', 'HEAD'], {
      maxBuffer: 4 * 1024 * 1024,
    })
    const revision = String(stdout).trim()
    return {
      ok: revision === manifest.source.pinned_revision,
      revision,
      reason: revision === manifest.source.pinned_revision ? 'matching_revision' : 'revision_mismatch',
    }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function installCuaRuntime(options = {}) {
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const tempRoot = options.tempRoot ?? os.tmpdir()
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const mkdtempImpl = options.mkdtempImpl ?? mkdtemp
  const renameImpl = options.renameImpl ?? rename
  const rmImpl = options.rmImpl ?? rm
  const cpImpl = options.cpImpl ?? cp
  const accessImpl = options.accessImpl ?? access

  const manifestPath = path.join(resolvedRepoRoot, 'runtime-deps', 'windows-cua-lab', 'manifest.json')
  const manifest = await readJson(manifestPath)
  const runtimeRoots = options.runtimeRoot
    ? resolveManagedCuaRuntimeRoots({
      env: {
        ...env,
        OPENREVERSE_CUA_RUNTIME_ROOT: options.runtimeRoot,
      },
      platform,
      homedirImpl: options.homedirImpl,
    })
    : resolveManagedCuaRuntimeRoots({
      env,
      platform,
      homedirImpl: options.homedirImpl,
    })
  const managedRuntimeRoot = runtimeRoots.managedRuntimeRoot
  const managedRuntimeLocalRoot = runtimeRoots.managedRuntimeLocalRoot
  const managedRuntimeWindowsRoot = runtimeRoots.managedRuntimeWindowsRoot
  const runtimeRepoPath = path.join(managedRuntimeLocalRoot, manifest.layout.install_subpath)
  const runtimeRepoWindowsPath = managedRuntimeWindowsRoot
    ? path.win32.join(managedRuntimeWindowsRoot, manifest.layout.install_subpath)
    : null
  const manualCommands = renderManualInstallCommands({
    targetPath: runtimeRepoPath,
    sourceRemote: manifest.source.git_remote,
    pinnedRevision: manifest.source.pinned_revision,
    platform,
  })

  const inspection = await inspectInstalledRuntime({
    targetPath: runtimeRepoPath,
    manifest,
    execFileImpl,
    accessImpl,
  })
  if (inspection.ok) {
    return {
      status: 'already_installed',
      runtimeRepoPath,
      runtimeRepoWindowsPath,
      managedRuntimeRoot,
      managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot,
      manifestPath,
      logs: [
        `windows-cua-lab already installed at ${runtimeRepoWindowsPath ?? runtimeRepoPath}.`,
        ...(runtimeRepoWindowsPath ? [`Local mount path: ${runtimeRepoPath}`] : []),
        `Pinned revision ${manifest.source.pinned_revision} is already present.`,
      ],
    }
  }

  const stageRoot = await mkdtempImpl(path.join(tempRoot, 'openreverse-cua-runtime-'))
  const stagePath = path.join(stageRoot, manifest.layout.install_subpath)
  const npmCommand = resolveNpmCommand(platform)

  try {
    await execFileImpl('git', ['clone', manifest.source.git_remote, stagePath], {
      maxBuffer: 20 * 1024 * 1024,
    })
    await execFileImpl('git', ['-C', stagePath, 'checkout', manifest.source.pinned_revision], {
      maxBuffer: 20 * 1024 * 1024,
    })
    await execFileImpl(npmCommand, ['install'], {
      cwd: stagePath,
      maxBuffer: 20 * 1024 * 1024,
    })
    await execFileImpl(npmCommand, ['run', 'build'], {
      cwd: stagePath,
      maxBuffer: 20 * 1024 * 1024,
    })

    const builtEntrypointPath = path.join(stagePath, manifest.layout.runner_entrypoint)
    const brokerStartScriptPath = path.join(stagePath, manifest.layout.broker_start_script)
    if (!(await fileExists(builtEntrypointPath, accessImpl)) || !(await fileExists(brokerStartScriptPath, accessImpl))) {
      throw new Error('runtime_build_incomplete')
    }

    await moveDirectoryIntoPlace({
      stagePath,
      runtimeRepoPath,
      mkdirImpl,
      renameImpl,
      rmImpl,
      cpImpl,
    })

    return {
      status: 'installed',
      runtimeRepoPath,
      runtimeRepoWindowsPath,
      managedRuntimeRoot,
      managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot,
      manifestPath,
      logs: [
        `Installed windows-cua-lab into ${runtimeRepoWindowsPath ?? runtimeRepoPath}.`,
        ...(runtimeRepoWindowsPath ? [`Local mount path: ${runtimeRepoPath}`] : []),
        `Pinned revision: ${manifest.source.pinned_revision}`,
      ],
    }
  } catch (error) {
    return {
      status: 'manual_required',
      runtimeRepoPath,
      runtimeRepoWindowsPath,
      managedRuntimeRoot,
      managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot,
      manifestPath,
      logs: [
        `Automatic CUA runtime install failed: ${error instanceof Error ? error.message : String(error)}`,
        'Manual install commands:',
        ...manualCommands,
      ],
    }
  } finally {
    await rmImpl(stageRoot, { recursive: true, force: true }).catch(() => {})
  }
}

async function main() {
  const result = await installCuaRuntime()
  for (const line of result.logs) {
    process.stdout.write(`${line}\n`)
  }
  process.exitCode = result.status === 'manual_required' ? 1 : 0
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
