import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from './local-filesystem-provider.mjs'

const execFileAsync = promisify(execFile)

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const defaultScriptsRoot = path.join(repoRoot, 'windows', 'uia-host', 'scripts')
const defaultHostRoot = path.resolve(defaultScriptsRoot, '..')
const defaultWindowsStageName = ['OpenReverse', 'openreverse-uia-host-runtime']

function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseKeyValueOutput(stdout = '') {
  const values = new Map()
  for (const line of String(stdout).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const pivot = trimmed.indexOf('=')
    if (pivot <= 0) continue
    values.set(trimmed.slice(0, pivot), trimmed.slice(pivot + 1))
  }
  return values
}

function hasProcessId(health) {
  if (!health || typeof health !== 'object') {
    return false
  }

  const rawValue = health.processId
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return false
  }

  const parsed = Number.parseInt(String(rawValue), 10)
  return Number.isFinite(parsed) && parsed > 0
}

function isWindowsPath(value = '') {
  return /^[a-zA-Z]:\\/.test(value) || /^\\\\/.test(value)
}

function isStagePermissionError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM'
}

async function resolveWindowsTempPath({
  windowsTempPath,
  execFileImpl,
  powershellPath,
}) {
  if (windowsTempPath) {
    return windowsTempPath
  }

  const { stdout = '' } = await execFileImpl(
    powershellPath,
    ['-NoLogo', '-NoProfile', '-Command', '[System.IO.Path]::GetTempPath()'],
    { maxBuffer: 4 * 1024 * 1024 },
  )

  return String(stdout).trim()
}

async function resolveExecutionLayout({
  hostRoot,
  startScript,
  stopScript,
  windowsTempPath,
  windowsStageName = defaultWindowsStageName,
  execFileImpl,
  powershellPath,
  rmImpl,
  mkdirImpl,
  cpImpl,
  randomUuidImpl,
}) {
  if (isWindowsPath(startScript)) {
    return {
      hostRootPath: hostRoot,
      startScriptPath: startScript,
      stopScriptPath: stopScript,
    }
  }

  const resolvedWindowsTempPath = await resolveWindowsTempPath({
    windowsTempPath,
    execFileImpl,
    powershellPath,
  })
  const localTempRoot = windowsPathToLocalPath(resolvedWindowsTempPath)
  if (!localTempRoot) {
    throw new Error(`Unable to map Windows temp path "${resolvedWindowsTempPath}" into the current local filesystem.`)
  }

  async function stageHostAt(stageName) {
    const stagedHostRootLocal = path.posix.join(localTempRoot, ...stageName)
    const stagedHostParentLocal = path.posix.dirname(stagedHostRootLocal)
    const stagedHostRootWindows = path.win32.join(resolvedWindowsTempPath, ...stageName)
    const stagedScriptsRootWindows = path.win32.join(stagedHostRootWindows, 'scripts')

    await rmImpl(stagedHostRootLocal, { recursive: true, force: true })
    await mkdirImpl(stagedHostParentLocal, { recursive: true })
    await cpImpl(hostRoot, stagedHostRootLocal, { recursive: true, force: true })

    return {
      hostRootPath: stagedHostRootWindows,
      startScriptPath: path.win32.join(stagedScriptsRootWindows, path.basename(startScript)),
      stopScriptPath: path.win32.join(stagedScriptsRootWindows, path.basename(stopScript)),
    }
  }

  try {
    return await stageHostAt(windowsStageName)
  } catch (error) {
    if (!isStagePermissionError(error)) {
      throw error
    }

    const fallbackStageName = [
      ...windowsStageName.slice(0, -1),
      `${windowsStageName.at(-1)}-${randomUuidImpl().replace(/[^a-zA-Z0-9-]/g, '')}`,
    ]
    return stageHostAt(fallbackStageName)
  }
}

export function createOpenReverseUiaHostRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const rmImpl = options.rmImpl ?? rm
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const cpImpl = options.cpImpl ?? cp
  const randomUuidImpl = options.randomUuidImpl ?? randomUUID
  const hostRoot = options.hostRoot ?? defaultHostRoot
  const scriptsRoot = options.scriptsRoot ?? defaultScriptsRoot
  const startScript = options.startScript ?? path.join(scriptsRoot, 'start-openreverse-uia-host.ps1')
  const stopScript = options.stopScript ?? path.join(scriptsRoot, 'stop-openreverse-uia-host.ps1')
  const windowsTempPath = options.windowsTempPath
  const windowsStageName = options.windowsStageName ?? defaultWindowsStageName
  const pollIntervalMs = options.pollIntervalMs ?? 50
  const maxAttempts = options.maxAttempts ?? 20

  return {
    async start(input = {}) {
      const executionLayout = await resolveExecutionLayout({
        hostRoot,
        startScript,
        stopScript,
        windowsTempPath,
        windowsStageName,
        execFileImpl,
        powershellPath,
        rmImpl,
        mkdirImpl,
        cpImpl,
        randomUuidImpl,
      })
      const args = [
        '-NoLogo',
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        executionLayout.startScriptPath,
      ]

      if (input.endpoint) {
        args.push('-BrokerEndpoint', input.endpoint)
      }

      const { stdout = '' } = await execFileImpl(powershellPath, args, {
        maxBuffer: 10 * 1024 * 1024,
      })

      const metadata = parseKeyValueOutput(stdout)
      const endpoint = metadata.get('BROKER_ENDPOINT') ?? input.endpoint
      const pid = Number.parseInt(metadata.get('BROKER_PID') ?? '', 10)
      const exePath = metadata.get('BROKER_EXE_PATH')
      const handle = {
        endpoint,
        pid: Number.isFinite(pid) ? pid : undefined,
        exePath,
        hostRootPath: executionLayout.hostRootPath,
        startScriptPath: executionLayout.startScriptPath,
        stopScriptPath: executionLayout.stopScriptPath,
        stdout,
      }

      let lastError
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const health = await this.healthCheck(handle, input)
          if (hasProcessId(health)) {
            return { ...handle, health }
          }
          lastError = new Error('UIA host health payload is missing processId.')
        } catch (error) {
          lastError = error
        }
        await sleep(pollIntervalMs)
      }

      const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
      throw new Error(`UIA host health check did not pass before timeout.${detail}`)
    },

    async stop(handle = {}) {
      const stopScriptPath = handle.stopScriptPath ?? stopScript
      const args = [
        '-NoLogo',
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        stopScriptPath,
      ]

      if (handle.pid) {
        args.push('-BrokerPid', String(handle.pid))
      }
      if (handle.endpoint) {
        args.push('-BrokerEndpoint', String(handle.endpoint))
      }

      await execFileImpl(powershellPath, args, {
        maxBuffer: 10 * 1024 * 1024,
      })
    },

    async healthCheck(handle = {}, _input = {}) {
      if (!fetchImpl) {
        throw new Error('A fetch implementation is required for UIA host health checks.')
      }
      if (!handle.endpoint) {
        throw new Error('UIA host handle is missing endpoint.')
      }

      const response = await fetchImpl(`${handle.endpoint}/health`)
      if (!response.ok) {
        throw new Error(`UIA host health check failed with status ${response.status}`)
      }
      return response.json()
    },
  }
}
