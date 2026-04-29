import { execFile, spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const runtimeDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_MITMDUMP_TERMLOG_VERBOSITY = 'error'
const DEFAULT_MITMDUMP_CONSOLE_EVENTLOG_VERBOSITY = 'error'

function isMissingExecutableError(error) {
  return error?.code === 'ENOENT'
    || /not found/i.test(error?.message ?? '')
    || /is not recognized/i.test(error?.message ?? '')
}

function normalizeLocalCaptureProcessName(value) {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) {
    return ''
  }
  return path.win32.basename(trimmed).replace(/\.exe$/i, '')
}

function escapePowerShellSingleQuotedString(value = '') {
  return String(value).replace(/'/g, "''")
}

function resolveMitmdumpVerbositySettings(input = {}) {
  const env = input.env ?? process.env
  const termlogVerbosity = String(
    input.termlogVerbosity
      ?? env.OPENREVERSE_MITMDUMP_TERMLOG_VERBOSITY
      ?? DEFAULT_MITMDUMP_TERMLOG_VERBOSITY,
  ).trim() || DEFAULT_MITMDUMP_TERMLOG_VERBOSITY
  const consoleEventlogVerbosity = String(
    input.consoleEventlogVerbosity
      ?? env.OPENREVERSE_MITMDUMP_CONSOLE_EVENTLOG_VERBOSITY
      ?? DEFAULT_MITMDUMP_CONSOLE_EVENTLOG_VERBOSITY,
  ).trim() || DEFAULT_MITMDUMP_CONSOLE_EVENTLOG_VERBOSITY

  return {
    termlogVerbosity,
    consoleEventlogVerbosity,
  }
}

export async function listWindowsProcesses(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const { stdout = '' } = await execFileImpl(powershellPath, [
    '-NoLogo',
    '-NoProfile',
    '-Command',
    [
      '$processes = Get-Process -ErrorAction SilentlyContinue | Select-Object -Property ProcessName, Path',
      '$processes | ConvertTo-Json -Compress',
    ].join('; '),
  ], {
    maxBuffer: 8 * 1024 * 1024,
  })

  const parsed = JSON.parse(String(stdout).trim() || '[]')
  const entries = Array.isArray(parsed) ? parsed : [parsed]

  return entries.map((entry) => ({
    processName: typeof entry?.ProcessName === 'string' ? entry.ProcessName : '',
    path: typeof entry?.Path === 'string' ? entry.Path : '',
  }))
}

export function resolveWindowsLocalCaptureProcessNameFromList(value, processes = []) {
  const normalizedTarget = normalizeLocalCaptureProcessName(value)
  if (!normalizedTarget) {
    return ''
  }

  // mitmproxy_rs currently does a case-sensitive substring match against the
  // full Windows process path, so we resolve to the live executable casing.
  const targetKey = normalizedTarget.toLowerCase()
  for (const processInfo of processes) {
    const resolvedBaseName = normalizeLocalCaptureProcessName(processInfo?.path ?? processInfo?.processName)
    const resolvedProcessName = normalizeLocalCaptureProcessName(processInfo?.processName)
    const resolvedTarget = resolvedBaseName || resolvedProcessName
    if (!resolvedTarget) {
      continue
    }
    if (resolvedTarget.toLowerCase() === targetKey) {
      return resolvedTarget
    }
  }

  return normalizedTarget
}

function normalizeLocalCapturePidList(values = []) {
  return [...new Set(values
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0))]
}

function normalizeLocalCaptureProcessNameList(values = []) {
  return [...new Set(values
    .map((value) => normalizeLocalCaptureProcessName(value))
    .filter(Boolean))]
}

export async function resolveWindowsLocalCaptureProcessName(value, options = {}) {
  const normalizedTarget = normalizeLocalCaptureProcessName(value)
  if (!normalizedTarget) {
    return ''
  }

  try {
    const listProcesses = options.listWindowsProcessesImpl ?? listWindowsProcesses
    const processes = await listProcesses({
      ...options,
      targetProcessName: normalizedTarget,
      powershellTargetProcessName: escapePowerShellSingleQuotedString(normalizedTarget),
    })
    return resolveWindowsLocalCaptureProcessNameFromList(normalizedTarget, processes)
  } catch {
    return normalizedTarget
  }
}

