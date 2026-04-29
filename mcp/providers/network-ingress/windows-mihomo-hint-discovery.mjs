import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { isWslEnvironment, listWindowsProcesses } from '../mitmproxy-runtime.mjs'
import { runWindowsProcessToCompletion } from '../windows-bootstrap-process.mjs'
import { buildMihomoVerifyArgs } from './mihomo-controller-verify-args.mjs'
import { probeMihomoProvider } from './mihomo-provider-probe.mjs'
import { discoverWindowsMihomoRestorePath } from './windows-mihomo-restore-path-discovery.mjs'

const execFileAsync = promisify(execFile)
const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024

function encodePowerShellCommand(command = '') {
  return Buffer.from(String(command), 'utf16le').toString('base64')
}

function parseJsonListOutput(stdout = '') {
  const parsed = JSON.parse(String(stdout).trim() || '[]')
  return Array.isArray(parsed) ? parsed : [parsed]
}

function buildListWindowsNamedPipesCommand() {
  return [
    "$pipes = Get-ChildItem -Path '\\\\.\\pipe\\' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name",
    '$pipes | ConvertTo-Json -Compress',
  ].join('; ')
}

function normalizePipePath(value = '') {
  const normalized = String(value ?? '').trim()
  if (!normalized) {
    return ''
  }
  if (normalized.startsWith('\\\\.\\pipe\\')) {
    return normalized
  }
  return `\\\\.\\pipe\\${normalized.replace(/^\\\\\.\\pipe\\/, '')}`
}

function extractPipeName(pipePath = '') {
  const normalized = normalizePipePath(pipePath)
  if (!normalized) {
    return ''
  }
  const parts = normalized.split('\\').filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

function isRelevantWindowsMihomoPipeName(pipeName = '') {
  return /(mihomo|clash|party)/i.test(String(pipeName ?? ''))
}

function buildProviderInstanceIdentity(pipeName = '') {
  return `mihomo:named_pipe:${pipeName}`
}

function rankProbeStatus(probe = null, includeProbe = true) {
  if (!includeProbe) {
    return 'not_run'
  }
  const reasonCodes = Array.isArray(probe?.ingress_provider_probe?.reason_codes)
    ? probe.ingress_provider_probe.reason_codes
    : []
  return reasonCodes.length > 0 ? 'unreachable' : 'reachable'
}

function probeRankValue(status = 'not_run') {
  if (status === 'reachable') return 0
  if (status === 'not_run') return 1
  return 2
}

function createUnresolvedRestorePathDiscovery(error) {
  return {
    status: 'unresolved',
    selected_path: null,
    confidence: 'low',
    reason_codes: ['restore_path_discovery_failed'],
    ...(error ? { error_message: error instanceof Error ? error.message : String(error) } : {}),
    candidates: [],
  }
}

export async function listWindowsNamedPipes(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const runWindowsProcessToCompletionImpl = options.runWindowsProcessToCompletionImpl ?? runWindowsProcessToCompletion
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const spawnImpl = options.spawnImpl
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  const timeoutMs = options.timeoutMs ?? 5000
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment
  const useShellWrapperForWindowsInterop = options.useShellWrapperForWindowsInterop === true
    || isWslEnvironmentImpl(options)
  const encodedCommand = encodePowerShellCommand(buildListWindowsNamedPipesCommand())

  let stdout = ''
  try {
    ({ stdout = '' } = await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-EncodedCommand',
      encodedCommand,
    ], {
      maxBuffer,
    }))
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
      label: 'List Windows named pipes',
      timeoutMs,
      maxBuffer,
    })
    stdout = wrappedResult?.stdout ?? ''
  }

  const entries = parseJsonListOutput(stdout)
  return entries
    .map((entry) => normalizePipePath(entry))
    .filter(Boolean)
}

function buildCandidateProcesses(processes = []) {
  return processes
    .map((entry) => ({
      process_name: String(entry?.processName ?? '').trim(),
      process_path: String(entry?.path ?? '').trim(),
    }))
    .filter((entry) => /(mihomo|clash|party)/i.test(`${entry.process_name} ${entry.process_path}`))
}

