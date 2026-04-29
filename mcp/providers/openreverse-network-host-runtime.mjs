import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from './local-filesystem-provider.mjs'
import { runWindowsBootstrapProcess, runWindowsProcessToCompletion } from './windows-bootstrap-process.mjs'
import { createWindowsNetworkWorkerClient } from './windows-network-worker-client.mjs'

const execFileAsync = promisify(execFile)

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const defaultScriptsRoot = path.join(repoRoot, 'windows', 'network-host', 'scripts')
const defaultHostRoot = path.resolve(defaultScriptsRoot, '..')
const defaultWindowsStageName = ['OpenReverse', 'openreverse-network-host-runtime']

function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseKeyValueOutput(stdout = '') {
  let decoded = stdout
  if (Buffer.isBuffer(decoded)) {
    decoded = decoded.includes(0)
      ? decoded.toString('utf16le')
      : decoded.toString('utf8')
  }

  const normalizedOutput = String(decoded)
    .replace(/^\uFEFF/, '')
    .replace(/\u0000/g, '')

  const values = new Map()
  for (const line of normalizedOutput.split(/\r?\n/)) {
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

function hasReadyHealth(health) {
  if (!health || typeof health !== 'object') {
    return false
  }

  const rawProcessId = health.processId
  const parsedProcessId = Number.parseInt(String(rawProcessId ?? ''), 10)
  const workerId = typeof health.workerId === 'string' ? health.workerId.trim() : ''
  return Number.isFinite(parsedProcessId) && parsedProcessId > 0 && Boolean(workerId)
}

function isWslEnvironment(options = {}) {
  const platform = options.platform ?? process.platform
  const release = String(options.release ?? os.release()).toLowerCase()

  return platform === 'linux'
    && (release.includes('microsoft') || release.includes('wsl'))
}

function isWindowsPath(value = '') {
  return /^[a-zA-Z]:\\/.test(value) || /^\\\\/.test(value)
}

function localPathToWindowsPath(localPath = '') {
  const match = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(localPath)
  if (!match) {
    return undefined
  }

  return `${match[1].toUpperCase()}:\\${match[2].replace(/\//g, '\\')}`
}

async function discoverMountedWindowsTempPath() {
  const usersRoot = '/mnt/c/Users'
  const entries = await readdir(usersRoot, { withFileTypes: true })

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue
    }

    const candidateLocalPath = path.posix.join(usersRoot, entry.name, 'AppData', 'Local', 'Temp')
    try {
      await access(candidateLocalPath)
      const candidateWindowsPath = localPathToWindowsPath(candidateLocalPath)
      if (candidateWindowsPath) {
        return candidateWindowsPath
      }
    } catch {
    }
  }

  return null
}

