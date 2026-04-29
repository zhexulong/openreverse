import { execFile, spawn } from 'node:child_process'
import { access, mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from '../mcp/providers/local-filesystem-provider.mjs'
import { runWindowsBootstrapProcess, runWindowsProcessToCompletion } from '../mcp/providers/windows-bootstrap-process.mjs'

const execFileAsync = promisify(execFile)

function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }

  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withTimeout(label, timeoutMs, operation) {
  if (!(timeoutMs > 0)) {
    return operation()
  }

  return Promise.race([
    operation(),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
    }),
  ])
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
  const value = Number.parseInt(String(health?.processId ?? ''), 10)
  return Number.isFinite(value) && value > 0
}

function psStringLiteral(value = '') {
  return `'${String(value).replace(/'/g, "''")}'`
}

function encodePowerShellCommand(command = '') {
  return Buffer.from(String(command), 'utf16le').toString('base64')
}

function localPathToWindowsPath(localPath = '') {
  const match = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(localPath)
  if (!match) {
    return null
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

function buildRunnerSource() {
  return `import http from 'node:http'

const prefix = process.argv[2]
if (!prefix) {
  throw new Error('prefix_required')
}

const prefixUrl = new URL(prefix)
let requestCount = 0

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? '/', prefix)

  if (requestUrl.pathname === '/health') {
    const payload = JSON.stringify({
      status: 'ok',
      processId: process.pid,
      requestCount,
    })
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(payload)
    return
  }

  if (requestUrl.pathname === '/shutdown') {
    const payload = JSON.stringify({
      status: 'shutting_down',
      processId: process.pid,
    })
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(payload)
    server.close(() => {
      process.exit(0)
    })
    return
  }

  requestCount += 1
  const payload = JSON.stringify({
    ok: true,
    path: requestUrl.pathname,
    method: request.method ?? 'GET',
    requestCount,
  })
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  response.end(payload)
})

server.listen(Number(prefixUrl.port), prefixUrl.hostname)
`
}

async function resolveWindowsTempPath({
  windowsTempPath,
  execFileImpl,
  spawnImpl,
  powershellPath,
  startupCommandTimeoutMs,
  useShellWrapperForWindowsInterop,
}) {
  if (windowsTempPath) {
    return windowsTempPath
  }

  const encodedCommand = encodePowerShellCommand('[System.IO.Path]::GetTempPath() | Write-Output')

  try {
    const { stdout = '' } = await execFileImpl(
      powershellPath,
      ['-NoLogo', '-NoProfile', '-EncodedCommand', encodedCommand],
      { maxBuffer: 4 * 1024 * 1024 },
    )

    return String(stdout).trim()
  } catch (error) {
    if (!useShellWrapperForWindowsInterop) {
      const mountedFallback = await discoverMountedWindowsTempPath()
      if (mountedFallback) {
        return mountedFallback
      }
      throw error
    }

    try {
      const result = await runWindowsProcessToCompletion({
        spawnImpl,
        file: powershellPath,
        args: [
          '-NoLogo',
          '-NoProfile',
          '-EncodedCommand',
          encodedCommand,
        ],
        label: 'Resolve Windows temp path',
        timeoutMs: startupCommandTimeoutMs,
        maxBuffer: 4 * 1024 * 1024,
      })

      const resolved = String(result.stdout ?? '').trim()
      if (resolved) {
        return resolved
      }
    } catch {
    }

    const mountedFallback = await discoverMountedWindowsTempPath()
    if (mountedFallback) {
      return mountedFallback
    }

    throw error
  }
}

function buildStartCommand({
  endpoint,
  nodeExecutable,
  runnerPathWindows,
  logPathWindows,
  stderrLogPathWindows,
  pollIntervalMs,
  maxAttempts,
}) {
  return `
$ErrorActionPreference = "Stop"

function Get-FreeTcpPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    return $port
}

function Resolve-OpenReverseSmokePublicHost {
    $socket = $null
    try {
        $socket = [System.Net.Sockets.Socket]::new(
            [System.Net.Sockets.AddressFamily]::InterNetwork,
            [System.Net.Sockets.SocketType]::Dgram,
            [System.Net.Sockets.ProtocolType]::Udp
        )
        $socket.Connect('1.1.1.1', 53)
        $candidate = $socket.LocalEndPoint.Address.IPAddressToString
        if (-not [string]::IsNullOrWhiteSpace($candidate) -and $candidate -notmatch '^(127\\.|169\\.254\\.)') {
            return $candidate
        }
    }
    catch {
    }
    finally {
        if ($null -ne $socket) {
            $socket.Dispose()
        }
    }

    try {
        $candidates = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
            Where-Object { $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork } |
            ForEach-Object { $_.IPAddressToString } |
            Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -notmatch '^(127\\.|169\\.254\\.)' }
        if ($candidates.Count -gt 0) {
            return $candidates[0]
        }
    }
    catch {
    }

    return $null
}

function Get-OpenReverseSmokeHealth {
    param([Parameter(Mandatory = $true)][string]$HealthEndpoint)
    try {
        return Invoke-RestMethod -Uri $HealthEndpoint -Method Get -TimeoutSec 2
    }
    catch {
        return $null
    }
}

$requestedEndpoint = ${psStringLiteral(endpoint)}
$nodeExecutable = ${psStringLiteral(nodeExecutable)}
$runnerPath = ${psStringLiteral(runnerPathWindows)}
$logPath = ${psStringLiteral(logPathWindows)}
$stderrLogPath = ${psStringLiteral(stderrLogPathWindows)}

if ([string]::IsNullOrWhiteSpace($requestedEndpoint)) {
    $publicHost = Resolve-OpenReverseSmokePublicHost
    if ([string]::IsNullOrWhiteSpace($publicHost)) {
        $publicHost = '127.0.0.1'
    }
    $requestedEndpoint = "http://\${publicHost}:$((Get-FreeTcpPort))/smoke"
}

$endpointUri = [Uri]$requestedEndpoint
$listenerHost = if ($endpointUri.Host -eq '127.0.0.1' -or $endpointUri.Host -eq 'localhost') { $endpointUri.Host } else { '0.0.0.0' }
$listenerBaseEndpoint = "$($endpointUri.Scheme)://\${listenerHost}:$($endpointUri.Port)"
$healthBaseEndpoint = "$($endpointUri.Scheme)://127.0.0.1:$($endpointUri.Port)"
$healthEndpoint = "$healthBaseEndpoint/health"
$listenerPrefix = "$listenerBaseEndpoint/"

$process = Start-Process -FilePath $nodeExecutable -ArgumentList @($runnerPath, $listenerPrefix) -WindowStyle Hidden -PassThru -RedirectStandardOutput $logPath -RedirectStandardError $stderrLogPath

$health = $null
for ($attempt = 0; $attempt -lt ${Number(maxAttempts)}; $attempt += 1) {
    Start-Sleep -Milliseconds ${Number(pollIntervalMs)}
    $health = Get-OpenReverseSmokeHealth -HealthEndpoint $healthEndpoint
    if ($null -ne $health -and $health.processId) {
        break
    }
}

if ($null -eq $health -or -not $health.processId) {
    try {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    catch {
    }

    throw "OpenReverse network smoke target did not become healthy at $healthEndpoint"
}

Write-Output "SMOKE_TARGET_PID=$([int]$health.processId)"
Write-Output "SMOKE_TARGET_ENDPOINT=$requestedEndpoint"
Write-Output "SMOKE_TARGET_HEALTH_ENDPOINT=$healthEndpoint"
Write-Output "SMOKE_TARGET_LOG_PATH=$logPath"
`
}

export function createWindowsNetworkSmokeTargetRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const spawnImpl = options.spawnImpl ?? spawn
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const writeFileImpl = options.writeFileImpl ?? writeFile
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const nodeExecutable = options.nodeExecutable ?? 'node'
  const windowsTempPath = options.windowsTempPath
  const pollIntervalMs = options.pollIntervalMs ?? 100
  const maxAttempts = options.maxAttempts ?? 20
  const startupCommandTimeoutMs = options.startupCommandTimeoutMs ?? 5000
  const useShellWrapperForWindowsInterop = options.useShellWrapperForWindowsInterop === true

  return {
    async start(input = {}) {
      const resolvedWindowsTempPath = await resolveWindowsTempPath({
        windowsTempPath,
        execFileImpl,
        spawnImpl,
        powershellPath,
        startupCommandTimeoutMs,
        useShellWrapperForWindowsInterop,
      })
      const localTempRoot = windowsPathToLocalPath(resolvedWindowsTempPath)
      if (!localTempRoot) {
        throw new Error(`Unable to map Windows temp path "${resolvedWindowsTempPath}" into the current local filesystem.`)
      }

      const runtimeRootLocal = path.posix.join(localTempRoot, 'OpenReverse', 'network-smoke-target-runtime')
      const runtimeRootWindows = path.win32.join(resolvedWindowsTempPath, 'OpenReverse', 'network-smoke-target-runtime')
      const runnerPathLocal = path.posix.join(runtimeRootLocal, 'run-openreverse-network-smoke-target.mjs')
      const runnerPathWindows = path.win32.join(runtimeRootWindows, 'run-openreverse-network-smoke-target.mjs')
      const bootstrapPathLocal = path.posix.join(runtimeRootLocal, 'start-openreverse-network-smoke-target.ps1')
      const bootstrapPathWindows = path.win32.join(runtimeRootWindows, 'start-openreverse-network-smoke-target.ps1')
      const logPathWindows = path.win32.join(runtimeRootWindows, 'openreverse-network-smoke-target.log')
      const stderrLogPathWindows = path.win32.join(runtimeRootWindows, 'openreverse-network-smoke-target.stderr.log')

      await mkdirImpl(runtimeRootLocal, { recursive: true })
      await writeFileImpl(runnerPathLocal, buildRunnerSource(), 'utf8')

      const command = buildStartCommand({
        endpoint: input.endpoint ?? '',
        nodeExecutable: input.nodeExecutable ?? nodeExecutable,
        runnerPathWindows,
        logPathWindows,
        stderrLogPathWindows,
        pollIntervalMs,
        maxAttempts,
      })
      await writeFileImpl(bootstrapPathLocal, command, 'utf8')

      const metadataResult = useShellWrapperForWindowsInterop
        ? await runWindowsBootstrapProcess({
          spawnImpl,
          file: powershellPath,
          args: [
            '-NoLogo',
            '-NoProfile',
            '-Command',
            command,
          ],
          timeoutMs: startupCommandTimeoutMs,
          label: 'Windows smoke target bootstrap',
          parseReadyMetadata: ({ stdout = '' }) => {
            const metadata = parseKeyValueOutput(stdout)
            const pid = Number.parseInt(metadata.get('SMOKE_TARGET_PID') ?? '', 10)
            const endpointValue = metadata.get('SMOKE_TARGET_ENDPOINT')
            const healthEndpointValue = metadata.get('SMOKE_TARGET_HEALTH_ENDPOINT')
            if (!Number.isFinite(pid) || pid <= 0 || !endpointValue || !healthEndpointValue) {
              return null
            }
            return metadata
          },
        })
        : await withTimeout(
          'Windows smoke target bootstrap',
          startupCommandTimeoutMs,
          async () => {
            const result = await execFileImpl(powershellPath, [
              '-NoLogo',
              '-NoProfile',
              '-Command',
              command,
            ], {
              maxBuffer: 10 * 1024 * 1024,
            })
            return {
              stdout: result.stdout ?? '',
              stderr: result.stderr ?? '',
              metadata: parseKeyValueOutput(result.stdout ?? ''),
            }
          },
        )

      const stdout = metadataResult.stdout ?? ''
      const metadata = metadataResult.metadata ?? parseKeyValueOutput(stdout)
      const pid = Number.parseInt(metadata.get('SMOKE_TARGET_PID') ?? '', 10)
      const endpoint = metadata.get('SMOKE_TARGET_ENDPOINT') ?? input.endpoint
      const healthEndpoint = metadata.get('SMOKE_TARGET_HEALTH_ENDPOINT')
      const logPath = metadata.get('SMOKE_TARGET_LOG_PATH')
      const handle = {
        pid: Number.isFinite(pid) ? pid : undefined,
        endpoint,
        healthEndpoint,
        logPath,
        stdout,
      }

      let lastError
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const health = await this.healthCheck(handle)
          if (hasProcessId(health)) {
            return { ...handle, health }
          }
          lastError = new Error('Windows smoke target health payload is missing processId.')
        } catch (error) {
          lastError = error
        }
        await sleep(pollIntervalMs)
      }

      const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
      throw new Error(`Windows smoke target health check did not pass before timeout.${detail}`)
    },

    async stop(handle = {}) {
      let shutdownError
      if (fetchImpl && handle.healthEndpoint) {
        try {
          const shutdownEndpoint = new URL('/shutdown', handle.healthEndpoint).toString()
          const response = await fetchImpl(shutdownEndpoint, {
            method: 'POST',
          })
          if (response.ok) {
            return
          }
          shutdownError = new Error(`Windows smoke target shutdown endpoint returned ${response.status}`)
        } catch (error) {
          shutdownError = error
        }
      }

      if (!handle.pid) {
        if (shutdownError) {
          throw shutdownError
        }
        return
      }

      if (useShellWrapperForWindowsInterop) {
        await runWindowsProcessToCompletion({
          spawnImpl,
          file: powershellPath,
          args: [
            '-NoLogo',
            '-NoProfile',
            '-Command',
            `Stop-Process -Id ${Number(handle.pid)} -Force -ErrorAction SilentlyContinue`,
          ],
          label: 'Windows smoke target stop',
          timeoutMs: startupCommandTimeoutMs,
          maxBuffer: 4 * 1024 * 1024,
        })
        return
      }

      const args = [
        '-NoLogo',
        '-NoProfile',
        '-EncodedCommand',
        encodePowerShellCommand(`Stop-Process -Id ${Number(handle.pid)} -Force -ErrorAction SilentlyContinue`),
      ]

      await execFileImpl(powershellPath, args, {
        maxBuffer: 4 * 1024 * 1024,
      })
    },

    async healthCheck(handle = {}) {
      if (!fetchImpl) {
        throw new Error('A fetch implementation is required for Windows smoke target health checks.')
      }
      if (!handle.healthEndpoint) {
        throw new Error('Windows smoke target handle is missing healthEndpoint.')
      }

      const response = await fetchImpl(handle.healthEndpoint)
      if (!response.ok) {
        throw new Error(`Windows smoke target health check failed with status ${response.status}`)
      }
      return response.json()
    },
  }
}