export async function discoverWindowsMihomoIngressHints(options = {}) {
  const scopeTarget = options.scopeTarget ?? null
  const includeProbe = options.includeProbe !== false
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5
  const listWindowsNamedPipesImpl = options.listWindowsNamedPipesImpl ?? listWindowsNamedPipes
  const listWindowsProcessesImpl = options.listWindowsProcessesImpl ?? listWindowsProcesses
  const probeMihomoProviderImpl = options.probeMihomoProviderImpl ?? probeMihomoProvider
  const discoverWindowsMihomoRestorePathImpl = options.discoverWindowsMihomoRestorePathImpl
    ?? discoverWindowsMihomoRestorePath

  const [pipeResult, processResult] = await Promise.allSettled([
    listWindowsNamedPipesImpl(options),
    listWindowsProcessesImpl(options),
  ])

  if (pipeResult.status !== 'fulfilled') {
    throw pipeResult.reason
  }

  const pipePaths = pipeResult.value
  const processes = processResult.status === 'fulfilled'
    ? processResult.value
    : []

  const processCandidates = buildCandidateProcesses(processes)
  const rawCandidates = pipePaths
    .map((pipePath) => {
      const pipeName = extractPipeName(pipePath)
      if (!isRelevantWindowsMihomoPipeName(pipeName)) {
        return null
      }
      return {
        provider_instance_identity: buildProviderInstanceIdentity(pipeName),
        controller_transport: 'windows_named_pipe_controller',
        controller_socket_path: pipePath,
        pipe_name: pipeName,
        active_processes: processCandidates,
      }
    })
    .filter(Boolean)

  const candidatesWithProbe = await Promise.all(rawCandidates.map(async (candidate) => {
    const controllerCandidate = {
      provider_instance_identity: candidate.provider_instance_identity,
      controller_transport: candidate.controller_transport,
      socket_path: candidate.controller_socket_path,
    }
    const probeResult = includeProbe
      ? await probeMihomoProviderImpl({
        providerInstanceIdentity: candidate.provider_instance_identity,
        controllerCandidates: [controllerCandidate],
      })
      : null
    let restorePathDiscovery = {
      status: 'not_attempted',
      selected_path: null,
      confidence: 'low',
      reason_codes: ['restore_path_read_summary_missing'],
      candidates: [],
    }
    if (includeProbe && probeResult?.read_path_truth?.configs) {
      try {
        restorePathDiscovery = await discoverWindowsMihomoRestorePathImpl({
          ...options,
          configSummary: probeResult.read_path_truth.configs,
          controllerSocketPath: candidate.controller_socket_path,
        })
      } catch (error) {
        restorePathDiscovery = createUnresolvedRestorePathDiscovery(error)
      }
    }
    const probeStatus = rankProbeStatus(probeResult, includeProbe)
    return {
      ...candidate,
      probe_status: probeStatus,
      probe_reason_codes: Array.isArray(probeResult?.ingress_provider_probe?.reason_codes)
        ? probeResult.ingress_provider_probe.reason_codes
        : [],
      restore_path_discovery: restorePathDiscovery,
      verify_args: buildMihomoVerifyArgs({
        scopeTarget,
        providerInstanceIdentity: candidate.provider_instance_identity,
        controllerTransport: candidate.controller_transport,
        controllerSocketPath: candidate.controller_socket_path,
        restorePath: restorePathDiscovery?.status === 'resolved'
          ? restorePathDiscovery.selected_path
          : null,
      }),
    }
  }))

  const candidates = candidatesWithProbe
    .sort((left, right) => {
      const rankDelta = probeRankValue(left.probe_status) - probeRankValue(right.probe_status)
      if (rankDelta !== 0) {
        return rankDelta
      }
      return left.controller_socket_path.localeCompare(right.controller_socket_path)
    })
    .slice(0, limit)

  return {
    provider: 'mihomo',
    ingress_family: 'external_managed_ingress',
    provider_profile: 'windows_mihomo',
    discovery_outcome: candidates.length > 0 ? 'candidates_found' : 'no_candidates',
    recommended_candidate: candidates[0] ?? null,
    candidates,
  }
}
