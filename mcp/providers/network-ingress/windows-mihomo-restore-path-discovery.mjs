import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { isWslEnvironment } from '../mitmproxy-runtime.mjs'
import { runWindowsProcessToCompletion } from '../windows-bootstrap-process.mjs'

const execFileAsync = promisify(execFile)
const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024

function encodePowerShellCommand(command = '') {
  return Buffer.from(String(command), 'utf16le').toString('base64')
}

function parseJsonOutput(stdout = '', fallback = null) {
  const normalized = String(stdout ?? '').trim()
  if (!normalized) {
    return fallback
  }
  return JSON.parse(normalized)
}

function uniqueStrings(values = []) {
  return [...new Set(
    values
      .filter((value) => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean),
  )]
}

function normalizeConfigSummary(configSummary = {}) {
  const source = configSummary && typeof configSummary === 'object' ? configSummary : {}
  const directConfigs = source.configs && typeof source.configs === 'object'
    ? source.configs
    : source
  return {
    mode: directConfigs.mode ?? source.mode ?? null,
    mixed_port: directConfigs['mixed-port'] ?? directConfigs.mixed_port ?? source.mixed_port ?? null,
    port: directConfigs.port ?? source.port ?? null,
    socks_port: directConfigs['socks-port'] ?? directConfigs.socks_port ?? source.socks_port ?? null,
    tun_enabled: directConfigs?.tun?.enable === true
      ? true
      : (typeof source.tun_enabled === 'boolean' ? source.tun_enabled : false),
    external_controller: directConfigs['external-controller'] ?? directConfigs.external_controller ?? source.external_controller ?? null,
    external_controller_pipe: directConfigs['external-controller-pipe']
      ?? directConfigs.external_controller_pipe
      ?? source.external_controller_pipe
      ?? null,
  }
}

function normalizePath(value = '') {
  return String(value ?? '').trim().replaceAll('/', '\\').toLowerCase()
}

function buildDefaultCandidatePaths(appDataPath = '') {
  const root = String(appDataPath ?? '').trim().replace(/[\\/]+$/, '')
  if (!root) {
    return []
  }
  return [
    `${root}\\mihomo-party\\work\\config.yaml`,
    `${root}\\mihomo-party\\config.yaml`,
    `${root}\\io.github.clash-verge-rev.clash-verge-rev\\config.yaml`,
    `${root}\\io.github.clash-verge-rev.clash-verge-rev.dev\\config.yaml`,
  ]
}

function buildResolveAppDataCommand() {
  return [
    "$path = [Environment]::GetFolderPath('ApplicationData')",
    '$path | ConvertTo-Json -Compress',
  ].join('; ')
}

function buildReadCandidateFilesCommand(candidatePaths = []) {
  const quotedPaths = candidatePaths.map((candidatePath) => `'${String(candidatePath).replaceAll("'", "''")}'`)
  return [
    `$paths = @(${quotedPaths.join(', ')})`,
    '$results = foreach ($path in $paths) {',
    '  if (Test-Path -LiteralPath $path) {',
    '    $item = Get-Item -LiteralPath $path',
    '    [PSCustomObject]@{',
    '      path = $item.FullName',
    '      exists = $true',
    '      length = $item.Length',
    '      last_write_time = $item.LastWriteTime.ToString("o")',
    '      content = Get-Content -LiteralPath $item.FullName -Raw',
    '    }',
    '  } else {',
    '    [PSCustomObject]@{',
    '      path = $path',
    '      exists = $false',
    '      length = $null',
    '      last_write_time = $null',
    '      content = $null',
    '    }',
    '  }',
    '}',
    '$results | ConvertTo-Json -Compress -Depth 4',
  ].join('\n')
}