export async function discoverWslNetworkingMode() {
  const usersRoot = '/mnt/c/Users'

  try {
    const entries = await readdir(usersRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue
      }

      const candidateConfigPath = path.posix.join(usersRoot, entry.name, '.wslconfig')
      try {
        const content = await accessAndRead(candidateConfigPath)
        const match = /^\s*networkingMode\s*=\s*([^\s#;]+)/im.exec(content)
        if (match?.[1]) {
          return match[1].trim().toLowerCase()
        }
      } catch {
      }
    }
  } catch {
  }

  return null
}

async function discoverWslWindowsHostCandidates() {
  try {
    const resolvConf = await accessAndRead('/etc/resolv.conf')
    const candidates = []
    for (const line of resolvConf.split(/\r?\n/)) {
      const match = /^\s*nameserver\s+([^\s#]+)/i.exec(line)
      if (match?.[1]) {
        candidates.push(match[1].trim())
      }
    }
    return [...new Set(candidates.filter(Boolean))]
  } catch {
    return []
  }
}

async function accessAndRead(filePath) {
  await access(filePath)
  return readFile(filePath, 'utf8')
}

function isLoopbackHost(hostname = '') {
  const normalized = String(hostname).trim().toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost'
}

function buildEndpointWithHost(endpoint, host) {
  const url = new URL(endpoint)
  url.hostname = host
  return url.toString().replace(/\/$/, '')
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

function encodePowerShellCommand(command) {
  return Buffer.from(String(command), 'utf16le').toString('base64')
}

function isLocalCaptureBootstrap(input = {}) {
  return input.scope?.captureLane === 'local'
}

function buildElevatedHostChildScript({
  commandText,
  metadataPathWindows,
}) {
  return `
$ErrorActionPreference = "Stop"

$metadataPath = ${quotePowerShellLiteral(metadataPathWindows)}

if (Test-Path -LiteralPath $metadataPath) {
    Remove-Item -LiteralPath $metadataPath -Force -ErrorAction SilentlyContinue
}

& {
    ${commandText}
} 2>&1 | Tee-Object -FilePath $metadataPath

exit $LASTEXITCODE
`
}

function buildElevatedHostParentScript({
  childScriptPathWindows,
  metadataPathWindows,
  pollIntervalMs,
  maxAttempts,
}) {
  return `
$ErrorActionPreference = "Stop"

function Test-OpenReverseIsElevated {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

$childScriptPath = ${quotePowerShellLiteral(childScriptPathWindows)}
$metadataPath = ${quotePowerShellLiteral(metadataPathWindows)}
$pollIntervalMs = ${Number(pollIntervalMs)}
$maxAttempts = ${Number(maxAttempts)}
$exitCode = 1
$metadataReady = $false

function Test-OpenReverseWorkerMetadataReady {
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) {
        return $false
    }

    try {
        $content = Get-Content -LiteralPath $Path -Raw
    }
    catch {
        return $false
    }

    return $content -match "NETWORK_WORKER_PID="
        -and $content -match "NETWORK_WORKER_ENDPOINT="
        -and $content -match "NETWORK_WORKER_ID="
        -and $content -match "NETWORK_WORKER_TOKEN="
}

if (Test-Path -LiteralPath $metadataPath) {
    Remove-Item -LiteralPath $metadataPath -Force -ErrorAction SilentlyContinue
}

if (Test-OpenReverseIsElevated) {
    & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $childScriptPath
    $exitCode = $LASTEXITCODE
    $metadataReady = Test-OpenReverseWorkerMetadataReady -Path $metadataPath
}
else {
    $process = Start-Process -FilePath "powershell.exe" -Verb RunAs -PassThru -ArgumentList @(
        "-NoLogo",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        $childScriptPath
    )

    for ($attempt = 0; $attempt -lt $maxAttempts; $attempt += 1) {
        Start-Sleep -Milliseconds $pollIntervalMs

        if (Test-OpenReverseWorkerMetadataReady -Path $metadataPath) {
            $metadataReady = $true
            break
        }

        try {
            if ($process.HasExited) {
                $exitCode = $process.ExitCode
                break
            }
        }
        catch {
        }
    }

    if (-not $metadataReady) {
        try {
            if ($process.HasExited) {
                $exitCode = $process.ExitCode
            }
        }
        catch {
        }
    }
}

if (-not $metadataReady) {
    throw "OpenReverse elevated bootstrap did not produce worker metadata before timeout."
}

Get-Content -LiteralPath $metadataPath -Raw
exit 0
`
}

function isStagePermissionError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM'
}

async function resolveReachableWorkerHandle({
  handle,
  input,
  fetchImpl,
  discoverWslWindowsHostCandidatesImpl,
  discoverWslNetworkingModeImpl,
  isWslEnvironmentImpl,
}) {
  const endpoint = String(handle.endpoint ?? '').trim()
  if (!endpoint) {
    return { handle, reachabilityCandidates: [] }
  }

  const normalizedEndpoint = endpoint.replace(/\/+$/, '')
  const url = new URL(normalizedEndpoint)
  if (!isWslEnvironmentImpl(input) || !isLoopbackHost(url.hostname)) {
    return { handle: { ...handle, endpoint: normalizedEndpoint }, reachabilityCandidates: [normalizedEndpoint] }
  }

  const wslNetworkingMode = await discoverWslNetworkingModeImpl()
  const candidateHosts = await discoverWslWindowsHostCandidatesImpl()
  const candidateEndpoints = [
    normalizedEndpoint,
    ...candidateHosts.map((host) => buildEndpointWithHost(normalizedEndpoint, host)),
  ]
  const uniqueCandidateEndpoints = [...new Set(candidateEndpoints)]
  let lastError
  let localhostError
  let fallbackReachableEndpoint

  for (const candidateEndpoint of uniqueCandidateEndpoints) {
    try {
      const client = createWindowsNetworkWorkerClient({
        endpoint: candidateEndpoint,
        token: handle.token,
        fetchImpl,
      })
      const health = await client.healthCheck()
      if (hasReadyHealth(health)) {
        if (candidateEndpoint !== normalizedEndpoint) {
          fallbackReachableEndpoint = candidateEndpoint
        }

        if (candidateEndpoint !== normalizedEndpoint && wslNetworkingMode === 'mirrored') {
          const localhostDetail = localhostError instanceof Error ? localhostError.message : 'localhost health check failed'
          throw new Error(
            `Windows network worker started at ${normalizedEndpoint}. ${fallbackReachableEndpoint} responded, but WSL mirrored networking expects localhost reachability. Tried: ${uniqueCandidateEndpoints.join(', ')}. Localhost error: ${localhostDetail}`,
          )
        }

        return {
          handle: {
            ...handle,
            endpoint: candidateEndpoint,
            health,
          },
          reachabilityCandidates: uniqueCandidateEndpoints,
        }
      }
      lastError = new Error('Network worker health payload is missing processId or workerId.')
    } catch (error) {
      if (candidateEndpoint === normalizedEndpoint) {
        localhostError = error
      }
      lastError = error
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(
    `Windows network worker started at ${normalizedEndpoint} but is not reachable from WSL. Tried: ${uniqueCandidateEndpoints.join(', ')}. Last error: ${detail}`,
  )
}

async function resolveWindowsTempPath({
  windowsTempPath,
  execFileImpl,
  powershellPath,
  discoverWindowsTempPathImpl = discoverMountedWindowsTempPath,
}) {
  if (windowsTempPath) {
    return windowsTempPath
  }

  try {
    const command = '[System.IO.Path]::GetTempPath() | Write-Output'
    const encodedCommand = Buffer.from(command, 'utf16le').toString('base64')
    const { stdout = '' } = await execFileImpl(
      powershellPath,
      ['-NoLogo', '-NoProfile', '-EncodedCommand', encodedCommand],
      { maxBuffer: 4 * 1024 * 1024 },
    )

    const resolved = String(stdout).trim()
    if (resolved) {
      return resolved
    }
  } catch {
  }

  const mountedFallback = await discoverWindowsTempPathImpl()
  if (mountedFallback) {
    return mountedFallback
  }

  throw new Error('Unable to resolve a Windows temp path for network host staging.')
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
  accessImpl = access,
  discoverWindowsTempPathImpl,
  randomUuidImpl = randomUUID,
}) {
  if (isWindowsPath(startScript)) {
      return {
        hostRootPath: hostRoot,
        hostRootLocalPath: hostRoot,
        scriptsRootPath: path.dirname(startScript),
        scriptsRootLocalPath: path.dirname(startScript),
        startScriptPath: startScript,
        stopScriptPath: stopScript,
      }
  }

  const resolvedWindowsTempPath = await resolveWindowsTempPath({
    windowsTempPath,
    execFileImpl,
    powershellPath,
    discoverWindowsTempPathImpl,
  })
  const localTempRoot = windowsPathToLocalPath(resolvedWindowsTempPath)
  if (!localTempRoot) {
    throw new Error(`Unable to map Windows temp path "${resolvedWindowsTempPath}" into the current local filesystem.`)
  }

  function buildExecutionLayout(stageName) {
    const stagedHostRootLocal = path.posix.join(localTempRoot, ...stageName)
    const stagedHostRootWindows = path.win32.join(resolvedWindowsTempPath, ...stageName)
    const stagedScriptsRootWindows = path.win32.join(stagedHostRootWindows, 'scripts')

    return {
      hostRootPath: stagedHostRootWindows,
      hostRootLocalPath: stagedHostRootLocal,
      scriptsRootPath: stagedScriptsRootWindows,
      scriptsRootLocalPath: path.posix.join(stagedHostRootLocal, 'scripts'),
      startScriptPath: path.win32.join(stagedScriptsRootWindows, path.basename(startScript)),
      stopScriptPath: path.win32.join(stagedScriptsRootWindows, path.basename(stopScript)),
    }
  }

  async function stageHostAt(stageName) {
    const executionLayout = buildExecutionLayout(stageName)
    const stagedHostParentLocal = path.posix.dirname(executionLayout.hostRootLocalPath)

    await rmImpl(executionLayout.hostRootLocalPath, { recursive: true, force: true })
    await mkdirImpl(stagedHostParentLocal, { recursive: true })
    await cpImpl(hostRoot, executionLayout.hostRootLocalPath, { recursive: true, force: true })

    return executionLayout
  }

  async function canReuseExistingStage(stageName) {
    const executionLayout = buildExecutionLayout(stageName)
    await accessImpl(path.join(executionLayout.scriptsRootLocalPath, path.basename(startScript)))
    await accessImpl(path.join(executionLayout.scriptsRootLocalPath, path.basename(stopScript)))
    return executionLayout
  }

  try {
    return await stageHostAt(windowsStageName)
  } catch (error) {
    if (!isStagePermissionError(error)) {
      throw error
    }

    try {
      return await canReuseExistingStage(windowsStageName)
    } catch {
    }

    const fallbackStageName = [
      ...windowsStageName.slice(0, -1),
      `${windowsStageName.at(-1)}-${randomUuidImpl().replace(/[^a-zA-Z0-9-]/g, '')}`,
    ]
    return stageHostAt(fallbackStageName)
  }
}

export function createOpenReverseNetworkHostRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const spawnImpl = options.spawnImpl ?? spawn
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const rmImpl = options.rmImpl ?? rm
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const cpImpl = options.cpImpl ?? cp
  const accessImpl = options.accessImpl ?? access
  const writeFileImpl = options.writeFileImpl ?? writeFile
  const discoverWindowsTempPathImpl = options.discoverWindowsTempPathImpl ?? discoverMountedWindowsTempPath
  const discoverWslWindowsHostCandidatesImpl = options.discoverWslWindowsHostCandidatesImpl ?? discoverWslWindowsHostCandidates
  const discoverWslNetworkingModeImpl = options.discoverWslNetworkingModeImpl ?? discoverWslNetworkingMode
  const randomUuidImpl = options.randomUuidImpl ?? randomUUID
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment
  const hostRoot = options.hostRoot ?? defaultHostRoot
  const scriptsRoot = options.scriptsRoot ?? defaultScriptsRoot
  const startScript = options.startScript ?? path.join(scriptsRoot, 'start-openreverse-network-host.ps1')
  const stopScript = options.stopScript ?? path.join(scriptsRoot, 'stop-openreverse-network-host.ps1')
  const windowsTempPath = options.windowsTempPath
  const windowsStageName = options.windowsStageName ?? defaultWindowsStageName
  const mitmdumpExecutable = options.mitmdumpExecutable
  const forceRestart = options.forceRestart === true
  const skipLocalElevationWrapper = options.skipLocalElevationWrapper === true
  const pollIntervalMs = options.pollIntervalMs ?? 50
  const maxAttempts = options.maxAttempts ?? 20
  const startupCommandTimeoutMs = options.startupCommandTimeoutMs ?? 5000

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
        accessImpl,
        discoverWindowsTempPathImpl,
        randomUuidImpl,
      })
      const scriptParameters = []
      const args = [
        '-NoLogo',
        '-NoProfile',
      ]

      if (input.endpoint) {
        scriptParameters.push(['WorkerEndpoint', String(input.endpoint)])
      }
      const workerToken = input.token
        ?? ((input.forceRestart === true || forceRestart === true || (input.mitmdumpExecutable ?? mitmdumpExecutable))
          ? `network-worker-${randomUUID().replace(/-/g, '')}`
          : undefined)
      if (workerToken) {
        scriptParameters.push(['WorkerToken', String(workerToken)])
      }
      if (input.mitmdumpExecutable ?? mitmdumpExecutable) {
        scriptParameters.push(['MitmdumpExecutable', String(input.mitmdumpExecutable ?? mitmdumpExecutable)])
      }
      const commandText = buildPowerShellScriptCommand(executionLayout.startScriptPath, scriptParameters)
      const shouldElevate = isLocalCaptureBootstrap(input)
        && !(input.skipLocalElevationWrapper === true || skipLocalElevationWrapper)

      const metadataResult = shouldElevate
        ? await (async () => {
          const elevatedParentPathLocal = path.join(executionLayout.scriptsRootLocalPath, 'start-openreverse-network-host-elevated-parent.ps1')
          const elevatedParentPathWindows = path.win32.join(executionLayout.scriptsRootPath, 'start-openreverse-network-host-elevated-parent.ps1')
          const elevatedChildPathLocal = path.join(executionLayout.scriptsRootLocalPath, 'start-openreverse-network-host-elevated-child.ps1')
          const elevatedChildPathWindows = path.win32.join(executionLayout.scriptsRootPath, 'start-openreverse-network-host-elevated-child.ps1')
          const elevatedMetadataPathLocal = path.join(executionLayout.hostRootLocalPath, '.runtime', 'start-openreverse-network-host-elevated.txt')
          const elevatedMetadataPathWindows = path.win32.join(executionLayout.hostRootPath, '.runtime', 'start-openreverse-network-host-elevated.txt')

          await mkdirImpl(path.dirname(elevatedMetadataPathLocal), { recursive: true })
          await writeFileImpl(elevatedChildPathLocal, buildElevatedHostChildScript({
            commandText,
            metadataPathWindows: elevatedMetadataPathWindows,
          }), 'utf8')
          await writeFileImpl(elevatedParentPathLocal, buildElevatedHostParentScript({
            childScriptPathWindows: elevatedChildPathWindows,
            metadataPathWindows: elevatedMetadataPathWindows,
            pollIntervalMs: 250,
            maxAttempts: Math.max(1, Math.ceil(30000 / 250)),
          }), 'utf8')

          if (isWsl) {
            return runWindowsProcessToCompletion({
              spawnImpl,
              file: powershellPath,
              args: [
                '-NoLogo',
                '-NoProfile',
                '-ExecutionPolicy',
                'Bypass',
                '-File',
                elevatedParentPathWindows,
              ],
              timeoutMs: Math.max(startupCommandTimeoutMs, 30000),
              label: 'Windows network host elevated bootstrap',
              maxBuffer: 10 * 1024 * 1024,
            })
          }

          return execFileImpl(powershellPath, [
            '-NoLogo',
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            elevatedParentPathWindows,
          ], {
            maxBuffer: 10 * 1024 * 1024,
          })
        })()
        : isWsl
        ? await runWindowsBootstrapProcess({
          spawnImpl,
          file: powershellPath,
          args: [
            ...args,
            '-Command',
            commandText,
          ],
          timeoutMs: startupCommandTimeoutMs,
          label: 'Windows network host bootstrap',
          parseReadyMetadata: ({ stdout = '' }) => {
            const metadata = parseKeyValueOutput(stdout)
            const pid = Number.parseInt(metadata.get('NETWORK_WORKER_PID') ?? '', 10)
            const endpointValue = metadata.get('NETWORK_WORKER_ENDPOINT')
            const workerIdValue = metadata.get('NETWORK_WORKER_ID')
            const workerTokenValue = metadata.get('NETWORK_WORKER_TOKEN')
            if (!Number.isFinite(pid) || pid <= 0 || !endpointValue || !workerIdValue || !workerTokenValue) {
              return null
            }
            return metadata
          },
        })
        : await execFileImpl(powershellPath, [
          ...args,
          '-EncodedCommand',
          encodePowerShellCommand(commandText),
        ], {
          maxBuffer: 10 * 1024 * 1024,
        })

      const stdout = metadataResult.stdout ?? ''
      const metadata = metadataResult.metadata ?? parseKeyValueOutput(stdout)
      const endpoint = metadata.get('NETWORK_WORKER_ENDPOINT') ?? input.endpoint
      const pid = Number.parseInt(metadata.get('NETWORK_WORKER_PID') ?? '', 10)
      const workerId = metadata.get('NETWORK_WORKER_ID')
      const logPath = metadata.get('NETWORK_WORKER_LOG_PATH')
      const token = metadata.get('NETWORK_WORKER_TOKEN') ?? input.token
      const handle = {
        endpoint,
        pid: Number.isFinite(pid) ? pid : undefined,
        workerId,
        logPath,
        token,
        hostRootPath: executionLayout.hostRootPath,
        startScriptPath: executionLayout.startScriptPath,
        stopScriptPath: executionLayout.stopScriptPath,
        stdout,
      }

      if (isWsl) {
        let lastReachabilityError
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          try {
            const reachable = await resolveReachableWorkerHandle({
              handle,
              input: {
                platform: options.platform,
                release: options.release,
                ...input,
              },
              fetchImpl,
              discoverWslWindowsHostCandidatesImpl,
              discoverWslNetworkingModeImpl,
              isWslEnvironmentImpl,
            })
            if (reachable.handle.health) {
              return reachable.handle
            }
            lastReachabilityError = new Error('Network worker health payload is missing processId or workerId.')
          } catch (error) {
            lastReachabilityError = error
          }

          if (attempt + 1 < maxAttempts) {
            await sleep(pollIntervalMs)
          }
        }

        if (lastReachabilityError) {
          throw lastReachabilityError
        }
      } else {
        try {
          const reachable = await resolveReachableWorkerHandle({
            handle,
            input: {
              platform: options.platform,
              release: options.release,
              ...input,
            },
            fetchImpl,
            discoverWslWindowsHostCandidatesImpl,
            discoverWslNetworkingModeImpl,
            isWslEnvironmentImpl,
          })
          if (reachable.handle.health) {
            return reachable.handle
          }
        } catch {
        }
      }

      let lastError
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const health = await this.healthCheck(handle, input)
          if (hasReadyHealth(health)) {
            return { ...handle, health }
          }
          lastError = new Error('Network worker health payload is missing processId or workerId.')
        } catch (error) {
          lastError = error
        }
        await sleep(pollIntervalMs)
      }

      const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
      throw new Error(`Network worker health check did not pass before timeout.${detail}`)
    },

    async stop(handle = {}) {
      const stopScriptPath = handle.stopScriptPath ?? stopScript
      const args = [
        '-NoLogo',
        '-NoProfile',
        '-EncodedCommand',
      ]
      const scriptParameters = []

      if (handle.pid) {
        scriptParameters.push(['WorkerPid', String(handle.pid)])
      }
      if (handle.endpoint) {
        scriptParameters.push(['WorkerEndpoint', String(handle.endpoint)])
      }
      if (handle.workerId) {
        scriptParameters.push(['WorkerId', String(handle.workerId)])
      }
      const encodedCommand = encodePowerShellCommand(buildPowerShellScriptCommand(stopScriptPath, scriptParameters))

      const isWsl = isWslEnvironmentImpl({
        platform: options.platform,
        release: options.release,
      })
      if (isWsl) {
        await runWindowsProcessToCompletion({
          spawnImpl,
          file: powershellPath,
          args: [
            '-NoLogo',
            '-NoProfile',
            '-Command',
            buildPowerShellScriptCommand(stopScriptPath, scriptParameters),
          ],
          label: 'Windows network host stop',
          timeoutMs: startupCommandTimeoutMs,
          maxBuffer: 10 * 1024 * 1024,
        })
        return
      }

      args.push(encodedCommand)

      await execFileImpl(powershellPath, args, {
        maxBuffer: 10 * 1024 * 1024,
      })
    },

    async healthCheck(handle = {}, _input = {}) {
      const client = createWindowsNetworkWorkerClient({
        endpoint: handle.endpoint,
        token: handle.token,
        fetchImpl,
      })
      return client.healthCheck()
    },
  }
}
