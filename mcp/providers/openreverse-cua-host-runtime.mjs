import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from './local-filesystem-provider.mjs'
import { runWindowsBootstrapProcess } from './windows-bootstrap-process.mjs'

const execFileAsync = promisify(execFile)

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const defaultScriptsRoot = path.join(repoRoot, 'windows', 'cua-host', 'scripts')
const defaultHostRoot = path.resolve(defaultScriptsRoot, '..')
const defaultWindowsStageName = ['OpenReverse', 'openreverse-cua-host-runtime']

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
    if (!trimmed) {
      continue
    }
    const pivot = trimmed.indexOf('=')
    if (pivot <= 0) {
      continue
    }
    values.set(trimmed.slice(0, pivot), trimmed.slice(pivot + 1))
  }
  return values
}

function hasProcessId(health) {
  if (!health || typeof health !== 'object') {
    return false
  }

  const parsed = Number.parseInt(String(health.process_id ?? health.processId ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0
}

async function bestEffortStopHost({ endpoint, token, fetchImpl }) {
  if (!fetchImpl || !endpoint) {
    return false
  }

  try {
    const headers = { 'content-type': 'application/json' }
    if (token) {
      headers['x-openreverse-cua-host-token'] = token
    }
    const response = await fetchImpl(`${String(endpoint).replace(/\/+$/, '')}/stop`, {
      method: 'POST',
      headers,
      body: '{}',
    })
    return Boolean(response?.ok)
  } catch {
    return false
  }
}

function isWindowsPath(value = '') {
  return /^[a-zA-Z]:\\/.test(value) || /^\\\\/.test(value)
}

function isWslEnvironment(options = {}) {
  const platform = options.platform ?? process.platform
  const release = String(options.release ?? os.release()).toLowerCase()

  return platform === 'linux'
    && (release.includes('microsoft') || release.includes('wsl'))
}

function quotePowerShellLiteral(value = '') {
  return `'${String(value).replace(/'/g, "''")}'`
}

function buildPowerShellScriptCommand(scriptPath, parameters = []) {
  const parts = [`& ${quotePowerShellLiteral(scriptPath)}`]
  for (const [name, value] of parameters) {
    parts.push(`-${name}`)
    parts.push(quotePowerShellLiteral(value))
  }
  return parts.join(' ')
}

async function convertLocalPathToWindowsPath(localPath, {
  pathExecFileImpl = execFileAsync,
} = {}) {
  if (!localPath || isWindowsPath(localPath) || !String(localPath).startsWith('/')) {
    return localPath
  }

  const { stdout = '' } = await pathExecFileImpl('wslpath', ['-w', String(localPath)], {
    maxBuffer: 4 * 1024 * 1024,
  })
  const converted = String(stdout).trim()
  return converted || localPath
}

function isStagePermissionError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM'
}

function fingerprintAiConfig(apiKey) {
  if (!apiKey) {
    return null
  }
  return createHash('sha256').update(String(apiKey)).digest('hex')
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
      hostRootLocalPath: windowsPathToLocalPath(hostRoot),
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
      hostRootLocalPath: stagedHostRootLocal,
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

export function createOpenReverseCuaHostRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const spawnImpl = options.spawnImpl ?? spawn
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const pathExecFileImpl = options.pathExecFileImpl ?? execFileAsync
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const rmImpl = options.rmImpl ?? rm
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const writeFileImpl = options.writeFileImpl ?? writeFile
  const cpImpl = options.cpImpl ?? cp
  const randomUuidImpl = options.randomUuidImpl ?? randomUUID
  const hostRoot = options.hostRoot ?? defaultHostRoot
  const scriptsRoot = options.scriptsRoot ?? defaultScriptsRoot
  const startScript = options.startScript ?? path.join(scriptsRoot, 'start-openreverse-cua-host.ps1')
  const stopScript = options.stopScript ?? path.join(scriptsRoot, 'stop-openreverse-cua-host.ps1')
  const windowsTempPath = options.windowsTempPath
  const windowsStageName = options.windowsStageName ?? defaultWindowsStageName
  const defaultRuntimeRepoPath = options.runtimeRepoPath
  const defaultBrokerEndpoint = options.brokerEndpoint
  const defaultAi = options.ai ?? {}
  const defaultHostEndpoint = options.endpoint
  const pollIntervalMs = options.pollIntervalMs ?? 50
  const maxAttempts = options.maxAttempts ?? 20
  const startupCommandTimeoutMs = options.startupCommandTimeoutMs ?? 5000
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment

  return {
    async start(input = {}) {
      const isWsl = isWslEnvironmentImpl({
        platform: options.platform,
        release: options.release,
        ...input,
      })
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

      const hostEndpoint = input.endpoint ?? defaultHostEndpoint
      const brokerEndpoint = input.brokerEndpoint ?? defaultBrokerEndpoint
      const aiBaseUrl = input.ai?.baseUrl ?? defaultAi.baseUrl ?? null
      const aiApiKey = input.ai?.apiKey ?? defaultAi.apiKey ?? null
      const aiConfigFingerprint = fingerprintAiConfig(aiApiKey)
      const runtimeRepoPath = await convertLocalPathToWindowsPath(
        input.runtimeRepoPath ?? defaultRuntimeRepoPath,
        { pathExecFileImpl },
      )
      if (hostEndpoint) {
        args.push('-HostEndpoint', hostEndpoint)
      }
      if (brokerEndpoint) {
        args.push('-BrokerEndpoint', brokerEndpoint)
      }
      if (runtimeRepoPath) {
        args.push('-RuntimeRepoPath', runtimeRepoPath)
      }

      if (executionLayout.hostRootLocalPath && (aiBaseUrl || aiApiKey || aiConfigFingerprint)) {
        const launchConfigLocalPath = path.join(executionLayout.hostRootLocalPath, '.runtime', 'openreverse-cua-host-launch-config.json')
        await mkdirImpl(path.dirname(launchConfigLocalPath), { recursive: true })
        await writeFileImpl(
          launchConfigLocalPath,
          `${JSON.stringify({
            aiBaseUrl,
            aiApiKey,
            aiConfigFingerprint,
          }, null, 2)}\n`,
          'utf8',
        )
        const launchConfigWindowsPath = path.win32.join(
          executionLayout.hostRootPath,
          '.runtime',
          'openreverse-cua-host-launch-config.json',
        )
        args.push('-LaunchConfigPath', launchConfigWindowsPath)
      }

      const childEnv = {
        ...process.env,
        ...(aiBaseUrl ? { OPENREVERSE_CUA_AI_BASE_URL: aiBaseUrl } : {}),
        ...(aiApiKey ? { OPENREVERSE_CUA_AI_API_KEY: aiApiKey } : {}),
        ...(aiConfigFingerprint ? { OPENREVERSE_CUA_AI_CONFIG_FINGERPRINT: aiConfigFingerprint } : {}),
      }

      const metadataResult = isWsl
        ? await runWindowsBootstrapProcess({
          spawnImpl,
          file: powershellPath,
          args: [
            '-NoLogo',
            '-NoProfile',
            '-Command',
            buildPowerShellScriptCommand(executionLayout.startScriptPath, [
              ...(hostEndpoint ? [['HostEndpoint', hostEndpoint]] : []),
              ...(brokerEndpoint ? [['BrokerEndpoint', brokerEndpoint]] : []),
              ...(runtimeRepoPath ? [['RuntimeRepoPath', runtimeRepoPath]] : []),
              ...(args.includes('-LaunchConfigPath')
                ? [['LaunchConfigPath', args[args.indexOf('-LaunchConfigPath') + 1]]]
                : []),
            ]),
          ],
          timeoutMs: startupCommandTimeoutMs,
          label: 'OpenReverse CUA host bootstrap',
          parseReadyMetadata: ({ stdout = '' }) => {
            const metadata = parseKeyValueOutput(stdout)
            const pid = Number.parseInt(metadata.get('CUA_HOST_PID') ?? '', 10)
            const endpoint = metadata.get('CUA_HOST_ENDPOINT')
            const handleId = metadata.get('CUA_HOST_HANDLE_ID')
            const token = metadata.get('CUA_HOST_AUTH_TOKEN')
            if (!Number.isFinite(pid) || pid <= 0 || !endpoint || !handleId || !token) {
              return null
            }
            return metadata
          },
        })
        : await execFileImpl(powershellPath, args, {
          env: childEnv,
          maxBuffer: 10 * 1024 * 1024,
        })

      const { stdout = '' } = metadataResult
      const metadata = parseKeyValueOutput(stdout)
      const pid = Number.parseInt(metadata.get('CUA_HOST_PID') ?? '', 10)
      const handle = {
        endpoint: metadata.get('CUA_HOST_ENDPOINT'),
        pid: Number.isFinite(pid) ? pid : undefined,
        handleId: metadata.get('CUA_HOST_HANDLE_ID'),
        exePath: metadata.get('CUA_HOST_EXE_PATH'),
        token: metadata.get('CUA_HOST_AUTH_TOKEN'),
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
          lastError = new Error('CUA host health payload is missing process_id.')
        } catch (error) {
          lastError = error
        }
        await sleep(pollIntervalMs)
      }

      const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
      throw new Error(`CUA host health check did not pass before timeout.${detail}`)
    },

    async stop(handle = {}) {
      await bestEffortStopHost({
        endpoint: handle.endpoint,
        token: handle.token,
        fetchImpl,
      })

      const stopScriptPath = handle.stopScriptPath ?? stopScript
      const args = [
        '-NoLogo',
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        stopScriptPath,
      ]

      if (handle.handleId) {
        args.push('-HostHandleId', String(handle.handleId))
      }
      if (handle.pid) {
        args.push('-HostPid', String(handle.pid))
      }
      if (handle.endpoint) {
        args.push('-HostEndpoint', String(handle.endpoint))
      }

      await execFileImpl(powershellPath, args, {
        maxBuffer: 10 * 1024 * 1024,
      })
    },

    async healthCheck(handle = {}, _input = {}) {
      if (!fetchImpl) {
        throw new Error('A fetch implementation is required for CUA host health checks.')
      }
      if (!handle.endpoint) {
        throw new Error('CUA host handle is missing endpoint.')
      }

      const response = await fetchImpl(`${String(handle.endpoint).replace(/\/+$/, '')}/health`)
      if (!response.ok) {
        throw new Error(`CUA host health check failed with status ${response.status}`)
      }
      return response.json()
    },
  }
}