async function execWindowsPowerShell(command, options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const runWindowsProcessToCompletionImpl = options.runWindowsProcessToCompletionImpl ?? runWindowsProcessToCompletion
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const spawnImpl = options.spawnImpl
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  const timeoutMs = options.timeoutMs ?? 5000
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment
  const useShellWrapperForWindowsInterop = options.useShellWrapperForWindowsInterop === true
    || isWslEnvironmentImpl(options)
  const encodedCommand = encodePowerShellCommand(command)

  try {
    const { stdout = '' } = await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-EncodedCommand',
      encodedCommand,
    ], {
      maxBuffer,
    })
    return stdout
  } catch (error) {
    if (!useShellWrapperForWindowsInterop) {
      throw error
    }

    const wrappedResult = await runWindowsProcessToCompletionImpl({
      spawnImpl,
      file: powershellPath,
      args: [
        '-NoLogo',
        '-NoProfile',
        '-EncodedCommand',
        encodedCommand,
      ],
      label: 'Read Windows Mihomo restore candidates',
      timeoutMs,
      maxBuffer,
    })
    return wrappedResult?.stdout ?? ''
  }
}

function readTopLevelScalar(content = '', key = '') {
  const match = String(content ?? '').match(new RegExp(`^${key}:\\s*(.*?)\\s*$`, 'mi'))
  if (!match) {
    return null
  }
  return match[1]?.trim() ?? null
}

function readTopLevelInteger(content = '', key = '') {
  const value = readTopLevelScalar(content, key)
  if (!value || !/^\d+$/.test(value)) {
    return null
  }
  return Number.parseInt(value, 10)
}

function readTopLevelBooleanFromBlock(content = '', blockName = '', key = '') {
  const blockMatch = String(content ?? '').match(new RegExp(`^${blockName}:\\s*$\\r?\\n((?:^[ \\t].*$\\r?\\n?)*)`, 'mi'))
  if (!blockMatch) {
    return null
  }
  const block = blockMatch[1] ?? ''
  const valueMatch = block.match(new RegExp(`^[ \\t]+${key}:\\s*(true|false)\\s*$`, 'mi'))
  if (!valueMatch) {
    return null
  }
  return valueMatch[1].toLowerCase() === 'true'
}

function hasTopLevelKey(content = '', key = '') {
  return new RegExp(`^${key}:\\s*$`, 'mi').test(String(content ?? ''))
}

function scoreCandidate({
  entry = {},
  configSummary = {},
  controllerSocketPath = null,
} = {}) {
  const content = typeof entry.content === 'string'
    ? entry.content
    : (typeof entry.content?.value === 'string' ? entry.content.value : '')
  const summary = normalizeConfigSummary(configSummary)
  const reasons = []
  let score = 0

  const mixedPort = readTopLevelInteger(content, 'mixed-port')
  if (summary.mixed_port != null && mixedPort === summary.mixed_port) {
    score += 3
    reasons.push('mixed_port_matches_runtime')
  }

  const port = readTopLevelInteger(content, 'port')
  if (summary.port != null && port === summary.port) {
    score += 2
    reasons.push('http_port_matches_runtime')
  }

  const socksPort = readTopLevelInteger(content, 'socks-port')
  if (summary.socks_port != null && socksPort === summary.socks_port) {
    score += 2
    reasons.push('socks_port_matches_runtime')
  }

  const mode = readTopLevelScalar(content, 'mode')
  if (summary.mode && mode === summary.mode) {
    score += 2
    reasons.push('mode_matches_runtime')
  }

  const tunEnabled = readTopLevelBooleanFromBlock(content, 'tun', 'enable')
  if (typeof tunEnabled === 'boolean' && tunEnabled === summary.tun_enabled) {
    score += 2
    reasons.push('tun_state_matches_runtime')
  }

  const externalController = readTopLevelScalar(content, 'external-controller')
  const expectedExternalController = typeof summary.external_controller === 'string'
    ? summary.external_controller
    : null
  if (expectedExternalController != null && externalController === expectedExternalController) {
    score += 1
    reasons.push('external_controller_matches_runtime')
  } else if (
    expectedExternalController != null
    && externalController != null
    && externalController !== expectedExternalController
  ) {
    score -= 2
    reasons.push('external_controller_conflicts_with_runtime')
  }

  const externalControllerPipe = readTopLevelScalar(content, 'external-controller-pipe')
  const expectedPipe = controllerSocketPath ?? summary.external_controller_pipe ?? null
  if (expectedPipe && externalControllerPipe && normalizePath(externalControllerPipe) === normalizePath(expectedPipe)) {
    score += 4
    reasons.push('controller_pipe_matches_runtime')
  } else if (expectedPipe && externalControllerPipe) {
    score -= 4
    reasons.push('controller_pipe_conflicts_with_runtime')
  }

  if (hasTopLevelKey(content, 'proxies')) {
    score += 1
    reasons.push('contains_runtime_proxies')
  }
  if (hasTopLevelKey(content, 'proxy-groups')) {
    score += 1
    reasons.push('contains_runtime_proxy_groups')
  }
  if (hasTopLevelKey(content, 'rules')) {
    score += 1
    reasons.push('contains_runtime_rules')
  }

  return {
    path: entry.path ?? null,
    exists: entry.exists === true,
    length: entry.length ?? null,
    last_write_time: entry.last_write_time ?? null,
    score,
    reason_codes: uniqueStrings(reasons),
  }
}

