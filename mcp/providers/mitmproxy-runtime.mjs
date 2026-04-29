import { execFile, spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const runtimeDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_MITMDUMP_TERMLOG_VERBOSITY = 'error'
const DEFAULT_MITMDUMP_CONSOLE_EVENTLOG_VERBOSITY = 'error'

export const MITMPROXY_INSTALL_DOCS_URL = 'https://docs.mitmproxy.org/stable/overview/installation/'
export const MITMPROXY_DOWNLOADS_ROOT_URL = 'https://downloads.mitmproxy.org'
export const MITMPROXY_DOWNLOADS_LIST_URL = `${MITMPROXY_DOWNLOADS_ROOT_URL}/list?delimiter=/&prefix=`
export const NETWORK_CAPTURE_LANES = ['proxy', 'local']
export const WINDOWS_MITMPROXY_WINGET_COMMAND = 'winget install --id mitmproxy.mitmproxy -e --accept-source-agreements --accept-package-agreements'

const MITMPROXY_LINUX_ARCH_SUFFIXES = {
  x64: 'x86_64',
  arm64: 'aarch64',
}

function compareMitmproxyVersionsDescending(left, right) {
  const leftParts = String(left).split('.').map((entry) => Number.parseInt(entry, 10))
  const rightParts = String(right).split('.').map((entry) => Number.parseInt(entry, 10))
  const total = Math.max(leftParts.length, rightParts.length)

  for (let index = 0; index < total; index += 1) {
    const leftPart = leftParts[index] ?? 0
    const rightPart = rightParts[index] ?? 0
    if (leftPart !== rightPart) {
      return rightPart - leftPart
    }
  }

  return 0
}

export function isWslEnvironment(options = {}) {
  const platform = options.platform ?? process.platform
  const release = String(options.release ?? os.release()).toLowerCase()

  return platform === 'linux'
    && (release.includes('microsoft') || release.includes('wsl'))
}

export function resolveLatestMitmproxyReleaseVersion(listingXml) {
  const matches = Array.from(
    String(listingXml ?? '').matchAll(/<Prefix>([\d.]+)\/<\/Prefix>/g),
    ([, version]) => version,
  )

  if (matches.length === 0) {
    return null
  }

  matches.sort(compareMitmproxyVersionsDescending)
  return matches[0]
}

export function resolveMitmproxyLinuxArchSuffix(arch = process.arch) {
  return MITMPROXY_LINUX_ARCH_SUFFIXES[arch] ?? null
}

export function buildMitmproxyStandaloneDownloadUrl(options = {}) {
  const platform = options.platform ?? process.platform
  const version = String(options.version ?? '').trim()
  if (!version) {
    throw new Error('mitmproxy_version_required')
  }

  if (platform !== 'linux') {
    throw new Error(`mitmproxy_standalone_platform_unsupported:${platform}`)
  }

  const arch = options.arch ?? process.arch
  const archSuffix = resolveMitmproxyLinuxArchSuffix(arch)
  if (!archSuffix) {
    throw new Error(`mitmproxy_linux_arch_unsupported:${arch}`)
  }

  return `${MITMPROXY_DOWNLOADS_ROOT_URL}/${version}/mitmproxy-${version}-linux-${archSuffix}.tar.gz`
}

export function createMitmproxyInstallPlan(options = {}) {
  const platform = options.platform ?? process.platform

  if (platform === 'darwin') {
    return {
      platform,
      mode: 'auto',
      summary: 'Install mitmproxy with Homebrew on macOS.',
      docsUrl: MITMPROXY_INSTALL_DOCS_URL,
      primaryCommand: 'brew install --cask mitmproxy',
      command: 'brew',
      args: ['install', '--cask', 'mitmproxy'],
      nextSteps: [
        'Run `mitmdump --version` to verify the binary is on PATH.',
        'When you begin live HTTPS capture, install the mitmproxy CA from mitm.it on the target device.',
      ],
    }
  }

  if (platform === 'win32') {
    return {
      platform,
      mode: 'auto',
      summary: 'Install mitmproxy on Windows through the OpenReverse winget helper so mitmdump is available to the Windows capture worker.',
      docsUrl: MITMPROXY_INSTALL_DOCS_URL,
      primaryCommand: `powershell.exe -NoLogo -NoProfile -Command "${WINDOWS_MITMPROXY_WINGET_COMMAND}"`,
      command: 'powershell.exe',
      args: [
        '-NoLogo',
        '-NoProfile',
        '-Command',
        WINDOWS_MITMPROXY_WINGET_COMMAND,
      ],
      nextSteps: [
        'If `winget` is unavailable or blocked, fall back to the official installation page.',
        'Re-open your terminal and run `mitmdump --version` on Windows.',
        'When you begin live HTTPS capture, install and trust the mitmproxy CA on the client device.',
      ],
    }
  }

  if (platform === 'linux') {
    return {
      platform,
      mode: 'auto',
      summary: 'Install the latest official standalone Linux binaries into ~/.local/bin through the OpenReverse helper.',
      docsUrl: MITMPROXY_INSTALL_DOCS_URL,
      primaryCommand: 'npm run install:mitmproxy',
      command: null,
      args: [],
      nextSteps: [
        'The helper downloads the latest official standalone tarball from downloads.mitmproxy.org and installs mitmproxy, mitmdump, and mitmweb into ~/.local/bin.',
        'If the automatic path is blocked, the helper prints exact manual commands for the current release.',
        'WSL note: mitmproxy local capture mode is not supported on WSL 1/2, so OpenReverse\'s current local-capture runtime path will still be limited there.',
      ],
    }
  }

  return {
    platform,
    mode: 'manual',
    summary: 'Open the official mitmproxy installation guide for your platform.',
    docsUrl: MITMPROXY_INSTALL_DOCS_URL,
    primaryCommand: null,
    command: null,
    args: [],
    nextSteps: [
      'Install mitmproxy using the official instructions for your platform.',
      'Run `mitmdump --version` after installation.',
    ],
  }
}

export function renderMitmproxyInstallPlan(plan) {
  const lines = [
    plan.summary,
    `Docs: ${plan.docsUrl}`,
  ]

  if (plan.primaryCommand) {
    lines.push(`Suggested command: ${plan.primaryCommand}`)
  }

  for (const step of plan.nextSteps ?? []) {
    lines.push(`- ${step}`)
  }

  return lines.join('\n')
}

export function resolveNetworkCaptureLane(input = {}) {
  return input.scope?.captureLane === 'local' ? 'local' : 'proxy'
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
  const lane = resolveNetworkCaptureLane(input)
  const laneArgs = lane === 'local'
    ? buildMitmdumpLocalCaptureArgs(input)
    : buildMitmdumpProxyCaptureArgs(input)

  return [
    ...laneArgs,
    '--scripts',
    resolveOpenReverseMitmAddonPath(),
  ]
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

function localPathToWindowsPath(localPath = '') {
  const match = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(localPath)
  if (!match) {
    return null
  }

  return `${match[1].toUpperCase()}:\\${match[2].replace(/\//g, '\\')}`
}

function isMissingExecutableError(error) {
  return error?.code === 'ENOENT'
    || /not found/i.test(error?.message ?? '')
    || /is not recognized/i.test(error?.message ?? '')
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

export async function inspectMitmproxyRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const executable = options.executable ?? 'mitmdump'
  const installPlan = createMitmproxyInstallPlan(options)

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
      installPlan,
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
        installPlan,
        logs: [
          `${executable} was not found in PATH.`,
          renderMitmproxyInstallPlan(installPlan),
        ],
      }
    }

    return {
      ok: false,
      code: 'mitmproxy_start_failed',
      executable,
      version: null,
      summary: `${executable} could not be executed for a version probe.`,
      installPlan,
      logs: [
        `${executable} could not be executed for a version probe.`,
        `Probe error: ${error instanceof Error ? error.message : String(error)}`,
      ],
    }
  }
}

