import { execFile, spawn } from 'node:child_process'
import { access, mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from './local-filesystem-provider.mjs'
import { runWindowsBootstrapProcess, runWindowsProcessToCompletion } from './windows-bootstrap-process.mjs'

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
  return `import { spawn as spawnChild } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'

const prefix = process.argv[2]
if (!prefix) {
  throw new Error('prefix_required')
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) {
    chunks.push(chunk)
  }

  const body = Buffer.concat(chunks).toString('utf8')
  if (!body) {
    return {}
  }
  return JSON.parse(body)
}

function psSingleQuoted(value) {
  return "'" + String(value).replace(/'/g, "''") + "'"
}

async function postSmokeRequest(targetUrl) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl)
    const transport = target.protocol === 'https:' ? https : http
    const body = JSON.stringify({ smoke: true })

    const request = transport.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => {
        chunks.push(chunk)
      })
      response.on('end', () => {
        resolve({
          statusCode: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })

    request.on('error', reject)
    request.write(body)
    request.end()
  })
}

async function dispatchChildOwnedHttpRequest(targetUrl) {
  return new Promise((resolve, reject) => {
    const childScript = String.raw\`import http from 'node:http'
import https from 'node:https'

const target = new URL(process.argv[1])
const transport = target.protocol === 'https:' ? https : http
const body = JSON.stringify({ smoke: true, ownership: 'child_process' })

const request = transport.request({
  protocol: target.protocol,
  hostname: target.hostname,
  port: target.port || (target.protocol === 'https:' ? 443 : 80),
  path: target.pathname + target.search,
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  },
}, (response) => {
  const chunks = []
  response.on('data', (chunk) => {
    chunks.push(chunk)
  })
  response.on('end', () => {
    process.stdout.write(JSON.stringify({
      statusCode: response.statusCode ?? 0,
      body: Buffer.concat(chunks).toString('utf8'),
    }))
  })
})

request.on('error', (error) => {
  process.stderr.write(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
request.end(body)
\`

    const child = spawnChild(process.execPath, [
      '--input-type=module',
      '-e',
      childScript,
      targetUrl,
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const stdoutChunks = []
    const stderrChunks = []
    child.stdout.on('data', (chunk) => {
      stdoutChunks.push(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderrChunks.push(chunk)
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim()
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      if (code !== 0) {
        reject(new Error(stderr || 'Child-owned HTTP dispatch exited with code ' + String(code ?? 'unknown') + '.'))
        return
      }

      try {
        const payload = stdout ? JSON.parse(stdout) : {}
        resolve({
          ...payload,
          childProcessId: child.pid,
        })
      } catch (error) {
        reject(error)
      }
    })
  })
}

async function dispatchRawTcpRequest(input = {}) {
  const targetHost = String(input.targetHost ?? '').trim()
  const targetPort = Number.parseInt(String(input.targetPort ?? ''), 10)
  const connectDelayMs = Math.max(0, Number.parseInt(String(input.connectDelayMs ?? 0), 10) || 0)
  const closeDelayMs = Math.max(0, Number.parseInt(String(input.closeDelayMs ?? 0), 10) || 0)
  const socketTimeoutMs = Math.max(1, Number.parseInt(String(input.socketTimeoutMs ?? 10000), 10) || 10000)

  if (!targetHost || !Number.isFinite(targetPort) || targetPort <= 0) {
    throw new Error('targetHost and targetPort are required for raw TCP dispatch.')
  }

  return new Promise((resolve, reject) => {
    let socket = null
    let closed = false
    let bytesRead = 0
    let preview = ''

    const settleResolve = (value) => {
      if (closed) {
        return
      }
      closed = true
      resolve(value)
    }

    const settleReject = (error) => {
      if (closed) {
        return
      }
      closed = true
      reject(error)
    }

    const openSocket = () => {
      socket = net.createConnection({
        host: targetHost,
        port: targetPort,
      })

      socket.setTimeout(socketTimeoutMs)

      socket.on('data', (chunk) => {
        bytesRead += chunk.length
        if (!preview) {
          preview = chunk.toString('utf8')
        }

        setTimeout(() => {
          socket.end()
        }, closeDelayMs)
      })

      socket.on('timeout', () => {
        socket.destroy(new Error('socket timeout'))
      })

      socket.on('error', settleReject)
      socket.on('close', () => {
        settleResolve({
          protocol: 'tcp',
          targetHost,
          targetPort,
          bytesRead,
          preview,
        })
      })
    }

    setTimeout(openSocket, connectDelayMs)
  })
}

const prefixUrl = new URL(prefix)
let dispatchCount = 0
let lastTargetUrl = null
let lastDispatchMode = null

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? '/', prefix)

  if (requestUrl.pathname === '/health') {
    const payload = JSON.stringify({
      status: 'ok',
      processId: process.pid,
      processName: path.basename(process.execPath),
      dispatchCount,
      lastTargetUrl,
      lastDispatchMode,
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

  if (requestUrl.pathname === '/dispatch') {
    try {
      const payload = await readJson(request)
      const targetUrl = String(payload.targetUrl ?? '').trim()
      const targetHost = String(payload.targetHost ?? '').trim()
      const targetPort = Number.parseInt(String(payload.targetPort ?? ''), 10)
      const dispatchMode = String(payload.dispatchMode ?? '').trim()

      if (!targetUrl && (!targetHost || !Number.isFinite(targetPort) || targetPort <= 0)) {
        response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
        response.end(JSON.stringify({
          status: 'error',
          processId: process.pid,
          processName: path.basename(process.execPath),
          message: 'targetUrl or targetHost/targetPort is required.',
        }))
        return
      }

      const dispatched = targetUrl
        ? (dispatchMode === 'child_owned_http'
            ? await dispatchChildOwnedHttpRequest(targetUrl)
            : await postSmokeRequest(targetUrl))
        : await dispatchRawTcpRequest(payload)
      dispatchCount += 1
      lastTargetUrl = targetUrl
      lastDispatchMode = dispatchMode || (targetUrl ? 'in_process_http' : 'raw_tcp')
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({
        status: 'ok',
        processId: process.pid,
        processName: path.basename(process.execPath),
        dispatchCount,
        lastTargetUrl,
        dispatchMode: lastDispatchMode,
        responseStatus: dispatched.statusCode,
        childProcessId: dispatched.childProcessId ?? null,
      }))
      return
    } catch (error) {
      response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({
        status: 'error',
        processId: process.pid,
        processName: path.basename(process.execPath),
        dispatchCount,
        message: error instanceof Error ? error.message : String(error),
      }))
      return
    }
  }

  response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify({
    status: 'not_found',
    processId: process.pid,
    processName: path.basename(process.execPath),
  }))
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
  processName,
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

function Get-OpenReverseSmokeRequesterHealth {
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
$requestedProcessName = ${psStringLiteral(processName)}
$runnerPath = ${psStringLiteral(runnerPathWindows)}
$logPath = ${psStringLiteral(logPathWindows)}
$stderrLogPath = ${psStringLiteral(stderrLogPathWindows)}

$resolvedNodeExecutable = $nodeExecutable
try {
    $command = Get-Command $nodeExecutable -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $command -and -not [string]::IsNullOrWhiteSpace($command.Source)) {
        $resolvedNodeExecutable = $command.Source
    }
}
catch {
}

if ([string]::IsNullOrWhiteSpace($requestedEndpoint)) {
    $requestedEndpoint = "http://127.0.0.1:$((Get-FreeTcpPort))/"
}

$endpointUri = [Uri]$requestedEndpoint
$baseEndpoint = "$($endpointUri.Scheme)://$($endpointUri.Host):$($endpointUri.Port)"
$healthEndpoint = "$baseEndpoint/health"
$dispatchEndpoint = "$baseEndpoint/dispatch"
$listenerPrefix = "$baseEndpoint/"

$processExecutable = $resolvedNodeExecutable
if (-not [string]::IsNullOrWhiteSpace($requestedProcessName)) {
    $runtimeRoot = Split-Path -Parent $runnerPath
    $processExecutable = Join-Path $runtimeRoot $requestedProcessName
    if (-not (Test-Path -LiteralPath $processExecutable)) {
        Copy-Item -LiteralPath $resolvedNodeExecutable -Destination $processExecutable -Force
    }
}

$process = Start-Process -FilePath $processExecutable -ArgumentList @($runnerPath, $listenerPrefix) -WindowStyle Hidden -PassThru -RedirectStandardOutput $logPath -RedirectStandardError $stderrLogPath

$health = $null
for ($attempt = 0; $attempt -lt ${Number(maxAttempts)}; $attempt += 1) {
    Start-Sleep -Milliseconds ${Number(pollIntervalMs)}
    $health = Get-OpenReverseSmokeRequesterHealth -HealthEndpoint $healthEndpoint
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

    throw "OpenReverse network smoke requester did not become healthy at $healthEndpoint"
}

Write-Output "SMOKE_REQUESTER_PID=$([int]$health.processId)"
Write-Output "SMOKE_REQUESTER_ENDPOINT=$baseEndpoint/"
Write-Output "SMOKE_REQUESTER_HEALTH_ENDPOINT=$healthEndpoint"
Write-Output "SMOKE_REQUESTER_DISPATCH_ENDPOINT=$dispatchEndpoint"
Write-Output "SMOKE_REQUESTER_LOG_PATH=$logPath"
`
}