export function buildMitmdumpLocalCaptureArgs(input = {}) {
  const localTargetPids = normalizeLocalCapturePidList(input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
  const localTargetProcessNames = normalizeLocalCaptureProcessNameList(input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))
  const localTarget = localTargetPids.length > 0
    ? localTargetPids.join(',')
    : localTargetProcessNames.join(',')
  const { termlogVerbosity, consoleEventlogVerbosity } = resolveMitmdumpVerbositySettings(input)

  const args = [
    '--mode',
    `local:${localTarget}`,
    '--set',
    `termlog_verbosity=${termlogVerbosity}`,
    '--set',
    `console_eventlog_verbosity=${consoleEventlogVerbosity}`,
  ]

  if (input.scope?.captureRawTcpFlows === true) {
    const tcpHostPatterns = Array.isArray(input.scope?.tcpHostPatterns) && input.scope.tcpHostPatterns.length > 0
      ? input.scope.tcpHostPatterns
      : ['.*']
    args.push(
      '--set',
      `tcp_hosts=${tcpHostPatterns.join(',')}`,
    )
  }

  return args
}

export function buildMitmdumpProxyCaptureArgs(input = {}) {
  const proxyHost = String(input.proxy?.host ?? '127.0.0.1').trim() || '127.0.0.1'
  const proxyPort = Number(input.proxy?.port)
  if (!Number.isInteger(proxyPort) || proxyPort <= 0) {
    throw new Error('proxy_port_required')
  }
  const { termlogVerbosity, consoleEventlogVerbosity } = resolveMitmdumpVerbositySettings(input)

  return [
    '--mode',
    `regular@${proxyHost}:${proxyPort}`,
    '--set',
    `termlog_verbosity=${termlogVerbosity}`,
    '--set',
    `console_eventlog_verbosity=${consoleEventlogVerbosity}`,
  ]
}

export function resolveOpenReverseMitmAddonPath() {
  return path.join(runtimeDir, 'openreverse-mitm-addon.py')
}

export function buildMitmdumpRuntimeArgs(input = {}) {
  const lane = input.scope?.captureLane === 'local' || input.captureMode === 'local'
    ? 'local'
    : 'proxy'
  const laneArgs = lane === 'local'
    ? buildMitmdumpLocalCaptureArgs(input)
    : buildMitmdumpProxyCaptureArgs(input)

  return [
    ...laneArgs,
    '--scripts',
    resolveOpenReverseMitmAddonPath(),
  ]
}

export async function inspectMitmproxyRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const executable = options.executable ?? 'mitmdump'

  try {
    const { stdout = '', stderr = '' } = await execFileImpl(executable, ['--version'], {
      maxBuffer: 1024 * 1024,
    })
    const versionText = [stdout, stderr]
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join('\n')
    const version = versionText.split(/\r?\n/).find(Boolean) ?? `${executable} detected`

    return {
      ok: true,
      code: null,
      executable,
      version,
      summary: `${executable} is available.`,
      logs: [`Detected ${executable}: ${version}`],
    }
  } catch (error) {
    if (isMissingExecutableError(error)) {
      return {
        ok: false,
        code: 'mitmproxy_not_installed',
        executable,
        version: null,
        summary: `${executable} was not found in PATH.`,
        logs: [`${executable} was not found in PATH.`],
      }
    }

    return {
      ok: false,
      code: 'mitmproxy_start_failed',
      executable,
      version: null,
      summary: `${executable} could not be executed for a version probe.`,
      logs: [
        `${executable} could not be executed for a version probe.`,
        `Probe error: ${error instanceof Error ? error.message : String(error)}`,
      ],
    }
  }
}

function isMissingWindowsMitmdumpError(error) {
  const text = [
    error?.message,
    error?.stdout,
    error?.stderr,
  ].filter(Boolean).join('\n')

  return /not recognized/i.test(text)
    || /could not be found/i.test(text)
    || /commandnotfound/i.test(text)
}

export async function inspectWindowsMitmdumpRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const standardMountedPath = options.standardMountedPath ?? '/mnt/c/Program Files/mitmproxy/bin/mitmdump.exe'
  const standardWindowsExecutable = options.standardWindowsExecutable ?? 'C:\\Program Files\\mitmproxy\\bin\\mitmdump.exe'
  const explicitExecutable = typeof options.executable === 'string' && /^[a-zA-Z]:\\/.test(options.executable.trim())
    ? options.executable.trim()
    : null

  try {
    await access(explicitExecutable ?? standardWindowsExecutable)
    return {
      ok: true,
      code: null,
      executable: explicitExecutable ?? standardWindowsExecutable,
      version: 'mitmdump detected at the standard Windows install path.',
      summary: 'Windows mitmdump is available.',
      logs: [`Detected Windows mitmdump at ${explicitExecutable ?? standardWindowsExecutable}`],
    }
  } catch {
  }

  try {
    await access(standardMountedPath)
    return {
      ok: true,
      code: null,
      executable: standardWindowsExecutable,
      version: 'mitmdump detected at the standard Windows install path.',
      summary: 'Windows mitmdump is available.',
      logs: [`Detected Windows mitmdump at ${standardWindowsExecutable}`],
    }
  } catch {
  }

  try {
    const { stdout = '' } = await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-Command',
      [
        "$defaultPath = 'C:\\Program Files\\mitmproxy\\bin\\mitmdump.exe'",
        "$executable = $null",
        "if (Test-Path -LiteralPath $defaultPath) { $executable = $defaultPath }",
        "if (-not $executable) {",
        "  $command = Get-Command mitmdump.exe -ErrorAction SilentlyContinue",
        "  if ($command -and $command.Source) { $executable = [string]$command.Source }",
        "}",
        "if ([string]::IsNullOrWhiteSpace($executable)) { throw 'mitmdump_not_found' }",
        "Write-Output \"WINDOWS_MITMDUMP_EXECUTABLE=$executable\"",
      ].join('; '),
    ], {
      maxBuffer: 4 * 1024 * 1024,
    })

    const executableMatch = String(stdout).match(/^WINDOWS_MITMDUMP_EXECUTABLE=(.+)$/m)
    const resolvedExecutable = executableMatch?.[1]?.trim() ?? null

    return {
      ok: true,
      code: null,
      executable: resolvedExecutable,
      version: 'mitmdump detected on Windows.',
      summary: 'Windows mitmdump is available.',
      logs: [`Detected Windows mitmdump at ${resolvedExecutable ?? 'a resolved Windows path'}`],
    }
  } catch (error) {
    if (isMissingWindowsMitmdumpError(error)) {
      return {
        ok: false,
        code: 'windows_mitmproxy_not_installed',
        executable: null,
        version: null,
        summary: 'Windows mitmdump was not found in PATH.',
        logs: ['Windows mitmdump was not found in PATH.'],
      }
    }

    return {
      ok: false,
      code: 'windows_mitmproxy_probe_failed',
      executable: null,
      version: null,
      summary: 'Windows mitmdump availability could not be determined.',
      logs: [
        `Failed to probe Windows mitmdump: ${error instanceof Error ? error.message : String(error)}`,
      ],
    }
  }
}

export async function spawnMitmproxyRuntime(options = {}) {
  const executable = options.executable ?? 'mitmdump'
  const args = options.args ?? []
  const spawnImpl = options.spawnImpl ?? spawn
  const startupResolveTimeoutMs = Math.max(0, Number(options.startupResolveTimeoutMs ?? 1000))

  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawnImpl(executable, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...options.spawnOptions,
    })

    let resolveTimeoutId
    let pidPollIntervalId

    const finish = (handler, value) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(resolveTimeoutId)
      clearInterval(pidPollIntervalId)
      child.off?.('error', onError)
      child.off?.('spawn', onSpawn)
      child.off?.('exit', onExit)
      handler(value)
    }

    const onError = (error) => {
      finish(reject, error)
    }

    const onSpawn = () => {
      finish(resolve, child)
    }

    const onExit = (code, signal) => {
      finish(reject, new Error(`mitmdump exited before startup completed (code=${code ?? 'null'}, signal=${signal ?? 'null'})`))
    }

    child.once?.('error', onError)
    child.once?.('spawn', onSpawn)
    child.once?.('exit', onExit)

    if (typeof child.once !== 'function') {
      finish(resolve, child)
      return
    }

    const tryResolveFromPid = () => {
      if (settled || !child.pid) {
        return
      }
      finish(resolve, child)
    }

    queueMicrotask(tryResolveFromPid)

    if (startupResolveTimeoutMs > 0) {
      pidPollIntervalId = setInterval(tryResolveFromPid, Math.min(25, startupResolveTimeoutMs))
      resolveTimeoutId = setTimeout(() => {
        if (settled) {
          return
        }
        finish(resolve, child)
      }, startupResolveTimeoutMs)
    }
  })
}

export async function stopMitmproxyRuntime(handle, options = {}) {
  if (!handle) {
    return
  }

  if (handle.exitCode !== null && handle.exitCode !== undefined) {
    return
  }

  const signal = options.signal ?? 'SIGTERM'

  await new Promise((resolve) => {
    let resolved = false
    const finish = () => {
      if (resolved) {
        return
      }
      resolved = true
      resolve()
    }

    handle.once?.('exit', finish)

    try {
      handle.kill?.(signal)
    } catch {
      finish()
      return
    }

    if (typeof handle.once !== 'function') {
      finish()
    }
  })
}