export async function inspectWindowsMitmdumpRuntime(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const installPlan = createMitmproxyInstallPlan({ platform: 'win32' })
  const standardMountedPath = options.standardMountedPath ?? '/mnt/c/Program Files/mitmproxy/bin/mitmdump.exe'
  const standardWindowsExecutable = options.standardWindowsExecutable ?? 'C:\\Program Files\\mitmproxy\\bin\\mitmdump.exe'

  try {
    await access(standardMountedPath)
    const executable = options.standardWindowsExecutable
      ?? localPathToWindowsPath(standardMountedPath)
    if (executable) {
      return {
        ok: true,
        code: null,
        executable,
        version: 'mitmdump detected at the standard Windows install path.',
        summary: 'Windows mitmdump is available.',
        installPlan,
        logs: [`Detected Windows mitmdump at ${executable}`],
      }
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
        "$version = & $executable --version 2>&1 | Select-Object -First 1",
        "Write-Output \"WINDOWS_MITMDUMP_EXECUTABLE=$executable\"",
        "Write-Output \"WINDOWS_MITMDUMP_VERSION=$version\"",
      ].join('; '),
    ], {
      maxBuffer: 4 * 1024 * 1024,
    })
    const metadata = parseKeyValueOutput(stdout)
    const executable = metadata.get('WINDOWS_MITMDUMP_EXECUTABLE') ?? null
    const version = metadata.get('WINDOWS_MITMDUMP_VERSION') ?? 'mitmdump detected on Windows.'

    return {
      ok: true,
      code: null,
      executable,
      version,
      summary: 'Windows mitmdump is available.',
      installPlan,
      logs: [`Detected Windows mitmdump: ${version}`],
    }
  } catch (error) {
    if (isMissingWindowsMitmdumpError(error)) {
      return {
        ok: false,
        code: 'windows_mitmproxy_not_installed',
        executable: null,
        version: null,
        summary: 'Windows mitmdump was not found in PATH.',
        installPlan,
        logs: ['Windows mitmdump was not found in PATH.'],
      }
    }

    return {
      ok: false,
      code: 'windows_mitmproxy_probe_failed',
      executable: null,
      version: null,
      summary: 'Windows mitmdump availability could not be determined.',
      installPlan,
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

export async function isMitmdumpProcessAlive(processId) {
  const pid = Number.parseInt(String(processId ?? ''), 10)
  if (!Number.isFinite(pid) || pid <= 0) {
    return false
  }

  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM') {
      return true
    }
    return false
  }
}

export async function stopMitmdumpProcessById(processId, options = {}) {
  const pid = Number.parseInt(String(processId ?? ''), 10)
  if (!Number.isFinite(pid) || pid <= 0) {
    throw new Error('mitmdump_process_id_invalid')
  }

  if (!await isMitmdumpProcessAlive(pid)) {
    return
  }

  const signal = options.signal ?? 'SIGTERM'
  try {
    process.kill(pid, signal)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') {
      return
    }
    throw error
  }

  const timeoutMs = Math.max(0, Number(options.stopTimeoutMs ?? 1000))
  const pollIntervalMs = Math.max(10, Number(options.stopPollIntervalMs ?? 25))
  const startedAt = Date.now()
  while (Date.now() - startedAt <= timeoutMs) {
    if (!await isMitmdumpProcessAlive(pid)) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
  }
}