export function createWindowsNetworkSmokeRequesterRuntime(options = {}) {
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

      const runtimeRootLocal = path.posix.join(localTempRoot, 'OpenReverse', 'network-smoke-requester-runtime')
      const runtimeRootWindows = path.win32.join(resolvedWindowsTempPath, 'OpenReverse', 'network-smoke-requester-runtime')
      const runnerPathLocal = path.posix.join(runtimeRootLocal, 'run-openreverse-network-smoke-requester.mjs')
      const runnerPathWindows = path.win32.join(runtimeRootWindows, 'run-openreverse-network-smoke-requester.mjs')
      const bootstrapPathLocal = path.posix.join(runtimeRootLocal, 'start-openreverse-network-smoke-requester.ps1')
      const bootstrapPathWindows = path.win32.join(runtimeRootWindows, 'start-openreverse-network-smoke-requester.ps1')
      const logPathWindows = path.win32.join(runtimeRootWindows, 'openreverse-network-smoke-requester.log')
      const stderrLogPathWindows = path.win32.join(runtimeRootWindows, 'openreverse-network-smoke-requester.stderr.log')

      await mkdirImpl(runtimeRootLocal, { recursive: true })
      await writeFileImpl(runnerPathLocal, buildRunnerSource(), 'utf8')

      const command = buildStartCommand({
        endpoint: input.endpoint ?? '',
        nodeExecutable: input.nodeExecutable ?? nodeExecutable,
        processName: input.processName ?? '',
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
          label: 'Windows smoke requester bootstrap',
          parseReadyMetadata: ({ stdout = '' }) => {
            const metadata = parseKeyValueOutput(stdout)
            const pid = Number.parseInt(metadata.get('SMOKE_REQUESTER_PID') ?? '', 10)
            const endpointValue = metadata.get('SMOKE_REQUESTER_ENDPOINT')
            const healthEndpointValue = metadata.get('SMOKE_REQUESTER_HEALTH_ENDPOINT')
            const dispatchEndpointValue = metadata.get('SMOKE_REQUESTER_DISPATCH_ENDPOINT')
            if (!Number.isFinite(pid) || pid <= 0 || !endpointValue || !healthEndpointValue || !dispatchEndpointValue) {
              return null
            }
            return metadata
          },
        })
        : await withTimeout(
          'Windows smoke requester bootstrap',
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
      const pid = Number.parseInt(metadata.get('SMOKE_REQUESTER_PID') ?? '', 10)
      const endpoint = metadata.get('SMOKE_REQUESTER_ENDPOINT') ?? input.endpoint
      const healthEndpoint = metadata.get('SMOKE_REQUESTER_HEALTH_ENDPOINT')
      const dispatchEndpoint = metadata.get('SMOKE_REQUESTER_DISPATCH_ENDPOINT')
      const logPath = metadata.get('SMOKE_REQUESTER_LOG_PATH')
      const handle = {
        pid: Number.isFinite(pid) ? pid : undefined,
        endpoint,
        healthEndpoint,
        dispatchEndpoint,
        logPath,
        stdout,
        targetProcessName: input.processName ?? undefined,
      }

      let lastError
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const health = await this.healthCheck(handle)
          if (hasProcessId(health)) {
            return { ...handle, health }
          }
          lastError = new Error('Windows smoke requester health payload is missing processId.')
        } catch (error) {
          lastError = error
        }
        await sleep(pollIntervalMs)
      }

      const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
      throw new Error(`Windows smoke requester health check did not pass before timeout.${detail}`)
    },

    async dispatch(handle = {}, input = {}) {
      if (!fetchImpl) {
        throw new Error('A fetch implementation is required for Windows smoke requester dispatch.')
      }
      if (!handle.dispatchEndpoint) {
        throw new Error('Windows smoke requester handle is missing dispatchEndpoint.')
      }

      const response = await fetchImpl(handle.dispatchEndpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          targetUrl: input.targetUrl ?? input.url ?? '',
          dispatchMode: input.dispatchMode ?? '',
          targetHost: input.targetHost ?? '',
          targetPort: input.targetPort ?? '',
          connectDelayMs: input.connectDelayMs ?? '',
          closeDelayMs: input.closeDelayMs ?? '',
          socketTimeoutMs: input.socketTimeoutMs ?? '',
        }),
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`Windows smoke requester dispatch failed with status ${response.status}${detail ? ` ${detail}` : ''}`)
      }
      return response.json()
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
          shutdownError = new Error(`Windows smoke requester shutdown endpoint returned ${response.status}`)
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
          label: 'Windows smoke requester stop',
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
        throw new Error('A fetch implementation is required for Windows smoke requester health checks.')
      }
      if (!handle.healthEndpoint) {
        throw new Error('Windows smoke requester handle is missing healthEndpoint.')
      }

      const response = await fetchImpl(handle.healthEndpoint)
      if (!response.ok) {
        throw new Error(`Windows smoke requester health check failed with status ${response.status}`)
      }
      return response.json()
    },
  }
}