export function inferWindowsMihomoRestorePath({
  configSummary = {},
  controllerSocketPath = null,
  fileEntries = [],
} = {}) {
  const candidates = fileEntries
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => scoreCandidate({
      entry,
      configSummary,
      controllerSocketPath,
    }))
    .sort((left, right) => {
      const scoreDelta = (right.score ?? 0) - (left.score ?? 0)
      if (scoreDelta !== 0) {
        return scoreDelta
      }
      return String(left.path ?? '').localeCompare(String(right.path ?? ''))
    })

  const best = candidates[0] ?? null
  const second = candidates[1] ?? null
  const scoreGap = best && second ? (best.score - second.score) : (best?.score ?? 0)
  const isResolved = Boolean(best?.exists && best.score >= 8 && scoreGap >= 2)

  return {
    status: isResolved ? 'resolved' : 'unresolved',
    selected_path: isResolved ? best.path : null,
    confidence: isResolved ? (best.score >= 12 ? 'high' : 'medium') : 'low',
    reason_codes: isResolved
      ? [...(best.reason_codes ?? [])]
      : ['restore_path_inference_inconclusive'],
    candidates,
  }
}

export async function discoverWindowsMihomoRestorePath(options = {}) {
  const configSummary = normalizeConfigSummary(options.configSummary ?? options.readPathTruth ?? {})
  const controllerSocketPath = options.controllerSocketPath ?? null
  const candidatePaths = Array.isArray(options.candidatePaths) && options.candidatePaths.length > 0
    ? uniqueStrings(options.candidatePaths)
    : null
  const appDataPath = options.appDataPath ?? (
    parseJsonOutput(
      await execWindowsPowerShell(buildResolveAppDataCommand(), options),
      '',
    ) ?? ''
  )
  const resolvedCandidatePaths = candidatePaths ?? buildDefaultCandidatePaths(appDataPath)

  if (resolvedCandidatePaths.length === 0) {
    return {
      status: 'unresolved',
      selected_path: null,
      confidence: 'low',
      reason_codes: ['windows_appdata_path_unresolved'],
      candidates: [],
    }
  }

  const rawEntries = parseJsonOutput(
    await execWindowsPowerShell(buildReadCandidateFilesCommand(resolvedCandidatePaths), options),
    [],
  )
  const fileEntries = Array.isArray(rawEntries) ? rawEntries : [rawEntries]
  return inferWindowsMihomoRestorePath({
    configSummary,
    controllerSocketPath,
    fileEntries,
  })
}
